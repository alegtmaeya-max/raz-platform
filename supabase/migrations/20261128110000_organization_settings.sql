-- Organization settings (28 Nov 2026): one row holding the center's public identity and contact details,
-- so the site header/footer, the contact page and notification emails read a single source.
-- Only facts the owner enters are stored; no legal wording lives here. The logo stays a static asset for now.
begin;
create table private.organization_settings (
  singleton boolean primary key default true check(singleton),
  name text not null check(char_length(btrim(name)) between 2 and 120),
  tagline text not null default '' check(char_length(tagline)<=160),
  support_email text not null default '' check(support_email='' or (char_length(support_email)<=254 and support_email ~ '^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$')),
  phone text not null default '' check(phone ~ '^[0-9+()\-\s]{0,30}$'),
  address text not null default '' check(char_length(address)<=300),
  working_hours text not null default '' check(char_length(working_hours)<=300),
  version integer not null default 1 check(version>0),
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default clock_timestamp()
);
create index organization_settings_updated_by_idx on private.organization_settings(updated_by);
alter table private.organization_settings enable row level security; alter table private.organization_settings force row level security;
revoke all on private.organization_settings from public,anon,authenticated,service_role;
-- Starting values are what the site already shows publicly.
insert into private.organization_settings(name,tagline) values('مركز راز للتدريب','تعلم. جرّب. أنجز.');

-- Public by design: the same values appear in the footer and on the contact page.
create function private.organization_public() returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('name',name,'tagline',tagline,'support_email',support_email,'phone',phone,'address',address,'working_hours',working_hours,'version',version)
  from private.organization_settings where singleton;
$$;

create function private.organization_save(new_name text,new_tagline text,new_email text,new_phone text,new_address text,new_hours text,expected_version integer,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare old private.organization_settings%rowtype; changed text[]:='{}'; clean_reason text:=btrim(coalesce(reason,''));
begin
  if not private.subject_active() or not (private.has_staff_role('system_admin') or private.has_staff_role('training_admin')) then
    raise exception 'Administrator access required' using errcode='42501'; end if;
  if char_length(clean_reason) not between 3 and 500 or expected_version is null or new_name is null then raise exception 'Invalid settings' using errcode='22023'; end if;
  select * into old from private.organization_settings where singleton for update;
  if old.version<>expected_version then raise exception 'Stale settings' using errcode='40001'; end if;
  if btrim(new_name)<>old.name then changed:=array_append(changed,'name'); end if;
  if btrim(coalesce(new_tagline,''))<>old.tagline then changed:=array_append(changed,'tagline'); end if;
  if btrim(coalesce(new_email,''))<>old.support_email then changed:=array_append(changed,'support_email'); end if;
  if btrim(coalesce(new_phone,''))<>old.phone then changed:=array_append(changed,'phone'); end if;
  if btrim(coalesce(new_address,''))<>old.address then changed:=array_append(changed,'address'); end if;
  if btrim(coalesce(new_hours,''))<>old.working_hours then changed:=array_append(changed,'working_hours'); end if;
  if cardinality(changed)=0 then return private.organization_public(); end if;
  update private.organization_settings set name=btrim(new_name),tagline=btrim(coalesce(new_tagline,'')),support_email=btrim(coalesce(new_email,'')),
    phone=btrim(coalesce(new_phone,'')),address=btrim(coalesce(new_address,'')),working_hours=btrim(coalesce(new_hours,'')),
    version=version+1,updated_by=auth.uid(),updated_at=clock_timestamp() where singleton;
  perform private.write_audit('organization.settings_saved',null,clean_reason,jsonb_build_object('fields',to_jsonb(changed)));
  return private.organization_public();
end;$$;

create function public.organization_public() returns jsonb language sql stable set search_path='' as $$select private.organization_public();$$;
create function public.organization_save(new_name text,new_tagline text,new_email text,new_phone text,new_address text,new_hours text,expected_version integer,reason text) returns jsonb
  language sql volatile set search_path='' as $$select private.organization_save(new_name,new_tagline,new_email,new_phone,new_address,new_hours,expected_version,reason);$$;

revoke all on function private.organization_public(),private.organization_save(text,text,text,text,text,text,integer,text),
  public.organization_public(),public.organization_save(text,text,text,text,text,text,integer,text) from public,anon,authenticated,service_role;
grant execute on function private.organization_public(),public.organization_public() to anon,authenticated,service_role;
grant execute on function private.organization_save(text,text,text,text,text,text,integer,text),public.organization_save(text,text,text,text,text,text,integer,text) to authenticated;
commit;

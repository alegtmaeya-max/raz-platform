-- Payment readiness (23 Dec 2026): what a payment gateway and the e-commerce rules expect before paid courses open.
-- 1) a refund and cancellation policy as a third editable legal text;
-- 2) the center's commercial register, tax number and training licence;
-- 3) a learner's request to close their account (an administrator still decides what happens).
-- Forward-only. Nothing is published and no stored row changes. The replaced function bodies are the ones live on the
-- project on 2026-12-23 (md5 compared) with 'refund' or the new columns added.
begin;

-- 1. Refund policy
alter table private.legal_documents drop constraint legal_documents_doc_type_check;
alter table private.legal_documents add constraint legal_documents_doc_type_check check(doc_type in ('privacy','terms','refund'));

create or replace function private.legal_current() returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'privacy',(select jsonb_build_object('id',d.id,'version',d.version,'title',d.title,'published_at',d.published_at)
      from private.legal_documents d where d.doc_type='privacy' and d.status='published' order by d.version desc limit 1),
    'terms',(select jsonb_build_object('id',d.id,'version',d.version,'title',d.title,'published_at',d.published_at)
      from private.legal_documents d where d.doc_type='terms' and d.status='published' order by d.version desc limit 1),
    'refund',(select jsonb_build_object('id',d.id,'version',d.version,'title',d.title,'published_at',d.published_at)
      from private.legal_documents d where d.doc_type='refund' and d.status='published' order by d.version desc limit 1));
$$;

create or replace function private.legal_admin_overview() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform private.legal_admin_check();
  return jsonb_build_object('privacy',private.legal_admin_one('privacy'),'terms',private.legal_admin_one('terms'),'refund',private.legal_admin_one('refund'));
end;$$;

create or replace function private.legal_save_draft(kind text, new_title text, new_body text, expected_revision integer, reason text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare d private.legal_documents%rowtype; clean_reason text:=nullif(btrim(coalesce(reason,'')),''); t text:=btrim(coalesce(new_title,'')); b text:=btrim(coalesce(new_body,''));
begin
  perform private.legal_admin_check();
  if kind not in ('privacy','terms','refund') or expected_revision is null or expected_revision<0
    or char_length(coalesce(clean_reason,'')) > 500 or char_length(t) not between 3 and 180 or char_length(b) not between 20 and 60000 then
    raise exception 'Invalid legal text' using errcode='22023'; end if;
  select * into d from private.legal_documents x where x.doc_type=kind and x.status='draft' for update;
  if not found then
    if expected_revision<>0 then raise exception 'Stale legal draft' using errcode='40001'; end if;
    insert into private.legal_documents(doc_type,status,title,body,created_by,updated_by) values(kind,'draft',t,b,auth.uid(),auth.uid());
  else
    if d.revision<>expected_revision then raise exception 'Stale legal draft' using errcode='40001'; end if;
    if d.title=t and d.body=b then return private.legal_admin_one(kind); end if;
    update private.legal_documents x set title=t,body=b,revision=x.revision+1,updated_by=auth.uid(),updated_at=clock_timestamp() where x.id=d.id;
  end if;
  perform private.write_audit('legal.draft_saved',null,clean_reason,jsonb_build_object('doc_type',kind));
  return private.legal_admin_one(kind);
exception when unique_violation then
  raise exception 'Stale legal draft' using errcode='40001';
end;$$;

create or replace function private.legal_publish(kind text, expected_revision integer, reason text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare d private.legal_documents%rowtype; clean_reason text:=nullif(btrim(coalesce(reason,'')),''); latest private.legal_documents%rowtype; next_version integer;
begin
  perform private.legal_admin_check();
  if kind not in ('privacy','terms','refund') or expected_revision is null or char_length(coalesce(clean_reason,'')) > 500 then
    raise exception 'Invalid legal text' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(741923,3);
  select * into d from private.legal_documents x where x.doc_type=kind and x.status='draft' for update;
  if not found then raise exception 'No draft to publish' using errcode='22023'; end if;
  if d.revision<>expected_revision then raise exception 'Stale legal draft' using errcode='40001'; end if;
  if private.legal_has_placeholder(d.title) or private.legal_has_placeholder(d.body) then
    raise exception 'Placeholders remain' using errcode='22023'; end if;
  select * into latest from private.legal_documents x where x.doc_type=kind and x.status='published' order by x.version desc limit 1;
  if found and latest.title=d.title and latest.body=d.body then raise exception 'No changes to publish' using errcode='22023'; end if;
  next_version:=coalesce(latest.version,0)+1;
  update private.legal_documents x set status='published',version=next_version,published_by=auth.uid(),published_at=clock_timestamp(),
    updated_by=auth.uid(),updated_at=clock_timestamp() where x.id=d.id;
  perform private.write_audit('legal.published',null,clean_reason,jsonb_build_object('doc_type',kind,'version',next_version));
  return private.legal_admin_one(kind);
end;$$;

-- 2. Business identifiers. Digits are stored as 0-9; the licence number format is set by its issuer, so it is free text.
alter table private.organization_settings
  add column commercial_register text not null default '' check(commercial_register ~ '^[0-9]{0,20}$'),
  add column tax_number text not null default '' check(tax_number ~ '^[0-9]{0,20}$'),
  add column training_license text not null default '' check(char_length(training_license)<=60);

create or replace function private.organization_public() returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('name',name,'tagline',tagline,'support_email',support_email,'phone',phone,'address',address,'working_hours',working_hours,
    'commercial_register',commercial_register,'tax_number',tax_number,'training_license',training_license,'version',version)
  from private.organization_settings where singleton;
$$;

-- A separate save so the existing contact form and its function stay as they are.
create function private.organization_business_save(new_commercial_register text,new_tax_number text,new_training_license text,expected_version integer) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare old private.organization_settings%rowtype; changed text[]:='{}';
  cr text:=btrim(coalesce(new_commercial_register,'')); vat text:=btrim(coalesce(new_tax_number,'')); licence text:=btrim(coalesce(new_training_license,''));
begin
  if not private.subject_active() or not private.has_permission('settings.manage') then
    raise exception 'Administrator access required' using errcode='42501'; end if;
  if expected_version is null or cr !~ '^[0-9]{0,20}$' or vat !~ '^[0-9]{0,20}$' or char_length(licence)>60 then
    raise exception 'Invalid settings' using errcode='22023'; end if;
  select * into old from private.organization_settings where singleton for update;
  if old.version<>expected_version then raise exception 'Stale settings' using errcode='40001'; end if;
  if cr<>old.commercial_register then changed:=array_append(changed,'commercial_register'); end if;
  if vat<>old.tax_number then changed:=array_append(changed,'tax_number'); end if;
  if licence<>old.training_license then changed:=array_append(changed,'training_license'); end if;
  if cardinality(changed)=0 then return private.organization_public(); end if;
  update private.organization_settings set commercial_register=cr,tax_number=vat,training_license=licence,
    version=version+1,updated_by=auth.uid(),updated_at=clock_timestamp() where singleton;
  perform private.write_audit('organization.settings_saved',null,null,jsonb_build_object('fields',to_jsonb(changed)));
  return private.organization_public();
end;$$;
create function public.organization_business_save(new_commercial_register text,new_tax_number text,new_training_license text,expected_version integer) returns jsonb
  language sql volatile set search_path='' as $$select private.organization_business_save(new_commercial_register,new_tax_number,new_training_license,expected_version);$$;

-- 3. Account closure requests. One row per account, removed with the account (on delete cascade), so asking to leave never
-- turns a clean account into one that can only be archived. No audit row is written for the request itself for the same reason.
create table private.account_closure_requests (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  note text not null default '' check(char_length(note)<=500),
  requested_at timestamptz not null default clock_timestamp()
);
alter table private.account_closure_requests enable row level security; alter table private.account_closure_requests force row level security;
revoke all on private.account_closure_requests from public,anon,authenticated,service_role;

create function private.account_closure_status() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501'; end if;
  return (select jsonb_build_object('requested_at',r.requested_at) from private.account_closure_requests r where r.user_id=auth.uid());
end;$$;

create function private.account_closure_request(request_note text) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare clean text:=btrim(coalesce(request_note,''));
begin
  -- Staff and trainer accounts are managed by administrators.
  if not private.subject_active() or exists(select 1 from private.staff_role_grants g where g.user_id=auth.uid() and g.revoked_at is null) then
    raise exception 'Learner session required' using errcode='42501'; end if;
  if char_length(clean)>500 then raise exception 'Note too long' using errcode='22023'; end if;
  insert into private.account_closure_requests(user_id,note) values(auth.uid(),clean) on conflict(user_id) do nothing;
  return private.account_closure_status();
end;$$;

create function private.account_closure_withdraw() returns void language plpgsql volatile security definer set search_path='' as $$
begin
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501'; end if;
  delete from private.account_closure_requests r where r.user_id=auth.uid();
end;$$;

create function private.account_closure_list() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_permission('users.manage') then raise exception 'Administrative access denied' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('user_id',x.user_id,'full_name',x.full_name,'email',x.email,'requested_at',x.requested_at,'note',x.note) order by x.requested_at)
    from (select r.user_id,p.full_name,u.email,r.requested_at,r.note from private.account_closure_requests r
      join public.profiles p on p.id=r.user_id join auth.users u on u.id=r.user_id join private.access_subjects s on s.user_id=r.user_id
      where s.status<>'archived' order by r.requested_at limit 100) x),'[]'::jsonb);
end;$$;

create function public.account_closure_status() returns jsonb language sql stable set search_path='' as $$select private.account_closure_status();$$;
create function public.account_closure_request(request_note text) returns jsonb language sql volatile set search_path='' as $$select private.account_closure_request(request_note);$$;
create function public.account_closure_withdraw() returns void language sql volatile set search_path='' as $$select private.account_closure_withdraw();$$;
create function public.account_closure_list() returns jsonb language sql stable set search_path='' as $$select private.account_closure_list();$$;

revoke all on function private.organization_business_save(text,text,text,integer),public.organization_business_save(text,text,text,integer),
  private.account_closure_status(),private.account_closure_request(text),private.account_closure_withdraw(),private.account_closure_list(),
  public.account_closure_status(),public.account_closure_request(text),public.account_closure_withdraw(),public.account_closure_list()
  from public,anon,authenticated,service_role;
grant execute on function private.organization_business_save(text,text,text,integer),public.organization_business_save(text,text,text,integer),
  private.account_closure_status(),private.account_closure_request(text),private.account_closure_withdraw(),private.account_closure_list(),
  public.account_closure_status(),public.account_closure_request(text),public.account_closure_withdraw(),public.account_closure_list()
  to authenticated;
commit;

-- Package 16: one meeting link per online offering, a publish rule for it, and one call that creates an offering together with its link and trainer.
-- Review only: this file is not applied anywhere until the owner approves it.
-- Design:
--   * private.offering_meeting_links keeps ONE link per offering in its own table (like the per-session links, never in the offering row that
--     learners can read). It is removed with its offering by a foreign key cascade, so no delete function needs to change.
--   * A session without its own link uses the offering's link; a session link, when present, wins. Learners still see a link only from
--     30 minutes before a session until it ends. Staff who can edit the offering always see it.
--   * Publishing an online offering needs a link: the offering's own, or one on every active session. Existing published offerings are untouched.
--   * private.training_create_offering saves a new offering, its link and (optionally) its trainer in ONE transaction, using the existing
--     functions, so each of their checks and audit entries still applies and any failure changes nothing.
begin;

create table private.offering_meeting_links (
  offering_id uuid primary key references public.offerings(id) on delete cascade,
  url text not null check(private.meeting_url_allowed(url)),
  updated_by uuid not null references public.profiles(id),
  updated_at timestamptz not null default clock_timestamp()
);
create index offering_meeting_links_updated_by_idx on private.offering_meeting_links(updated_by);
alter table private.offering_meeting_links enable row level security; alter table private.offering_meeting_links force row level security;
revoke all on private.offering_meeting_links from public,anon,authenticated,service_role;

-- Empty link removes it. Only an online offering can have a link. Needs the permission to manage training.
create function private.offering_meeting_save(target_offering uuid,link text) returns void
language plpgsql volatile security definer set search_path='' as $$
declare o public.offerings%rowtype; clean text:=btrim(coalesce(link,''));
begin
  perform private.lock_training_mutation('training.manage');
  select * into o from public.offerings where id=target_offering;
  if o.id is null or o.status='archived' then raise exception 'Editable offering required' using errcode='22023'; end if;
  if clean='' then
    if exists(select 1 from private.offering_meeting_links where offering_id=o.id) then
      delete from private.offering_meeting_links where offering_id=o.id;
      perform private.write_audit('training.offering.meeting_link_removed',null,'إزالة رابط اجتماع الدفعة',jsonb_build_object('offering_id',o.id));
    end if;
    return;
  end if;
  if o.delivery_mode<>'online' then raise exception 'Only an online offering has a meeting link' using errcode='23514'; end if;
  if not private.meeting_url_allowed(clean) then raise exception 'Meeting link not allowed' using errcode='22023'; end if;
  insert into private.offering_meeting_links(offering_id,url,updated_by) values(o.id,clean,auth.uid())
    on conflict(offering_id) do update set url=excluded.url,updated_by=excluded.updated_by,updated_at=clock_timestamp();
  perform private.write_audit('training.offering.meeting_link_saved',null,'حفظ رابط اجتماع الدفعة',jsonb_build_object('offering_id',o.id));
end;$$;

-- The link for the edit form: training managers only.
create function private.offering_meeting_get(target_offering uuid) returns text
language plpgsql stable security definer set search_path='' as $$
begin
  perform private.lock_training_mutation('training.manage');
  return (select l.url from private.offering_meeting_links l where l.offering_id=target_offering);
end;$$;

-- Sessions fall back to the offering's link (previous definition: 20261128100000_session_meeting_links.sql).
create or replace function private.session_meeting_links(target_offering uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare editor boolean;enrolled boolean;fallback text;
begin
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501'; end if;
  editor:=private.learning_editor(target_offering);
  enrolled:=exists(select 1 from public.enrollments where offering_id=target_offering and learner_id=auth.uid() and status in ('active','completed'));
  if not editor and not enrolled then raise exception 'Learning access denied' using errcode='42501'; end if;
  select l.url into fallback from private.offering_meeting_links l where l.offering_id=target_offering;
  return coalesce((select jsonb_agg(jsonb_build_object('session_id',s.id,'has_link',coalesce(l.url,fallback) is not null,
      'opens_at',s.starts_at-interval '30 minutes',
      'url',case when coalesce(l.url,fallback) is null then null
                 when editor or (statement_timestamp()>=s.starts_at-interval '30 minutes' and statement_timestamp()<s.ends_at) then coalesce(l.url,fallback) end) order by s.starts_at,s.id)
    from private.training_sessions s left join private.session_meeting_links l on l.session_id=s.id
    where s.offering_id=target_offering and s.active),'[]');
end;$$;

-- Publishing an online offering needs a meeting link (previous definition: 20261129120000_roles_permissions.sql).
create or replace function private.training_publish_offering(offering_id uuid,expected_version integer,expected_course_version integer) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare offered public.offerings%rowtype; course public.courses%rowtype;
begin
  perform private.lock_training_mutation('training.manage');
  select * into offered from public.offerings o where o.id=offering_id;
  if offered.id is null then
    raise exception 'Training record unavailable' using errcode='22023';
  end if;
  select * into course from public.courses c where c.id=offered.course_id;
  if expected_version is distinct from offered.version or expected_course_version is distinct from course.version then
    raise exception 'Training record changed; reload' using errcode='40001';
  end if;
  if course.status='archived' then
    raise exception 'Archived course cannot be published through an offering' using errcode='23514';
  end if;
  if offered.delivery_mode='online'
    and not exists(select 1 from private.offering_meeting_links l where l.offering_id=offered.id)
    and not (exists(select 1 from private.training_sessions s where s.offering_id=offered.id and s.active)
      and not exists(select 1 from private.training_sessions s where s.offering_id=offered.id and s.active
        and not exists(select 1 from private.session_meeting_links l where l.session_id=s.id))) then
    raise exception 'Online offering requires a meeting link' using errcode='23514';
  end if;
  if course.status='draft' then
    perform private.training_transition('course',course.id,course.version,'published',
      'سجل تلقائي: نشر الدورة مع الدفعة التدريبية');
  end if;
  return private.training_transition('offering',offered.id,offered.version,'published',
    'سجل تلقائي: نشر الدفعة التدريبية');
end;
$$;

-- One transaction: the new offering, its meeting link (online only) and its trainer (optional, needs trainers.assign).
create function private.training_create_offering(payload jsonb,link text,target_trainer uuid,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; saved jsonb; new_id uuid; new_version integer;
begin
  perform private.lock_training_mutation('training.manage');
  clean_reason:=private.require_reason(reason);
  saved:=private.training_save('offering',payload,0,clean_reason);
  new_id:=(saved->>'id')::uuid; new_version:=(saved->>'version')::integer;
  if new_id is null or new_version is null then raise exception 'Offering was not created' using errcode='22023'; end if;
  if nullif(btrim(coalesce(link,'')),'') is not null then perform private.offering_meeting_save(new_id,link); end if;
  if target_trainer is not null then
    saved:=private.training_assign_trainer(new_id,target_trainer,true,new_version,clean_reason);
  end if;
  return saved;
end;$$;

create function public.offering_meeting_save(target_offering uuid,link text) returns void
language sql volatile security invoker set search_path='' as $$select private.offering_meeting_save(target_offering,link);$$;
create function public.offering_meeting_get(target_offering uuid) returns text
language sql stable security invoker set search_path='' as $$select private.offering_meeting_get(target_offering);$$;
create function public.training_create_offering(payload jsonb,link text default null,target_trainer uuid default null,reason text default null) returns jsonb
language sql volatile security invoker set search_path='' as $$
  select private.training_create_offering(payload,link,target_trainer,coalesce(nullif(btrim(reason),''),'سجل تلقائي: إنشاء دفعة تدريبية'));
$$;

revoke all on function private.offering_meeting_save(uuid,text),public.offering_meeting_save(uuid,text),
  private.offering_meeting_get(uuid),public.offering_meeting_get(uuid),
  private.training_create_offering(jsonb,text,uuid,text),public.training_create_offering(jsonb,text,uuid,text) from public,anon,authenticated,service_role;
grant execute on function private.offering_meeting_save(uuid,text),public.offering_meeting_save(uuid,text),
  private.offering_meeting_get(uuid),public.offering_meeting_get(uuid),
  private.training_create_offering(jsonb,text,uuid,text),public.training_create_offering(jsonb,text,uuid,text) to authenticated;

commit;

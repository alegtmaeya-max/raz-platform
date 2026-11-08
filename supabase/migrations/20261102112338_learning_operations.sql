-- Private learning notes/links and auditable attendance. No Storage/provider credentials.
begin;
create table private.learning_materials (
  id uuid primary key default gen_random_uuid(), offering_id uuid not null references public.offerings(id),
  title text not null check(char_length(btrim(title)) between 2 and 180),
  body text not null default '' check(char_length(body)<=20000),
  url text not null default '' check(char_length(url)<=2000 and (url='' or url ~ '^https://[^[:space:]<>]+$')),
  published boolean not null default false, available_from timestamptz not null default now(), available_until timestamptz,
  version integer not null default 1 check(version>0),
  check(isfinite(available_from) and (available_until is null or (isfinite(available_until) and available_until>available_from))),
  check(not published or char_length(btrim(body))>0 or char_length(url)>0)
);
create index learning_materials_offering_idx on private.learning_materials(offering_id);
create table private.learning_material_revisions (
  material_id uuid not null references private.learning_materials(id),version integer not null,
  snapshot jsonb not null,actor_id uuid not null references public.profiles(id),created_at timestamptz not null default clock_timestamp(),
  primary key(material_id,version)
);
create table private.learning_attendance (
  enrollment_id uuid not null references public.enrollments(id),session_id uuid not null references private.training_sessions(id),
  intervals jsonb not null,attended_seconds bigint not null check(attended_seconds>=0),scheduled_seconds bigint not null check(scheduled_seconds>0),
  session_version integer not null,version integer not null default 1 check(version>0),
  updated_at timestamptz not null default clock_timestamp(),primary key(enrollment_id,session_id),check(attended_seconds<=scheduled_seconds)
);
create index learning_attendance_session_idx on private.learning_attendance(session_id);
create table private.learning_attendance_revisions (
  enrollment_id uuid not null,session_id uuid not null,version integer not null,snapshot jsonb not null,
  reason text not null,actor_id uuid not null references public.profiles(id),created_at timestamptz not null default clock_timestamp(),
  primary key(enrollment_id,session_id,version),foreign key(enrollment_id,session_id) references private.learning_attendance(enrollment_id,session_id)
);
alter table private.learning_materials enable row level security; alter table private.learning_materials force row level security;
alter table private.learning_material_revisions enable row level security; alter table private.learning_material_revisions force row level security;
alter table private.learning_attendance enable row level security; alter table private.learning_attendance force row level security;
alter table private.learning_attendance_revisions enable row level security; alter table private.learning_attendance_revisions force row level security;
revoke all on private.learning_materials,private.learning_material_revisions,private.learning_attendance,private.learning_attendance_revisions from public,anon,authenticated,service_role;
create trigger learning_material_history_immutable before update or delete or truncate on private.learning_material_revisions for each statement execute function private.reject_audit_mutation();
create trigger learning_attendance_history_immutable before update or delete or truncate on private.learning_attendance_revisions for each statement execute function private.reject_audit_mutation();

create function private.learning_editor(target_offering uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select private.has_staff_role('training_admin') or private.is_assigned_trainer(target_offering);
$$;
create function private.learning_lock(target_offering uuid) returns void
language plpgsql volatile security definer set search_path='' as $$
begin
  if current_setting('transaction_isolation')<>'read committed' then raise exception 'Read committed required' using errcode='25000'; end if;
  if not private.learning_editor(target_offering) then raise exception 'Learning editor denied' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(741923,1);
  if not private.learning_editor(target_offering) then raise exception 'Learning editor denied' using errcode='42501'; end if;
  if not exists(select 1 from public.offerings where id=target_offering and status<>'archived') then raise exception 'Offering unavailable' using errcode='22023'; end if;
end;
$$;
create function private.learning_material_save(target_offering uuid,material_id uuid,title text,body text,url text,published boolean,available_from timestamptz,available_until timestamptz,expected_version integer) returns uuid
language plpgsql volatile security definer set search_path='' as $$
declare row private.learning_materials%rowtype;
begin
  perform private.learning_lock(target_offering);
  if title is null or body is null or url is null or published is null or available_from is null then raise exception 'Incomplete material' using errcode='22023'; end if;
  if material_id is null then
    if expected_version is distinct from 0 then raise exception 'Stale material' using errcode='40001'; end if;
    if (select count(*) from private.learning_materials where offering_id=target_offering)>=100 then raise exception 'Material limit reached' using errcode='23514'; end if;
    insert into private.learning_materials(offering_id,title,body,url,published,available_from,available_until)
      values(target_offering,btrim(title),body,btrim(url),published,available_from,available_until) returning * into row;
  else
    select * into row from private.learning_materials m where m.id=material_id and m.offering_id=target_offering for update;
    if not found then raise exception 'Material unavailable' using errcode='22023'; end if;
    if row.version is distinct from expected_version then raise exception 'Stale material' using errcode='40001'; end if;
    update private.learning_materials m set title=btrim(learning_material_save.title),body=learning_material_save.body,url=btrim(learning_material_save.url),
      published=learning_material_save.published,available_from=learning_material_save.available_from,available_until=learning_material_save.available_until,version=m.version+1
      where m.id=material_id returning * into row;
  end if;
  insert into private.learning_material_revisions(material_id,version,snapshot,actor_id) values(row.id,row.version,to_jsonb(row),auth.uid());
  perform private.write_audit('learning.material_saved',null,'حفظ نسخة المادة التعليمية',jsonb_build_object('material_id',row.id,'version',row.version,'published',row.published));
  return row.id;
end;
$$;

create function private.learning_attendance_save(target_enrollment uuid,target_session uuid,periods jsonb,expected_version integer,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare e public.enrollments%rowtype;s private.training_sessions%rowtype;old private.learning_attendance%rowtype;
  item jsonb;a bigint;b bigint;lo bigint;hi bigint;last_start bigint;last_end bigint;total bigint:=0;merged jsonb:='[]';result private.learning_attendance%rowtype;clean_reason text;
begin
  select * into s from private.training_sessions where id=target_session;
  perform private.learning_lock(s.offering_id);
  select * into s from private.training_sessions where id=target_session;
  select * into e from public.enrollments where id=target_enrollment and offering_id=s.offering_id and status in ('active','completed');
  if not found or not s.active then raise exception 'Session or enrollment unavailable' using errcode='22023'; end if;
  clean_reason:=private.require_reason(reason);
  lo:=ceil(extract(epoch from s.starts_at));hi:=floor(extract(epoch from s.ends_at));
  if hi<=lo or lo>extract(epoch from clock_timestamp()) then raise exception 'Session has not started' using errcode='23514'; end if;
  if periods is null or jsonb_typeof(periods)<>'array' or jsonb_array_length(periods)>1000 then raise exception 'Invalid attendance periods' using errcode='22023'; end if;
  for item in select value from jsonb_array_elements(periods) loop
    if jsonb_typeof(item)<>'object' or jsonb_typeof(item->'start') is distinct from 'number' or jsonb_typeof(item->'end') is distinct from 'number'
      or (item->>'start') !~ '^[0-9]{1,16}$' or (item->>'end') !~ '^[0-9]{1,16}$' then raise exception 'Invalid attendance interval' using errcode='22023'; end if;
    a:=(item->>'start')::bigint;b:=(item->>'end')::bigint;
    if b<=a or a>9007199254740991 or b>9007199254740991 or b>floor(extract(epoch from clock_timestamp())) then raise exception 'Invalid or future attendance interval' using errcode='22023'; end if;
  end loop;
  for item in select value from jsonb_array_elements(periods) order by (value->>'start')::bigint,(value->>'end')::bigint loop
    a:=greatest((item->>'start')::bigint,lo);b:=least((item->>'end')::bigint,hi);
    if a>=b then continue; end if;
    if last_end is null then last_start:=a;last_end:=b;
    elsif a<=last_end then last_end:=greatest(last_end,b);
    else total:=total+last_end-last_start;merged:=merged||jsonb_build_array(jsonb_build_object('start',last_start,'end',last_end));last_start:=a;last_end:=b;end if;
  end loop;
  if last_end is not null then total:=total+last_end-last_start;merged:=merged||jsonb_build_array(jsonb_build_object('start',last_start,'end',last_end));end if;
  select * into old from private.learning_attendance where enrollment_id=e.id and session_id=s.id for update;
  if coalesce(old.version,0) is distinct from expected_version then raise exception 'Attendance changed' using errcode='40001'; end if;
  insert into private.learning_attendance as x(enrollment_id,session_id,intervals,attended_seconds,scheduled_seconds,session_version)
    values(e.id,s.id,merged,total,hi-lo,s.version)
    on conflict(enrollment_id,session_id) do update set intervals=excluded.intervals,attended_seconds=excluded.attended_seconds,
      scheduled_seconds=excluded.scheduled_seconds,session_version=excluded.session_version,version=x.version+1,updated_at=clock_timestamp()
    returning * into result;
  insert into private.learning_attendance_revisions(enrollment_id,session_id,version,snapshot,reason,actor_id)
    values(e.id,s.id,result.version,to_jsonb(result),clean_reason,auth.uid());
  perform private.write_audit('learning.attendance_saved',e.learner_id,clean_reason,jsonb_build_object('enrollment_id',e.id,'session_id',s.id,'version',result.version));
  return to_jsonb(result);
end;
$$;

create function private.learning_workspace(target_offering uuid,learner_only boolean) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare editor boolean;own_id uuid;
begin
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501'; end if;
  if learner_only is null then raise exception 'Viewer mode required' using errcode='22023'; end if;
  editor:=not learner_only and private.learning_editor(target_offering);
  select id into own_id from public.enrollments where offering_id=target_offering and learner_id=auth.uid() and status in ('active','completed');
  if not editor and own_id is null then raise exception 'Learning access denied' using errcode='42501'; end if;
  return jsonb_build_object('can_edit',editor,
    'materials',coalesce((select jsonb_agg(to_jsonb(m) order by m.title,m.id) from private.learning_materials m where m.offering_id=target_offering
      and (editor or (m.published and m.available_from<=statement_timestamp() and (m.available_until is null or m.available_until>statement_timestamp())))),'[]'),
    'sessions',coalesce((select jsonb_agg(to_jsonb(s) order by s.starts_at,s.id) from private.training_sessions s where s.offering_id=target_offering and s.active),'[]'),
    'learners',case when editor then coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'full_name',p.full_name) order by e.id) from public.enrollments e join public.profiles p on p.id=e.learner_id where e.offering_id=target_offering and e.status in ('active','completed')),'[]') else '[]'::jsonb end,
    'attendance',coalesce((select jsonb_agg(to_jsonb(a)||jsonb_build_object('needs_review',a.session_version<>s.version,'meets_threshold',
      case when a.session_version=s.version then public.meets_attendance(a.attended_seconds,a.scheduled_seconds,(t.terms->>'attendance_threshold_bps')::integer) else false end) order by s.starts_at,e.id)
      from private.learning_attendance a join public.enrollments e on e.id=a.enrollment_id join private.training_sessions s on s.id=a.session_id
      join private.offering_terms_versions t on t.id=e.accepted_terms_version_id where e.offering_id=target_offering and (editor or e.id=own_id)),'[]'));
end;
$$;
create function public.learning_workspace(target_offering uuid,learner_only boolean default false) returns jsonb language sql stable set search_path='' as $$ select private.learning_workspace(target_offering,learner_only); $$;
create function public.learning_material_save(target_offering uuid,material_id uuid,title text,body text,url text,published boolean,available_from timestamptz,available_until timestamptz,expected_version integer) returns uuid language sql volatile set search_path='' as $$ select private.learning_material_save(target_offering,material_id,title,body,url,published,available_from,available_until,expected_version); $$;
create function public.learning_attendance_save(target_enrollment uuid,target_session uuid,periods jsonb,expected_version integer,reason text) returns jsonb language sql volatile set search_path='' as $$ select private.learning_attendance_save(target_enrollment,target_session,periods,expected_version,reason); $$;
revoke all on function private.learning_editor(uuid),private.learning_lock(uuid) from public,anon,authenticated,service_role;
revoke all on function private.learning_workspace(uuid,boolean),private.learning_material_save(uuid,uuid,text,text,text,boolean,timestamptz,timestamptz,integer),private.learning_attendance_save(uuid,uuid,jsonb,integer,text),
  public.learning_workspace(uuid,boolean),public.learning_material_save(uuid,uuid,text,text,text,boolean,timestamptz,timestamptz,integer),public.learning_attendance_save(uuid,uuid,jsonb,integer,text) from public,anon,authenticated,service_role;
grant execute on function private.learning_workspace(uuid,boolean),private.learning_material_save(uuid,uuid,text,text,text,boolean,timestamptz,timestamptz,integer),private.learning_attendance_save(uuid,uuid,jsonb,integer,text),
  public.learning_workspace(uuid,boolean),public.learning_material_save(uuid,uuid,text,text,text,boolean,timestamptz,timestamptz,integer),public.learning_attendance_save(uuid,uuid,jsonb,integer,text) to authenticated;
commit;

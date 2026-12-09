-- Package 10b: the trainer's workspace.
--   * Proof of delivery (private.session_deliveries): an assigned trainer starts a session from 15 minutes before it begins until it ends, and ends it.
--     Times are the SERVER clock. Ending before the scheduled end needs an explicit confirmation (ended_early) with an optional short note.
--     A record is never deleted; after it is ended only an administrator (learning.manage) corrects it, with a reason, and every version is kept.
--   * Early end and certificates: for a session ended early the attendance is measured from its scheduled start to the actual end (attended seconds
--     are capped to that length), so a trainer's early end never costs a trainee the certificate. Issued certificates are snapshots and do not change.
--   * certificate_eligibility and activity_results count quiz attempts that ended by time ('expired') together with submitted ones.
--   * training_save_offering_shifted refuses to move sessions into the past (and refuses to move a session that was already started).
--   * The trainer's roster of his own offerings (name, e-mail, phone, enrolment, attendance so far, work done): trainer_roster; each CSV is audited.
--   * «Needs your attention» (admin) lists sessions whose time passed without a start.
-- Forward-only. Replaced functions keep their previous behaviour apart from the changes above.
begin;

create table private.session_deliveries (
  session_id uuid primary key references private.training_sessions(id) on delete restrict,
  trainer_user_id uuid not null references private.access_subjects(user_id) on delete restrict,
  started_at timestamptz not null,
  ended_at timestamptz,
  ended_early boolean not null default false,
  end_note text check(end_note is null or char_length(end_note)<=300),
  ended_by uuid references private.access_subjects(user_id) on delete restrict,
  version integer not null default 1 check(version>0),
  check(ended_at is null or ended_at>=started_at),
  check(not ended_early or ended_at is not null)
);
create index session_deliveries_trainer_user_id_idx on private.session_deliveries(trainer_user_id);
create index session_deliveries_ended_by_idx on private.session_deliveries(ended_by);
create table private.session_delivery_revisions (
  session_id uuid not null references private.training_sessions(id) on delete restrict,
  version integer not null check(version>0),
  snapshot jsonb not null,reason text not null check(char_length(btrim(reason)) between 3 and 500),
  actor_id uuid not null references auth.users(id) on delete restrict,created_at timestamptz not null default clock_timestamp(),
  primary key(session_id,version)
);
create index session_delivery_revisions_actor_id_idx on private.session_delivery_revisions(actor_id);
alter table private.session_deliveries enable row level security; alter table private.session_deliveries force row level security;
alter table private.session_delivery_revisions enable row level security; alter table private.session_delivery_revisions force row level security;
revoke all on private.session_deliveries,private.session_delivery_revisions from public,anon,authenticated,service_role;
create trigger session_delivery_revisions_immutable before update or delete or truncate on private.session_delivery_revisions
  for each statement execute function private.reject_audit_mutation();

-- No delete, ever. An ended record changes only through the administrator's correction (a transaction-local switch that only that function sets).
create function private.protect_session_delivery() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op<>'UPDATE' then raise exception 'Delivery records are permanent' using errcode='42501'; end if;
  if current_setting('raz.delivery_correction',true)='on' then return new; end if;
  if old.ended_at is not null then raise exception 'Ended delivery is corrected by an administrator only' using errcode='42501'; end if;
  if new.session_id<>old.session_id or new.trainer_user_id<>old.trainer_user_id or new.started_at<>old.started_at then
    raise exception 'Delivery start is permanent' using errcode='42501'; end if;
  return new;
end;$$;
create trigger session_deliveries_protect before update or delete on private.session_deliveries for each row execute function private.protect_session_delivery();
create trigger session_deliveries_no_truncate before truncate on private.session_deliveries for each statement execute function private.reject_audit_mutation();

-- A session that has a delivery record keeps its times (the proof stays true); an administrator corrects the record, not the schedule behind it.
create function private.protect_delivered_session() returns trigger language plpgsql set search_path='' as $$
begin
  if exists(select 1 from private.session_deliveries d where d.session_id=old.id)
    and (new.starts_at,new.ends_at,new.active) is distinct from (old.starts_at,old.ends_at,old.active) then
    raise exception 'Delivered session cannot change' using errcode='23514'; end if;
  return new;
end;$$;
create trigger training_sessions_delivered_guard before update on private.training_sessions for each row execute function private.protect_delivered_session();

-- The end that counts for attendance: the actual end of a session ended early (after its scheduled start), otherwise the scheduled end.
create function private.session_effective_end(starts timestamptz,ends timestamptz,ended timestamptz,early boolean) returns timestamptz
language sql immutable set search_path='' as $$
  select case when coalesce(early,false) and ended is not null and ended>starts and ended<ends then ended else ends end;
$$;

-- Strictly the trainer assigned to the offering (an administrator, even a system administrator, is not "the trainer" of a session).
create function private.is_offering_trainer_strict(target_offering uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select private.staff_verified() and private.has_permission('trainer.portal') and exists(
    select 1 from private.offering_trainers t where t.trainer_id=auth.uid() and t.offering_id=target_offering and t.revoked_at is null);
$$;

create function private.delivery_snapshot(target_session uuid,reason text) returns void
language plpgsql volatile security definer set search_path='' as $$
declare d private.session_deliveries%rowtype;
begin
  select * into d from private.session_deliveries where session_id=target_session;
  insert into private.session_delivery_revisions(session_id,version,snapshot,reason,actor_id) values(d.session_id,d.version,to_jsonb(d),reason,auth.uid());
end;$$;

create function private.session_start(target_session uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare s private.training_sessions%rowtype;o public.offerings%rowtype;d private.session_deliveries%rowtype;stamp timestamptz:=clock_timestamp();
begin
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501'; end if;
  select * into s from private.training_sessions where id=target_session;
  if not found then raise exception 'Session unavailable' using errcode='22023'; end if;
  if not private.is_offering_trainer_strict(s.offering_id) then raise exception 'Assigned trainer required' using errcode='42501'; end if;
  select * into o from public.offerings where id=s.offering_id;
  if not s.active or o.status not in ('published','closed') then raise exception 'Session unavailable' using errcode='22023'; end if;
  if stamp<s.starts_at-interval '15 minutes' then raise exception 'Session cannot start yet' using errcode='23514'; end if;
  if stamp>=s.ends_at then raise exception 'Session time has passed' using errcode='23514'; end if;
  insert into private.session_deliveries as x(session_id,trainer_user_id,started_at) values(s.id,auth.uid(),stamp) on conflict(session_id) do nothing returning * into d;
  if d.session_id is null then raise exception 'Session already started' using errcode='23514'; end if;
  perform private.delivery_snapshot(s.id,'بدء الجلسة');
  perform private.write_audit('session.delivery_started',null,'بدء الجلسة',jsonb_build_object('session_id',s.id,'offering_id',s.offering_id,'started_at',stamp));
  return to_jsonb(d);
end;$$;

create function private.session_end(target_session uuid,confirm_early boolean,note text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare s private.training_sessions%rowtype;d private.session_deliveries%rowtype;stamp timestamptz:=clock_timestamp();early boolean;clean_note text;
begin
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501'; end if;
  select * into s from private.training_sessions where id=target_session;
  if not found then raise exception 'Session unavailable' using errcode='22023'; end if;
  if not private.is_offering_trainer_strict(s.offering_id) then raise exception 'Assigned trainer required' using errcode='42501'; end if;
  select * into d from private.session_deliveries where session_id=s.id for update;
  if not found then raise exception 'Session was not started' using errcode='23514'; end if;
  if d.ended_at is not null then raise exception 'Session already ended' using errcode='23514'; end if;
  early:=stamp<s.ends_at;
  if early and confirm_early is not true then raise exception 'Early end needs confirmation' using errcode='22023'; end if;
  clean_note:=nullif(btrim(coalesce(note,'')),'');
  if clean_note is not null and char_length(clean_note)>300 then raise exception 'Invalid note' using errcode='22023'; end if;
  update private.session_deliveries x set ended_at=stamp,ended_early=early,end_note=case when early then clean_note else null end,ended_by=auth.uid(),version=x.version+1
    where x.session_id=s.id returning * into d;
  perform private.delivery_snapshot(s.id,case when early then 'إنهاء الجلسة قبل موعدها' else 'إنهاء الجلسة' end);
  perform private.write_audit('session.delivery_ended',null,case when early then 'إنهاء الجلسة قبل موعدها' else 'إنهاء الجلسة' end,
    jsonb_build_object('session_id',s.id,'offering_id',s.offering_id,'ended_at',stamp,'ended_early',early));
  return to_jsonb(d);
end;$$;

-- Administrators correct a record (or record a delivery the trainer forgot to start), with a reason; every version stays.
create function private.session_delivery_correct(target_session uuid,new_started timestamptz,new_ended timestamptz,trainer uuid,note text,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text;s private.training_sessions%rowtype;d private.session_deliveries%rowtype;early boolean;clean_note text;stamp timestamptz:=clock_timestamp();
begin
  if not private.has_permission('learning.manage') then raise exception 'Learning administration denied' using errcode='42501'; end if;
  clean_reason:=private.require_reason(reason);
  select * into s from private.training_sessions where id=target_session;
  if not found or not exists(select 1 from public.offerings o where o.id=s.offering_id and o.status<>'archived') then raise exception 'Session unavailable' using errcode='22023'; end if;
  if new_started is null or not isfinite(new_started) or new_started>stamp+interval '1 minute' or (new_ended is not null and (not isfinite(new_ended) or new_ended<new_started or new_ended>stamp+interval '1 minute')) then
    raise exception 'Invalid delivery times' using errcode='22023'; end if;
  clean_note:=nullif(btrim(coalesce(note,'')),'');
  if clean_note is not null and char_length(clean_note)>300 then raise exception 'Invalid note' using errcode='22023'; end if;
  early:=new_ended is not null and new_ended<s.ends_at;
  perform set_config('raz.delivery_correction','on',true);
  select * into d from private.session_deliveries where session_id=s.id for update;
  if found then
    update private.session_deliveries x set started_at=new_started,ended_at=new_ended,ended_early=early,end_note=case when early then clean_note else null end,
      ended_by=case when new_ended is null then null else auth.uid() end,version=x.version+1 where x.session_id=s.id returning * into d;
  else
    if trainer is null or not exists(select 1 from private.offering_trainers t where t.offering_id=s.offering_id and t.trainer_id=trainer and t.revoked_at is null) then
      raise exception 'Assigned trainer required' using errcode='22023'; end if;
    insert into private.session_deliveries(session_id,trainer_user_id,started_at,ended_at,ended_early,end_note,ended_by)
      values(s.id,trainer,new_started,new_ended,early,case when early then clean_note else null end,case when new_ended is null then null else auth.uid() end) returning * into d;
  end if;
  perform set_config('raz.delivery_correction','off',true);
  perform private.delivery_snapshot(s.id,clean_reason);
  perform private.write_audit('session.delivery_corrected',null,clean_reason,jsonb_build_object('session_id',s.id,'offering_id',s.offering_id,'version',d.version,
    'started_at',d.started_at,'ended_at',d.ended_at,'ended_early',d.ended_early));
  return to_jsonb(d);
end;$$;

-- The sessions of an offering with their delivery state and what the viewer may do. Trainers of the offering and administrators read it.
create function private.offering_deliveries(target_offering uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare strict_trainer boolean;stamp timestamptz:=clock_timestamp();open_state boolean;
begin
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501'; end if;
  if not private.learning_editor(target_offering) then raise exception 'Deliveries access denied' using errcode='42501'; end if;
  strict_trainer:=private.is_offering_trainer_strict(target_offering);
  select o.status in ('published','closed') into open_state from public.offerings o where o.id=target_offering;
  return jsonb_build_object('now',stamp,'can_correct',private.has_permission('learning.manage'),
    'trainers',coalesce((select jsonb_agg(jsonb_build_object('id',t.user_id,'name',t.display_name) order by t.display_name) from private.offering_trainers ot
      join private.training_trainers t on t.user_id=ot.trainer_id where ot.offering_id=target_offering and ot.revoked_at is null),'[]'),
    'sessions',coalesce((
    select jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'starts_at',s.starts_at,'ends_at',s.ends_at,'version',coalesce(d.version,0),
      'status',case when d.session_id is null then case when s.ends_at>stamp then 'not_started' else 'not_delivered' end
        when d.ended_at is null then 'running' when d.ended_early then 'ended_early' else 'ended' end,
      'started_at',d.started_at,'ended_at',d.ended_at,'ended_early',coalesce(d.ended_early,false),'end_note',d.end_note,
      'trainer_name',(select t.display_name from private.training_trainers t where t.user_id=d.trainer_user_id),
      'can_start',strict_trainer and coalesce(open_state,false) and d.session_id is null and stamp>=s.starts_at-interval '15 minutes' and stamp<s.ends_at,
      'can_end',strict_trainer and d.session_id is not null and d.ended_at is null) order by s.starts_at,s.id)
    from private.training_sessions s left join private.session_deliveries d on d.session_id=s.id where s.offering_id=target_offering and s.active),'[]'));
end;$$;

-- The trainer's roster. Only the trainer assigned to THIS offering reads it (the database decides, not the page).
create function private.trainer_roster(target_offering uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare stamp timestamptz:=clock_timestamp();
begin
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501'; end if;
  if not private.is_offering_trainer_strict(target_offering) then raise exception 'Trainer roster denied' using errcode='42501'; end if;
  return jsonb_build_object('offering_id',target_offering,'generated_at',stamp,
    'assignments_total',(select count(*)::integer from private.learning_assignments g where g.offering_id=target_offering),
    'assessments_total',(select count(*)::integer from private.learning_assessments a where a.offering_id=target_offering),
    'rows',coalesce((select jsonb_agg(jsonb_build_object('enrollment_id',e.id,'full_name',p.full_name,'email',u.email,'phone',p.phone,'status',e.status,
        'attendance_percent',att.percent,
        'assignments_done',(select count(*)::integer from private.learning_assignments g where g.offering_id=e.offering_id
          and private.learning_cell('assignment',g.id,e.id)->>'status' in ('awaiting','approved')),
        'assessments_done',(select count(*)::integer from private.learning_assessments a where a.offering_id=e.offering_id
          and private.learning_cell('assessment',a.id,e.id)->>'status' in ('passed','failed'))) order by p.full_name,e.id)
      from public.enrollments e join public.profiles p on p.id=e.learner_id join auth.users u on u.id=e.learner_id
      cross join lateral (select case when sum(q.seconds)>0 then round(100.0*sum(q.got)/sum(q.seconds),1) else null end as percent
        from (select greatest(0,floor(extract(epoch from private.session_effective_end(x.starts_at,x.ends_at,d.ended_at,d.ended_early)))-ceil(extract(epoch from x.starts_at))) as seconds,
            case when a.session_version=x.version then least(a.attended_seconds,
              greatest(0,floor(extract(epoch from private.session_effective_end(x.starts_at,x.ends_at,d.ended_at,d.ended_early)))-ceil(extract(epoch from x.starts_at)))) else 0 end as got
          from private.training_sessions x left join private.session_deliveries d on d.session_id=x.id
            left join private.learning_attendance a on a.session_id=x.id and a.enrollment_id=e.id
          where x.offering_id=e.offering_id and x.active and private.session_effective_end(x.starts_at,x.ends_at,d.ended_at,d.ended_early)<=stamp) q) att
      where e.offering_id=target_offering),'[]'));
end;$$;

create function private.roster_export_log(target_offering uuid,row_count integer) returns void
language plpgsql volatile security definer set search_path='' as $$
begin
  if row_count is null or row_count<0 then raise exception 'Invalid export' using errcode='22023'; end if;
  if not private.is_offering_trainer_strict(target_offering) then raise exception 'Trainer roster denied' using errcode='42501'; end if;
  perform private.write_audit('learning.roster_exported',null,'تنزيل كشف المتدربين CSV',jsonb_build_object('offering_id',target_offering,'rows',row_count));
end;$$;

-- Replaced functions (previous definitions: 20261201160000_certificate_rules.sql, 20261209120000_package_10a.sql, 20261208130000_profiles.sql,
-- 20261209151000_package_10a2_learning.sql). Only the changes listed in the header differ.

create or replace function private.certificate_eligibility(target_enrollment uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare e public.enrollments%rowtype;o public.offerings%rowtype;threshold integer;effective integer;rule jsonb;n integer;recorded integer;stale integer;
  scheduled bigint;attended bigint;meets boolean;ended boolean;assess_total integer;assess_passed integer;assign_total integer;assign_passed integer;
  need_assess boolean;need_assign boolean;
begin
  select * into e from public.enrollments where id=target_enrollment;
  if not found then return null; end if;
  select * into o from public.offerings where id=e.offering_id;
  select (t.terms->>'attendance_threshold_bps')::integer into threshold from private.offering_terms_versions t where t.id=e.accepted_terms_version_id;
  rule:=private.certificate_rule_for(e.offering_id);
  effective:=greatest(coalesce(threshold,0),(rule->>'min_attendance_bps')::integer);
  need_assess:=(rule->>'require_assessments')::boolean; need_assign:=(rule->>'require_assignments')::boolean;
  select count(*)::integer,count(a.session_id)::integer,count(*) filter(where a.session_id is not null and a.session_version<>x.version)::integer,
      coalesce(sum(greatest(0,floor(extract(epoch from private.session_effective_end(x.starts_at,x.ends_at,d.ended_at,d.ended_early)))-ceil(extract(epoch from x.starts_at))))::bigint,0),
      coalesce(sum(case when a.session_version=x.version then least(a.attended_seconds,
        greatest(0,floor(extract(epoch from private.session_effective_end(x.starts_at,x.ends_at,d.ended_at,d.ended_early)))-ceil(extract(epoch from x.starts_at)))) else 0 end),0)::bigint
    into n,recorded,stale,scheduled,attended
    from private.training_sessions x left join private.learning_attendance a on a.session_id=x.id and a.enrollment_id=e.id
    left join private.session_deliveries d on d.session_id=x.id
    where x.offering_id=e.offering_id and x.active;
  select count(*)::integer,count(*) filter(where exists(select 1 from private.learning_attempts t
      where t.assessment_id=s.id and t.enrollment_id=e.id and t.status in ('submitted','expired') and t.passed))::integer
    into assess_total,assess_passed from private.learning_assessments s where s.offering_id=e.offering_id;
  select count(*)::integer,count(*) filter(where exists(select 1 from private.learning_submissions u
      join lateral (select r.decision,r.score from private.learning_submission_reviews r where r.submission_id=u.id order by r.version desc limit 1) r on true
      where u.assignment_id=g.id and u.enrollment_id=e.id and r.decision='graded' and r.score>=g.pass_score))::integer
    into assign_total,assign_passed from private.learning_assignments g where g.offering_id=e.offering_id;
  meets:=n>0 and stale=0 and threshold is not null and public.meets_attendance(attended,scheduled,effective);
  ended:=o.ends_at<=statement_timestamp();
  return jsonb_build_object('enrollment_id',e.id,'enrollment_status',e.status,'offering_ended',ended,
    'attendance_threshold_bps',effective,'terms_threshold_bps',threshold,'session_count',n,'recorded_sessions',recorded,'stale_sessions',stale,
    'scheduled_seconds',scheduled,'attended_seconds',attended,'meets_attendance',meets,
    'rule',rule,'assessments_total',assess_total,'assessments_passed',assess_passed,'meets_assessments',(not need_assess) or assess_passed=assess_total,
    'assignments_total',assign_total,'assignments_passed',assign_passed,'meets_assignments',(not need_assign) or assign_passed=assign_total,
    'eligible',e.status in ('active','completed') and ended and meets and ((not need_assess) or assess_passed=assess_total)
      and ((not need_assign) or assign_passed=assign_total));
end;$$;

create or replace function private.training_save_offering_shifted(payload jsonb,expected_version integer,shift_sessions boolean,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; o public.offerings%rowtype; delta interval; moved integer:=0; new_starts timestamptz; result jsonb;
begin
  perform private.lock_training_mutation('training.manage');
  clean_reason:=private.require_reason(reason);
  if jsonb_typeof(payload) is distinct from 'object' or expected_version is null or expected_version<1 or shift_sessions is null
    or nullif(payload->>'id','') is null or nullif(payload->>'starts_at','') is null then
    raise exception 'Invalid schedule' using errcode='22023';
  end if;
  new_starts:=(payload->>'starts_at')::timestamptz;
  select * into o from public.offerings where id=(payload->>'id')::uuid for update;
  if not found then raise exception 'Training record unavailable' using errcode='22023'; end if;
  if expected_version<>o.version then raise exception 'Training record changed; reload' using errcode='40001'; end if;
  if o.status='archived' then raise exception 'Editable offering required' using errcode='23514'; end if;
  if private.training_occupied(o.id)>0 then
    raise exception 'Occupied offering terms require the future enrollment change workflow' using errcode='23514'; end if;
  delta:=new_starts-o.starts_at;
  -- One function call is one transaction: the sessions move first, then the whole offering is saved by training_save (all its rules, audit and
  -- terms snapshot). If either part fails, nothing changes, sessions included.
  if shift_sessions and delta<>interval '0' then
    -- A session can be moved later or earlier, but never into the past, and never once the trainer has started it (the proof of delivery stays true).
    if exists(select 1 from private.training_sessions x where x.offering_id=o.id and x.active and x.starts_at+delta<statement_timestamp()) then
      raise exception 'Sessions cannot move into the past' using errcode='23514'; end if;
    if exists(select 1 from private.session_deliveries d join private.training_sessions x on x.id=d.session_id where x.offering_id=o.id) then
      raise exception 'Delivered sessions cannot move' using errcode='23514'; end if;
    update private.training_sessions x set starts_at=x.starts_at+delta,ends_at=x.ends_at+delta,version=x.version+1 where x.offering_id=o.id;
    get diagnostics moved=row_count;
  end if;
  result:=private.training_save('offering',payload,expected_version,clean_reason);
  if moved>0 then
    perform private.write_audit('training.offering.reschedule',null,clean_reason,
      jsonb_build_object('offering_id',o.id,'previous_starts_at',o.starts_at,'starts_at',new_starts,'shift_sessions',true,
        'moved_sessions',moved,'shift_seconds',extract(epoch from delta)::bigint));
  end if;
  return result;
end;
$$;

-- previous definition: 20261208130000_profiles.sql
create or replace function private.staff_attention() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare grading jsonb:='[]'; ready jsonb:='[]'; upcoming jsonb:='[]'; tickets jsonb:=null; undelivered jsonb:='[]';
begin
  if not (private.has_permission('training.manage') or private.has_permission('learning.manage') or private.has_permission('certificates.issue')
    or private.has_permission('trainer.portal') or private.has_permission('support.reply') or private.has_permission('finance.view')) then
    raise exception 'Staff access required' using errcode='42501';
  end if;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.oldest),'[]') into grading from (
    select a.offering_id,c.title as course_title,count(*)::integer as pending,min(s.submitted_at) as oldest
    from private.learning_submissions s
    join private.learning_assignments a on a.id=s.assignment_id
    join public.offerings o on o.id=a.offering_id join public.courses c on c.id=o.course_id
    where private.learning_editor(a.offering_id)
      and not exists(select 1 from private.learning_submission_reviews r where r.submission_id=s.id)
      and not exists(select 1 from private.learning_submissions n where n.assignment_id=s.assignment_id
        and n.enrollment_id=s.enrollment_id and n.attempt_number>s.attempt_number)
    group by a.offering_id,c.title order by min(s.submitted_at) limit 5) x;

  if private.has_permission('certificates.issue') then
    select coalesce(jsonb_agg(to_jsonb(x) order by x.ends_at desc),'[]') into ready from (
      select base.offering_id,base.course_title,base.ends_at,count(*) filter(where f.ready)::integer as ready
      from (select o.id as offering_id,c.title as course_title,o.ends_at,e.id as enrollment_id
        from public.offerings o join public.courses c on c.id=o.course_id
        join public.enrollments e on e.offering_id=o.id and e.status in ('active','completed')
        where o.ends_at<=statement_timestamp() and o.ends_at>statement_timestamp()-interval '120 days') base
      cross join lateral (select coalesce((private.certificate_eligibility(base.enrollment_id)->>'eligible')::boolean,false)
        and not exists(select 1 from private.certificates k where k.enrollment_id=base.enrollment_id and k.status='issued') as ready) f
      group by base.offering_id,base.course_title,base.ends_at
      having count(*) filter(where f.ready)>0
      order by base.ends_at desc limit 5) x;
  end if;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.starts_at),'[]') into upcoming from (
    select s.id,s.title,s.starts_at,s.ends_at,s.offering_id,c.title as course_title,
      (select count(*)::integer from public.enrollments e where e.offering_id=s.offering_id and e.status in ('active','completed')) as learners
    from private.training_sessions s join public.offerings o on o.id=s.offering_id join public.courses c on c.id=o.course_id
    where s.active and o.status in ('published','closed') and s.ends_at>=statement_timestamp()
      and s.starts_at<statement_timestamp()+interval '7 days' and private.learning_editor(s.offering_id)
    order by s.starts_at limit 8) x;

  -- Sessions whose time passed without a recorded start (or a start never ended), with the trainers' names. Administrators only.
  if private.has_permission('learning.manage') then
    select coalesce(jsonb_agg(to_jsonb(x) order by x.ends_at desc),'[]') into undelivered from (
      select s.id,s.title,s.starts_at,s.ends_at,s.offering_id,c.title as course_title,
        case when d.session_id is null then 'not_started' else 'not_ended' end as problem,
        coalesce((select string_agg(t.display_name,'، ' order by t.display_name) from private.offering_trainers ot
          join private.training_trainers t on t.user_id=ot.trainer_id where ot.offering_id=s.offering_id and ot.revoked_at is null),'') as trainers
      from private.training_sessions s join public.offerings o on o.id=s.offering_id join public.courses c on c.id=o.course_id
        left join private.session_deliveries d on d.session_id=s.id
      where s.active and o.status in ('published','closed') and s.ends_at<statement_timestamp() and s.ends_at>statement_timestamp()-interval '30 days'
        and (d.session_id is null or (d.ended_at is null and s.ends_at<statement_timestamp()-interval '2 hours'))
      order by s.ends_at desc limit 8) x;
  end if;

  if private.has_permission('support.reply') then
    select jsonb_build_object('waiting',count(*)::integer,'oldest',min(t.updated_at)) into tickets
    from private.support_tickets t
    where t.status='open' and (t.assigned_to=auth.uid() or not private.support_assignment_active(t.assigned_to));
  end if;

  return jsonb_build_object('grading',grading,'certificates',ready,'sessions',upcoming,'support',tickets,'trainer_profiles',private.trainer_profile_pending_count(),'undelivered',undelivered);
end;$$;

create or replace function private.activity_results(kind text,target_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare offering uuid;head jsonb;rows jsonb;questions jsonb;summary jsonb;enrolled integer;
  a private.learning_assignments%rowtype;s private.learning_assessments%rowtype;f private.learning_feedback_forms%rowtype;
begin
  if kind is null or kind not in ('assignment','feedback','assessment') then raise exception 'Invalid kind' using errcode='22023';end if;
  offering:=case kind when 'assignment' then (select x.offering_id from private.learning_assignments x where x.id=target_id)
    when 'feedback' then (select x.offering_id from private.learning_feedback_forms x where x.id=target_id)
    else (select x.offering_id from private.learning_assessments x where x.id=target_id) end;
  if offering is null then raise exception 'Activity unavailable' using errcode='22023';end if;
  if not private.learning_editor(offering) then raise exception 'Results access denied' using errcode='42501';end if;
  select count(*)::integer into enrolled from public.enrollments e where e.offering_id=offering and e.status in ('active','completed');
  if kind='feedback' then
    select * into f from private.learning_feedback_forms x where x.id=target_id;
    return jsonb_build_object('kind',kind,'id',f.id,'title',f.title,'question',f.question,'version',f.version,'enrolled',enrolled,'rows','[]'::jsonb,
      'learner_work',exists(select 1 from private.learning_feedback_responses x where x.form_id=f.id),
      'summary',(select jsonb_build_object('enrolled',enrolled,'responses',count(*),'average',round(avg(r.rating),2),
        'distribution',jsonb_build_array(count(*) filter(where r.rating=1),count(*) filter(where r.rating=2),count(*) filter(where r.rating=3),count(*) filter(where r.rating=4),count(*) filter(where r.rating=5)))
        from private.learning_feedback_responses r where r.form_id=f.id));
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('enrollment_id',e.id,'full_name',p.full_name)||private.learning_cell(kind,target_id,e.id) order by p.full_name,e.id),'[]') into rows
    from public.enrollments e join public.profiles p on p.id=e.learner_id where e.offering_id=offering and e.status in ('active','completed');
  if kind='assignment' then
    select * into a from private.learning_assignments x where x.id=target_id;
    select jsonb_build_object('enrolled',enrolled,'submitted',count(*) filter(where c->>'status'<>'not_submitted'),'awaiting',count(*) filter(where c->>'status'='awaiting'),
      'approved',count(*) filter(where c->>'status'='approved'),'passed',count(*) filter(where (c->>'passed')::boolean),
      'average',round(avg((c->>'score')::numeric) filter(where c->>'status'='approved'),2),
      'pass_rate',case when count(*) filter(where c->>'status'='approved')=0 then null else round(100.0*count(*) filter(where (c->>'passed')::boolean)/count(*) filter(where c->>'status'='approved'),1) end)
      into summary from jsonb_array_elements(rows) c;
    return jsonb_build_object('kind',kind,'id',a.id,'title',a.title,'version',a.version,'full_score',a.max_score,'pass_score',a.pass_score,'enrolled',enrolled,'summary',summary,'rows',rows,
      'learner_work',exists(select 1 from private.learning_submissions x where x.assignment_id=a.id) or exists(select 1 from private.learning_assignment_drafts x where x.assignment_id=a.id)
        or exists(select 1 from private.learning_files x where x.assignment_id=a.id));
  end if;
  select * into s from private.learning_assessments x where x.id=target_id;
  select jsonb_build_object('enrolled',enrolled,'submitted',count(*) filter(where c->>'status' in ('passed','failed')),'started',count(*) filter(where c->>'status'<>'not_started'),
    'passed',count(*) filter(where c->>'status'='passed'),'average',round(avg((c->>'score')::numeric) filter(where c->>'status' in ('passed','failed')),2),
    'pass_rate',case when count(*) filter(where c->>'status' in ('passed','failed'))=0 then null else round(100.0*count(*) filter(where c->>'status'='passed')/count(*) filter(where c->>'status' in ('passed','failed')),1) end)
    into summary from jsonb_array_elements(rows) c;
  select coalesce(jsonb_agg(jsonb_build_object('index',qs.ord,'text',qs.q->>'text','answered',counts.answered,
      'correct_percent',case when counts.answered=0 then null else round(100.0*counts.correct/counts.answered,1) end) order by qs.ord),'[]') into questions
    from jsonb_array_elements(s.questions) with ordinality as qs(q,ord)
    cross join lateral(select count(*)::integer answered,count(*) filter(where (l.answers->>(qs.ord::integer-1))::integer=(qs.q->>'correct')::integer)::integer correct
      from (select distinct on (x.enrollment_id) x.answers from private.learning_attempts x where x.assessment_id=s.id and x.status in ('submitted','expired') order by x.enrollment_id,x.attempt_number desc) l) counts;
  return jsonb_build_object('kind',kind,'id',s.id,'title',s.title,'version',s.version,'full_score',jsonb_array_length(s.questions),'pass_bps',s.pass_bps,'enrolled',enrolled,'summary',summary,'rows',rows,'questions',questions,
    'learner_work',exists(select 1 from private.learning_attempts x where x.assessment_id=s.id));
end;$$;

create function public.session_start(target_session uuid) returns jsonb language sql volatile set search_path='' as $$select private.session_start(target_session);$$;
create function public.session_end(target_session uuid,confirm_early boolean,note text default null) returns jsonb language sql volatile set search_path='' as $$select private.session_end(target_session,confirm_early,note);$$;
create function public.session_delivery_correct(target_session uuid,new_started timestamptz,new_ended timestamptz,trainer uuid,note text,reason text) returns jsonb language sql volatile set search_path='' as $$select private.session_delivery_correct(target_session,new_started,new_ended,trainer,note,reason);$$;
create function public.offering_deliveries(target_offering uuid) returns jsonb language sql stable set search_path='' as $$select private.offering_deliveries(target_offering);$$;
create function public.trainer_roster(target_offering uuid) returns jsonb language sql stable set search_path='' as $$select private.trainer_roster(target_offering);$$;
create function public.roster_export_log(target_offering uuid,row_count integer) returns void language sql volatile set search_path='' as $$select private.roster_export_log(target_offering,row_count);$$;

revoke all on function private.protect_session_delivery(),private.protect_delivered_session(),private.session_effective_end(timestamptz,timestamptz,timestamptz,boolean),
  private.is_offering_trainer_strict(uuid),private.delivery_snapshot(uuid,text),
  private.session_start(uuid),private.session_end(uuid,boolean,text),private.session_delivery_correct(uuid,timestamptz,timestamptz,uuid,text,text),
  private.offering_deliveries(uuid),private.trainer_roster(uuid),private.roster_export_log(uuid,integer),
  public.session_start(uuid),public.session_end(uuid,boolean,text),public.session_delivery_correct(uuid,timestamptz,timestamptz,uuid,text,text),
  public.offering_deliveries(uuid),public.trainer_roster(uuid),public.roster_export_log(uuid,integer) from public,anon,authenticated,service_role;
grant execute on function private.session_start(uuid),private.session_end(uuid,boolean,text),private.session_delivery_correct(uuid,timestamptz,timestamptz,uuid,text,text),
  private.offering_deliveries(uuid),private.trainer_roster(uuid),private.roster_export_log(uuid,integer),
  public.session_start(uuid),public.session_end(uuid,boolean,text),public.session_delivery_correct(uuid,timestamptz,timestamptz,uuid,text,text),
  public.offering_deliveries(uuid),public.trainer_roster(uuid),public.roster_export_log(uuid,integer) to authenticated;
commit;

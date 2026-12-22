-- Package 13: closing items before launch. Forward-only; no stored row is rewritten.

-- 1) Default completion terms in Western digits (owner's decision, package 11هـ). Only the generator changes:
--    every existing offering_terms_versions row keeps the text it was published with.
--    The replaced body has md5 11e86c794f15a6e9fd1eb9ef97bd01f3 (package 10أ-2, read from dev on 2026-12-21).
create or replace function private.completion_terms_text(attendance_bps integer) returns text
language sql immutable set search_path='' as $$
  select 'حضور '||trim(trailing '.' from trim(trailing '0' from to_char(attendance_bps/100.0,'FM990.00')))||'% من مدة الجلسات على الأقل';
$$;
revoke all on function private.completion_terms_text(integer) from public,anon,authenticated,service_role;

-- 2) Retire the unbounded legacy catalog RPC (stage A). The application reads only training_catalog_page and
--    training_public_course since the bounded catalog (20260909153514); nothing in src calls training_catalog().
drop function public.training_catalog();
drop function private.training_catalog();

-- 3) Rate limit the two per-offering CSV downloads that were audited but not limited (security review, package 13).
--    Same shape as the other exports (PT429), with a higher ceiling because a trainer downloads several activity
--    tables of one batch in a row: 30 per 10 minutes per person and per kind of file. Bodies otherwise identical to
--    20261209151000_package_10a2_learning.sql and 20261209170000_package_10b.sql.
-- Partial: only download rows enter it, so ordinary audit writes pay nothing (the full actor_id index stays an open owner decision,
-- tests/foreign-key-indexes.test.ts). Serves every export rate limit lookup (actor, action, last 10 minutes).
create index if not exists audit_events_actor_action_created_idx on private.audit_events(actor_id, action, created_at desc)
  where action in ('learning.results_exported','learning.roster_exported','learners.export','reports.learners.export','reports.trainers.export',
    'enrollments.dashboard_export','certificate.export','certificate.bulk_pdf');

create or replace function private.learning_export_log(kind text,target_id uuid,row_count integer) returns void
language plpgsql volatile security definer set search_path='' as $$
declare offering uuid;
begin
  if kind is null or kind not in ('assignment','feedback','assessment','matrix') or row_count is null or row_count<0 then raise exception 'Invalid export' using errcode='22023';end if;
  offering:=case kind when 'assignment' then (select x.offering_id from private.learning_assignments x where x.id=target_id)
    when 'feedback' then (select x.offering_id from private.learning_feedback_forms x where x.id=target_id)
    when 'assessment' then (select x.offering_id from private.learning_assessments x where x.id=target_id)
    else (select x.id from public.offerings x where x.id=target_id) end;
  if offering is null then raise exception 'Activity unavailable' using errcode='22023';end if;
  if not private.learning_editor(offering) then raise exception 'Results access denied' using errcode='42501';end if;
  if (select count(*) from private.audit_events a where a.actor_id=auth.uid() and a.action='learning.results_exported' and a.created_at>now()-interval '10 minutes')>=30 then
    raise exception 'Export temporarily limited' using errcode='PT429'; end if;
  perform private.write_audit('learning.results_exported',null,'تصدير جدول نتائج المتدربين CSV',jsonb_build_object('kind',kind,'target_id',target_id,'offering_id',offering,'rows',row_count));
end;$$;

create or replace function private.roster_export_log(target_offering uuid,row_count integer) returns void
language plpgsql volatile security definer set search_path='' as $$
begin
  if row_count is null or row_count<0 then raise exception 'Invalid export' using errcode='22023'; end if;
  if not private.is_offering_trainer_strict(target_offering) then raise exception 'Trainer roster denied' using errcode='42501'; end if;
  if (select count(*) from private.audit_events a where a.actor_id=auth.uid() and a.action='learning.roster_exported' and a.created_at>now()-interval '10 minutes')>=30 then
    raise exception 'Export temporarily limited' using errcode='PT429'; end if;
  perform private.write_audit('learning.roster_exported',null,'تنزيل كشف المتدربين CSV',jsonb_build_object('offering_id',target_offering,'rows',row_count));
end;$$;
-- create or replace keeps the existing grants (execute to authenticated, which the invoker wrappers need).

-- 4) Hygiene: a trigger function needs no EXECUTE grant to fire; take it away from the API roles.
revoke execute on function private.offering_terms_delete_guard() from public,anon,authenticated;


-- 5) Performance at launch scale (50 courses, 150 offerings, 3000 enrollments, 20000 attendance records; scripts/sql/scale-seed.sql).
--    EXPLAIN ANALYZE on native PostgreSQL put the staff home (workspace_metrics) at about 1 s and the trainers report near 300 ms.
--    Each replacement keeps its result; tests/package-13-performance.test.ts compares old and new on the scale fixture.
--    a) private.attendance_rows: the session length is computed once per session, not once per enrollment and session (10c2).
create or replace function private.attendance_rows(offering_ids uuid[],as_of timestamptz) returns table(offering_id uuid,enrollment_id uuid,status text,seconds bigint,got bigint)
language sql stable security definer set search_path='' as $$
  with s as (
    select x.id,x.offering_id,x.version,greatest(0,floor(extract(epoch from w.eff))-ceil(extract(epoch from x.starts_at))) as seconds
    from private.training_sessions x
      left join private.session_deliveries d on d.session_id=x.id
      cross join lateral (select private.session_effective_end(x.starts_at,x.ends_at,d.ended_at,d.ended_early) as eff) w
    where x.offering_id=any(offering_ids) and x.active and w.eff<=as_of)
  select e.offering_id,e.id,e.status,coalesce(sum(s.seconds),0)::bigint,
    coalesce(sum(case when a.session_version=s.version then least(a.attended_seconds,s.seconds) else 0 end),0)::bigint
  from public.enrollments e
    left join s on s.offering_id=e.offering_id
    left join private.learning_attendance a on a.session_id=s.id and a.enrollment_id=e.id
  where e.offering_id=any(offering_ids)
  group by e.offering_id,e.id,e.status;
$$;

--    b) private.certificate_eligibility: the effective session end written inline (the same expression as private.session_effective_end,
--       which cannot be inlined because it pins search_path). Otherwise identical to 20261209170000_package_10b.sql.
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
      coalesce(sum(greatest(0,floor(extract(epoch from (case when coalesce(d.ended_early,false) and d.ended_at is not null and d.ended_at>x.starts_at and d.ended_at<x.ends_at then d.ended_at else x.ends_at end)))-ceil(extract(epoch from x.starts_at))))::bigint,0),
      coalesce(sum(case when a.session_version=x.version then least(a.attended_seconds,
        greatest(0,floor(extract(epoch from (case when coalesce(d.ended_early,false) and d.ended_at is not null and d.ended_at>x.starts_at and d.ended_at<x.ends_at then d.ended_at else x.ends_at end)))-ceil(extract(epoch from x.starts_at)))) else 0 end),0)::bigint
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

--    b2) private.attendance_meets: the attendance half of private.certificate_eligibility (its `meets_attendance`, the same expression over the same
--       rows), for many enrollments in one set-based read. The two lists below call the full eligibility only where this is true: an enrollment
--       that fails attendance cannot be eligible. Per offering: active sessions and their effective lengths; per enrollment: its attendance
--       rows on those sessions (stale = version differs; attended = capped seconds where the version matches). tests/package-13-performance.test.ts proves it equal to eligibility's meets_attendance for every
--       enrollment of the scale fixture. `settled` marks rows whose eligibility is decided by attendance alone (eligible = meets), so the full
--       check runs only where a rule requires assessments or assignments. No grants: it runs only inside the functions below.
create function private.attendance_meets(enrollment_ids uuid[]) returns table(enrollment_id uuid,meets boolean,settled boolean)
language sql stable security definer set search_path='' as $$
  -- Set-based: the sessions of the offerings involved are read once with their effective lengths; attendance is then read by enrollment
  -- (index lookups) and aggregated in one grouped pass, so the cost grows with the rows read, not with enrollments × sessions.
  with enr as materialized (
    select e.id,e.offering_id,e.status,e.accepted_terms_version_id from public.enrollments e where e.id=any(enrollment_ids)),
  sess as materialized (
    select x.id,x.offering_id,x.version,greatest(0,floor(extract(epoch from (case when coalesce(d.ended_early,false) and d.ended_at is not null
      and d.ended_at>x.starts_at and d.ended_at<x.ends_at then d.ended_at else x.ends_at end)))-ceil(extract(epoch from x.starts_at))) as len
    from private.training_sessions x left join private.session_deliveries d on d.session_id=x.id
    where x.active and x.offering_id in (select offering_id from enr)),
  per_offering as materialized (
    select o.id as offering_id,count(s.id)::integer as n,coalesce(sum(s.len)::bigint,0) as scheduled,
      private.certificate_rule_for(o.id) as rule,o.ends_at<=statement_timestamp() as ended
    from public.offerings o left join sess s on s.offering_id=o.id
    where o.id in (select offering_id from enr) group by o.id,o.ends_at),
  per_enrollment as (
    select e.id,e.status,e.offering_id,e.accepted_terms_version_id,
      count(s.id) filter(where a.session_version<>s.version)::integer as stale,
      coalesce(sum(case when a.session_version=s.version then least(a.attended_seconds,s.len) else 0 end),0) as attended
    from enr e left join private.learning_attendance a on a.enrollment_id=e.id
      left join sess s on s.id=a.session_id and s.offering_id=e.offering_id
    group by e.id,e.status,e.offering_id,e.accepted_terms_version_id)
  select e.id,
    o.n>0 and e.stale=0 and t.threshold is not null
      and public.meets_attendance(e.attended::bigint,o.scheduled,greatest(coalesce(t.threshold,0),(o.rule->>'min_attendance_bps')::integer)),
    -- settled: the rest of eligibility is already known, so eligible = meets (status, ended, and a rule that requires no assessment or assignment).
    e.status in ('active','completed') and o.ended and (o.rule->>'require_assessments')::boolean is false and (o.rule->>'require_assignments')::boolean is false
  from per_enrollment e
    join per_offering o on o.offering_id=e.offering_id
    left join lateral (select (v.terms->>'attendance_threshold_bps')::integer as threshold from private.offering_terms_versions v where v.id=e.accepted_terms_version_id) t on true;
$$;
revoke all on function private.attendance_meets(uuid[]) from public,anon,authenticated,service_role;

--    c) private.completion_window: an enrollment with an issued certificate already counts as qualified, and one that fails attendance cannot
--       qualify otherwise; eligibility is computed only for the rest. Otherwise identical to 20261218100000_package_11d.sql.
create or replace function private.completion_window(window_start timestamptz,window_end timestamptz,row_cap integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare total integer; ids uuid[]; evaluated integer; qualified integer; issued integer;
begin
  select count(*)::integer into total from public.enrollments e join public.offerings o on o.id=e.offering_id
    where e.status in ('active','completed') and o.status in ('published','closed') and o.ends_at<=window_end and o.ends_at>window_start;
  select coalesce(array_agg(x.id),'{}'::uuid[]) into ids from (
    select e.id from public.enrollments e join public.offerings o on o.id=e.offering_id
    where e.status in ('active','completed') and o.status in ('published','closed') and o.ends_at<=window_end and o.ends_at>window_start
    order by o.ends_at desc,e.id limit row_cap) x;
  evaluated:=coalesce(array_length(ids,1),0);
  select count(*) filter(where f.eligible or f.issued)::integer,count(*) filter(where f.issued)::integer into qualified,issued
  from unnest(ids) as u(id) left join private.attendance_meets(ids) m on m.enrollment_id=u.id cross join lateral (
    select i.issued or (coalesce(m.meets,false) and (m.settled or coalesce((private.certificate_eligibility(u.id)->>'eligible')::boolean,false))) as eligible,i.issued
    from (select exists(select 1 from private.certificates k where k.enrollment_id=u.id and k.status='issued') as issued) i) f;
  return jsonb_build_object('total',total,'evaluated',evaluated,'qualified',qualified,'issued',issued,
    'percent',case when evaluated>0 then round(100.0*qualified/evaluated,1) end,'truncated',total>row_cap);
end;$$;

--    d) private.staff_attention: in the «certificates ready» block, enrollments that cannot be ready (issued, or attendance not met) are
--       filtered out before the eligibility check. The exact total (certificates_total, package 11D) is kept. Otherwise identical to 20261218100000_package_11d.sql.
CREATE OR REPLACE FUNCTION private.staff_attention()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare grading jsonb:='[]'; ready jsonb:='[]'; upcoming jsonb:='[]'; tickets jsonb:=null; undelivered jsonb:='[]';
  -- Package 13: private.learning_editor(o) = has_permission('learning.manage') or is_assigned_trainer(o). The permission half is read once here
  -- instead of once per row (each read checks the session: about 0.7 ms at launch scale).
  manage boolean:=private.has_permission('learning.manage');
begin
  if not (private.has_permission('training.manage') or private.has_permission('learning.manage') or private.has_permission('certificates.issue')
    or private.has_permission('trainer.portal') or private.has_permission('support.reply') or private.has_permission('finance.view')) then
    raise exception 'Staff access required' using errcode='42501';
  end if;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.oldest),'[]') into grading from (
    select a.offering_id,c.title as course_title,count(*)::integer as pending,min(s.submitted_at) as oldest,
      sum(count(*)) over ()::integer as total_pending,count(*) over ()::integer as total_offerings
    from private.learning_submissions s
    join private.learning_assignments a on a.id=s.assignment_id
    join public.offerings o on o.id=a.offering_id join public.courses c on c.id=o.course_id
    where (manage or private.is_assigned_trainer(a.offering_id))
      and not exists(select 1 from private.learning_submission_reviews r where r.submission_id=s.id)
      and not exists(select 1 from private.learning_submissions n where n.assignment_id=s.assignment_id
        and n.enrollment_id=s.enrollment_id and n.attempt_number>s.attempt_number)
    group by a.offering_id,c.title order by min(s.submitted_at) limit 5) x;

  if private.has_permission('certificates.issue') then
    select coalesce(jsonb_agg(to_jsonb(x) order by x.ends_at desc),'[]') into ready from (
      select base.offering_id,base.course_title,base.ends_at,count(*) filter(where f.ready)::integer as ready,
        sum(count(*) filter(where f.ready)) over ()::integer as total_ready
      from (select base0.*,m.settled from (select o.id as offering_id,c.title as course_title,o.ends_at,e.id as enrollment_id
        from public.offerings o join public.courses c on c.id=o.course_id
        join public.enrollments e on e.offering_id=o.id and e.status in ('active','completed')
        where o.ends_at<=statement_timestamp() and o.ends_at>statement_timestamp()-interval '120 days'
          -- Package 13: rows that cannot be ready leave before the eligibility check (an issued certificate, or attendance not met). They were
          -- never counted, and an offering with none ready is dropped by HAVING, so the result is the same.
          and not exists(select 1 from private.certificates k where k.enrollment_id=e.id and k.status='issued')) base0
        join private.attendance_meets((select array_agg(e.id) from public.offerings o join public.enrollments e on e.offering_id=o.id
          and e.status in ('active','completed') where o.ends_at<=statement_timestamp() and o.ends_at>statement_timestamp()-interval '120 days')) m
          on m.enrollment_id=base0.enrollment_id and m.meets) base
      cross join lateral (select base.settled or coalesce((private.certificate_eligibility(base.enrollment_id)->>'eligible')::boolean,false) as ready) f
      group by base.offering_id,base.course_title,base.ends_at
      having count(*) filter(where f.ready)>0
      order by base.ends_at desc limit 5) x;
  end if;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.starts_at),'[]') into upcoming from (
    select s.id,s.title,s.starts_at,s.ends_at,s.offering_id,c.title as course_title,
      (select count(*)::integer from public.enrollments e where e.offering_id=s.offering_id and e.status in ('active','completed')) as learners,
      count(*) over ()::integer as total
    -- Package 13: the time window is applied first (materialized), so the per-offering access check runs only on this week's sessions.
    from (select w.* from private.training_sessions w where w.active and w.ends_at>=statement_timestamp()
        and w.starts_at<statement_timestamp()+interval '7 days' offset 0) s
      join public.offerings o on o.id=s.offering_id join public.courses c on c.id=o.course_id
    where o.status in ('published','closed') and (manage or private.is_assigned_trainer(s.offering_id))
    order by s.starts_at limit 8) x;

  -- Sessions whose time passed without a recorded start (or a start never ended), with the trainers' names. Administrators only.
  if manage then
    select coalesce(jsonb_agg(to_jsonb(x) order by x.ends_at desc),'[]') into undelivered from (
      select s.id,s.title,s.starts_at,s.ends_at,s.offering_id,c.title as course_title,
        case when d.session_id is null then 'not_started' else 'not_ended' end as problem,
        coalesce((select string_agg(t.display_name,'، ' order by t.display_name) from private.offering_trainers ot
          join private.training_trainers t on t.user_id=ot.trainer_id where ot.offering_id=s.offering_id and ot.revoked_at is null),'') as trainers,
        count(*) over ()::integer as total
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

  return jsonb_build_object('grading',grading,'certificates',ready,'sessions',upcoming,'support',tickets,'trainer_profiles',private.trainer_profile_pending_count(),'undelivered',undelivered,
    'grading_total',coalesce((grading->0->>'total_pending')::integer,0),'grading_offerings',coalesce((grading->0->>'total_offerings')::integer,0),
    'certificates_total',coalesce((ready->0->>'total_ready')::integer,0),'sessions_total',coalesce((upcoming->0->>'total')::integer,0),
    'undelivered_total',coalesce((undelivered->0->>'total')::integer,0));
end;$function$
;

-- 6) Trainers report: PL/pgSQL switches to a generic plan after five calls on the same connection (PostgREST keeps
--    connections), and the generic plan cannot see the date range: 1.8 s instead of 35 ms at launch scale. Always plan
--    with the actual dates. The function body is unchanged; its search_path setting is kept.
alter function private.trainers_report(date,date,uuid,boolean) set plan_cache_mode = force_custom_plan;

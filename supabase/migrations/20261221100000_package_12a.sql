-- Package 12a: the learner's own dashboard («دوراتي») and the calendar feed of an enrolled learner.
-- New functions only (no replacement of an existing function). Read-only; no new permissions: the subject is always auth.uid().
begin;

-- Per enrolment: assignments and assessments done / total and attendance seconds as of a moment. «Done» is the rule learner_progress (10c-3) and
-- offering_report_data (10c-2) use: an assignment is done once submitted (awaiting or approved), an assessment once finished (passed or failed).
-- Attendance is attendance_rows over the sessions already finished at as_of. Internal helper: no grants.
create function private.enrollment_progress(enrollment_ids uuid[],as_of timestamptz)
returns table(enrollment_id uuid,assignments_done integer,assignments_total integer,assessments_done integer,assessments_total integer,seconds bigint,got bigint)
language sql stable security definer set search_path='' as $$
  with en as (select e.id,e.offering_id from public.enrollments e where e.id=any(enrollment_ids)),
  att as (select r.enrollment_id,r.seconds,r.got from private.attendance_rows((select coalesce(array_agg(distinct en.offering_id),'{}'::uuid[]) from en),as_of) r
    where r.enrollment_id in (select en.id from en))
  select en.id,
    (select count(*) from private.learning_assignments g where g.offering_id=en.offering_id
      and private.learning_cell('assignment',g.id,en.id)->>'status' in ('awaiting','approved'))::integer,
    (select count(*) from private.learning_assignments g where g.offering_id=en.offering_id)::integer,
    (select count(*) from private.learning_assessments s where s.offering_id=en.offering_id
      and private.learning_cell('assessment',s.id,en.id)->>'status' in ('passed','failed'))::integer,
    (select count(*) from private.learning_assessments s where s.offering_id=en.offering_id)::integer,
    coalesce(att.seconds,0),coalesce(att.got,0)
  from en left join att on att.enrollment_id=en.id;
$$;

-- One read for «دوراتي». Only the current learner's own active enrolments; the anonymous visitor and an inactive account are refused.
create function private.learner_dashboard() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid:=auth.uid(); stamp timestamptz:=statement_timestamp(); nxt record; join_row jsonb; next_json jsonb; cards jsonb; deadlines jsonb;
begin
  if me is null or not private.subject_active() then raise exception 'Learner access denied' using errcode='42501'; end if;

  -- The next session of any active enrolment, and its join state from the existing function (the link is null until its window opens).
  select s.id,s.title,s.starts_at,s.ends_at,s.offering_id,e.id as enrollment_id,coalesce(nullif(t.terms->>'course_title',''),c.title) as course_title
    into nxt
    from public.enrollments e join public.offerings o on o.id=e.offering_id join public.courses c on c.id=o.course_id
    join private.training_sessions s on s.offering_id=o.id and s.active and s.ends_at>stamp
    left join private.offering_terms_versions t on t.id=e.accepted_terms_version_id
    where e.learner_id=me and e.status='active' order by s.starts_at,s.id limit 1;
  if nxt.id is not null then
    select x into join_row from jsonb_array_elements(private.session_meeting_links(nxt.offering_id)) x where x->>'session_id'=nxt.id::text;
    next_json:=jsonb_build_object('session_id',nxt.id,'title',nxt.title,'starts_at',nxt.starts_at,'ends_at',nxt.ends_at,'offering_id',nxt.offering_id,
      'enrollment_id',nxt.enrollment_id,'course_title',nxt.course_title,'has_link',coalesce((join_row->>'has_link')::boolean,false),
      'opens_at',coalesce(join_row->>'opens_at',(nxt.starts_at-interval '30 minutes')::text),'url',join_row->>'url');
  end if;

  with en as (
    select e.id,e.offering_id,o.starts_at,o.ends_at,coalesce(nullif(t.terms->>'course_title',''),c.title) as course_title
    from public.enrollments e join public.offerings o on o.id=e.offering_id join public.courses c on c.id=o.course_id
    left join private.offering_terms_versions t on t.id=e.accepted_terms_version_id
    where e.learner_id=me and e.status='active'),
  prog as materialized (select * from private.enrollment_progress((select array_agg(en.id) from en),stamp)),
  todo as materialized (
    select en.id as enrollment_id,en.offering_id,'assignment'::text as kind,g.id as item_id,g.title,g.due_at as due
      from en join private.learning_assignments g on g.offering_id=en.offering_id
      where g.is_open and g.available_from<=stamp and g.due_at>stamp
        and private.learning_cell('assignment',g.id,en.id)->>'status' in ('not_submitted','needs_revision')
    union all
    select en.id,en.offering_id,'assessment',a.id,a.title,a.available_until
      from en join private.learning_assessments a on a.offering_id=en.offering_id
      where a.is_open and a.available_from<=stamp and a.available_until>stamp
        and private.learning_cell('assessment',a.id,en.id)->>'status' in ('not_started','in_progress')),
  elig as materialized (select en.id as enrollment_id,private.certificate_eligibility(en.id) as v from en)
  select
    coalesce((select jsonb_agg(jsonb_build_object(
      'enrollment_id',en.id,'offering_id',en.offering_id,'course_title',en.course_title,'starts_at',en.starts_at,'ends_at',en.ends_at,'ended',en.ends_at<=stamp,
      'attendance_percent',case when p.seconds>0 then round(100.0*p.got/p.seconds,1) end,
      'attendance_required_percent',round(coalesce((el.v->>'attendance_threshold_bps')::numeric,0)/100,1),
      'assignments',jsonb_build_object('done',p.assignments_done,'total',p.assignments_total),
      'assessments',jsonb_build_object('done',p.assessments_done,'total',p.assessments_total),
      'continue',(select to_jsonb(x) from (select d.kind,d.item_id as id,d.title,d.due as due_at from todo d where d.enrollment_id=en.id order by d.due,d.item_id limit 1) x),
      'next_session',(select jsonb_build_object('id',s.id,'title',s.title,'starts_at',s.starts_at,'ends_at',s.ends_at)
        from private.training_sessions s where s.offering_id=en.offering_id and s.active and s.ends_at>stamp order by s.starts_at,s.id limit 1),
      'certificate',jsonb_build_object(
        'certificate_id',(select k.id from private.certificates k where k.enrollment_id=en.id and k.status='issued' order by k.issued_at desc,k.id limit 1),
        'eligible',coalesce((el.v->>'eligible')::boolean,false),'offering_ended',coalesce((el.v->>'offering_ended')::boolean,false),
        'reasons',to_jsonb(private.eligibility_reasons(el.v)),
        -- the attendance rule can only be judged once the offering has ended; before that it is «pending» with the percentage so far
        'attendance',jsonb_build_object('status',case when not coalesce((el.v->>'offering_ended')::boolean,false) then 'pending'
            when coalesce((el.v->>'meets_attendance')::boolean,false) then 'met' else 'unmet' end,
          'stale',coalesce((el.v->>'stale_sessions')::integer,0)>0),
        'assessments',jsonb_build_object('required',coalesce((el.v->'rule'->>'require_assessments')::boolean,false),
          'passed',coalesce((el.v->>'assessments_passed')::integer,0),'total',coalesce((el.v->>'assessments_total')::integer,0),
          'met',coalesce((el.v->>'meets_assessments')::boolean,false)),
        'assignments',jsonb_build_object('required',coalesce((el.v->'rule'->>'require_assignments')::boolean,false),
          'passed',coalesce((el.v->>'assignments_passed')::integer,0),'total',coalesce((el.v->>'assignments_total')::integer,0),
          'met',coalesce((el.v->>'meets_assignments')::boolean,false)))
      ) order by (en.ends_at<=stamp),en.starts_at,en.id)
      from en join prog p on p.enrollment_id=en.id join elig el on el.enrollment_id=en.id),'[]'::jsonb),
    coalesce((select jsonb_agg(jsonb_build_object('kind',x.kind,'id',x.item_id,'title',x.title,'due_at',x.due,'offering_id',x.offering_id,'course_title',en.course_title)
      order by x.due,x.item_id) from (select * from todo order by due,item_id limit 20) x join en on en.id=x.enrollment_id),'[]'::jsonb)
    into cards,deadlines;

  return jsonb_build_object('now',stamp,'next_session',next_json,'enrollments',cards,'deadlines',deadlines,
    'other',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'status',e.status,'offering_id',o.id,
        'course_title',coalesce(nullif(t.terms->>'course_title',''),c.title),'starts_at',o.starts_at,'ends_at',o.ends_at) order by o.starts_at desc,e.id)
      from public.enrollments e join public.offerings o on o.id=e.offering_id join public.courses c on c.id=o.course_id
      left join private.offering_terms_versions t on t.id=e.accepted_terms_version_id
      where e.learner_id=me and e.status<>'active'),'[]'::jsonb));
end;$$;

-- Sessions for the calendar file: only an enrolled learner (active or completed); never a meeting link.
create function private.learner_calendar(target_offering uuid,target_session uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare title text;
begin
  if auth.uid() is null or not private.subject_active() then raise exception 'Learning access denied' using errcode='42501'; end if;
  select coalesce(nullif(t.terms->>'course_title',''),c.title) into title
    from public.enrollments e join public.offerings o on o.id=e.offering_id join public.courses c on c.id=o.course_id
    left join private.offering_terms_versions t on t.id=e.accepted_terms_version_id
    where e.offering_id=target_offering and e.learner_id=auth.uid() and e.status in ('active','completed');
  if title is null then raise exception 'Learning access denied' using errcode='42501'; end if;
  return jsonb_build_object('offering_id',target_offering,'course_title',title,'sessions',coalesce((
    select jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'starts_at',s.starts_at,'ends_at',s.ends_at,'version',s.version) order by s.starts_at,s.id)
    from private.training_sessions s where s.offering_id=target_offering and s.active and (target_session is null or s.id=target_session)),'[]'::jsonb));
end;$$;

create function public.learner_dashboard() returns jsonb language sql stable set search_path='' as $$select private.learner_dashboard();$$;
create function public.learner_calendar(target_offering uuid,target_session uuid default null) returns jsonb
  language sql stable set search_path='' as $$select private.learner_calendar(target_offering,target_session);$$;

revoke all on function private.enrollment_progress(uuid[],timestamptz),private.learner_dashboard(),private.learner_calendar(uuid,uuid),
  public.learner_dashboard(),public.learner_calendar(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function private.learner_dashboard(),private.learner_calendar(uuid,uuid),public.learner_dashboard(),public.learner_calendar(uuid,uuid) to authenticated;

commit;

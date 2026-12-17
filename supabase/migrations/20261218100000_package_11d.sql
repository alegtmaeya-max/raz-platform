-- Package 11D: the home page becomes a dashboard.
-- Forward-only; nothing here is applied by the executor.
--  1. private.staff_attention is replaced ADDITIVELY: its lists stay truncated (5/5/8/8) exactly as before, and it also returns the exact totals
--     (grading_total, grading_offerings, certificates_total, sessions_total, undelivered_total). The live prosrc md5 before this package is
--     98141491172bd1a607ba10b72f92a3fa (identical to the body in 20261209170000_package_10b); the only differences are the added window-count columns
--     and the added keys in the returned object. A window count is evaluated before LIMIT, so the totals are exact.
--  2. private.workspace_metrics / public.workspace_metrics: one read for the whole home page, each block checked against its own permission inside.
--  3. Two private helpers used only by workspace_metrics (no grants): pending_grading and completion_window.
begin;

CREATE OR REPLACE FUNCTION private.staff_attention()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare grading jsonb:='[]'; ready jsonb:='[]'; upcoming jsonb:='[]'; tickets jsonb:=null; undelivered jsonb:='[]';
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
    where private.learning_editor(a.offering_id)
      and not exists(select 1 from private.learning_submission_reviews r where r.submission_id=s.id)
      and not exists(select 1 from private.learning_submissions n where n.assignment_id=s.assignment_id
        and n.enrollment_id=s.enrollment_id and n.attempt_number>s.attempt_number)
    group by a.offering_id,c.title order by min(s.submitted_at) limit 5) x;

  if private.has_permission('certificates.issue') then
    select coalesce(jsonb_agg(to_jsonb(x) order by x.ends_at desc),'[]') into ready from (
      select base.offering_id,base.course_title,base.ends_at,count(*) filter(where f.ready)::integer as ready,
        sum(count(*) filter(where f.ready)) over ()::integer as total_ready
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
      (select count(*)::integer from public.enrollments e where e.offering_id=s.offering_id and e.status in ('active','completed')) as learners,
      count(*) over ()::integer as total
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

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- Helpers (no grants: they run only inside private.workspace_metrics).
-- ---------------------------------------------------------------------------------------------------------------------------------------------

-- Submissions waiting for a first review, over the given offerings. The same rule as the grading list in private.staff_attention (the latest attempt of a
-- learner with no review); it exists separately only so the trainer block can be limited to the viewer's own offerings. A test keeps the two equal.
create function private.pending_grading(offering_ids uuid[]) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('count',count(*)::integer,'oldest',min(s.submitted_at))
  from private.learning_submissions s join private.learning_assignments a on a.id=s.assignment_id
  where a.offering_id=any(offering_ids)
    and not exists(select 1 from private.learning_submission_reviews r where r.submission_id=s.id)
    and not exists(select 1 from private.learning_submissions n where n.assignment_id=s.assignment_id and n.enrollment_id=s.enrollment_id and n.attempt_number>s.attempt_number);
$$;

-- «نسبة الإتمام» for offerings that ended inside (window_start, window_end]: enrollments (active/completed) that meet the certificate requirements
-- (private.certificate_eligibility, never re-written here) or already hold an issued certificate, out of all such enrollments. At most row_cap enrollments
-- are evaluated (the most recently ended first); `truncated` says when there were more.
create function private.completion_window(window_start timestamptz,window_end timestamptz,row_cap integer) returns jsonb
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
  from unnest(ids) as u(id) cross join lateral (
    select coalesce((private.certificate_eligibility(u.id)->>'eligible')::boolean,false) as eligible,
      exists(select 1 from private.certificates k where k.enrollment_id=u.id and k.status='issued') as issued) f;
  return jsonb_build_object('total',total,'evaluated',evaluated,'qualified',qualified,'issued',issued,
    'percent',case when evaluated>0 then round(100.0*qualified/evaluated,1) end,'truncated',total>row_cap);
end;$$;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- The home page: one read, each block behind its own permission (a block the viewer may not see is null, never filtered in the page).
-- ---------------------------------------------------------------------------------------------------------------------------------------------
create function private.workspace_metrics() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare stamp timestamptz:=clock_timestamp(); uid uuid:=auth.uid();
  reg boolean; lrn boolean; sup boolean; cert boolean; trn boolean; trainer boolean; fin boolean;
  attention jsonb; alerts jsonb; training jsonb; today jsonb; reg_block jsonb; cert_block jsonb; trainer_block jsonb; overview jsonb;
  weekly jsonb; seats jsonb; active_n integer; new_n integer; this_week integer; previous_week integer; cur jsonb; prev jsonb;
  day_start timestamptz; day_end timestamptz; mine uuid[]; started uuid[]; active_n_mine integer;
begin
  reg:=private.has_permission('registrations.manage'); lrn:=private.has_permission('learning.manage'); sup:=private.has_permission('support.reply');
  cert:=private.has_permission('certificates.issue'); trn:=private.has_permission('training.manage'); trainer:=private.has_permission('trainer.portal');
  fin:=private.has_permission('finance.view');
  if not (reg or lrn or sup or cert or trn or trainer or fin) then raise exception 'Staff access required' using errcode='42501'; end if;

  if lrn or sup or cert or trn or trainer or fin then attention:=private.staff_attention(); end if;

  if reg then
    select count(distinct e.learner_id)::integer into active_n from public.enrollments e join public.offerings o on o.id=e.offering_id
      where e.status='active' and o.status in ('published','closed') and o.ends_at>stamp;
    -- «جدد هذا الأسبوع»: a subset of the active learners above, those whose very first enrollment (any status) is from the last 7 days.
    select count(*)::integer into new_n from (select e.learner_id from public.enrollments e group by e.learner_id having min(e.created_at)>stamp-interval '7 days') x
      where exists(select 1 from public.enrollments a join public.offerings o on o.id=a.offering_id where a.learner_id=x.learner_id and a.status='active' and o.status in ('published','closed') and o.ends_at>stamp);

    -- Twelve consecutive, non-overlapping 7-day windows ending now: column 11 is the last 7 days, column 10 the 7 days before, and so on.
    select jsonb_agg(jsonb_build_object('ends_at',stamp-w.k*interval '7 days','count',coalesce(c.n,0)) order by w.k desc) into weekly
    from generate_series(0,11) as w(k) left join (
      select floor(extract(epoch from stamp-e.created_at)/604800)::integer as k,count(*)::integer as n from public.enrollments e
      where e.created_at>stamp-interval '84 days' and e.created_at<=stamp group by 1) c on c.k=w.k;
    this_week:=(weekly->11->>'count')::integer; previous_week:=(weekly->10->>'count')::integer;

    with occ as (select e.offering_id as oid,count(*)::integer as n from public.enrollments e where e.status in ('pending','active','completed') group by e.offering_id),
    s as (select o.capacity,o.ends_at,o.registration_closes_at as closes,coalesce(occ.n,0) as occupied,
        private.registration_state(o.status,o.registration_opens_at,o.registration_closes_at,o.capacity,coalesce(occ.n,0),stamp) as state
      from public.offerings o left join occ on occ.oid=o.id where o.status in ('published','closed'))
    select jsonb_build_object('open',count(*) filter(where state='open')::integer,'closing_72h',count(*) filter(where state='open' and closes<=stamp+interval '72 hours')::integer,
        'capacity',coalesce(sum(capacity) filter(where ends_at>stamp),0)::integer,'occupied',coalesce(sum(occupied) filter(where ends_at>stamp),0)::integer) into seats from s;
    seats:=seats||jsonb_build_object('percent',private.occupancy_percent((seats->>'occupied')::integer,(seats->>'capacity')::integer));

    cur:=private.completion_window(stamp-interval '30 days',stamp,2000);
    prev:=private.completion_window(stamp-interval '60 days',stamp-interval '30 days',2000);
    reg_block:=jsonb_build_object('active_learners',jsonb_build_object('value',active_n,'new_this_week',new_n),
      'registrations',jsonb_build_object('this_week',this_week,'previous_week',previous_week),'weekly',weekly,'seats',seats,
      'completion',cur||jsonb_build_object('previous_percent',prev->'percent','delta',
        case when (cur->>'percent') is not null and (prev->>'percent') is not null then round((cur->>'percent')::numeric-(prev->>'percent')::numeric,1) end));
    alerts:=private.dashboard_alerts(stamp);
  end if;

  if cert then
    cert_block:=jsonb_build_object(
      'this_period',(select count(*)::integer from private.certificates k where k.status='issued' and k.issued_at>stamp-interval '30 days' and k.issued_at<=stamp),
      'previous_period',(select count(*)::integer from private.certificates k where k.status='issued' and k.issued_at>stamp-interval '60 days' and k.issued_at<=stamp-interval '30 days'));
  end if;

  if trn then
    overview:=private.training_overview();
    training:=jsonb_build_object('draft_count',overview->'draft_count','next_offerings',overview->'next_offerings');
  end if;

  -- Today's sessions (Asia/Riyadh calendar day), limited to the offerings the viewer may run.
  if reg or lrn or trn or trainer then
    day_start:=date_trunc('day',stamp at time zone 'Asia/Riyadh') at time zone 'Asia/Riyadh'; day_end:=day_start+interval '1 day';
    select jsonb_build_object('count',count(*)::integer,'next_at',min(s.starts_at) filter(where s.starts_at>stamp)) into today
    from private.training_sessions s join public.offerings o on o.id=s.offering_id
    where s.active and o.status in ('published','closed') and s.starts_at>=day_start and s.starts_at<day_end and private.learning_editor(s.offering_id);
  end if;

  if trainer then
    select coalesce(array_agg(o.id),'{}'::uuid[]) into mine from public.offerings o where o.status in ('published','closed')
      and exists(select 1 from private.offering_trainers ot where ot.offering_id=o.id and ot.trainer_id=uid and ot.revoked_at is null);
    select coalesce(array_agg(o.id),'{}'::uuid[]) into started from public.offerings o where o.id=any(mine) and o.starts_at<=stamp;
    select count(*)::integer into active_n_mine from public.offerings o where o.id=any(mine) and o.ends_at>stamp;
    trainer_block:=jsonb_build_object('assigned',active_n_mine,
      'running',(select count(*)::integer from public.offerings o where o.id=any(mine) and o.starts_at<=stamp and o.ends_at>stamp),
      'sessions_7d',(select count(*)::integer from private.training_sessions s where s.offering_id=any(mine) and s.active and s.ends_at>=stamp and s.starts_at<stamp+interval '7 days'),
      'grading',private.pending_grading(mine),
      'attendance_percent',(select round(100.0*sum(a.got)/nullif(sum(a.seconds),0),1) from private.attendance_rows(started,stamp) a where a.status<>'cancelled'));
  end if;

  return jsonb_build_object('now',stamp,'registrations',reg_block,'certificates_issued',cert_block,'sessions_today',today,
    'attention',attention,'alerts',alerts,'training',training,'trainer',trainer_block);
end;$$;

create function public.workspace_metrics() returns jsonb language sql stable set search_path='' as $$select private.workspace_metrics();$$;

revoke all on function private.pending_grading(uuid[]),private.completion_window(timestamptz,timestamptz,integer),private.workspace_metrics(),public.workspace_metrics()
  from public,anon,authenticated,service_role;
grant execute on function private.workspace_metrics(),public.workspace_metrics() to authenticated;

commit;

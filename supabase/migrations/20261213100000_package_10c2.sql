-- Package 10c-2: «الدورات والتسجيل» dashboard and the offering / course reports. Read-only (the only writes are audit rows for exports).
--   * enrollment_dashboard: cards, alerts and the offering table in ONE aggregated read (no per-row calls from the application), filtered and
--     bounded (default: offerings that ended in the last 90 days or later; an explicit start-date range replaces that bound).
--   * offering_report: summary, daily registration curve and the roster with attendance, activities, certificate eligibility (+ reason) and certificate.
--     Eligibility is private.certificate_eligibility and the activity status is private.learning_cell, so nothing is computed a second way.
--   * course_report: the same aggregates across the offerings of one course.
--   * enrollment_dashboard_export / offering_report_export: audited, rate limited, capped (and the cap is never silent).
-- Permission registrations.manage is checked inside every function. Forward-only. Nothing existing is replaced.
begin;

-- Indexes for the new reads (the weekly registration count and the date-range filter).
create index enrollments_created_at_idx on public.enrollments(created_at);
create index offerings_starts_at_idx on public.offerings(starts_at);

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- Pure rules (immutable, so the application and the tests see exactly one definition).
-- Registration state: draft offerings are 'unpublished'; a published one is 'closed' once registration_closes_at has passed (the boundary instant
-- itself is closed, like the registration function), 'not_open' before registration_opens_at, 'full' when no seat is left, otherwise 'open'.
-- ---------------------------------------------------------------------------------------------------------------------------------------------
create function private.registration_state(offering_status text,opens timestamptz,closes timestamptz,capacity integer,occupied integer,as_of timestamptz) returns text
language sql immutable set search_path='' as $$
  select case when offering_status='draft' then 'unpublished'
    when offering_status<>'published' then 'closed'
    when closes is null or opens is null then 'unpublished'
    when closes<=as_of then 'closed'
    when opens>as_of then 'not_open'
    when occupied>=capacity then 'full'
    else 'open' end;
$$;

create function private.offering_phase(offering_status text,starts timestamptz,ends timestamptz,as_of timestamptz) returns text
language sql immutable set search_path='' as $$
  select case when offering_status='draft' then 'draft' when offering_status='archived' then 'archived'
    when ends<=as_of then 'ended' when starts<=as_of then 'running' else 'upcoming' end;
$$;

-- Percentage of seats taken; null when the offering has no seats (never a division by zero).
create function private.occupancy_percent(occupied integer,capacity integer) returns numeric
language sql immutable set search_path='' as $$
  select case when capacity is null or capacity<=0 then null else round(100.0*occupied/capacity,1) end;
$$;

-- Why a certificate is not (yet) available, from the certificate_eligibility result.
create function private.eligibility_reasons(e jsonb) returns text[]
language sql immutable set search_path='' as $$
  select coalesce(array_remove(array[
    case when e is null then 'unavailable' end,
    case when e->>'enrollment_status' not in ('active','completed') then 'enrollment_not_active' end,
    case when not coalesce((e->>'offering_ended')::boolean,false) then 'offering_not_ended' end,
    case when coalesce((e->>'stale_sessions')::integer,0)>0 then 'stale_attendance' end,
    case when not coalesce((e->>'meets_attendance')::boolean,false) then 'attendance' end,
    case when not coalesce((e->>'meets_assessments')::boolean,false) then 'assessments' end,
    case when not coalesce((e->>'meets_assignments')::boolean,false) then 'assignments' end],null),'{}'::text[]);
$$;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- Shared set-based reads (private; no permission check here — every caller below checks registrations.manage first).
-- ---------------------------------------------------------------------------------------------------------------------------------------------

-- Attendance seconds per enrollment over the sessions already finished at as_of (the same rule as the trainer's roster: effective end, version match,
-- capped at the session length). The report and the dashboard both read this one function.
create function private.attendance_rows(offering_ids uuid[],as_of timestamptz) returns table(offering_id uuid,enrollment_id uuid,status text,seconds bigint,got bigint)
language sql stable security definer set search_path='' as $$
  select e.offering_id,e.id,e.status,coalesce(sum(q.seconds),0)::bigint,coalesce(sum(q.got),0)::bigint
  from public.enrollments e
  left join lateral (
    select f.seconds,case when a.session_version=x.version then least(a.attended_seconds,f.seconds) else 0 end as got
    from private.training_sessions x
      left join private.session_deliveries d on d.session_id=x.id
      left join private.learning_attendance a on a.session_id=x.id and a.enrollment_id=e.id
      cross join lateral (select private.session_effective_end(x.starts_at,x.ends_at,d.ended_at,d.ended_early) as eff) w
      cross join lateral (select greatest(0,floor(extract(epoch from w.eff))-ceil(extract(epoch from x.starts_at))) as seconds) f
    where x.offering_id=e.offering_id and x.active and w.eff<=as_of) q on true
  where e.offering_id=any(offering_ids)
  group by e.offering_id,e.id,e.status;
$$;

-- Per-offering figures for a bounded list of offerings, as one object keyed by offering id.
create function private.dashboard_enriched(ids uuid[],as_of timestamptz) returns jsonb
language sql stable security definer set search_path='' as $$
  with cnt as (
    select e.offering_id,count(*) filter(where e.status='pending')::integer as pending,count(*) filter(where e.status='active')::integer as active,
      count(*) filter(where e.status='completed')::integer as completed,count(*) filter(where e.status='cancelled')::integer as cancelled
    from public.enrollments e where e.offering_id=any(ids) group by e.offering_id),
  att as (
    select r.offering_id,round(100.0*sum(r.got)/nullif(sum(r.seconds),0),1) as pct
    from private.attendance_rows(ids,as_of) r where r.status<>'cancelled' group by r.offering_id),
  ses as (
    select x.offering_id,count(*)::integer as total,count(d.session_id)::integer as delivered
    from private.training_sessions x left join private.session_deliveries d on d.session_id=x.id
    where x.offering_id=any(ids) and x.active group by x.offering_id),
  cert as (
    select e.offering_id,count(*)::integer as issued from private.certificates c join public.enrollments e on e.id=c.enrollment_id
    where e.offering_id=any(ids) and c.status='issued' group by e.offering_id),
  rate as (
    select e.offering_id,round(avg(r.rating),2) as average,count(*)::integer as responses
    from private.learning_feedback_responses r join public.enrollments e on e.id=r.enrollment_id where e.offering_id=any(ids) group by e.offering_id),
  trn as (
    select ot.offering_id,string_agg(t.display_name,'، ' order by t.display_name) as names,count(*)::integer as n
    from private.offering_trainers ot join private.training_trainers t on t.user_id=ot.trainer_id
    where ot.offering_id=any(ids) and ot.revoked_at is null group by ot.offering_id)
  select coalesce(jsonb_object_agg(i.id::text,jsonb_build_object(
    'pending',coalesce(cnt.pending,0),'active',coalesce(cnt.active,0),'completed',coalesce(cnt.completed,0),'cancelled',coalesce(cnt.cancelled,0),
    'attendance_percent',att.pct,'sessions_total',coalesce(ses.total,0),'sessions_delivered',coalesce(ses.delivered,0),
    'certificates',coalesce(cert.issued,0),'rating_average',rate.average,'rating_responses',coalesce(rate.responses,0),
    'trainers',coalesce(trn.names,''),'trainer_count',coalesce(trn.n,0))),'{}'::jsonb)
  from unnest(ids) as i(id) left join cnt on cnt.offering_id=i.id left join att on att.offering_id=i.id left join ses on ses.offering_id=i.id
    left join cert on cert.offering_id=i.id left join rate on rate.offering_id=i.id left join trn on trn.offering_id=i.id;
$$;

-- The filtered offering set behind the table and its export: id plus the sort key (open first by closing time, then not-yet-open, full, closed).
create function private.dashboard_base(search_text text,status_filter text,course_filter uuid,trainer_filter uuid,from_date date,to_date date,
  quick_filter text,as_of timestamptz) returns table(offering_id uuid,sort_rank integer,sort_ts numeric)
language plpgsql stable security definer set search_path='' as $$
declare clean_search text:=btrim(coalesce(search_text,'')); pattern text;
begin
  pattern:='%'||replace(replace(replace(clean_search,E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_')||'%';
  return query
  with occ as (select e.offering_id as oid,count(*)::integer as n from public.enrollments e where e.status in ('pending','active','completed') group by e.offering_id),
  s as (
    select o.id,o.starts_at,o.ends_at,o.registration_opens_at as opens,o.registration_closes_at as closes,
      private.registration_state(o.status,o.registration_opens_at,o.registration_closes_at,o.capacity,coalesce(occ.n,0),as_of) as state,
      private.offering_phase(o.status,o.starts_at,o.ends_at,as_of) as phase
    from public.offerings o join public.courses c on c.id=o.course_id left join occ on occ.oid=o.id
    where ((status_filter='draft' and o.status='draft') or (status_filter<>'draft' and o.status in ('published','closed')))
      and (course_filter is null or o.course_id=course_filter)
      and (trainer_filter is null or exists(select 1 from private.offering_trainers ot where ot.offering_id=o.id and ot.trainer_id=trainer_filter and ot.revoked_at is null))
      and (clean_search='' or c.title ilike pattern escape E'\\')
      and ((from_date is null and o.ends_at>=as_of-interval '90 days') or (from_date is not null and o.starts_at>=(from_date::timestamp at time zone 'Asia/Riyadh')))
      and (to_date is null or o.starts_at<((to_date+1)::timestamp at time zone 'Asia/Riyadh')))
  select s.id,case s.state when 'open' then 0 when 'not_open' then 1 when 'full' then 2 else 3 end,
    case s.state when 'open' then extract(epoch from s.closes) when 'not_open' then extract(epoch from s.opens) when 'full' then extract(epoch from s.closes)
      else -extract(epoch from coalesce(s.closes,s.starts_at)) end::numeric
  from s
  where (status_filter='' or status_filter='draft' or (status_filter='open' and s.state='open') or (status_filter in ('upcoming','running','ended') and s.phase=status_filter))
    and (quick_filter='' or (quick_filter='open' and s.state='open')
      or (quick_filter='closing72' and s.state='open' and s.closes<=as_of+interval '72 hours')
      or (quick_filter='full' and s.state='full')
      or (quick_filter='starting7' and s.phase='upcoming' and s.starts_at<=as_of+interval '7 days'));
end;$$;

-- Validation shared by the list and the export.
create function private.dashboard_check(search_text text,status_filter text,quick_filter text,row_limit integer,from_date date,to_date date) returns void
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_permission('registrations.manage') then raise exception 'Administrative access denied' using errcode='42501'; end if;
  if search_text is null or char_length(search_text)>160 or status_filter is null or status_filter not in ('','upcoming','open','running','ended','draft')
    or quick_filter is null or quick_filter not in ('','open','closing72','full','starting7') or row_limit is null or row_limit<1 or row_limit>2000
    or (from_date is not null and (from_date<date '2000-01-01' or from_date>date '2100-01-01'))
    or (to_date is not null and (to_date<date '2000-01-01' or to_date>date '2100-01-01'))
    or (from_date is not null and to_date is not null and to_date<from_date) then
    raise exception 'Invalid dashboard request' using errcode='22023';
  end if;
end;$$;

-- The table rows (offering columns + enriched figures), already in the display order.
create function private.dashboard_rows(search_text text,status_filter text,course_filter uuid,trainer_filter uuid,from_date date,to_date date,
  quick_filter text,row_limit integer,as_of timestamptz) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare ids uuid[]; extra jsonb;
begin
  select array_agg(x.offering_id order by x.sort_rank,x.sort_ts,x.offering_id) into ids from (
    select b.offering_id,b.sort_rank,b.sort_ts from private.dashboard_base(search_text,status_filter,course_filter,trainer_filter,from_date,to_date,quick_filter,as_of) b
    order by b.sort_rank,b.sort_ts,b.offering_id limit row_limit) x;
  if ids is null then return '[]'::jsonb; end if;
  extra:=private.dashboard_enriched(ids,as_of);
  return coalesce((select jsonb_agg(row_json order by ord) from (
    select u.ord,jsonb_build_object('id',o.id,'course_id',o.course_id,'course_title',c.title,'starts_at',o.starts_at,'ends_at',o.ends_at,'status',o.status,
        'phase',private.offering_phase(o.status,o.starts_at,o.ends_at,as_of),
        'registration_opens_at',o.registration_opens_at,'registration_closes_at',o.registration_closes_at,
        'capacity',o.capacity,'occupied',oc.n,'remaining',greatest(0,o.capacity-oc.n),'occupancy_percent',private.occupancy_percent(oc.n,o.capacity),
        'registration_state',private.registration_state(o.status,o.registration_opens_at,o.registration_closes_at,o.capacity,oc.n,as_of))||(extra->(o.id::text)) as row_json
    from unnest(ids) with ordinality as u(id,ord) join public.offerings o on o.id=u.id join public.courses c on c.id=o.course_id
      cross join lateral (select count(*)::integer as n from public.enrollments e where e.offering_id=o.id and e.status in ('pending','active','completed')) oc) y),'[]'::jsonb);
end;$$;

create function private.dashboard_alerts(as_of timestamptz) returns jsonb
language sql stable security definer set search_path='' as $$
  with occ as (select e.offering_id as oid,count(*)::integer as n from public.enrollments e where e.status in ('pending','active','completed') group by e.offering_id),
  s as (
    select o.id,c.title,o.starts_at,o.ends_at,o.capacity,o.status,o.registration_closes_at as closes,coalesce(occ.n,0) as occupied,
      private.registration_state(o.status,o.registration_opens_at,o.registration_closes_at,o.capacity,coalesce(occ.n,0),as_of) as state,
      exists(select 1 from private.offering_trainers ot where ot.offering_id=o.id and ot.revoked_at is null) as has_trainer,
      exists(select 1 from private.training_sessions x where x.offering_id=o.id and x.active) as has_sessions
    from public.offerings o join public.courses c on c.id=o.course_id left join occ on occ.oid=o.id where o.status='published' and o.ends_at>as_of)
  select jsonb_build_object(
    'low_fill',coalesce((select jsonb_agg(jsonb_build_object('offering_id',s.id,'course_title',s.title,'closes_at',s.closes,'occupied',s.occupied,'capacity',s.capacity,
        'occupancy_percent',private.occupancy_percent(s.occupied,s.capacity)) order by s.closes) from s
      where s.state='open' and s.closes<=as_of+interval '48 hours' and s.occupied*2<s.capacity),'[]'::jsonb),
    'incomplete',coalesce((select jsonb_agg(jsonb_build_object('offering_id',s.id,'course_title',s.title,'starts_at',s.starts_at,'no_trainer',not s.has_trainer,
        'no_sessions',not s.has_sessions) order by s.starts_at) from s where not s.has_trainer or not s.has_sessions),'[]'::jsonb),
    'starting_open',coalesce((select jsonb_agg(jsonb_build_object('offering_id',s.id,'course_title',s.title,'starts_at',s.starts_at,'closes_at',s.closes,'occupied',s.occupied,
        'capacity',s.capacity) order by s.starts_at) from s where s.state='open' and s.starts_at>as_of and s.starts_at<=as_of+interval '48 hours'),'[]'::jsonb),
    'undelivered',coalesce((select jsonb_agg(to_jsonb(u) order by u.ends_at desc) from (
      select x.id,x.title,x.starts_at,x.ends_at,x.offering_id,c.title as course_title,case when d.session_id is null then 'not_started' else 'not_ended' end as problem
      from private.training_sessions x join public.offerings o on o.id=x.offering_id join public.courses c on c.id=o.course_id
        left join private.session_deliveries d on d.session_id=x.id
      where x.active and o.status in ('published','closed') and x.ends_at<as_of and x.ends_at>as_of-interval '30 days'
        and (d.session_id is null or (d.ended_at is null and x.ends_at<as_of-interval '2 hours'))
      order by x.ends_at desc limit 20) u),'[]'::jsonb));
$$;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- The dashboard.
-- ---------------------------------------------------------------------------------------------------------------------------------------------
create function private.enrollment_dashboard(search_text text default '',status_filter text default '',course_filter uuid default null,trainer_filter uuid default null,
  from_date date default null,to_date date default null,quick_filter text default '',row_limit integer default 25) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare stamp timestamptz:=clock_timestamp(); cards jsonb; weekly jsonb; total_rows integer; rows_json jsonb; options jsonb;
begin
  perform private.dashboard_check(search_text,status_filter,quick_filter,row_limit,from_date,to_date);
  with occ as (select e.offering_id as oid,count(*)::integer as n from public.enrollments e where e.status in ('pending','active','completed') group by e.offering_id),
  s as (select o.capacity,o.ends_at,o.starts_at,o.registration_closes_at as closes,coalesce(occ.n,0) as occupied,
      private.registration_state(o.status,o.registration_opens_at,o.registration_closes_at,o.capacity,coalesce(occ.n,0),stamp) as state,
      private.offering_phase(o.status,o.starts_at,o.ends_at,stamp) as phase
    from public.offerings o left join occ on occ.oid=o.id where o.status in ('published','closed'))
  select jsonb_build_object('open_now',count(*) filter(where state='open'),
      'closing_72h',count(*) filter(where state='open' and closes<=stamp+interval '72 hours'),
      'full',count(*) filter(where state='full'),
      'starting_7d',count(*) filter(where phase='upcoming' and starts_at<=stamp+interval '7 days'),
      'seats_capacity',coalesce(sum(capacity) filter(where ends_at>stamp),0),
      'seats_occupied',coalesce(sum(occupied) filter(where ends_at>stamp),0)) into cards from s;
  cards:=cards||jsonb_build_object('seats_percent',private.occupancy_percent((cards->>'seats_occupied')::integer,(cards->>'seats_capacity')::integer));
  select jsonb_build_object('this_week',count(*) filter(where e.created_at>stamp-interval '7 days'),
      'previous_week',count(*) filter(where e.created_at<=stamp-interval '7 days' and e.created_at>stamp-interval '14 days')) into weekly
    from public.enrollments e where e.created_at>stamp-interval '14 days';
  select count(*)::integer into total_rows from private.dashboard_base(search_text,status_filter,course_filter,trainer_filter,from_date,to_date,quick_filter,stamp);
  rows_json:=private.dashboard_rows(search_text,status_filter,course_filter,trainer_filter,from_date,to_date,quick_filter,row_limit,stamp);
  select jsonb_build_object(
    'courses',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'title',c.title) order by c.title) from public.courses c where c.status<>'draft'),'[]'::jsonb),
    'trainers',coalesce((select jsonb_agg(jsonb_build_object('id',t.user_id,'name',t.display_name) order by t.display_name) from private.training_trainers t
      where t.user_id is not null),'[]'::jsonb)) into options;
  return jsonb_build_object('now',stamp,'cards',cards||jsonb_build_object('weekly',weekly),'alerts',private.dashboard_alerts(stamp),
    'rows',rows_json,'total',total_rows,'has_more',total_rows>row_limit,'options',options);
end;$$;

create function private.enrollment_dashboard_export(search_text text default '',status_filter text default '',course_filter uuid default null,trainer_filter uuid default null,
  from_date date default null,to_date date default null,quick_filter text default '') returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare stamp timestamptz:=clock_timestamp(); rows_json jsonb; exported integer; total_rows integer;
begin
  perform private.dashboard_check(search_text,status_filter,quick_filter,2000,from_date,to_date);
  if (select count(*) from private.audit_events a where a.actor_id=auth.uid() and a.action='enrollments.dashboard_export' and a.created_at>now()-interval '10 minutes')>=5 then
    raise exception 'Export temporarily limited' using errcode='PT429'; end if;
  rows_json:=private.dashboard_rows(search_text,status_filter,course_filter,trainer_filter,from_date,to_date,quick_filter,2000,stamp);
  exported:=jsonb_array_length(rows_json);
  select count(*)::integer into total_rows from private.dashboard_base(search_text,status_filter,course_filter,trainer_filter,from_date,to_date,quick_filter,stamp);
  -- The cap is never silent: the result says whether rows were left out, and the audit records it.
  perform private.write_audit('enrollments.dashboard_export',null,'تصدير جدول الدفعات',jsonb_build_object('rows',exported,'total',total_rows,'truncated',total_rows>exported,
    'search',nullif(btrim(search_text),''),'status',nullif(status_filter,''),'quick',nullif(quick_filter,''),'course_id',course_filter,'trainer_id',trainer_filter,
    'from',from_date,'to',to_date));
  return jsonb_build_object('generated_at',stamp,'rows',rows_json,'total',total_rows,'truncated',total_rows>exported);
end;$$;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- «تقرير الدفعة»
-- ---------------------------------------------------------------------------------------------------------------------------------------------
create function private.offering_report_data(target_offering uuid,stamp timestamptz) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare o public.offerings%rowtype; course_title text; occupied integer; head jsonb; summary jsonb; curve jsonb; roster jsonb; truncated boolean;
  assignments_total integer; assessments_total integer; first_day date; last_day date; open_day date;
begin
  select * into o from public.offerings where id=target_offering;
  if not found then raise exception 'Offering unavailable' using errcode='22023'; end if;
  select c.title into course_title from public.courses c where c.id=o.course_id;
  select count(*)::integer into occupied from public.enrollments e where e.offering_id=o.id and e.status in ('pending','active','completed');
  select count(*)::integer into assignments_total from private.learning_assignments g where g.offering_id=o.id;
  select count(*)::integer into assessments_total from private.learning_assessments a where a.offering_id=o.id;
  head:=jsonb_build_object('id',o.id,'course_id',o.course_id,'course_title',course_title,'starts_at',o.starts_at,'ends_at',o.ends_at,'status',o.status,
    'phase',private.offering_phase(o.status,o.starts_at,o.ends_at,stamp),'registration_opens_at',o.registration_opens_at,'registration_closes_at',o.registration_closes_at,
    'capacity',o.capacity,'occupied',occupied,'remaining',greatest(0,o.capacity-occupied),'occupancy_percent',private.occupancy_percent(occupied,o.capacity),
    'registration_state',private.registration_state(o.status,o.registration_opens_at,o.registration_closes_at,o.capacity,occupied,stamp),
    'trainers',coalesce((select string_agg(t.display_name,'، ' order by t.display_name) from private.offering_trainers ot
      join private.training_trainers t on t.user_id=ot.trainer_id where ot.offering_id=o.id and ot.revoked_at is null),''),
    'sessions_total',(select count(*)::integer from private.training_sessions x where x.offering_id=o.id and x.active),
    'sessions_delivered',(select count(*)::integer from private.training_sessions x join private.session_deliveries d on d.session_id=x.id where x.offering_id=o.id and x.active));

  with att as (select r.enrollment_id,r.seconds,r.got from private.attendance_rows(array[o.id],stamp) r),
  r as (
    select e.id as enrollment_id,e.learner_id,p.full_name,u.email::text as email,coalesce(nullif(p.phone,''),u.phone::text) as phone,e.created_at,e.status,
      case when a.seconds>0 then round(100.0*a.got/a.seconds,1) end as attendance_percent,
      (select count(*)::integer from private.learning_assignments g where g.offering_id=e.offering_id
        and private.learning_cell('assignment',g.id,e.id)->>'status' in ('awaiting','approved')) as assignments_done,
      (select count(*)::integer from private.learning_assessments s where s.offering_id=e.offering_id
        and private.learning_cell('assessment',s.id,e.id)->>'status' in ('passed','failed')) as assessments_done,
      el.value as eligibility,
      (select jsonb_build_object('id',k.id,'issued_at',k.issued_at,'verification_code',k.verification_code) from private.certificates k
        where k.enrollment_id=e.id and k.status='issued') as certificate
    from public.enrollments e join public.profiles p on p.id=e.learner_id join auth.users u on u.id=e.learner_id left join att a on a.enrollment_id=e.id
      cross join lateral (select private.certificate_eligibility(e.id) as value) el
    where e.offering_id=o.id order by lower(coalesce(p.full_name,'')),e.id limit 5001),
  shown as (select * from r order by lower(coalesce(r.full_name,'')),r.enrollment_id limit 5000)
  select coalesce(jsonb_agg(jsonb_build_object('enrollment_id',s.enrollment_id,'learner_id',s.learner_id,'full_name',s.full_name,'email',s.email,'phone',s.phone,
      'created_at',s.created_at,'status',s.status,'attendance_percent',s.attendance_percent,'assignments_done',s.assignments_done,'assessments_done',s.assessments_done,
      'eligible',coalesce((s.eligibility->>'eligible')::boolean,false),'reasons',to_jsonb(private.eligibility_reasons(s.eligibility)),'certificate',s.certificate)
      order by lower(coalesce(s.full_name,'')),s.enrollment_id),'[]'::jsonb),
    (select count(*) from r)>5000,
    jsonb_build_object('pending',count(*) filter(where s.status='pending'),'active',count(*) filter(where s.status='active'),
      'completed',count(*) filter(where s.status='completed'),'cancelled',count(*) filter(where s.status='cancelled'),
      'assignments_done',coalesce(sum(s.assignments_done) filter(where s.status<>'cancelled'),0),
      'assignments_expected',coalesce(count(*) filter(where s.status<>'cancelled'),0)*assignments_total,
      'assessments_done',coalesce(sum(s.assessments_done) filter(where s.status<>'cancelled'),0),
      'assessments_expected',coalesce(count(*) filter(where s.status<>'cancelled'),0)*assessments_total,
      'eligible',count(*) filter(where coalesce((s.eligibility->>'eligible')::boolean,false)),
      'certificates_issued',count(*) filter(where s.certificate is not null))
  into roster,truncated,summary from shown s;

  summary:=summary||jsonb_build_object('assignments_total',assignments_total,'assessments_total',assessments_total,
    'attendance_percent',(select round(100.0*sum(a.got)/nullif(sum(a.seconds),0),1) from private.attendance_rows(array[o.id],stamp) a where a.status<>'cancelled'),
    'rating_average',(select round(avg(f.rating),2) from private.learning_feedback_responses f join public.enrollments e on e.id=f.enrollment_id where e.offering_id=o.id),
    'rating_responses',(select count(*)::integer from private.learning_feedback_responses f join public.enrollments e on e.id=f.enrollment_id where e.offering_id=o.id));

  -- Daily registrations (Makkah days) from the day registration opened (or the first registration, if earlier) to the end of registration or today.
  select min((e.created_at at time zone 'Asia/Riyadh')::date),max((e.created_at at time zone 'Asia/Riyadh')::date) into first_day,last_day from public.enrollments e where e.offering_id=o.id;
  open_day:=(o.registration_opens_at at time zone 'Asia/Riyadh')::date;
  first_day:=least(coalesce(open_day,first_day),coalesce(first_day,open_day));
  last_day:=greatest(coalesce(last_day,first_day),least((stamp at time zone 'Asia/Riyadh')::date,coalesce((o.registration_closes_at at time zone 'Asia/Riyadh')::date,(stamp at time zone 'Asia/Riyadh')::date)));
  if first_day is null then curve:='[]'::jsonb;
  else
    select coalesce(jsonb_agg(jsonb_build_object('day',d.day::date,'count',coalesce(c.n,0)) order by d.day),'[]'::jsonb) into curve
    from generate_series(greatest(first_day,last_day-400)::timestamp,last_day::timestamp,interval '1 day') as d(day)
      left join (select (e.created_at at time zone 'Asia/Riyadh')::date as day,count(*)::integer as n from public.enrollments e where e.offering_id=o.id group by 1) c on c.day=d.day::date;
  end if;
  return jsonb_build_object('generated_at',stamp,'offering',head,'summary',summary,'curve',curve,'roster',roster,'roster_truncated',coalesce(truncated,false));
end;$$;

create function private.offering_report(target_offering uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_permission('registrations.manage') then raise exception 'Administrative access denied' using errcode='42501'; end if;
  if target_offering is null then raise exception 'Offering unavailable' using errcode='22023'; end if;
  return private.offering_report_data(target_offering,clock_timestamp());
end;$$;

-- Export or print: the same data, after an audit row. kind is 'csv' or 'print'.
create function private.offering_report_export(target_offering uuid,export_kind text default 'csv') returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare result jsonb;
begin
  if not private.has_permission('registrations.manage') then raise exception 'Administrative access denied' using errcode='42501'; end if;
  if target_offering is null or export_kind is null or export_kind not in ('csv','print') then raise exception 'Invalid export request' using errcode='22023'; end if;
  if (select count(*) from private.audit_events a where a.actor_id=auth.uid() and a.action in ('enrollments.report_exported','enrollments.report_printed')
      and a.created_at>now()-interval '10 minutes')>=10 then raise exception 'Export temporarily limited' using errcode='PT429'; end if;
  result:=private.offering_report_data(target_offering,clock_timestamp());
  perform private.write_audit(case export_kind when 'csv' then 'enrollments.report_exported' else 'enrollments.report_printed' end,null,
    case export_kind when 'csv' then 'تصدير تقرير الدفعة CSV' else 'طباعة تقرير الدفعة' end,
    jsonb_build_object('offering_id',target_offering,'rows',jsonb_array_length(result->'roster'),'truncated',(result->>'roster_truncated')::boolean));
  return result;
end;$$;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- «تقرير الدورة»
-- ---------------------------------------------------------------------------------------------------------------------------------------------
create function private.course_report(target_course uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare stamp timestamptz:=clock_timestamp(); ids uuid[]; extra jsonb; rows_json jsonb; summary jsonb; title text;
begin
  if not private.has_permission('registrations.manage') then raise exception 'Administrative access denied' using errcode='42501'; end if;
  select c.title into title from public.courses c where c.id=target_course;
  if target_course is null or title is null then raise exception 'Course unavailable' using errcode='22023'; end if;
  select array_agg(o.id order by o.starts_at desc,o.id) into ids from public.offerings o where o.course_id=target_course and o.status in ('published','closed','archived');
  if ids is null then
    return jsonb_build_object('generated_at',stamp,'course',jsonb_build_object('id',target_course,'title',title),'summary',jsonb_build_object('offerings',0,'enrolled',0,
      'total_capacity',0,'weighted_occupancy',null,'max_occupancy',null,'min_occupancy',null,'completion_percent',null,'certificates',0,'rating_average',null,'rating_responses',0),'rows','[]'::jsonb);
  end if;
  extra:=private.dashboard_enriched(ids,stamp);
  select coalesce(jsonb_agg(row_json order by ord),'[]'::jsonb) into rows_json from (
    select u.ord,jsonb_build_object('id',o.id,'course_id',o.course_id,'course_title',title,'starts_at',o.starts_at,'ends_at',o.ends_at,'status',o.status,
        'phase',private.offering_phase(o.status,o.starts_at,o.ends_at,stamp),
        'registration_opens_at',o.registration_opens_at,'registration_closes_at',o.registration_closes_at,
        'capacity',o.capacity,'occupied',oc.n,'remaining',greatest(0,o.capacity-oc.n),'occupancy_percent',private.occupancy_percent(oc.n,o.capacity),
        'registration_state',private.registration_state(o.status,o.registration_opens_at,o.registration_closes_at,o.capacity,oc.n,stamp))||(extra->(o.id::text)) as row_json
    from unnest(ids) with ordinality as u(id,ord) join public.offerings o on o.id=u.id
      cross join lateral (select count(*)::integer as n from public.enrollments e where e.offering_id=o.id and e.status in ('pending','active','completed')) oc) y;
  -- Occupancy is weighted: all seats taken over all seats offered (a 5-seat offering must not weigh as much as a 50-seat one).
  -- Offerings without seats take no part in it. Highest and lowest are the per-offering percentages.
  -- Completion = completed / not-cancelled enrolments, over all the course's offerings.
  select jsonb_build_object('offerings',count(*),
      'enrolled',coalesce(sum((x->>'occupied')::integer),0),
      'total_capacity',coalesce(sum((x->>'capacity')::integer) filter (where (x->>'capacity')::integer>0),0),
      'weighted_occupancy',round(100.0*sum((x->>'occupied')::integer) filter (where (x->>'capacity')::integer>0)/nullif(sum((x->>'capacity')::integer) filter (where (x->>'capacity')::integer>0),0),1),
      'max_occupancy',max((x->>'occupancy_percent')::numeric),
      'min_occupancy',min((x->>'occupancy_percent')::numeric),
      'completion_percent',round(100.0*sum((x->>'completed')::integer)/nullif(sum((x->>'pending')::integer+(x->>'active')::integer+(x->>'completed')::integer),0),1),
      'certificates',coalesce(sum((x->>'certificates')::integer),0)) into summary from jsonb_array_elements(rows_json) x;
  summary:=summary||jsonb_build_object(
    'rating_average',(select round(avg(f.rating),2) from private.learning_feedback_responses f join public.enrollments e on e.id=f.enrollment_id where e.offering_id=any(ids)),
    'rating_responses',(select count(*)::integer from private.learning_feedback_responses f join public.enrollments e on e.id=f.enrollment_id where e.offering_id=any(ids)));
  return jsonb_build_object('generated_at',stamp,'course',jsonb_build_object('id',target_course,'title',title),'summary',summary,'rows',rows_json);
end;$$;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- Public wrappers (invoker, thin) and grants.
-- ---------------------------------------------------------------------------------------------------------------------------------------------
create function public.enrollment_dashboard(search_text text default '',status_filter text default '',course_filter uuid default null,trainer_filter uuid default null,
  from_date date default null,to_date date default null,quick_filter text default '',row_limit integer default 25) returns jsonb language sql stable set search_path='' as $$
  select private.enrollment_dashboard(search_text,status_filter,course_filter,trainer_filter,from_date,to_date,quick_filter,row_limit);$$;
create function public.enrollment_dashboard_export(search_text text default '',status_filter text default '',course_filter uuid default null,trainer_filter uuid default null,
  from_date date default null,to_date date default null,quick_filter text default '') returns jsonb language sql volatile set search_path='' as $$
  select private.enrollment_dashboard_export(search_text,status_filter,course_filter,trainer_filter,from_date,to_date,quick_filter);$$;
create function public.offering_report(target_offering uuid) returns jsonb language sql stable set search_path='' as $$select private.offering_report(target_offering);$$;
create function public.offering_report_export(target_offering uuid,export_kind text default 'csv') returns jsonb language sql volatile set search_path='' as $$
  select private.offering_report_export(target_offering,export_kind);$$;
create function public.course_report(target_course uuid) returns jsonb language sql stable set search_path='' as $$select private.course_report(target_course);$$;

revoke all on function private.registration_state(text,timestamptz,timestamptz,integer,integer,timestamptz),private.offering_phase(text,timestamptz,timestamptz,timestamptz),
  private.occupancy_percent(integer,integer),private.eligibility_reasons(jsonb),private.attendance_rows(uuid[],timestamptz),private.dashboard_enriched(uuid[],timestamptz),
  private.dashboard_base(text,text,uuid,uuid,date,date,text,timestamptz),private.dashboard_check(text,text,text,integer,date,date),
  private.dashboard_rows(text,text,uuid,uuid,date,date,text,integer,timestamptz),private.dashboard_alerts(timestamptz),
  private.enrollment_dashboard(text,text,uuid,uuid,date,date,text,integer),private.enrollment_dashboard_export(text,text,uuid,uuid,date,date,text),
  private.offering_report_data(uuid,timestamptz),private.offering_report(uuid),private.offering_report_export(uuid,text),private.course_report(uuid),
  public.enrollment_dashboard(text,text,uuid,uuid,date,date,text,integer),public.enrollment_dashboard_export(text,text,uuid,uuid,date,date,text),
  public.offering_report(uuid),public.offering_report_export(uuid,text),public.course_report(uuid) from public,anon,authenticated,service_role;
grant execute on function private.enrollment_dashboard(text,text,uuid,uuid,date,date,text,integer),private.enrollment_dashboard_export(text,text,uuid,uuid,date,date,text),
  private.offering_report(uuid),private.offering_report_export(uuid,text),private.course_report(uuid),
  public.enrollment_dashboard(text,text,uuid,uuid,date,date,text,integer),public.enrollment_dashboard_export(text,text,uuid,uuid,date,date,text),
  public.offering_report(uuid),public.offering_report_export(uuid,text),public.course_report(uuid) to authenticated;
commit;

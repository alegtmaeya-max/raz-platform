-- Package 10c-3: «تقرير المدربين» and «تقرير المتدربين» (administration, section «التقارير»).
--   * trainers_report: per trainer, over a chosen period: offerings, delivered / undelivered / not-ended sessions, attendance of the trainer's offerings up to the end of the
--     period (or today if earlier), average rating, what waits for grading. Permission training.manage, checked inside. trainers_report_export: audited, rate limited CSV.
--   * learners_report: the learners list (same matching rule: private.learner_matches, same filters and keyset paging) plus overall attendance, tasks done, certificates and
--     eligibility. Permission registrations.manage, checked inside. learners_report_export: audited, rate limited, capped CSV.
-- «Done» is the definition of private.offering_report_data (10c-2): an assignment submitted (awaiting or accepted), a quiz finished (passed or failed); a test keeps the two equal.
-- Eligibility is private.certificate_eligibility itself; nothing of its rules is repeated here. Forward-only. Nothing existing is replaced.
begin;

-- Per-learner figures for a bounded list of learners, over their non-cancelled enrolments (optionally limited to one course or offering).
create function private.learner_progress(learner_ids uuid[],course_filter uuid,offering_filter uuid,as_of timestamptz)
returns table(learner_id uuid,enrollments integer,attendance_percent numeric,tasks_done integer,tasks_expected integer,certificates integer,ended integer,eligible integer,in_progress integer)
language sql stable security definer set search_path='' as $$
  with en as (
    select e.id,e.learner_id,e.offering_id from public.enrollments e join public.offerings o on o.id=e.offering_id
    where e.learner_id=any(learner_ids) and e.status<>'cancelled'
      and (course_filter is null or o.course_id=course_filter) and (offering_filter is null or e.offering_id=offering_filter)),
  att as (
    select r.enrollment_id,r.seconds,r.got from private.attendance_rows((select coalesce(array_agg(distinct en.offering_id),'{}'::uuid[]) from en),as_of) r
    where r.enrollment_id in (select en.id from en)),
  per as (
    select en.id,en.learner_id,
      ((select count(*) from private.learning_assignments g where g.offering_id=en.offering_id
          and private.learning_cell('assignment',g.id,en.id)->>'status' in ('awaiting','approved'))
        +(select count(*) from private.learning_assessments s where s.offering_id=en.offering_id
          and private.learning_cell('assessment',s.id,en.id)->>'status' in ('passed','failed')))::integer as done,
      ((select count(*) from private.learning_assignments g where g.offering_id=en.offering_id)
        +(select count(*) from private.learning_assessments s where s.offering_id=en.offering_id))::integer as expected,
      (select count(*) from private.certificates k where k.enrollment_id=en.id and k.status='issued')::integer as certs,
      coalesce((el.value->>'offering_ended')::boolean,false) as is_ended,coalesce((el.value->>'eligible')::boolean,false) as is_eligible
    from en cross join lateral (select private.certificate_eligibility(en.id) as value) el)
  select u.id,count(per.id)::integer,round(100.0*sum(att.got)/nullif(sum(att.seconds),0),1),coalesce(sum(per.done),0)::integer,coalesce(sum(per.expected),0)::integer,
    coalesce(sum(per.certs),0)::integer,count(per.id) filter(where per.is_ended)::integer,count(per.id) filter(where per.is_ended and per.is_eligible)::integer,
    count(per.id) filter(where not per.is_ended)::integer
  from unnest(learner_ids) as u(id) left join per on per.learner_id=u.id left join att on att.enrollment_id=per.id
  group by u.id;
$$;

-- The export is capped lower than the plain list export because eligibility is evaluated per enrolment (the same trade-off as the completion rate on the home page).
create function private.learners_report_export_cap() returns integer language sql immutable set search_path='' as $$select 2000$$;

create function private.learners_report(search_text text default '',course_filter uuid default null,offering_filter uuid default null,
  status_filter text default '',cursor_name text default null,cursor_id uuid default null,page_size integer default 25) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare stamp timestamptz:=clock_timestamp(); rows_json jsonb; more boolean; total bigint; options jsonb;
begin
  if not private.has_permission('registrations.manage') then raise exception 'Administrative access denied' using errcode='42501'; end if;
  if not private.learners_valid_filters(search_text,course_filter,offering_filter,status_filter) or page_size is null or page_size<1 or page_size>100
    or (cursor_name is null)<>(cursor_id is null) or char_length(coalesce(cursor_name,''))>300 then
    raise exception 'Invalid learners search' using errcode='22023'; end if;
  with page as materialized (
    select m.user_id,m.sort_name from private.learner_matches(search_text,course_filter,offering_filter,status_filter) m
    where cursor_id is null or (m.sort_name,m.user_id)>(cursor_name,cursor_id)
    order by m.sort_name,m.user_id limit page_size+1
  ), shown as materialized (select t.user_id,t.sort_name from page t order by t.sort_name,t.user_id limit page_size),
  prog as materialized (select * from private.learner_progress((select coalesce(array_agg(s.user_id),'{}'::uuid[]) from shown s),course_filter,offering_filter,stamp))
  select (select count(*) from page)>page_size,
    coalesce((select jsonb_agg(to_jsonb(x) order by x.sort_name,x.user_id) from (
      select pg.user_id,pg.sort_name,p.full_name,u.email::text as email,coalesce(nullif(p.phone,''),u.phone::text) as phone,s.status,
        (select coalesce(array_agg(g.role_name order by g.role_name),'{}'::text[]) from private.staff_role_grants g where g.user_id=pg.user_id and g.revoked_at is null) as staff_roles,
        r.enrollments,r.attendance_percent,r.tasks_done,r.tasks_expected,r.certificates,r.ended,r.eligible,r.in_progress
      from shown pg join public.profiles p on p.id=pg.user_id join private.access_subjects s on s.user_id=pg.user_id join auth.users u on u.id=pg.user_id
        join prog r on r.learner_id=pg.user_id) x),'[]')
  into more,rows_json;
  select count(*) into total from private.learner_matches(search_text,course_filter,offering_filter,status_filter);
  select jsonb_build_object(
    'courses',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'title',c.title) order by c.title) from public.courses c),'[]'),
    'offerings',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'course_id',o.course_id,'title',c.title,'starts_at',o.starts_at) order by o.starts_at desc)
      from public.offerings o join public.courses c on c.id=o.course_id),'[]')) into options;
  return jsonb_build_object('now',stamp,'learners',rows_json,'total',total,'has_more',more,'options',options,
    'next',case when more then (select jsonb_build_object('name',x->>'sort_name','id',x->>'user_id') from jsonb_array_elements(rows_json) x order by (x->>'sort_name') desc,(x->>'user_id') desc limit 1) end);
end;$$;

create function private.learners_report_export(search_text text default '',course_filter uuid default null,offering_filter uuid default null,status_filter text default '') returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare stamp timestamptz:=clock_timestamp(); rows_json jsonb; exported integer; total_rows bigint; cap integer:=private.learners_report_export_cap();
begin
  if not private.has_permission('registrations.manage') then raise exception 'Administrative access denied' using errcode='42501'; end if;
  if not private.learners_valid_filters(search_text,course_filter,offering_filter,status_filter) then raise exception 'Invalid export request' using errcode='22023'; end if;
  if (select count(*) from private.audit_events a where a.actor_id=auth.uid() and a.action='reports.learners.export' and a.created_at>now()-interval '10 minutes')>=5 then
    raise exception 'Export temporarily limited' using errcode='PT429'; end if;
  with picked as materialized (
    select m.user_id,m.sort_name from private.learner_matches(search_text,course_filter,offering_filter,status_filter) m order by m.sort_name,m.user_id limit cap),
  prog as materialized (select * from private.learner_progress((select coalesce(array_agg(x.user_id),'{}'::uuid[]) from picked x),course_filter,offering_filter,stamp))
  select coalesce(jsonb_agg(to_jsonb(y) order by y.sort_name,y.user_id),'[]') into rows_json from (
    select pk.user_id,pk.sort_name,p.full_name,u.email::text as email,coalesce(nullif(p.phone,''),u.phone::text) as phone,s.status,
      (select coalesce(array_agg(g.role_name order by g.role_name),'{}'::text[]) from private.staff_role_grants g where g.user_id=pk.user_id and g.revoked_at is null) as staff_roles,
      r.enrollments,r.attendance_percent,r.tasks_done,r.tasks_expected,r.certificates,r.ended,r.eligible,r.in_progress
    from picked pk join public.profiles p on p.id=pk.user_id join private.access_subjects s on s.user_id=pk.user_id join auth.users u on u.id=pk.user_id
      join prog r on r.learner_id=pk.user_id) y;
  exported:=jsonb_array_length(rows_json);
  select count(*) into total_rows from private.learner_matches(search_text,course_filter,offering_filter,status_filter);
  perform private.write_audit('reports.learners.export',null,'تصدير تقرير المتدربين',jsonb_build_object('rows',exported,'total',total_rows,'truncated',total_rows>exported,
    'search',nullif(btrim(search_text),''),'course_id',course_filter,'offering_id',offering_filter,'status',nullif(status_filter,'')));
  return jsonb_build_object('rows',rows_json,'total',total_rows,'truncated',total_rows>exported);
end;$$;

-- Trainer rows for [p_start, p_end): one object per trainer, with the trainer's offerings inside. No permission check here: callers check training.manage.
create function private.trainers_report_rows(p_start timestamptz,p_end timestamptz,trainer_filter uuid,include_idle boolean,stamp timestamptz,row_cap integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare as_of timestamptz:=least(p_end,stamp); result jsonb;
begin
  with t as (
    select tt.user_id,tt.display_name,tt.active from private.training_trainers tt where tt.user_id is not null and (trainer_filter is null or tt.user_id=trainer_filter)),
  po as (
    select t.user_id as trainer_id,o.id as offering_id,c.title as course_title,o.starts_at,o.ends_at
    from t join private.offering_trainers ot on ot.trainer_id=t.user_id and ot.revoked_at is null
      join public.offerings o on o.id=ot.offering_id and o.status in ('published','closed') and o.starts_at<p_end and o.ends_at>=p_start
      join public.courses c on c.id=o.course_id),
  att as (
    select r.offering_id,sum(r.got)::numeric as got,sum(r.seconds)::numeric as seconds
    from private.attendance_rows((select coalesce(array_agg(distinct po.offering_id),'{}'::uuid[]) from po),as_of) r where r.status<>'cancelled' group by r.offering_id),
  ses as (
    select po.trainer_id,po.offering_id,
      count(*) filter(where d.session_id is not null and d.ended_at is not null and d.trainer_user_id=po.trainer_id)::integer as delivered,
      count(*) filter(where d.session_id is null)::integer as undelivered,
      count(*) filter(where d.session_id is not null and d.ended_at is null and d.trainer_user_id=po.trainer_id)::integer as not_ended
    from po join private.training_sessions x on x.offering_id=po.offering_id and x.active and x.ends_at>=p_start and x.ends_at<as_of
      left join private.session_deliveries d on d.session_id=x.id
    group by po.trainer_id,po.offering_id),
  rate as (
    select f.offering_id,count(r.rating)::integer as n,coalesce(sum(r.rating),0)::numeric as total
    from private.learning_feedback_forms f join private.learning_feedback_responses r on r.form_id=f.id and r.created_at<as_of
    where f.offering_id in (select po.offering_id from po) group by f.offering_id),
  pend as (select po.trainer_id,po.offering_id,private.pending_grading(array[po.offering_id]) as p from po),
  per as (
    select po.*,coalesce(s.delivered,0) as delivered,coalesce(s.undelivered,0) as undelivered,coalesce(s.not_ended,0) as not_ended,
      a.got,a.seconds,coalesce(rt.n,0) as rating_n,coalesce(rt.total,0) as rating_total,coalesce((pe.p->>'count')::integer,0) as pending,(pe.p->>'oldest')::timestamptz as oldest
    from po left join ses s on s.trainer_id=po.trainer_id and s.offering_id=po.offering_id left join att a on a.offering_id=po.offering_id
      left join rate rt on rt.offering_id=po.offering_id left join pend pe on pe.trainer_id=po.trainer_id and pe.offering_id=po.offering_id),
  rows as (
    select t.user_id,t.display_name,t.active,count(per.offering_id)::integer as offerings,
      count(per.offering_id) filter(where per.starts_at<=stamp and per.ends_at>stamp)::integer as running,
      coalesce(sum(per.delivered),0)::integer as delivered,coalesce(sum(per.undelivered),0)::integer as undelivered,coalesce(sum(per.not_ended),0)::integer as not_ended,
      round(100.0*sum(per.got)/nullif(sum(per.seconds),0),1) as attendance_percent,
      round(sum(per.rating_total)/nullif(sum(per.rating_n),0),2) as rating_average,coalesce(sum(per.rating_n),0)::integer as rating_count,
      coalesce(sum(per.pending),0)::integer as pending,min(per.oldest) as oldest_pending,
      coalesce(jsonb_agg(jsonb_build_object('offering_id',per.offering_id,'course_title',per.course_title,'starts_at',per.starts_at,'ends_at',per.ends_at,
        'sessions_delivered',per.delivered,'sessions_undelivered',per.undelivered,'sessions_not_ended',per.not_ended,
        'attendance_percent',case when per.seconds>0 then round(100.0*per.got/per.seconds,1) end,
        'rating_average',case when per.rating_n>0 then round(per.rating_total/per.rating_n,2) end,'rating_count',per.rating_n,
        'pending',per.pending,'oldest_pending',per.oldest) order by per.starts_at desc,per.offering_id) filter(where per.offering_id is not null),'[]'::jsonb) as offering_rows
    from t left join per on per.trainer_id=t.user_id
    group by t.user_id,t.display_name,t.active
    having count(per.offering_id)>0 or (include_idle and t.active)),
  limited as (select * from rows order by lower(rows.display_name),rows.user_id limit row_cap+1)
  select jsonb_build_object('truncated',(select count(*) from limited)>row_cap,'total',(select count(*) from rows),
    'trainers',coalesce((select jsonb_agg(to_jsonb(l) order by lower(l.display_name),l.user_id) from (select * from limited order by lower(limited.display_name),limited.user_id limit row_cap) l),'[]'))
  into result;
  return result;
end;$$;

create function private.trainers_report_valid(from_date date,to_date date) returns boolean
language sql immutable set search_path='' as $$
  select from_date is not null and to_date is not null and from_date<=to_date and to_date-from_date<=366 and from_date>=date '2000-01-01' and to_date<=date '2100-01-01';
$$;

create function private.trainers_report(from_date date,to_date date,trainer_filter uuid default null,include_idle boolean default false) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare stamp timestamptz:=clock_timestamp(); p_start timestamptz; p_end timestamptz; body jsonb;
begin
  if not private.has_permission('training.manage') then raise exception 'Administrative access denied' using errcode='42501'; end if;
  if not private.trainers_report_valid(from_date,to_date) or include_idle is null
    or (trainer_filter is not null and not exists(select 1 from private.training_trainers t where t.user_id=trainer_filter)) then
    raise exception 'Invalid trainers report' using errcode='22023'; end if;
  p_start:=from_date::timestamp at time zone 'Asia/Riyadh'; p_end:=(from_date+(to_date-from_date)+1)::timestamp at time zone 'Asia/Riyadh';
  body:=private.trainers_report_rows(p_start,p_end,trainer_filter,include_idle,stamp,200);
  return body||jsonb_build_object('now',stamp,'from',from_date,'to',to_date,'attendance_until',least(p_end,stamp),
    'options',coalesce((select jsonb_agg(jsonb_build_object('id',t.user_id,'name',t.display_name) order by lower(t.display_name),t.user_id) from private.training_trainers t where t.user_id is not null),'[]'));
end;$$;

create function private.trainers_report_export(from_date date,to_date date,trainer_filter uuid default null,include_idle boolean default false) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare stamp timestamptz:=clock_timestamp(); p_start timestamptz; p_end timestamptz; body jsonb;
begin
  if not private.has_permission('training.manage') then raise exception 'Administrative access denied' using errcode='42501'; end if;
  if not private.trainers_report_valid(from_date,to_date) or include_idle is null
    or (trainer_filter is not null and not exists(select 1 from private.training_trainers t where t.user_id=trainer_filter)) then
    raise exception 'Invalid export request' using errcode='22023'; end if;
  if (select count(*) from private.audit_events a where a.actor_id=auth.uid() and a.action='reports.trainers.export' and a.created_at>now()-interval '10 minutes')>=5 then
    raise exception 'Export temporarily limited' using errcode='PT429'; end if;
  p_start:=from_date::timestamp at time zone 'Asia/Riyadh'; p_end:=(from_date+(to_date-from_date)+1)::timestamp at time zone 'Asia/Riyadh';
  body:=private.trainers_report_rows(p_start,p_end,trainer_filter,include_idle,stamp,200);
  perform private.write_audit('reports.trainers.export',null,'تصدير تقرير المدربين',jsonb_build_object('rows',jsonb_array_length(body->'trainers'),'total',body->'total',
    'truncated',body->'truncated','from',from_date,'to',to_date,'trainer_id',trainer_filter,'include_idle',include_idle));
  return body||jsonb_build_object('from',from_date,'to',to_date,'attendance_until',least(p_end,stamp));
end;$$;

create function public.learners_report(search_text text default '',course_filter uuid default null,offering_filter uuid default null,status_filter text default '',
  cursor_name text default null,cursor_id uuid default null,page_size integer default 25) returns jsonb language sql stable set search_path='' as
$$select private.learners_report(search_text,course_filter,offering_filter,status_filter,cursor_name,cursor_id,page_size);$$;
create function public.learners_report_export(search_text text default '',course_filter uuid default null,offering_filter uuid default null,status_filter text default '')
  returns jsonb language sql volatile set search_path='' as $$select private.learners_report_export(search_text,course_filter,offering_filter,status_filter);$$;
create function public.trainers_report(from_date date,to_date date,trainer_filter uuid default null,include_idle boolean default false) returns jsonb
  language sql stable set search_path='' as $$select private.trainers_report(from_date,to_date,trainer_filter,include_idle);$$;
create function public.trainers_report_export(from_date date,to_date date,trainer_filter uuid default null,include_idle boolean default false) returns jsonb
  language sql volatile set search_path='' as $$select private.trainers_report_export(from_date,to_date,trainer_filter,include_idle);$$;

revoke all on function
  private.learner_progress(uuid[],uuid,uuid,timestamptz),private.learners_report_export_cap(),private.trainers_report_rows(timestamptz,timestamptz,uuid,boolean,timestamptz,integer),
  private.trainers_report_valid(date,date),
  private.learners_report(text,uuid,uuid,text,text,uuid,integer),private.learners_report_export(text,uuid,uuid,text),
  private.trainers_report(date,date,uuid,boolean),private.trainers_report_export(date,date,uuid,boolean),
  public.learners_report(text,uuid,uuid,text,text,uuid,integer),public.learners_report_export(text,uuid,uuid,text),
  public.trainers_report(date,date,uuid,boolean),public.trainers_report_export(date,date,uuid,boolean)
  from public,anon,authenticated,service_role;
grant execute on function
  private.learners_report(text,uuid,uuid,text,text,uuid,integer),private.learners_report_export(text,uuid,uuid,text),
  private.trainers_report(date,date,uuid,boolean),private.trainers_report_export(date,date,uuid,boolean),
  public.learners_report(text,uuid,uuid,text,text,uuid,integer),public.learners_report_export(text,uuid,uuid,text),
  public.trainers_report(date,date,uuid,boolean),public.trainers_report_export(date,date,uuid,boolean) to authenticated;

commit;

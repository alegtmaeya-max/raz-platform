-- Package 10c-1: «المتدربون» in administration.
--   * learners_list: every trainee account, plus any staff member or trainer who is enrolled in a course (shown with a role badge); keyset (cursor) pagination, search by name/e-mail/phone, filters by course, offering and
--     enrolment status; columns: enrolments, last activity, issued certificates. Permission registrations.manage, checked inside.
--   * learner_detail: one trainee with the enrolments, attendance per session, quizzes and assignments, certificates and support tickets.
--   * learners_export: the CSV of the current list with the same filters; audited, rate limited (like the users export), capped at 5000 rows
--     and says when the cap left rows out (truncated).
-- Forward-only. Nothing existing is replaced.
begin;

-- The one matching rule used by the list and the export, so both always agree.
create function private.learner_matches(search_text text,course_filter uuid,offering_filter uuid,status_filter text)
returns table(user_id uuid,sort_name text,full_name text,created_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare clean_search text:=btrim(coalesce(search_text,'')); search_pattern text;
begin
  search_pattern:='%'||replace(replace(replace(clean_search,E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_')||'%';
  return query
    select s.user_id,lower(coalesce(p.full_name,'')),p.full_name,s.created_at
    from private.access_subjects s join public.profiles p on p.id=s.user_id join auth.users u on u.id=s.user_id
    where u.deleted_at is null
      and (not exists(select 1 from private.staff_role_grants g where g.user_id=s.user_id and g.revoked_at is null)
        or exists(select 1 from public.enrollments se where se.learner_id=s.user_id))
      and (clean_search='' or p.full_name ilike search_pattern escape E'\\' or u.email ilike search_pattern escape E'\\'
        or p.phone ilike search_pattern escape E'\\' or u.phone ilike search_pattern escape E'\\' or s.user_id::text=lower(clean_search))
      and ((course_filter is null and offering_filter is null and status_filter='') or exists(
        select 1 from public.enrollments e join public.offerings o on o.id=e.offering_id
        where e.learner_id=s.user_id and (course_filter is null or o.course_id=course_filter)
          and (offering_filter is null or e.offering_id=offering_filter) and (status_filter='' or e.status=status_filter)));
end;$$;

-- The export cap lives in one place (so it is easy to see and to test).
create function private.learners_export_cap() returns integer language sql immutable set search_path='' as $$select 5000$$;

create function private.learners_valid_filters(search_text text,course_filter uuid,offering_filter uuid,status_filter text) returns boolean
language sql immutable set search_path='' as $$
  select search_text is not null and char_length(search_text)<=160 and status_filter is not null
    and status_filter in ('','pending','active','completed','cancelled');
$$;

create function private.learners_list(search_text text default '',course_filter uuid default null,offering_filter uuid default null,
  status_filter text default '',cursor_name text default null,cursor_id uuid default null,page_size integer default 25) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare rows_json jsonb; more boolean; total bigint; options jsonb;
begin
  if not private.has_permission('registrations.manage') then raise exception 'Administrative access denied' using errcode='42501'; end if;
  if not private.learners_valid_filters(search_text,course_filter,offering_filter,status_filter) or page_size is null or page_size<1 or page_size>100
    or (cursor_name is null)<>(cursor_id is null) or char_length(coalesce(cursor_name,''))>300 then
    raise exception 'Invalid learners search' using errcode='22023'; end if;
  -- One more row than the page shows tells whether another page exists; the cursor is the last row shown (keyset, not offset).
  with page as materialized (
    select m.user_id,m.sort_name from private.learner_matches(search_text,course_filter,offering_filter,status_filter) m
    where cursor_id is null or (m.sort_name,m.user_id)>(cursor_name,cursor_id)
    order by m.sort_name,m.user_id limit page_size+1
  ), shown as (select t.user_id,t.sort_name from page t order by t.sort_name,t.user_id limit page_size)
  select (select count(*) from page)>page_size,
    coalesce((select jsonb_agg(to_jsonb(x) order by x.sort_name,x.user_id) from (
      select pg.user_id,pg.sort_name,p.full_name,u.email::text as email,coalesce(nullif(p.phone,''),u.phone::text) as phone,s.status,u.last_sign_in_at,
        (select coalesce(array_agg(g.role_name order by g.role_name),'{}'::text[]) from private.staff_role_grants g where g.user_id=pg.user_id and g.revoked_at is null) as staff_roles,
        (select count(*)::integer from public.enrollments e where e.learner_id=pg.user_id) as enrollments,
        (select count(*)::integer from private.certificates c join public.enrollments e on e.id=c.enrollment_id where e.learner_id=pg.user_id and c.status='issued') as certificates,
        nullif(greatest(u.last_sign_in_at,
          (select max(e.created_at) from public.enrollments e where e.learner_id=pg.user_id),
          (select max(x.submitted_at) from private.learning_submissions x join public.enrollments e on e.id=x.enrollment_id where e.learner_id=pg.user_id),
          (select max(x.started_at) from private.learning_attempts x join public.enrollments e on e.id=x.enrollment_id where e.learner_id=pg.user_id)),'-infinity') as last_activity
      from shown pg join public.profiles p on p.id=pg.user_id join private.access_subjects s on s.user_id=pg.user_id join auth.users u on u.id=pg.user_id) x),'[]')
  into more,rows_json;
  select count(*) into total from private.learner_matches(search_text,course_filter,offering_filter,status_filter);
  select jsonb_build_object(
    'courses',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'title',c.title) order by c.title) from public.courses c),'[]'),
    'offerings',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'course_id',o.course_id,'title',c.title,'starts_at',o.starts_at) order by o.starts_at desc)
      from public.offerings o join public.courses c on c.id=o.course_id),'[]')) into options;
  return jsonb_build_object('learners',rows_json,'total',total,'has_more',more,'options',options,
    'next',case when more then (select jsonb_build_object('name',x->>'sort_name','id',x->>'user_id') from jsonb_array_elements(rows_json) x order by (x->>'sort_name') desc,(x->>'user_id') desc limit 1) end);
end;$$;

create function private.learner_detail(target uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not private.has_permission('registrations.manage') then raise exception 'Administrative access denied' using errcode='42501'; end if;
  if target is null or not exists(select 1 from private.access_subjects s join auth.users u on u.id=s.user_id where s.user_id=target and u.deleted_at is null)
    or (exists(select 1 from private.staff_role_grants g where g.user_id=target and g.revoked_at is null)
      and not exists(select 1 from public.enrollments se where se.learner_id=target)) then
    raise exception 'Learner unavailable' using errcode='22023'; end if;
  select jsonb_build_object(
    'profile',(select jsonb_build_object('id',s.user_id,'full_name',p.full_name,'email',u.email::text,'phone',coalesce(nullif(p.phone,''),u.phone::text),
        'status',s.status,'created_at',s.created_at,'last_sign_in_at',u.last_sign_in_at,
        'staff_roles',(select coalesce(array_agg(g.role_name order by g.role_name),'{}'::text[]) from private.staff_role_grants g where g.user_id=s.user_id and g.revoked_at is null))
      from private.access_subjects s join public.profiles p on p.id=s.user_id join auth.users u on u.id=s.user_id where s.user_id=target),
    'enrollments',coalesce((select jsonb_agg(jsonb_build_object(
        'id',e.id,'status',e.status,'created_at',e.created_at,'offering_id',o.id,'course_title',c.title,'starts_at',o.starts_at,'ends_at',o.ends_at,
        'attendance',coalesce((select jsonb_agg(jsonb_build_object('session_id',x.id,'title',x.title,'starts_at',x.starts_at,'ends_at',x.ends_at,
            'recorded',a.session_id is not null and a.session_version=x.version,
            'attended_seconds',case when a.session_version=x.version then a.attended_seconds else 0 end,
            'scheduled_seconds',greatest(0,floor(extract(epoch from x.ends_at))-ceil(extract(epoch from x.starts_at)))::bigint) order by x.starts_at,x.id)
          from private.training_sessions x left join private.learning_attendance a on a.session_id=x.id and a.enrollment_id=e.id
          where x.offering_id=e.offering_id and x.active),'[]'),
        'assignments',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'title',g.title,'full',g.max_score,'cell',private.learning_cell('assignment',g.id,e.id)) order by g.due_at,g.id)
          from private.learning_assignments g where g.offering_id=e.offering_id),'[]'),
        'assessments',coalesce((select jsonb_agg(jsonb_build_object('id',a2.id,'title',a2.title,'cell',private.learning_cell('assessment',a2.id,e.id)) order by a2.available_from,a2.id)
          from private.learning_assessments a2 where a2.offering_id=e.offering_id),'[]'),
        'certificates',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'status',k.status,'issued_at',k.issued_at,'verification_code',k.verification_code) order by k.issued_at desc)
          from private.certificates k where k.enrollment_id=e.id),'[]')) order by o.starts_at desc,e.id)
      from public.enrollments e join public.offerings o on o.id=e.offering_id join public.courses c on c.id=o.course_id where e.learner_id=target),'[]'),
    'tickets',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'subject',t.subject,'status',t.status,'created_at',t.created_at,'updated_at',t.updated_at) order by t.updated_at desc)
      from private.support_tickets t where t.owner_id=target),'[]')) into result;
  return result;
end;$$;

create function private.learners_export(search_text text default '',course_filter uuid default null,offering_filter uuid default null,status_filter text default '') returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare rows_json jsonb; exported integer; total_rows bigint;
begin
  if not private.has_permission('registrations.manage') then raise exception 'Administrative access denied' using errcode='42501'; end if;
  if not private.learners_valid_filters(search_text,course_filter,offering_filter,status_filter) then raise exception 'Invalid export request' using errcode='22023'; end if;
  if (select count(*) from private.audit_events a where a.actor_id=auth.uid() and a.action='learners.export' and a.created_at>now()-interval '10 minutes')>=5 then
    raise exception 'Export temporarily limited' using errcode='PT429'; end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.sort_name,x.user_id),'[]') into rows_json from (
    select m.user_id,m.sort_name,m.full_name,u.email::text as email,coalesce(nullif(p.phone,''),u.phone::text) as phone,s.status,s.created_at,u.last_sign_in_at,
      (select coalesce(array_agg(g.role_name order by g.role_name),'{}'::text[]) from private.staff_role_grants g where g.user_id=m.user_id and g.revoked_at is null) as staff_roles,
      (select count(*)::integer from public.enrollments e where e.learner_id=m.user_id) as enrollments,
      (select count(*)::integer from private.certificates c join public.enrollments e on e.id=c.enrollment_id where e.learner_id=m.user_id and c.status='issued') as certificates
    from private.learner_matches(search_text,course_filter,offering_filter,status_filter) m
    join public.profiles p on p.id=m.user_id join private.access_subjects s on s.user_id=m.user_id join auth.users u on u.id=m.user_id
    order by m.sort_name,m.user_id limit private.learners_export_cap()) x;
  exported:=jsonb_array_length(rows_json);
  select count(*) into total_rows from private.learner_matches(search_text,course_filter,offering_filter,status_filter);
  -- The cap is never silent: the result says whether rows were left out, and the audit records it.
  perform private.write_audit('learners.export',null,'تصدير قائمة المتدربين',jsonb_build_object('rows',exported,'total',total_rows,'truncated',total_rows>exported,
    'search',nullif(btrim(search_text),''),'course_id',course_filter,'offering_id',offering_filter,'status',nullif(status_filter,'')));
  return jsonb_build_object('rows',rows_json,'total',total_rows,'truncated',total_rows>exported);
end;$$;

create function public.learners_list(search_text text default '',course_filter uuid default null,offering_filter uuid default null,status_filter text default '',
  cursor_name text default null,cursor_id uuid default null,page_size integer default 25) returns jsonb language sql stable set search_path='' as $$
  select private.learners_list(search_text,course_filter,offering_filter,status_filter,cursor_name,cursor_id,page_size);$$;
create function public.learner_detail(target uuid) returns jsonb language sql stable set search_path='' as $$select private.learner_detail(target);$$;
create function public.learners_export(search_text text default '',course_filter uuid default null,offering_filter uuid default null,status_filter text default '')
  returns jsonb language sql volatile set search_path='' as $$select private.learners_export(search_text,course_filter,offering_filter,status_filter);$$;

revoke all on function private.learners_export_cap(),private.learner_matches(text,uuid,uuid,text),private.learners_valid_filters(text,uuid,uuid,text),
  private.learners_list(text,uuid,uuid,text,text,uuid,integer),private.learner_detail(uuid),private.learners_export(text,uuid,uuid,text),
  public.learners_list(text,uuid,uuid,text,text,uuid,integer),public.learner_detail(uuid),public.learners_export(text,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function private.learners_list(text,uuid,uuid,text,text,uuid,integer),private.learner_detail(uuid),private.learners_export(text,uuid,uuid,text),
  public.learners_list(text,uuid,uuid,text,text,uuid,integer),public.learner_detail(uuid),public.learners_export(text,uuid,uuid,text) to authenticated;
commit;

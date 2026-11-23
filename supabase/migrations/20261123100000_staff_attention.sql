-- Dashboard "needs your attention" summary (UX refresh, 23 Nov 2026).
-- Read-only: every list is bounded and scoped by the same rules as the screens it
-- links to (learning_editor for offerings, training_admin for certificates,
-- support role for the shared ticket queue). No learner text or names are returned.
begin;
create function private.staff_attention() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare grading jsonb:='[]'; ready jsonb:='[]'; upcoming jsonb:='[]'; tickets jsonb:=null;
begin
  if not (private.has_staff_role('training_admin') or private.has_staff_role('trainer') or private.has_staff_role('support')
    or private.has_staff_role('system_admin') or private.has_staff_role('finance')) then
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

  if private.has_staff_role('training_admin') then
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

  if private.has_staff_role('support') then
    select jsonb_build_object('waiting',count(*)::integer,'oldest',min(t.updated_at)) into tickets
    from private.support_tickets t
    where t.status='open' and (t.assigned_to=auth.uid() or not private.support_assignment_active(t.assigned_to));
  end if;

  return jsonb_build_object('grading',grading,'certificates',ready,'sessions',upcoming,'support',tickets);
end;$$;
create function public.staff_attention() returns jsonb language sql stable set search_path='' as $$select private.staff_attention();$$;
revoke all on function private.staff_attention(),public.staff_attention() from public,anon,authenticated,service_role;
grant execute on function private.staff_attention(),public.staff_attention() to authenticated;
commit;

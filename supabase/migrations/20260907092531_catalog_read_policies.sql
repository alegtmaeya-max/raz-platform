-- Keep one SELECT policy per role without changing catalog visibility.
begin;

alter policy courses_public on public.courses to anon;
alter policy courses_enrolled on public.courses rename to courses_authenticated;
alter policy courses_authenticated on public.courses using (
  status = 'published' or (select private.is_enrolled_in_course(courses.id))
);

alter policy offerings_public on public.offerings to anon;
alter policy offerings_enrolled on public.offerings rename to offerings_authenticated;
alter policy offerings_authenticated on public.offerings using (
  (status = 'published' and exists (
    select 1 from public.courses c where c.id = course_id and c.status = 'published'
  ))
  or exists (
    select 1 from public.enrollments e
    where e.offering_id = offerings.id
      and e.learner_id = (select auth.uid())
      and e.status in ('active','completed')
  )
);

commit;

-- Keep the terms offered to future learners aligned with the current course
-- title while preserving every learner's already accepted immutable snapshot.
begin;

create or replace function private.training_refresh_course_terms() returns trigger
language plpgsql security definer set search_path='' as $$
declare target_offering uuid;
begin
  perform pg_advisory_xact_lock(741923,1);
  for target_offering in
    select id
    from public.offerings
    where course_id=new.id and status<>'archived'
    order by id
  loop
    perform private.training_terms_snapshot(target_offering);
  end loop;
  return null;
end;
$$;

drop trigger if exists training_course_title_terms_refresh on public.courses;
create trigger training_course_title_terms_refresh
after update of title on public.courses
for each row
when (old.title is distinct from new.title)
execute function private.training_refresh_course_terms();

revoke all on function private.training_refresh_course_terms()
  from public,anon,authenticated,service_role;

commit;

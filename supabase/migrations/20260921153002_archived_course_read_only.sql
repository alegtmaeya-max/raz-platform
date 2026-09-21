-- Archived courses are preserved as read-only records. Restoring the status to draft
-- is the only permitted path before editing their operational content.
create or replace function private.training_reject_archived_course_update() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.status = 'archived' and new.status = 'archived' and (
    new.slug is distinct from old.slug
    or new.title is distinct from old.title
    or new.summary is distinct from old.summary
    or new.outcomes is distinct from old.outcomes
    or new.audience is distinct from old.audience
    or new.prerequisites is distinct from old.prerequisites
    or new.category_id is distinct from old.category_id
  ) then
    raise exception 'Archived course must be restored before editing' using errcode='23514';
  end if;
  return new;
end;
$$;

drop trigger if exists training_archived_course_read_only on public.courses;
create trigger training_archived_course_read_only
before update on public.courses
for each row execute function private.training_reject_archived_course_update();

revoke all on function private.training_reject_archived_course_update() from public, anon, authenticated, service_role;

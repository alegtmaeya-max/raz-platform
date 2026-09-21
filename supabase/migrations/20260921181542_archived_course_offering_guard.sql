-- An archived course is a read-only parent for authenticated platform
-- mutations. Trusted restore/import work can still rebuild historical rows.
begin;

create or replace function private.training_reject_archived_course_offering_insert() returns trigger
language plpgsql set search_path='' as $$
begin
  if current_user='authenticated' and auth.uid() is not null
    and exists(select 1 from public.courses c where c.id=new.course_id and c.status='archived') then
    raise exception 'Archived course cannot receive new offerings' using errcode='23514';
  end if;
  return new;
end;
$$;

drop trigger if exists training_archived_course_offering_insert on public.offerings;
create trigger training_archived_course_offering_insert
before insert on public.offerings
for each row execute function private.training_reject_archived_course_offering_insert();

revoke all on function private.training_reject_archived_course_offering_insert()
  from public, anon, authenticated, service_role;

commit;

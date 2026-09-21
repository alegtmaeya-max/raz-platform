-- Archived offerings are preserved as read-only records. Status restoration is the only
-- permitted update while the old row is archived; normal editing resumes after restoration.
create or replace function private.training_reject_archived_offering_update() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.status = 'archived' and new.status = 'archived' then
    raise exception 'Archived offering must be restored before editing' using errcode='23514';
  end if;
  return new;
end;
$$;

drop trigger if exists training_archived_offering_read_only on public.offerings;
create trigger training_archived_offering_read_only
before update on public.offerings
for each row execute function private.training_reject_archived_offering_update();

revoke all on function private.training_reject_archived_offering_update() from public, anon, authenticated, service_role;

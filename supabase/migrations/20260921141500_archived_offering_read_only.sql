-- Archived offerings are preserved as read-only records. Status restoration is the only
-- permitted path for editing operational fields; internal terms snapshots stay writable.
create or replace function private.training_reject_archived_offering_update() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.status = 'archived' and new.status = 'archived' and (
    new.course_id is distinct from old.course_id
    or new.starts_at is distinct from old.starts_at
    or new.ends_at is distinct from old.ends_at
    or new.registration_opens_at is distinct from old.registration_opens_at
    or new.registration_closes_at is distinct from old.registration_closes_at
    or new.delivery_mode is distinct from old.delivery_mode
    or new.location is distinct from old.location
    or new.price_halalas is distinct from old.price_halalas
    or new.capacity is distinct from old.capacity
    or new.attendance_threshold_bps is distinct from old.attendance_threshold_bps
    or new.completion_requirements is distinct from old.completion_requirements
  ) then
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

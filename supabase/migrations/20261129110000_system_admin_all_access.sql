-- Package 8, part 1 (29 Nov 2026): the system administrator passes every role check.
-- Enforced here (not only in the UI): has_staff_role() and is_assigned_trainer() accept an active system_admin grant.
-- Separation-of-duties rules that compare the actor with the subject (for example no self certification) and the
-- administrative mutation lock / last-administrator protection are unchanged. Part 3 replaces role checks with
-- permissions; system_admin stays "all permissions" there.
begin;
create or replace function private.has_staff_role(required_role text) returns boolean
language sql stable security definer set search_path = '' as $$
  select required_role is not null and private.staff_verified() and exists (
    select 1 from private.staff_role_grants g where g.user_id = auth.uid() and g.revoked_at is null
      and (g.role_name = required_role or g.role_name = 'system_admin')
  );
$$;

create or replace function private.is_assigned_trainer(target_offering uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.staff_verified() and (
    exists (select 1 from private.staff_role_grants g where g.user_id = auth.uid() and g.revoked_at is null and g.role_name = 'system_admin')
    or (private.has_staff_role('trainer') and exists (
      select 1 from private.offering_trainers t where t.trainer_id = auth.uid()
        and t.offering_id = target_offering and t.revoked_at is null))
  );
$$;
commit;

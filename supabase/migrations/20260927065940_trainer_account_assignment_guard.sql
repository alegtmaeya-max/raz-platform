-- Keep published training delivery internally consistent when staff access changes.
-- Administrative and training mutations share the same advisory lock, so these
-- checks cannot race a trainer assignment or offering transition.
begin;

create function private.training_account_has_live_assignment(target_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(
    select 1
      from private.training_trainers trainer
      join private.training_assignments assignment
        on assignment.trainer_id = trainer.id and assignment.active
      join public.offerings offering
        on offering.id = assignment.offering_id
       and offering.status in ('published', 'closed')
    where trainer.user_id = target_user
  );
$$;
revoke all on function private.training_account_has_live_assignment(uuid)
  from public, anon, authenticated, service_role;

create function private.prevent_assigned_trainer_role_revocation() returns trigger
language plpgsql volatile security definer set search_path = '' as $$
begin
  if old.role_name = 'trainer'
    and old.revoked_at is null
    and new.revoked_at is not null
    and private.training_account_has_live_assignment(old.user_id) then
    raise exception 'Unassign trainer from published offerings before revoking trainer role'
      using errcode = '23514', hint = 'RAZ_TRAINER_ROLE_ASSIGNED';
  end if;
  return new;
end;
$$;
revoke all on function private.prevent_assigned_trainer_role_revocation()
  from public, anon, authenticated, service_role;
create trigger prevent_assigned_trainer_role_revocation
before update of revoked_at on private.staff_role_grants
for each row execute function private.prevent_assigned_trainer_role_revocation();

create function private.prevent_assigned_trainer_account_disable() returns trigger
language plpgsql volatile security definer set search_path = '' as $$
begin
  if old.status = 'active'
    and new.status <> 'active'
    and private.training_account_has_live_assignment(old.user_id) then
    raise exception 'Unassign trainer from published offerings before disabling account'
      using errcode = '23514', hint = 'RAZ_TRAINER_ACCOUNT_ASSIGNED';
  end if;
  return new;
end;
$$;
revoke all on function private.prevent_assigned_trainer_account_disable()
  from public, anon, authenticated, service_role;
create trigger prevent_assigned_trainer_account_disable
before update of status on private.access_subjects
for each row execute function private.prevent_assigned_trainer_account_disable();

commit;

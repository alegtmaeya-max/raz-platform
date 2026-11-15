-- Owner decision (15 Nov 2026): staff sign in with email and password only; the
-- TOTP second factor is removed permanently. Staff authority still requires an
-- active, unrevoked session, an active access subject, a confirmed work email
-- and an unrevoked role grant. MFA tables stay for history and are no longer read.
-- No audit row is written here so upgrades keep existing audit history byte-identical;
-- the decision is recorded in docs/STAFF-SETUP.md and docs/RAZ-CONTINUATION.md.
begin;
create or replace function private.staff_verified() returns boolean
language sql stable security definer set search_path='' as $$
  select private.subject_active()
    and exists(select 1 from auth.users u where u.id=auth.uid()
      and nullif(btrim(u.email),'') is not null and u.email_confirmed_at is not null);
$$;

-- Sensitive actions keep their call sites; "recent verification" now means the
-- same verified staff session, so every existing authorization path stays intact.
create or replace function private.mfa_recent() returns boolean
language sql stable security definer set search_path='' as $$
  select private.staff_verified();
$$;
commit;

-- Package 7d (launch readiness review, item 12): remove the retired TOTP machinery. Owner approved the deletion on 2026-12-22.
-- Read-only checks on the live database before writing this: no other function, view, policy or trigger refers to any object below
-- (the five functions that mention MFA only call private.mfa_recent(), which is kept: it is an alias of private.staff_verified()).
-- Forward-only. Rows lost: the old TOTP policy, trusted-factor and attempt records (1 row each); no user data, audit events or roles.
drop function if exists public.staff_mfa_begin(uuid, uuid, uuid, bigint);
drop function if exists public.staff_mfa_finish(uuid, text, bigint);
drop function if exists public.staff_mfa_abort(uuid);
drop function if exists private.staff_mfa_begin(uuid, uuid, uuid, bigint);
drop function if exists private.staff_mfa_finish(uuid, text, bigint);
drop function if exists private.staff_mfa_abort(uuid);
drop function if exists private.approve_staff_mfa_recovery(uuid, uuid, text);
drop function if exists private.enable_staff_mfa_confirmation(text);
drop function if exists private.mfa_subject_session_active(uuid, uuid);
drop table if exists private.staff_mfa_used_codes;
drop table if exists private.staff_mfa_confirmations;
drop table if exists private.staff_mfa_attempts;
drop table if exists private.staff_mfa_trusted_factors;
drop table if exists private.staff_mfa_policy;

-- DRAFT ONLY: this is deliberately outside supabase/migrations.
-- Do not execute before every Production/Preview consumer uses the bounded RPCs.
-- Rollout gate:
-- 1. Apply the additive bounded_public_catalog migration.
-- 2. Deploy and verify catalog search/pagination and single-course details on
--    every deployment still used by visitors. Confirm no training_catalog calls.
-- 3. Generate a separate reviewed retirement migration, then execute this change.
-- 4. Check both old RPC signatures deny anon/authenticated; new RPCs still work.
-- An old application cannot be rolled back after this gate without temporarily
-- restoring the old grants and reopening the unbounded catalog finding.
begin;
revoke all on function public.training_catalog(),private.training_catalog()
  from public,anon,authenticated,service_role;
commit;

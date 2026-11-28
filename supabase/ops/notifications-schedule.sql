-- Scheduling for the email outbox. NOT a migration: it needs pg_cron/pg_net and two
-- per-environment secrets, so it is applied by hand, per environment, with approval.
-- Enabled on qa first; dev/production only after the owner approves.
--
-- Before running, store the Edge Function URL and a shared secret in Vault (names below):
--   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/send-notifications','notifications_function_url');
--   select vault.create_secret('<random 32+ char value>','notifications_function_secret');
-- The same secret is set on the function: supabase secrets set NOTIFICATIONS_SECRET=<value>.
-- The email provider key (RESEND_API_KEY) lives only in Edge Function secrets, never in the database.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.schedule('raz-notifications-send','* * * * *',$$
  select net.http_post(
    url:=(select decrypted_secret from vault.decrypted_secrets where name='notifications_function_url'),
    headers:=jsonb_build_object('content-type','application/json','x-notifications-secret',(select decrypted_secret from vault.decrypted_secrets where name='notifications_function_secret')),
    body:='{}'::jsonb,timeout_milliseconds:=20000);
$$);
select cron.schedule('raz-notifications-reminders','*/15 * * * *','select private.notification_enqueue_session_reminders();');
select cron.schedule('raz-notifications-cleanup','17 3 * * *','select private.notification_cleanup();');

-- One-time step of the notification activation procedure, run once per environment
-- BEFORE the schedule (notifications-schedule.sql) is turned on for that environment.
-- Marks everything queued so far as expired so the first run never sends a backlog that
-- built up while sending was disabled. Rows created afterwards are sent normally.
-- Idempotent: running it again before activation only touches rows still queued.
begin;
with swept as (
  update private.notification_outbox
  set status='expired',locked_until=null,last_error='expired: backlog before activation'
  where status in ('pending','sending') returning 1)
select count(*) as expired_before_activation from swept;
commit;

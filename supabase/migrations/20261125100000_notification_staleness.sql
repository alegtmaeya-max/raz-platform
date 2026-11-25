-- Stale notification guard (25 Nov 2026). Forward migration; earlier migrations are unchanged.
-- Before any row is claimed for sending, rows that are no longer worth sending are marked
-- 'expired' and never delivered:
--   * a session_reminder whose session has already started;
--   * any queued row older than 6 hours (for example a backlog built up before sending was enabled).
-- Expired rows are kept for 30 days for diagnosis, then removed by the nightly cleanup.
begin;
alter table private.notification_outbox drop constraint notification_outbox_status_check;
alter table private.notification_outbox add constraint notification_outbox_status_check check(status in ('pending','sending','sent','failed','expired'));

create or replace function private.notification_expire_stale() returns integer
language plpgsql volatile security definer set search_path='' as $$
declare expired integer;
begin
  with stale as (
    select id from private.notification_outbox
    where status in ('pending','sending')
      and (created_at<clock_timestamp()-interval '6 hours'
        or (kind='session_reminder' and (payload->>'starts_at')::timestamptz<=clock_timestamp()))
    for update skip locked),
  gone as (
    update private.notification_outbox o set status='expired',locked_until=null,last_error='expired: no longer relevant'
    from stale where o.id=stale.id returning 1)
  select count(*) into expired from gone;
  return expired;
end;$$;
revoke all on function private.notification_expire_stale() from public,anon,authenticated,service_role;

create or replace function private.notification_claim(batch integer default 20) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare result jsonb;
begin
  if batch is null or batch not between 1 and 50 then raise exception 'Invalid batch' using errcode='22023'; end if;
  perform private.notification_expire_stale();
  with due as (
    select id from private.notification_outbox
    where (status='pending' and next_attempt_at<=clock_timestamp()) or (status='sending' and locked_until<=clock_timestamp())
    order by next_attempt_at,id limit batch for update skip locked),
  claimed as (
    update private.notification_outbox o set status='sending',attempts=o.attempts+1,locked_until=clock_timestamp()+interval '5 minutes'
    from due where o.id=due.id returning o.*)
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'kind',c.kind,'payload',c.payload,'attempts',c.attempts,
      'email',u.email,'name',nullif(p.full_name,''))),'[]') into result
  from claimed c join public.profiles p on p.id=c.user_id
  left join auth.users u on u.id=c.user_id and u.email_confirmed_at is not null and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp());
  return result;
end;$$;

create or replace function private.notification_cleanup() returns integer language plpgsql volatile security definer set search_path='' as $$
declare removed integer;
begin
  with gone as (delete from private.notification_outbox
    where (status in ('sent','expired') and created_at<clock_timestamp()-interval '30 days') or (status='failed' and created_at<clock_timestamp()-interval '90 days') returning 1)
  select count(*) into removed from gone;
  return removed;
end;$$;

create or replace function private.notification_health() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not (private.has_staff_role('system_admin') or private.has_staff_role('training_admin')) then
    raise exception 'Administrator access required' using errcode='42501'; end if;
  return jsonb_build_object(
    'pending',(select count(*) from private.notification_outbox where status in ('pending','sending')),
    'failed',(select count(*) from private.notification_outbox where status='failed'),
    'expired',(select count(*) from private.notification_outbox where status='expired'),
    'recent_failures',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind,'attempts',f.attempts,'error',f.last_error,'created_at',f.created_at) order by f.created_at desc)
      from (select * from private.notification_outbox where status='failed' order by created_at desc limit 20) f),'[]'));
end;$$;
commit;

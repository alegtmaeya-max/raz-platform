-- Bound successful audit reads and the audit records those reads create.
-- Shared by every session/RPC entry point for the authenticated actor.
-- No new counter table, client-supplied identity, or quota on emergency sign-out.
create index audit_events_actor_reads_idx
  on private.audit_events(actor_id, created_at desc) where action = 'audit.read';

create or replace function private.admin_list_audit()
returns table(id uuid,actor_id uuid,action text,target_user_id uuid,reason text,created_at timestamptz,details jsonb)
language plpgsql volatile security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  checked_at timestamptz;
  recent_reads integer;
begin
  if not private.has_staff_role('system_admin') then
    raise exception 'Administrative access denied' using errcode = '42501';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Audit read requires read committed isolation' using errcode = '25000';
  end if;
  -- If transaction overrides are enabled in PostgREST, a dry-run could return
  -- rows while rolling back the audit entry that accounts for this read.
  -- Reject that request independently of the provider's override setting.
  if coalesce(nullif(current_setting('request.headers', true), '')::jsonb ->> 'prefer', '')
    ~* '(^|,)\s*tx\s*=\s*rollback\s*(,|$)' then
    raise exception 'Audit read requires a committed request' using errcode = '22023';
  end if;
  -- A separate per-actor lock rejects concurrency immediately instead of
  -- queuing readers behind administrative mutations or another audit read.
  if not pg_try_advisory_xact_lock(741924, hashtext(actor::text)) then
    raise exception 'Audit read temporarily limited' using errcode = 'PT429';
  end if;
  if not private.has_staff_role('system_admin') then
    raise exception 'Administrative access denied' using errcode = '42501';
  end if;
  checked_at := clock_timestamp();
  select count(*) into recent_reads from (
    select 1 from private.audit_events a
    where a.actor_id = actor and a.action = 'audit.read'
      and a.created_at > checked_at - interval '60 seconds'
    limit 30
  ) recent;
  if recent_reads >= 30 then
    raise exception 'Audit read temporarily limited' using errcode = 'PT429';
  end if;
  -- Use wall-clock time so a transaction begun earlier cannot backdate a read
  -- outside its quota window. Preserve the existing append-only audit contract.
  insert into private.audit_events(actor_id,actor_type,session_id,action,reason,created_at,details)
    values(actor,'user',private.current_session_id(),'audit.read',
      'Administrator viewed audit log',checked_at,'{}'::jsonb);
  return query select a.id,a.actor_id,a.action,a.target_user_id,a.reason,a.created_at,a.details
    from private.audit_events a order by a.created_at desc,a.id desc limit 100;
end;
$$;
-- CREATE OR REPLACE preserves the owner and existing wrapper/function grants.

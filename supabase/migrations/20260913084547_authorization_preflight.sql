-- Reject ineligible callers before they can queue behind administrative work.
-- Recheck AFTER the shared lock: a role/session can be revoked while waiting.
-- CREATE OR REPLACE preserves the existing owner and function grants.
create or replace function private.lock_admin_mutation() returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Administrative mutation requires read committed isolation' using errcode = '25000';
  end if;
  if not private.has_staff_role('system_admin') then
    raise exception 'Administrative access denied' using errcode = '42501';
  end if;
  if not private.mfa_recent() then
    raise exception 'Recent MFA verification required' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(741923, 1);
  if not private.has_staff_role('system_admin') then
    raise exception 'Administrative access denied' using errcode = '42501';
  end if;
  if not private.mfa_recent() then
    raise exception 'Recent MFA verification required' using errcode = '42501';
  end if;
end;
$$;

create or replace function private.lock_training_mutation() returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Training mutation requires read committed isolation' using errcode = '25000';
  end if;
  if not private.has_staff_role('training_admin') then
    raise exception 'Training administration access denied' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(741923, 1);
  if not private.has_staff_role('training_admin') then
    raise exception 'Training administration access denied' using errcode = '42501';
  end if;
end;
$$;

-- Sign-out still works at AAL1 and for disabled accounts. A missing, foreign or
-- already revoked session has no work to serialize. Never accept a caller ID.
create or replace function private.revoke_current_session() returns void
language plpgsql volatile security definer set search_path = '' as $$
declare session_uuid uuid := private.current_session_id(); inserted_count integer;
begin
  if auth.uid() is null or session_uuid is null then
    raise exception 'Authenticated session required' using errcode = '42501';
  end if;
  if not exists(select 1 from auth.sessions s where s.id = session_uuid and s.user_id = auth.uid())
    or exists(select 1 from private.revoked_sessions r where r.session_id = session_uuid) then
    return;
  end if;
  perform pg_advisory_xact_lock(741923, 1);
  if not exists(select 1 from auth.sessions s where s.id = session_uuid and s.user_id = auth.uid()) then
    return;
  end if;
  insert into private.revoked_sessions(session_id,user_id,revoked_by,reason)
    values(session_uuid,auth.uid(),auth.uid(),'User sign out') on conflict(session_id) do nothing;
  get diagnostics inserted_count = row_count;
  if inserted_count > 0 then perform private.write_audit('sessions.revoke_current',auth.uid(),'User sign out'); end if;
end;
$$;

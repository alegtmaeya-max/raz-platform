-- Anchor factor enrollment as well as session elevation. Policy remains staged off.
begin;
create table private.staff_mfa_trusted_factors (
  user_id uuid not null references auth.users(id) on delete cascade,
  -- Deliberately no FK to auth.mfa_factors: retain the initialization history
  -- after Auth deletes a factor, including deletion of the last factor.
  factor_id uuid not null,
  approved_at timestamptz not null default clock_timestamp(),
  revoked_at timestamptz,
  primary key(user_id,factor_id)
);
alter table private.staff_mfa_trusted_factors enable row level security;
alter table private.staff_mfa_trusted_factors force row level security;
revoke all on private.staff_mfa_trusted_factors from public,anon,authenticated,service_role;
insert into private.staff_mfa_trusted_factors(user_id,factor_id)
  select user_id,id from auth.mfa_factors where factor_type='totp' and status='verified';
alter table private.staff_mfa_attempts add column factor_admitted boolean not null default false;
create index staff_mfa_confirmations_factor_idx on private.staff_mfa_confirmations(factor_id);

drop function public.staff_mfa_begin(uuid,uuid,uuid);
drop function private.staff_mfa_begin(uuid,uuid,uuid);
create function private.staff_mfa_begin(subject uuid,target_session uuid,target_factor uuid, original_mfa_epoch bigint default null) returns uuid
language plpgsql volatile security definer set search_path='' as $$
declare state private.staff_mfa_attempts; instant timestamptz:=clock_timestamp(); ticket uuid:=gen_random_uuid();
begin
  if not private.mfa_subject_session_active(subject,target_session)
    or not exists(select 1 from auth.mfa_factors where id=target_factor and user_id=subject and factor_type='totp') then
    raise exception 'MFA session unavailable' using errcode='42501';
  end if;
  if not pg_try_advisory_xact_lock(hashtextextended('raz:staff-mfa:'||subject::text,0)) then
    raise exception 'MFA temporarily limited' using errcode='PT429';
  end if;
  -- A provider-AAL2 session must not register an attacker-controlled new factor.
  -- A deleted factor leaves a historical row, so deleting every Auth factor
  -- never reopens first-time enrollment for an initialized account.
  if not (
    exists(select 1 from private.staff_mfa_trusted_factors where user_id=subject and factor_id=target_factor and revoked_at is null)
    or (not exists(select 1 from private.staff_mfa_trusted_factors where user_id=subject)
      and not exists(select 1 from auth.mfa_factors where user_id=subject and status='verified'))
    or exists(select 1 from private.staff_mfa_confirmations c
      join auth.sessions s on s.id=c.session_id
      join private.staff_mfa_trusted_factors t on t.user_id=c.user_id and t.factor_id=c.factor_id and t.revoked_at is null
      join auth.mfa_factors f on f.id=c.factor_id and f.user_id=c.user_id and f.status='verified'
      where c.user_id=subject and c.session_id=target_session and c.mfa_epoch=original_mfa_epoch
        and s.aal='aal2' and s.factor_id=c.factor_id and c.confirmed_at>instant-interval '15 minutes'
        and c.mfa_epoch between extract(epoch from instant)-900 and extract(epoch from instant))
  ) then raise exception 'Trusted MFA factor confirmation required' using errcode='PT403'; end if;
  insert into private.staff_mfa_attempts(user_id) values(subject) on conflict do nothing;
  select * into strict state from private.staff_mfa_attempts where user_id=subject for update;
  if state.attempt_id is not null and state.started_at>instant-interval '30 seconds' then
    raise exception 'MFA temporarily limited' using errcode='PT429';
  end if;
  if state.window_started_at<=instant-interval '60 seconds' then
    state.window_started_at:=instant; state.attempts:=0;
  end if;
  if state.attempts>=8 then raise exception 'MFA temporarily limited' using errcode='PT429'; end if;
  delete from private.staff_mfa_used_codes where user_id=subject and expires_at<=instant;
  update private.staff_mfa_attempts set attempt_id=ticket,session_id=target_session,factor_id=target_factor,
    factor_admitted=true,started_at=instant,window_started_at=state.window_started_at,attempts=state.attempts+1 where user_id=subject;
  return ticket;
end;
$$;

create or replace function private.staff_mfa_finish(ticket uuid,verified_code text,verified_epoch bigint) returns boolean
language plpgsql volatile security definer set search_path='' as $$
declare state private.staff_mfa_attempts; instant timestamptz:=clock_timestamp(); digest bytea;
begin
  select * into state from private.staff_mfa_attempts where attempt_id=ticket;
  if not found or not pg_try_advisory_xact_lock(hashtextextended('raz:staff-mfa:'||state.user_id::text,0)) then
    raise exception 'MFA confirmation unavailable' using errcode='42501';
  end if;
  select * into state from private.staff_mfa_attempts where attempt_id=ticket for update;
  if not found or not state.factor_admitted or state.started_at<=instant-interval '30 seconds'
    or verified_code is null or verified_code !~ '^[0-9]{6}$'
    or verified_epoch is null or verified_epoch not between extract(epoch from instant)-30 and extract(epoch from instant)+5
    or not private.mfa_subject_session_active(state.user_id,state.session_id)
    or not exists(select 1 from auth.sessions s join auth.mfa_factors f on f.id=s.factor_id
      where s.id=state.session_id and s.user_id=state.user_id and s.aal='aal2'
        and f.id=state.factor_id and f.user_id=state.user_id and f.factor_type='totp' and f.status='verified') then
    raise exception 'MFA confirmation unavailable' using errcode='42501';
  end if;
  select sha256(pepper || convert_to(state.factor_id::text||':'||verified_code,'UTF8')) into strict digest
    from private.staff_mfa_policy where singleton;
  -- Fingerprints are retained for 120 seconds after confirmation. GoTrue's
  -- pinned 30-second TOTP step and +/- one-step skew span at most 90 seconds.
  insert into private.staff_mfa_used_codes(user_id,factor_id,fingerprint,expires_at)
    values(state.user_id,state.factor_id,digest,instant+interval '120 seconds')
    on conflict(factor_id,fingerprint) do update set expires_at=excluded.expires_at
      where private.staff_mfa_used_codes.expires_at<=instant;
  if not found then raise exception 'MFA code already used' using errcode='PT409'; end if;
  insert into private.staff_mfa_confirmations(session_id,user_id,factor_id,mfa_epoch,confirmed_at)
    values(state.session_id,state.user_id,state.factor_id,verified_epoch,instant)
    on conflict(session_id) do update set factor_id=excluded.factor_id,mfa_epoch=excluded.mfa_epoch,confirmed_at=excluded.confirmed_at;
  insert into private.staff_mfa_trusted_factors(user_id,factor_id)
    values(state.user_id,state.factor_id) on conflict(user_id,factor_id) do nothing;
  update private.staff_mfa_attempts set attempt_id=null where user_id=state.user_id;
  return true;
end;
$$;

create or replace function private.staff_verified() returns boolean
language sql stable security definer set search_path='' as $$
  select private.subject_active() and coalesce(auth.jwt()->>'aal'='aal2',false)
    and exists(select 1 from auth.users u where u.id=auth.uid() and nullif(btrim(u.email),'') is not null and u.email_confirmed_at is not null)
    and exists(select 1 from auth.sessions s join auth.mfa_factors f on f.id=s.factor_id
      where s.id=private.current_session_id() and s.user_id=auth.uid() and s.aal='aal2'
        and f.user_id=auth.uid() and f.factor_type='totp' and f.status='verified'
        and (not coalesce((select enforced from private.staff_mfa_policy where singleton),true)
          or exists(select 1 from private.staff_mfa_confirmations c
            where c.session_id=s.id and c.user_id=s.user_id and c.factor_id=f.id
              and exists(select 1 from private.staff_mfa_trusted_factors t where t.user_id=c.user_id and t.factor_id=c.factor_id and t.revoked_at is null)
              and jsonb_typeof(auth.jwt()->'amr')='array'
              and jsonb_path_exists(auth.jwt(),'$.amr[*] ? (@.method == "totp" && @.timestamp == $epoch)',jsonb_build_object('epoch',c.mfa_epoch)))));
$$;

create or replace function private.enable_staff_mfa_confirmation(reason text) returns void
language plpgsql volatile security definer set search_path='' as $$
begin
  if char_length(btrim(reason)) not between 8 and 500 or reason is null then
    raise exception 'Activation reason required' using errcode='22023';
  end if;
  if current_setting('transaction_isolation')<>'read committed' then
    raise exception 'MFA activation requires read committed isolation' using errcode='25000';
  end if;
  perform pg_advisory_xact_lock(741923,1);
  if not exists(select 1 from private.staff_mfa_confirmations c join private.staff_role_grants g on g.user_id=c.user_id
    join auth.sessions s on s.id=c.session_id join auth.mfa_factors f on f.id=c.factor_id
    where exists(select 1 from private.staff_mfa_trusted_factors t where t.user_id=c.user_id and t.factor_id=c.factor_id and t.revoked_at is null)
      and g.role_name='system_admin' and g.revoked_at is null and s.factor_id=c.factor_id and s.aal='aal2'
      and f.status='verified' and f.factor_type='totp' and f.user_id=c.user_id
      and c.confirmed_at>clock_timestamp()-interval '15 minutes'
      and private.mfa_subject_session_active(c.user_id,c.session_id)) then
    raise exception 'A confirmed administrator is required before activation' using errcode='23514';
  end if;
  update private.staff_mfa_policy set enforced=true where singleton and not enforced;
  if found then
    insert into private.audit_events(actor_type,action,reason) values('operator','security.staff_mfa_confirmation.enabled',btrim(reason));
  end if;
end;
$$;


-- Operator-only lost-factor recovery. Identity approval and password rotation
-- happen through the authorized operational process, never an Auth AAL2 claim.
create function private.approve_staff_mfa_recovery(subject uuid,target_factor uuid,reason text) returns void
language plpgsql volatile security definer set search_path='' as $$
begin
  if reason is null or char_length(btrim(reason)) not between 8 and 500 then
    raise exception 'Recovery reason required' using errcode='22023';
  end if;
  if current_setting('transaction_isolation')<>'read committed' then
    raise exception 'Recovery requires read committed isolation' using errcode='25000';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('raz:staff-mfa:'||subject::text,0));
  if not exists(select 1 from auth.users u join private.access_subjects a on a.user_id=u.id
      where u.id=subject and u.email_confirmed_at is not null and nullif(btrim(u.email),'') is not null
        and u.deleted_at is null and not coalesce(u.is_anonymous,false) and a.status='active'
        and (u.banned_until is null or u.banned_until<=clock_timestamp()))
    or not exists(select 1 from auth.mfa_factors where user_id=subject and id=target_factor and factor_type='totp' and status='unverified')
    or exists(select 1 from auth.mfa_factors where user_id=subject and status='verified')
    or exists(select 1 from auth.sessions s where s.user_id=subject and s.aal='aal2'
      and (s.not_after is null or s.not_after>clock_timestamp())
      and not exists(select 1 from private.revoked_sessions r where r.session_id=s.id)) then
    raise exception 'Recovery prerequisites not met' using errcode='23514';
  end if;
  update private.staff_mfa_trusted_factors set revoked_at=clock_timestamp() where user_id=subject and revoked_at is null;
  insert into private.staff_mfa_trusted_factors(user_id,factor_id) values(subject,target_factor)
    on conflict(user_id,factor_id) do update set revoked_at=null,approved_at=clock_timestamp();
  delete from private.staff_mfa_confirmations where user_id=subject;
  update private.staff_mfa_attempts set attempt_id=null,factor_admitted=false where user_id=subject;
  insert into private.audit_events(actor_type,target_user_id,action,reason)
    values('operator',subject,'security.staff_mfa_factor.recovery_approved',btrim(reason));
end;
$$;



create function public.staff_mfa_begin(subject uuid,target_session uuid,target_factor uuid,original_mfa_epoch bigint default null) returns uuid
language sql volatile set search_path='' as $$ select private.staff_mfa_begin(subject,target_session,target_factor,original_mfa_epoch); $$;
revoke all on function private.staff_mfa_begin(uuid,uuid,uuid,bigint),public.staff_mfa_begin(uuid,uuid,uuid,bigint),private.approve_staff_mfa_recovery(uuid,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function private.staff_mfa_begin(uuid,uuid,uuid,bigint),public.staff_mfa_begin(uuid,uuid,uuid,bigint) to service_role;
grant execute on function private.approve_staff_mfa_recovery(uuid,uuid,text) to postgres;
commit;

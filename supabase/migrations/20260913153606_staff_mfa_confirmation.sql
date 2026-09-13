-- Additive rollout. Enable only after the broker and current UI are verified.
begin;

create table private.staff_mfa_policy (
  singleton boolean primary key default true check (singleton),
  enforced boolean not null default false,
  -- A database-only pepper survives service-key rotation. Never returned by RPC.
  pepper bytea not null default decode(replace(gen_random_uuid()::text || gen_random_uuid()::text,'-',''),'hex')
    check (octet_length(pepper)=32)
);
insert into private.staff_mfa_policy(singleton) values(true);

create table private.staff_mfa_attempts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  attempt_id uuid unique,
  session_id uuid,
  factor_id uuid,
  started_at timestamptz,
  window_started_at timestamptz not null default clock_timestamp(),
  attempts integer not null default 0 check (attempts between 0 and 8)
);
create table private.staff_mfa_used_codes (
  user_id uuid not null references auth.users(id) on delete cascade,
  factor_id uuid not null references auth.mfa_factors(id) on delete cascade,
  fingerprint bytea not null check (octet_length(fingerprint)=32),
  expires_at timestamptz not null,
  primary key(factor_id,fingerprint)
);
create index staff_mfa_used_codes_expiry_idx on private.staff_mfa_used_codes(user_id,expires_at);
create table private.staff_mfa_confirmations (
  session_id uuid primary key references auth.sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  factor_id uuid not null references auth.mfa_factors(id) on delete cascade,
  mfa_epoch bigint not null check (mfa_epoch > 0),
  confirmed_at timestamptz not null default clock_timestamp()
);
create index staff_mfa_confirmations_user_idx on private.staff_mfa_confirmations(user_id);

alter table private.staff_mfa_policy enable row level security;
alter table private.staff_mfa_policy force row level security;
alter table private.staff_mfa_attempts enable row level security;
alter table private.staff_mfa_attempts force row level security;
alter table private.staff_mfa_used_codes enable row level security;
alter table private.staff_mfa_used_codes force row level security;
alter table private.staff_mfa_confirmations enable row level security;
alter table private.staff_mfa_confirmations force row level security;
revoke all on private.staff_mfa_policy,private.staff_mfa_attempts,
  private.staff_mfa_used_codes,private.staff_mfa_confirmations from public,anon,authenticated,service_role;

-- Only the broker's server credential can call the three public wrappers below.
-- User/session identity comes from a JWT already verified by Auth and PostgREST.
create function private.mfa_subject_session_active(subject uuid, target_session uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from auth.sessions s join auth.users u on u.id=s.user_id
      join private.access_subjects a on a.user_id=u.id
    where s.id=target_session and u.id=subject and a.status='active'
      and u.deleted_at is null and not coalesce(u.is_anonymous,false)
      and nullif(btrim(u.email),'') is not null and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until<=clock_timestamp())
      and (s.not_after is null or s.not_after>clock_timestamp())
      and not exists(select 1 from private.revoked_sessions r where r.session_id=s.id)
  );
$$;

create function private.staff_mfa_begin(subject uuid,target_session uuid,target_factor uuid) returns uuid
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
    started_at=instant,window_started_at=state.window_started_at,attempts=state.attempts+1 where user_id=subject;
  return ticket;
end;
$$;

create function private.staff_mfa_finish(ticket uuid,verified_code text,verified_epoch bigint) returns boolean
language plpgsql volatile security definer set search_path='' as $$
declare state private.staff_mfa_attempts; instant timestamptz:=clock_timestamp(); digest bytea;
begin
  select * into state from private.staff_mfa_attempts where attempt_id=ticket;
  if not found or not pg_try_advisory_xact_lock(hashtextextended('raz:staff-mfa:'||state.user_id::text,0)) then
    raise exception 'MFA confirmation unavailable' using errcode='42501';
  end if;
  select * into state from private.staff_mfa_attempts where attempt_id=ticket for update;
  if not found or state.started_at<=instant-interval '30 seconds'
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
  update private.staff_mfa_attempts set attempt_id=null where user_id=state.user_id;
  return true;
end;
$$;

create function private.staff_mfa_abort(ticket uuid) returns void
language plpgsql volatile security definer set search_path='' as $$
declare subject uuid;
begin
  select user_id into subject from private.staff_mfa_attempts where attempt_id=ticket;
  if subject is not null and pg_try_advisory_xact_lock(hashtextextended('raz:staff-mfa:'||subject::text,0)) then
    update private.staff_mfa_attempts set attempt_id=null where user_id=subject and attempt_id=ticket;
  end if;
end;
$$;

create function public.staff_mfa_begin(subject uuid,target_session uuid,target_factor uuid) returns uuid
language sql volatile set search_path='' as $$ select private.staff_mfa_begin(subject,target_session,target_factor); $$;
create function public.staff_mfa_finish(ticket uuid,verified_code text,verified_epoch bigint) returns boolean
language sql volatile set search_path='' as $$ select private.staff_mfa_finish(ticket,verified_code,verified_epoch); $$;
create function public.staff_mfa_abort(ticket uuid) returns void
language sql volatile set search_path='' as $$ select private.staff_mfa_abort(ticket); $$;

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
              and jsonb_typeof(auth.jwt()->'amr')='array'
              and jsonb_path_exists(auth.jwt(),'$.amr[*] ? (@.method == "totp" && @.timestamp == $epoch)',jsonb_build_object('epoch',c.mfa_epoch)))));
$$;

create or replace function private.mfa_recent() returns boolean
language plpgsql stable security definer set search_path='' as $$
declare item jsonb; stamp numeric; current_epoch numeric:=extract(epoch from clock_timestamp());
begin
  if not private.staff_verified() or jsonb_typeof(auth.jwt()->'amr') is distinct from 'array' then return false; end if;
  if coalesce((select enforced from private.staff_mfa_policy where singleton),true) then
    return exists(select 1 from private.staff_mfa_confirmations where session_id=private.current_session_id()
      and user_id=auth.uid() and mfa_epoch between current_epoch-900 and current_epoch
      and confirmed_at>=clock_timestamp()-interval '15 minutes');
  end if;
  for item in select value from jsonb_array_elements(auth.jwt()->'amr') loop
    if item->>'method'='totp' and jsonb_typeof(item->'timestamp')='number' then
      stamp:=(item->>'timestamp')::numeric;
      if stamp between current_epoch-900 and current_epoch then return true; end if;
    end if;
  end loop;
  return false;
end;
$$;

-- Activation requires a current, confirmed administrator so rollout cannot
-- strand every administrator. Only the trusted postgres operator may call it.
create function private.enable_staff_mfa_confirmation(reason text) returns void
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
    where g.role_name='system_admin' and g.revoked_at is null and s.factor_id=c.factor_id and s.aal='aal2'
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

revoke all on function private.mfa_subject_session_active(uuid,uuid),private.staff_mfa_begin(uuid,uuid,uuid),
  private.staff_mfa_finish(uuid,text,bigint),private.staff_mfa_abort(uuid),private.enable_staff_mfa_confirmation(text)
  from public,anon,authenticated,service_role;
revoke all on function public.staff_mfa_begin(uuid,uuid,uuid),public.staff_mfa_finish(uuid,text,bigint),public.staff_mfa_abort(uuid)
  from public,anon,authenticated,service_role;
grant usage on schema private to service_role;
grant execute on function private.staff_mfa_begin(uuid,uuid,uuid),private.staff_mfa_finish(uuid,text,bigint),private.staff_mfa_abort(uuid),
  public.staff_mfa_begin(uuid,uuid,uuid),public.staff_mfa_finish(uuid,text,bigint),public.staff_mfa_abort(uuid) to service_role;
grant execute on function private.enable_staff_mfa_confirmation(text) to postgres;
commit;

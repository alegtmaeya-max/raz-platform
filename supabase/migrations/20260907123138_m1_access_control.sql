-- M1: fresh database authorization; no real account or grant is bootstrapped here.
begin;

create table private.access_subjects (
  user_id uuid primary key references auth.users(id) on delete restrict,
  status text not null default 'active' check (status in ('active', 'disabled')),
  authz_version bigint not null default 1 check (authz_version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  status_reason text check (char_length(status_reason) between 3 and 500)
);
create table private.staff_role_grants (
  user_id uuid not null references private.access_subjects(user_id) on delete restrict,
  role_name text not null check (role_name in ('system_admin','training_admin','trainer','finance','support')),
  granted_by uuid references auth.users(id) on delete restrict,
  granted_at timestamptz not null default now(),
  grant_reason text not null check (char_length(grant_reason) between 3 and 500),
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete restrict,
  revoke_reason text check (char_length(revoke_reason) between 3 and 500),
  primary key(user_id, role_name)
);
create table private.offering_trainers (
  offering_id uuid not null references public.offerings(id) on delete restrict,
  trainer_id uuid not null references private.access_subjects(user_id) on delete restrict,
  assigned_by uuid not null references auth.users(id) on delete restrict,
  assigned_at timestamptz not null default now(),
  revoked_at timestamptz,
  reason text not null check (char_length(reason) between 3 and 500),
  primary key(offering_id, trainer_id)
);
create index offering_trainers_trainer_idx on private.offering_trainers(trainer_id);
create table private.revoked_sessions (
  session_id uuid primary key,
  user_id uuid not null references private.access_subjects(user_id) on delete restrict,
  revoked_at timestamptz not null default now(),
  revoked_by uuid references auth.users(id) on delete restrict,
  reason text not null check (char_length(reason) between 3 and 500)
);
create index revoked_sessions_user_idx on private.revoked_sessions(user_id);
create table private.audit_events (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users(id) on delete restrict,
  actor_type text not null check (actor_type in ('user','operator')),
  session_id uuid,
  action text not null,
  target_user_id uuid references auth.users(id) on delete restrict,
  reason text not null check (char_length(reason) between 3 and 500),
  created_at timestamptz not null default now(),
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object')
);
create index audit_events_created_idx on private.audit_events(created_at desc, id desc);
create table private.bootstrap_history (
  singleton boolean primary key default true check (singleton),
  target_user_id uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

-- Closed private tables, including defense in depth if table privileges drift.
alter table private.access_subjects enable row level security;
alter table private.access_subjects force row level security;
alter table private.staff_role_grants enable row level security;
alter table private.staff_role_grants force row level security;
alter table private.offering_trainers enable row level security;
alter table private.offering_trainers force row level security;
alter table private.revoked_sessions enable row level security;
alter table private.revoked_sessions force row level security;
alter table private.audit_events enable row level security;
alter table private.audit_events force row level security;
alter table private.bootstrap_history enable row level security;
alter table private.bootstrap_history force row level security;
revoke all on all tables in schema private from public, anon, authenticated, service_role;
revoke all on schema private from public, anon, service_role;
grant usage on schema private to authenticated;

create function private.reject_audit_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Audit events are append-only' using errcode = '42501';
end;
$$;
create trigger audit_events_append_only before update or delete or truncate on private.audit_events
for each statement execute function private.reject_audit_mutation();

-- Existing and future identities receive state, never a staff grant from metadata.
insert into private.access_subjects(user_id) select id from auth.users;
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles(id) values(new.id);
  insert into private.access_subjects(user_id) values(new.id);
  return new;
end;
$$;

create function private.current_session_id() returns uuid
language plpgsql stable set search_path = '' as $$
declare value text := auth.jwt()->>'session_id';
begin
  if value is null or value !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return null;
  end if;
  return value::uuid;
end;
$$;

create function private.session_valid() returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from auth.sessions s join auth.users u on u.id = s.user_id
    where s.id = private.current_session_id() and s.user_id = auth.uid()
      and (s.not_after is null or s.not_after > clock_timestamp())
      and u.deleted_at is null and not coalesce(u.is_anonymous, false)
      and (u.banned_until is null or u.banned_until <= clock_timestamp())
      and not exists (select 1 from private.revoked_sessions r where r.session_id = s.id)
  );
$$;

create function private.subject_active() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.session_valid() and exists (
    select 1 from private.access_subjects s where s.user_id = auth.uid() and s.status = 'active'
  );
$$;

create function private.staff_verified() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.subject_active() and coalesce(auth.jwt()->>'aal' = 'aal2',false)
    and exists (select 1 from auth.users u where u.id = auth.uid()
      and nullif(btrim(u.email),'') is not null and u.email_confirmed_at is not null)
    and exists (select 1 from auth.sessions s join auth.mfa_factors f on f.id=s.factor_id
      where s.id=private.current_session_id() and s.user_id=auth.uid() and s.aal='aal2'
        and f.user_id=auth.uid() and f.factor_type='totp' and f.status='verified');
$$;

-- Supabase JWT amr.method='totp', timestamp is Unix seconds. Malformed/missing
-- values fail closed; token refresh is not a new MFA event.
create function private.mfa_recent() returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare item jsonb; stamp numeric; current_epoch numeric := extract(epoch from clock_timestamp());
begin
  if not private.staff_verified() or jsonb_typeof(auth.jwt()->'amr') is distinct from 'array' then
    return false;
  end if;
  for item in select value from jsonb_array_elements(auth.jwt()->'amr') loop
    if item->>'method' = 'totp' and jsonb_typeof(item->'timestamp') = 'number' then
      stamp := (item->>'timestamp')::numeric;
      if stamp between current_epoch - 900 and current_epoch then return true; end if;
    end if;
  end loop;
  return false;
end;
$$;

create function private.has_staff_role(required_role text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.staff_verified() and exists (
    select 1 from private.staff_role_grants g where g.user_id = auth.uid()
      and g.role_name = required_role and g.revoked_at is null
  );
$$;

create function private.is_assigned_trainer(target_offering uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.has_staff_role('trainer') and exists (
    select 1 from private.offering_trainers t where t.trainer_id = auth.uid()
      and t.offering_id = target_offering and t.revoked_at is null
  );
$$;

create function private.access_context() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'user_id', auth.uid(),
    'status', coalesce((select status from private.access_subjects where user_id = auth.uid()), 'disabled'),
    'session_valid', private.session_valid(),
    'roles', case when private.subject_active() then coalesce((
      select jsonb_agg(role_name order by role_name) from private.staff_role_grants
      where user_id = auth.uid() and revoked_at is null
    ), '[]'::jsonb) else '[]'::jsonb end,
    'aal', case when auth.jwt()->>'aal' = 'aal2' then 'aal2' else 'aal1' end,
    'staff_verified', private.staff_verified(),
    'mfa_recent', private.mfa_recent()
  );
$$;

-- Global M1 authorization lock is acquired BEFORE checking authority. All M1
-- mutations share this order, preventing conflicting role/disable/revoke writes
-- and concurrent removal of the last active administrator. VOLATILE callers
-- re-read authorization after waiting under the default READ COMMITTED isolation.
create function private.lock_admin_mutation() returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Administrative mutation requires read committed isolation' using errcode = '25000';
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

create function private.require_reason(value text) returns text
language plpgsql immutable set search_path = '' as $$
begin
  if value is null or char_length(btrim(value)) not between 3 and 500 then
    raise exception 'Reason must contain 3 to 500 characters' using errcode = '22023';
  end if;
  return btrim(value);
end;
$$;

create function private.write_audit(event_action text, target uuid, event_reason text, event_details jsonb default '{}'::jsonb)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Authenticated actor required' using errcode = '42501'; end if;
  insert into private.audit_events(actor_id,actor_type,session_id,action,target_user_id,reason,details)
  values(auth.uid(),'user',private.current_session_id(),event_action,target,private.require_reason(event_reason),event_details);
end;
$$;

create function private.admin_list_accounts()
returns table(user_id uuid,full_name text,email text,status text,roles text[],created_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not private.has_staff_role('system_admin') then
    raise exception 'Administrative access denied' using errcode = '42501';
  end if;
  return query select s.user_id,p.full_name,u.email::text,s.status,
    coalesce((select array_agg(g.role_name order by g.role_name) from private.staff_role_grants g
      where g.user_id = s.user_id and g.revoked_at is null),array[]::text[]),s.created_at
    from private.access_subjects s join public.profiles p on p.id = s.user_id
    join auth.users u on u.id = s.user_id
    order by s.created_at desc,s.user_id limit 200;
end;
$$;

create function private.admin_set_role(target_user_id uuid,role_name text,enabled boolean,reason text)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare clean_reason text; previous_enabled boolean; target_status text;
begin
  perform private.lock_admin_mutation();
  clean_reason := private.require_reason(reason);
  if target_user_id is null or enabled is null or role_name is null
    or role_name not in ('system_admin','training_admin','trainer','finance','support') then
    raise exception 'Invalid role change' using errcode = '22023';
  end if;
  select s.status into target_status from private.access_subjects s where s.user_id = target_user_id;
  if not found then raise exception 'Account unavailable' using errcode = '22023'; end if;
  if enabled and (target_status <> 'active' or not exists (
    select 1 from auth.users u where u.id = target_user_id and u.email_confirmed_at is not null
      and nullif(btrim(u.email),'') is not null and u.deleted_at is null
      and not coalesce(u.is_anonymous,false) and (u.banned_until is null or u.banned_until <= now())
  )) then raise exception 'Active verified employee email required' using errcode = '22023'; end if;
  select exists(select 1 from private.staff_role_grants g where g.user_id = target_user_id
    and g.role_name = admin_set_role.role_name and g.revoked_at is null) into previous_enabled;
  if previous_enabled = enabled then return; end if;
  if not enabled and role_name = 'system_admin' and target_status = 'active'
    and (select count(*) from private.staff_role_grants g join private.access_subjects s on s.user_id=g.user_id
      where g.role_name='system_admin' and g.revoked_at is null and s.status='active') <= 1 then
    raise exception 'Cannot remove the last active system administrator' using errcode = '23514';
  end if;
  if enabled then
    insert into private.staff_role_grants as g(user_id,role_name,granted_by,grant_reason)
    values(target_user_id,role_name,auth.uid(),clean_reason)
    on conflict on constraint staff_role_grants_pkey do update set granted_by=auth.uid(),granted_at=now(),
      grant_reason=excluded.grant_reason,revoked_at=null,revoked_by=null,revoke_reason=null;
  else
    update private.staff_role_grants g set revoked_at=now(),revoked_by=auth.uid(),revoke_reason=clean_reason
    where g.user_id=target_user_id and g.role_name=admin_set_role.role_name;
  end if;
  update private.access_subjects s set authz_version=s.authz_version+1,updated_at=now() where s.user_id=target_user_id;
  perform private.write_audit(case when enabled then 'roles.grant' else 'roles.revoke' end,target_user_id,clean_reason,
    jsonb_build_object('role',role_name,'before',previous_enabled,'after',enabled));
end;
$$;

create function private.admin_set_account_status(target_user_id uuid,enabled boolean,reason text)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare clean_reason text; old_status text; next_status text; revoked_count integer;
begin
  perform private.lock_admin_mutation();
  clean_reason := private.require_reason(reason);
  if target_user_id is null or enabled is null then raise exception 'Invalid account change' using errcode = '22023'; end if;
  select s.status into old_status from private.access_subjects s where s.user_id=target_user_id;
  if not found then raise exception 'Account unavailable' using errcode = '22023'; end if;
  next_status := case when enabled then 'active' else 'disabled' end;
  if old_status=next_status then return; end if;
  if not enabled and exists(select 1 from private.staff_role_grants g where g.user_id=target_user_id
    and g.role_name='system_admin' and g.revoked_at is null)
    and (select count(*) from private.staff_role_grants g join private.access_subjects s on s.user_id=g.user_id
      where g.role_name='system_admin' and g.revoked_at is null and s.status='active') <= 1 then
    raise exception 'Cannot disable the last active system administrator' using errcode = '23514';
  end if;
  update private.access_subjects s set status=next_status,status_reason=clean_reason,
    authz_version=s.authz_version+1,updated_at=now() where s.user_id=target_user_id;
  if not enabled then
    insert into private.revoked_sessions(session_id,user_id,revoked_by,reason)
      select id,user_id,auth.uid(),clean_reason from auth.sessions where user_id=target_user_id
      on conflict(session_id) do nothing;
    get diagnostics revoked_count = row_count;
    perform private.write_audit('sessions.revoke_all',target_user_id,clean_reason,jsonb_build_object('count',revoked_count));
  end if;
  perform private.write_audit(case when enabled then 'accounts.enable' else 'accounts.disable' end,target_user_id,
    clean_reason,jsonb_build_object('before',old_status,'after',next_status));
end;
$$;

create function private.admin_revoke_sessions(target_user_id uuid,reason text)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare clean_reason text; revoked_count integer;
begin
  perform private.lock_admin_mutation();
  clean_reason := private.require_reason(reason);
  if target_user_id is null or not exists(select 1 from private.access_subjects s where s.user_id=target_user_id) then
    raise exception 'Account unavailable' using errcode = '22023';
  end if;
  insert into private.revoked_sessions(session_id,user_id,revoked_by,reason)
    select id,user_id,auth.uid(),clean_reason from auth.sessions where user_id=target_user_id
    on conflict(session_id) do nothing;
  get diagnostics revoked_count = row_count;
  update private.access_subjects s set authz_version=s.authz_version+1,updated_at=now() where s.user_id=target_user_id;
  perform private.write_audit('sessions.revoke_all',target_user_id,clean_reason,jsonb_build_object('count',revoked_count));
end;
$$;

-- Logout remains callable for a disabled subject or already revoked own session.
-- It never accepts another user's ID and never requires MFA or staff authority.
create function private.revoke_current_session() returns void
language plpgsql volatile security definer set search_path = '' as $$
declare session_uuid uuid := private.current_session_id(); inserted_count integer;
begin
  perform pg_advisory_xact_lock(741923,1);
  if auth.uid() is null or session_uuid is null then
    raise exception 'Authenticated session required' using errcode = '42501';
  end if;
  if not exists(select 1 from auth.sessions s where s.id=session_uuid and s.user_id=auth.uid()) then
    return;
  end if;
  insert into private.revoked_sessions(session_id,user_id,revoked_by,reason)
    values(session_uuid,auth.uid(),auth.uid(),'User sign out') on conflict(session_id) do nothing;
  get diagnostics inserted_count = row_count;
  if inserted_count > 0 then perform private.write_audit('sessions.revoke_current',auth.uid(),'User sign out'); end if;
end;
$$;

create function private.admin_list_audit()
returns table(id uuid,actor_id uuid,action text,target_user_id uuid,reason text,created_at timestamptz,details jsonb)
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not private.has_staff_role('system_admin') then
    raise exception 'Administrative access denied' using errcode = '42501';
  end if;
  perform private.write_audit('audit.read',null,'Administrator viewed audit log');
  return query select a.id,a.actor_id,a.action,a.target_user_id,a.reason,a.created_at,a.details
    from private.audit_events a order by a.created_at desc,a.id desc limit 100;
end;
$$;

-- Trusted operator only: an explicit approved UUID + approval reference in reason.
-- Allows pre-MFA enrollment; subsequent staff access still requires verified TOTP.
create function private.bootstrap_first_admin(target_user_id uuid,reason text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare clean_reason text;
begin
  if session_user <> 'postgres' then raise exception 'Trusted operator required' using errcode = '42501'; end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Bootstrap requires read committed isolation' using errcode = '25000';
  end if;
  perform pg_advisory_xact_lock(741923,1);
  clean_reason := private.require_reason(reason);
  if exists(select 1 from private.bootstrap_history) or exists(select 1 from private.staff_role_grants where role_name='system_admin') then
    raise exception 'First administrator already bootstrapped' using errcode = '23514';
  end if;
  if target_user_id is null or not exists(select 1 from auth.users u join private.access_subjects s on s.user_id=u.id
    where u.id=target_user_id and s.status='active' and u.email_confirmed_at is not null
      and nullif(btrim(u.email),'') is not null and u.deleted_at is null and not coalesce(u.is_anonymous,false)
      and (u.banned_until is null or u.banned_until <= now())) then
    raise exception 'Active verified employee email required' using errcode = '22023';
  end if;
  insert into private.bootstrap_history(target_user_id) values(target_user_id);
  insert into private.staff_role_grants(user_id,role_name,granted_by,grant_reason)
    values(target_user_id,'system_admin',null,clean_reason);
  update private.access_subjects s set authz_version=s.authz_version+1,updated_at=now() where s.user_id=target_user_id;
  insert into private.audit_events(actor_type,action,target_user_id,reason,details)
    values('operator','roles.bootstrap',target_user_id,clean_reason,jsonb_build_object('operator',session_user,'role','system_admin'));
end;
$$;

-- Existing private learner reads all use active subject + real non-revoked session.
create or replace function private.is_enrolled_in_course(target_course uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.subject_active() and exists (select 1 from public.offerings o join public.enrollments e on e.offering_id=o.id
    where o.course_id=target_course and e.learner_id=auth.uid() and e.status in ('active','completed'));
$$;
alter policy profiles_read_self on public.profiles using (id=(select auth.uid()) and (select private.subject_active()));
alter policy profiles_update_self on public.profiles
  using (id=(select auth.uid()) and (select private.subject_active()))
  with check (id=(select auth.uid()) and (select private.subject_active()));
alter policy enrollments_read_self on public.enrollments using (learner_id=(select auth.uid()) and (select private.subject_active()));
alter policy offerings_authenticated on public.offerings using (
  (status='published' and exists(select 1 from public.courses c where c.id=course_id and c.status='published'))
  or ((select private.subject_active()) and exists(select 1 from public.enrollments e
    where e.offering_id=offerings.id and e.learner_id=(select auth.uid()) and e.status in ('active','completed')))
);

-- Public invoker wrappers expose only the authenticated caller's narrow contract.
create function public.access_context() returns jsonb language sql stable set search_path = '' as $$ select private.access_context(); $$;
create function public.admin_list_accounts()
returns table(user_id uuid,full_name text,email text,status text,roles text[],created_at timestamptz)
language sql volatile set search_path = '' as $$ select * from private.admin_list_accounts(); $$;
create function public.admin_set_role(target_user_id uuid,role_name text,enabled boolean,reason text)
returns void language sql volatile set search_path = '' as $$ select private.admin_set_role(target_user_id,role_name,enabled,reason); $$;
create function public.admin_set_account_status(target_user_id uuid,enabled boolean,reason text)
returns void language sql volatile set search_path = '' as $$ select private.admin_set_account_status(target_user_id,enabled,reason); $$;
create function public.admin_revoke_sessions(target_user_id uuid,reason text)
returns void language sql volatile set search_path = '' as $$ select private.admin_revoke_sessions(target_user_id,reason); $$;
create function public.revoke_current_session() returns void language sql volatile set search_path = '' as $$ select private.revoke_current_session(); $$;
create function public.admin_list_audit()
returns table(id uuid,actor_id uuid,action text,target_user_id uuid,reason text,created_at timestamptz,details jsonb)
language sql volatile set search_path = '' as $$ select * from private.admin_list_audit(); $$;

revoke all on all functions in schema private from public,anon,authenticated,service_role;
grant execute on function private.subject_active(),private.is_enrolled_in_course(uuid),private.is_assigned_trainer(uuid) to authenticated;
grant execute on function private.access_context(),private.admin_list_accounts(),private.admin_set_role(uuid,text,boolean,text),
  private.admin_set_account_status(uuid,boolean,text),private.admin_revoke_sessions(uuid,text),private.revoke_current_session(),private.admin_list_audit() to authenticated;
revoke all on function public.access_context(),public.admin_list_accounts(),public.admin_set_role(uuid,text,boolean,text),
  public.admin_set_account_status(uuid,boolean,text),public.admin_revoke_sessions(uuid,text),public.revoke_current_session(),public.admin_list_audit()
  from public,anon,authenticated,service_role;
grant execute on function public.access_context(),public.admin_list_accounts(),public.admin_set_role(uuid,text,boolean,text),
  public.admin_set_account_status(uuid,boolean,text),public.admin_revoke_sessions(uuid,text),public.revoke_current_session(),public.admin_list_audit() to authenticated;
revoke all on function public.handle_new_user() from public,anon,authenticated,service_role;
grant execute on function private.bootstrap_first_admin(uuid,text) to postgres;

commit;

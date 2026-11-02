-- Readiness QA: retain at least one eligible administrator and make all accounts discoverable.
-- No account, grant, session, course or audit row is changed by this migration.
begin;

-- Only the existing protected mutation functions may inspect this helper.
-- An administrator who is banned/deleted/unverified in Auth cannot be a recovery fallback.
-- A verified email account may enroll MFA on its next login; lack of a current
-- session or MFA enrollment alone must not remove it from the administrator count.
create function private.eligible_system_administrators() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select g.user_id from private.staff_role_grants g
    join private.access_subjects s on s.user_id=g.user_id and s.status='active'
    join auth.users u on u.id=g.user_id
  where g.role_name='system_admin' and g.revoked_at is null
    and u.deleted_at is null and not coalesce(u.is_anonymous,false)
    and nullif(btrim(u.email),'') is not null and u.email_confirmed_at is not null
    and (u.banned_until is null or u.banned_until<=clock_timestamp());
$$;
revoke all on function private.eligible_system_administrators() from public,anon,authenticated,service_role;

-- CREATE OR REPLACE retains the original grants. The lock, fresh MFA checks,
-- reason validation, idempotency and transactional audit paths stay unchanged.
create or replace function private.admin_set_role(target_user_id uuid,role_name text,enabled boolean,reason text)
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
    and not exists (select 1 from private.eligible_system_administrators() eligible(user_id)
      where eligible.user_id <> target_user_id) then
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

create or replace function private.admin_set_account_status(target_user_id uuid,enabled boolean,reason text)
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
    and not exists (select 1 from private.eligible_system_administrators() eligible(user_id)
      where eligible.user_id <> target_user_id) then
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


-- Keep admin_list_accounts() for existing clients. The new bounded read endpoint
-- returns a consistent count/page snapshot and never treats search text as SQL or a wildcard.
create function private.admin_search_accounts(search_text text default '',page_number integer default 1,page_size integer default 25)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare clean_search text; search_pattern text; result jsonb;
begin
  if not private.has_staff_role('system_admin') then
    raise exception 'Administrative access denied' using errcode='42501';
  end if;
  if search_text is null or char_length(search_text)>160 or page_number is null or page_number<1
    or page_size is null or page_size<1 or page_size>100 then
    raise exception 'Invalid account search or page' using errcode='22023';
  end if;
  clean_search:=btrim(search_text);
  search_pattern:='%'||replace(replace(replace(clean_search,E'\\',E'\\\\'), '%',E'\\%'),'_',E'\\_')||'%';
  with matching_accounts as materialized (
    select s.user_id,p.full_name,u.email::text as email,s.status,s.created_at
      from private.access_subjects s join public.profiles p on p.id=s.user_id
      join auth.users u on u.id=s.user_id
    where clean_search='' or p.full_name ilike search_pattern escape E'\\'
      or u.email ilike search_pattern escape E'\\' or s.user_id::text=lower(clean_search)
  ), account_page as (
    select a.*,coalesce((select array_agg(g.role_name order by g.role_name) from private.staff_role_grants g
      where g.user_id=a.user_id and g.revoked_at is null),array[]::text[]) as roles
      from matching_accounts a order by a.created_at desc,a.user_id
      limit page_size offset ((page_number::bigint-1)*page_size::bigint)
  )
  select jsonb_build_object(
    'accounts',coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at desc,a.user_id) from account_page a),'[]'::jsonb),
    'total',(select count(*) from matching_accounts),'page',page_number,'page_size',page_size) into result;
  return result;
end;
$$;
create function public.admin_search_accounts(search_text text default '',page_number integer default 1,page_size integer default 25)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select private.admin_search_accounts(search_text,page_number,page_size);
$$;
revoke all on function private.admin_search_accounts(text,integer,integer),public.admin_search_accounts(text,integer,integer)
  from public,anon,authenticated,service_role;
grant execute on function private.admin_search_accounts(text,integer,integer),public.admin_search_accounts(text,integer,integer)
  to authenticated;

commit;

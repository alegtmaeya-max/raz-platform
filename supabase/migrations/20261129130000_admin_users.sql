-- Package 8, part 2: administrator-managed accounts.
-- * must_change_password is enforced in the database: subject_active() is false while it is set, so every
--   RPC is refused except access_context() and account_password_changed().
-- * The flag clears only when the stored password fingerprint changed, so calling the function alone proves nothing.
-- * Accounts are created, given temporary passwords, re-addressed and banned by the admin-users Edge Function
--   (service role stays inside Edge). These functions are what the Edge Function calls with the caller's own JWT.
begin;

alter table private.access_subjects
  add column must_change_password boolean not null default false,
  add column password_marker text;

-- SHA-256 of the stored password hash: lets the database see that the password changed without keeping the hash itself.
create function private.password_fingerprint(target uuid) returns text
language sql stable security definer set search_path='' as $$
  select encode(sha256(convert_to(coalesce(u.encrypted_password,''),'utf8')),'hex') from auth.users u where u.id=target;
$$;

-- Accounts created by the Edge Function carry app metadata (writable only with the service role).
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare kind text; doc uuid; forced boolean;
begin
  forced := coalesce(new.raw_app_meta_data->>'raz_temp_password','') = 'true';
  insert into public.profiles(id,full_name) values(new.id,left(coalesce(new.raw_user_meta_data->>'full_name',''),160));
  insert into private.access_subjects(user_id,must_change_password,password_marker)
    values(new.id,forced,case when forced then private.password_fingerprint(new.id) end);
  foreach kind in array array['privacy','terms'] loop
    begin
      doc:=nullif(new.raw_user_meta_data->>('accepted_legal_'||kind),'')::uuid;
    exception when others then doc:=null;
    end;
    if doc is not null then
      insert into private.legal_acceptances(user_id,document_id,source)
        select new.id,d.id,'signup' from private.legal_documents d where d.id=doc and d.doc_type=kind and d.status='published'
        on conflict do nothing;
    end if;
  end loop;
  return new;
end;
$$;

-- Auth may write app metadata after the row exists, so the flag is applied on insert (above) and on metadata update.
-- It only ever applies to a brand-new account with no roles, and it re-captures the password fingerprint so that the
-- temporary password is the one the account must replace.
create function private.flag_temporary_password(target uuid) returns void
language sql volatile security definer set search_path='' as $$
  update private.access_subjects s set must_change_password=true,password_marker=private.password_fingerprint(target),updated_at=now()
  where s.user_id=target and s.created_at>now()-interval '5 minutes'
    and coalesce((select u.raw_app_meta_data->>'raz_temp_password' from auth.users u where u.id=target),'')='true'
    and not exists(select 1 from private.staff_role_grants g where g.user_id=target)
    and not exists(select 1 from private.audit_events a where a.target_user_id=target and a.action='users.create');
$$;
create function private.handle_user_app_metadata() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform private.flag_temporary_password(new.id);
  return new;
end;
$$;
create trigger on_auth_user_app_metadata after update of raw_app_meta_data,encrypted_password on auth.users
  for each row when (new.raw_app_meta_data->>'raz_temp_password' is not distinct from 'true')
  execute function private.handle_user_app_metadata();

-- While the flag is set the account is not "active" for any purpose.
create or replace function private.subject_active() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.session_valid() and exists (
    select 1 from private.access_subjects s where s.user_id = auth.uid() and s.status = 'active' and not s.must_change_password
  );
$$;

create or replace function private.eligible_system_administrators() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select g.user_id from private.staff_role_grants g
    join private.access_subjects s on s.user_id=g.user_id and s.status='active' and not s.must_change_password
    join auth.users u on u.id=g.user_id
  where g.role_name='system_admin' and g.revoked_at is null
    and u.deleted_at is null and not coalesce(u.is_anonymous,false)
    and nullif(btrim(u.email),'') is not null and u.email_confirmed_at is not null
    and (u.banned_until is null or u.banned_until<=clock_timestamp());
$$;

create or replace function private.access_context() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'user_id', auth.uid(),
    'status', coalesce((select status from private.access_subjects where user_id = auth.uid()), 'disabled'),
    'session_valid', private.session_valid(),
    'must_change_password', coalesce((select s.must_change_password from private.access_subjects s where s.user_id = auth.uid()), false),
    'roles', case when private.subject_active() then coalesce((
      select jsonb_agg(g.role_name order by g.role_name) from private.staff_role_grants g join private.roles r on r.name=g.role_name and r.active
      where g.user_id = auth.uid() and g.revoked_at is null
    ), '[]'::jsonb) else '[]'::jsonb end,
    'role_labels', case when private.subject_active() then coalesce((
      select jsonb_object_agg(g.role_name,r.label_ar) from private.staff_role_grants g join private.roles r on r.name=g.role_name and r.active
      where g.user_id = auth.uid() and g.revoked_at is null
    ), '{}'::jsonb) else '{}'::jsonb end,
    'permissions', case when private.subject_active() then to_jsonb(private.effective_permissions(auth.uid())) else '[]'::jsonb end,
    'aal', case when auth.jwt()->>'aal' = 'aal2' then 'aal2' else 'aal1' end,
    'staff_verified', private.staff_verified(),
    'mfa_recent', private.mfa_recent()
  );
$$;

-- The person changed the password themselves (through Auth); clear the flag only if the stored password really changed.
create function private.account_password_changed() returns void
language plpgsql volatile security definer set search_path='' as $$
declare subject private.access_subjects%rowtype;
begin
  if not private.session_valid() then raise exception 'Authenticated session required' using errcode='42501'; end if;
  select * into subject from private.access_subjects s where s.user_id=auth.uid() for update;
  if not found or subject.status<>'active' then raise exception 'Account unavailable' using errcode='42501'; end if;
  if not subject.must_change_password then return; end if;
  if private.password_fingerprint(auth.uid()) is not distinct from subject.password_marker then
    raise exception 'Password has not changed' using errcode='22023';
  end if;
  update private.access_subjects s set must_change_password=false,password_marker=null,authz_version=s.authz_version+1,updated_at=now()
    where s.user_id=auth.uid();
  perform private.write_audit('account.password_changed',auth.uid(),'تغيير كلمة المرور المؤقتة');
end;
$$;

-- ---- guards shared by the administrator functions -------------------------------------------------------------
-- At most 60 account actions per administrator in ten minutes.
create function private.users_rate_limit() returns void
language plpgsql volatile security definer set search_path='' as $$
begin
  if (select count(*) from (select 1 from private.audit_events a where a.actor_id=auth.uid() and a.action like 'users.%'
        and a.created_at>now()-interval '10 minutes' limit 60) recent)>=60 then
    raise exception 'Account actions temporarily limited' using errcode='PT429';
  end if;
end;
$$;

-- Changing credentials or the address of another account is a takeover path, so the caller must hold every
-- permission the target holds, and only a system administrator may touch a system administrator.
create function private.users_guard_target(target uuid,allow_self boolean default false) returns void
language plpgsql volatile security definer set search_path='' as $$
begin
  if target is null or not exists(select 1 from private.access_subjects s where s.user_id=target) then
    raise exception 'Account unavailable' using errcode='22023';
  end if;
  if target=auth.uid() and not allow_self then raise exception 'Use your own account page for this change' using errcode='23514'; end if;
  if exists(select 1 from private.staff_role_grants g where g.user_id=target and g.role_name='system_admin' and g.revoked_at is null)
    and not private.has_staff_role('system_admin') then
    raise exception 'Only a system administrator can change this account' using errcode='42501';
  end if;
  if exists(select 1 from unnest(private.effective_permissions(target)) k(key) where not private.has_permission(k.key)) then
    raise exception 'Cannot manage an account with permissions you do not hold' using errcode='42501';
  end if;
end;
$$;

create function private.users_clean_email(value text) returns text
language plpgsql immutable set search_path='' as $$
declare clean text := lower(btrim(coalesce(value,'')));
begin
  if char_length(clean)>254 or clean !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'Invalid email address' using errcode='22023';
  end if;
  return clean;
end;
$$;

create function private.users_clean_name(value text) returns text
language plpgsql immutable set search_path='' as $$
declare clean text := btrim(regexp_replace(coalesce(value,''),'[[:space:]]+',' ','g'));
begin
  if char_length(clean) not between 2 and 160 or clean ~ '[<>]' then raise exception 'Invalid name' using errcode='22023'; end if;
  return clean;
end;
$$;

-- ---- create ----------------------------------------------------------------------------------------------------
create function private.admin_users_check_create(account_email text,full_name text,role_names text[]) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_email text; role_row private.roles%rowtype; picked text;
begin
  perform private.lock_admin_mutation('users.manage');
  perform private.users_rate_limit();
  clean_email:=private.users_clean_email(account_email);
  perform private.users_clean_name(full_name);
  if exists(select 1 from auth.users u where lower(u.email)=clean_email) then
    raise exception 'Email already registered' using errcode='23505';
  end if;
  role_names:=coalesce(role_names,array[]::text[]);
  if cardinality(role_names)>10 or (select count(distinct r) from unnest(role_names) r)<>cardinality(role_names) then
    raise exception 'Invalid roles' using errcode='22023';
  end if;
  foreach picked in array role_names loop
    select * into role_row from private.roles r where r.name=picked and r.active;
    if not found then raise exception 'Invalid roles' using errcode='22023'; end if;
    if role_row.name='system_admin' and not private.has_staff_role('system_admin') then
      raise exception 'Only a system administrator can change this role' using errcode='42501';
    end if;
    if exists(select 1 from private.role_permissions p where p.role_name=role_row.name and not private.has_permission(p.permission_key)) then
      raise exception 'Cannot grant permissions you do not hold' using errcode='42501';
    end if;
  end loop;
  return jsonb_build_object('ok',true,'email',clean_email);
end;
$$;

-- Called after Auth created the account (with the temporary-password metadata): names it, grants roles, audits.
create function private.admin_users_finish_create(new_user uuid,full_name text,role_names text[]) returns void
language plpgsql volatile security definer set search_path='' as $$
declare clean_name text; picked text; subject private.access_subjects%rowtype;
begin
  perform private.lock_admin_mutation('users.manage');
  clean_name:=private.users_clean_name(full_name);
  perform private.flag_temporary_password(new_user);
  select * into subject from private.access_subjects s where s.user_id=new_user;
  if not found or not subject.must_change_password or subject.created_at<now()-interval '5 minutes'
    or exists(select 1 from private.staff_role_grants g where g.user_id=new_user)
    or exists(select 1 from private.audit_events a where a.target_user_id=new_user and a.action='users.create') then
    raise exception 'Account unavailable' using errcode='22023';
  end if;
  role_names:=coalesce(role_names,array[]::text[]);
  foreach picked in array role_names loop
    if not exists(select 1 from private.roles r where r.name=picked and r.active)
      or (picked='system_admin' and not private.has_staff_role('system_admin'))
      or exists(select 1 from private.role_permissions p where p.role_name=picked and not private.has_permission(p.permission_key)) then
      raise exception 'Invalid roles' using errcode='22023';
    end if;
    insert into private.staff_role_grants(user_id,role_name,granted_by,grant_reason) values(new_user,picked,auth.uid(),null);
  end loop;
  update public.profiles p set full_name=clean_name where p.id=new_user;
  update private.access_subjects s set authz_version=s.authz_version+1,updated_at=now() where s.user_id=new_user;
  perform private.write_audit('users.create',new_user,'إنشاء حساب بكلمة مرور مؤقتة',jsonb_build_object('roles',to_jsonb(role_names)));
end;
$$;

-- ---- temporary password ------------------------------------------------------------------------------------------
-- Runs BEFORE the Edge Function sets the password. The account is locked first, so a failure afterwards leaves it
-- locked (the person must set a new password) rather than holding a password the administrator knows without a flag.
create function private.admin_users_prepare_password(target uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare revoked_count integer; target_email text;
begin
  perform private.lock_admin_mutation('users.manage');
  perform private.users_rate_limit();
  perform private.users_guard_target(target);
  select u.email::text into target_email from auth.users u where u.id=target and u.deleted_at is null;
  if target_email is null then raise exception 'Account unavailable' using errcode='22023'; end if;
  update private.access_subjects s set must_change_password=true,password_marker=private.password_fingerprint(target),
    authz_version=s.authz_version+1,updated_at=now() where s.user_id=target;
  insert into private.revoked_sessions(session_id,user_id,revoked_by,reason)
    select id,user_id,auth.uid(),'تعيين كلمة مرور مؤقتة' from auth.sessions where user_id=target
    on conflict(session_id) do nothing;
  get diagnostics revoked_count=row_count;
  perform private.write_audit('users.password_set',target,'تعيين كلمة مرور مؤقتة',jsonb_build_object('sessions_ended',revoked_count));
  return jsonb_build_object('ok',true,'email',target_email);
end;
$$;

-- ---- email --------------------------------------------------------------------------------------------------------
create function private.admin_users_check_email(target uuid,new_email text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_email text; old_email text;
begin
  perform private.lock_admin_mutation('users.manage');
  perform private.users_rate_limit();
  perform private.users_guard_target(target);
  clean_email:=private.users_clean_email(new_email);
  select u.email::text into old_email from auth.users u where u.id=target and u.deleted_at is null;
  if old_email is null then raise exception 'Account unavailable' using errcode='22023'; end if;
  if lower(old_email)=clean_email then raise exception 'Email unchanged' using errcode='22023'; end if;
  if exists(select 1 from auth.users u where lower(u.email)=clean_email and u.id<>target) then
    raise exception 'Email already registered' using errcode='23505';
  end if;
  return jsonb_build_object('ok',true,'email',clean_email);
end;
$$;

create function private.admin_users_finish_email(target uuid,new_email text) returns void
language plpgsql volatile security definer set search_path='' as $$
declare clean_email text;
begin
  perform private.lock_admin_mutation('users.manage');
  clean_email:=private.users_clean_email(new_email);
  if not exists(select 1 from auth.users u where u.id=target and lower(u.email)=clean_email) then
    raise exception 'Email was not changed' using errcode='22023';
  end if;
  update private.access_subjects s set authz_version=s.authz_version+1,updated_at=now() where s.user_id=target;
  perform private.write_audit('users.email_change',target,'تعديل البريد الإلكتروني',jsonb_build_object('email',clean_email));
end;
$$;

-- ---- name ---------------------------------------------------------------------------------------------------------
create function private.admin_users_set_name(target uuid,full_name text) returns void
language plpgsql volatile security definer set search_path='' as $$
declare clean_name text; before_name text;
begin
  perform private.lock_admin_mutation('users.manage');
  perform private.users_rate_limit();
  clean_name:=private.users_clean_name(full_name);
  select p.full_name into before_name from public.profiles p where p.id=target for update;
  if not found then raise exception 'Account unavailable' using errcode='22023'; end if;
  if before_name=clean_name then return; end if;
  update public.profiles p set full_name=clean_name where p.id=target;
  perform private.write_audit('users.name_change',target,'تعديل الاسم',jsonb_build_object('before',before_name,'after',clean_name));
end;
$$;

-- ---- enable / disable (the Edge Function also bans or unbans the Auth user around admin_set_account_status) --------
create function private.admin_users_check_status(target uuid,enabled boolean) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
begin
  perform private.lock_admin_mutation('users.manage');
  perform private.users_rate_limit();
  if enabled is null or target is null or not exists(select 1 from private.access_subjects s where s.user_id=target) then
    raise exception 'Account unavailable' using errcode='22023';
  end if;
  if not enabled and target=auth.uid() then raise exception 'Cannot disable your own account' using errcode='23514'; end if;
  if exists(select 1 from private.staff_role_grants g where g.user_id=target and g.role_name='system_admin' and g.revoked_at is null)
    and not private.has_staff_role('system_admin') then
    raise exception 'Only a system administrator can change this account' using errcode='42501';
  end if;
  if not enabled and exists(select 1 from private.staff_role_grants g where g.user_id=target and g.role_name='system_admin' and g.revoked_at is null)
    and not exists(select 1 from private.eligible_system_administrators() e(user_id) where e.user_id<>target) then
    raise exception 'Cannot disable the last active system administrator' using errcode='23514';
  end if;
  return jsonb_build_object('ok',true);
end;
$$;

-- ---- reading ------------------------------------------------------------------------------------------------------
create function private.admin_users_search(search_text text default '',kind text default 'all',role_filter text default '',
  status_filter text default 'all',page_number integer default 1,page_size integer default 25) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare clean_search text; search_pattern text; result jsonb;
begin
  if not private.has_permission('users.view') then raise exception 'Administrative access denied' using errcode='42501'; end if;
  if search_text is null or char_length(search_text)>160 or page_number is null or page_number<1 or page_size is null
    or page_size<1 or page_size>100 or kind not in ('all','staff','trainee','trainer')
    or status_filter not in ('all','active','disabled') or role_filter is null or char_length(role_filter)>41 then
    raise exception 'Invalid user search or page' using errcode='22023';
  end if;
  clean_search:=btrim(search_text);
  search_pattern:='%'||replace(replace(replace(clean_search,E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_')||'%';
  with matching as materialized (
    select s.user_id,p.full_name,u.email::text as email,u.phone::text as phone,s.status,s.created_at,u.last_sign_in_at,s.must_change_password,
      coalesce((select array_agg(g.role_name order by g.role_name) from private.staff_role_grants g
        where g.user_id=s.user_id and g.revoked_at is null),array[]::text[]) as roles
      from private.access_subjects s join public.profiles p on p.id=s.user_id join auth.users u on u.id=s.user_id
      where u.deleted_at is null
        and (clean_search='' or p.full_name ilike search_pattern escape E'\\' or u.email ilike search_pattern escape E'\\'
          or u.phone ilike search_pattern escape E'\\' or s.user_id::text=lower(clean_search))
        and (status_filter='all' or s.status=status_filter)
  ), filtered as (
    select m.* from matching m
    where (kind='all'
        or (kind='staff' and cardinality(m.roles)>0)
        or (kind='trainee' and cardinality(m.roles)=0)
        or (kind='trainer' and 'trainer'=any(m.roles)))
      and (role_filter='' or role_filter=any(m.roles))
  ), page as (
    select f.* from filtered f order by f.created_at desc,f.user_id
      limit page_size offset ((page_number::bigint-1)*page_size::bigint)
  )
  select jsonb_build_object(
    'users',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc,x.user_id) from page x),'[]'::jsonb),
    'total',(select count(*) from filtered),'page',page_number,'page_size',page_size) into result;
  return result;
end;
$$;

create function private.admin_users_detail(target uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not private.has_permission('users.view') then raise exception 'Administrative access denied' using errcode='42501'; end if;
  select jsonb_build_object(
    'user',jsonb_build_object('user_id',s.user_id,'full_name',p.full_name,'email',u.email::text,'phone',u.phone::text,'status',s.status,
      'status_reason',s.status_reason,'created_at',s.created_at,'last_sign_in_at',u.last_sign_in_at,'must_change_password',s.must_change_password,
      'banned',(u.banned_until is not null and u.banned_until>now())),
    'roles',coalesce((select jsonb_agg(jsonb_build_object('name',g.role_name,'label',r.label_ar,'active',r.active,'granted_at',g.granted_at) order by r.label_ar)
      from private.staff_role_grants g join private.roles r on r.name=g.role_name where g.user_id=s.user_id and g.revoked_at is null),'[]'::jsonb),
    'trainer',(select jsonb_build_object('id',t.id,'display_name',t.display_name,'bio',t.bio,'specialty',t.specialty,'active',t.active)
      from private.training_trainers t where t.user_id=s.user_id),
    'enrollments',coalesce((select jsonb_agg(e order by e.created_at desc) from (
      select en.id as enrollment_id,c.title as course_title,o.starts_at,o.ends_at,en.status,en.created_at,
        (select case when sum(a.scheduled_seconds)>0 then round(sum(a.attended_seconds)*100.0/sum(a.scheduled_seconds))::int end
           from private.learning_attendance a where a.enrollment_id=en.id) as attendance_percent,
        (select ct.status from private.certificates ct where ct.enrollment_id=en.id order by ct.issued_at desc limit 1) as certificate_status
      from public.enrollments en join public.offerings o on o.id=en.offering_id join public.courses c on c.id=o.course_id
      where en.learner_id=s.user_id order by en.created_at desc limit 50) e),'[]'::jsonb)
  ) into result
  from private.access_subjects s join public.profiles p on p.id=s.user_id join auth.users u on u.id=s.user_id
  where s.user_id=target and u.deleted_at is null;
  if result is null then raise exception 'Account unavailable' using errcode='22023'; end if;
  return result;
end;
$$;

-- Trainee list for CSV. Each export is audited and limited to five per ten minutes.
create function private.admin_trainees_export(search_text text default '',status_filter text default 'all')
returns table(full_name text,email text,phone text,status text,created_at timestamptz,last_sign_in_at timestamptz,enrollments integer)
language plpgsql volatile security definer set search_path='' as $$
declare clean_search text; search_pattern text; exported integer;
begin
  if not private.has_permission('users.view') then raise exception 'Administrative access denied' using errcode='42501'; end if;
  if search_text is null or char_length(search_text)>160 or status_filter not in ('all','active','disabled') then
    raise exception 'Invalid export request' using errcode='22023';
  end if;
  if (select count(*) from private.audit_events a where a.actor_id=auth.uid() and a.action='users.export'
      and a.created_at>now()-interval '10 minutes')>=5 then
    raise exception 'Export temporarily limited' using errcode='PT429';
  end if;
  clean_search:=btrim(search_text);
  search_pattern:='%'||replace(replace(replace(clean_search,E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_')||'%';
  create temporary table if not exists pg_temp.trainee_export(full_name text,email text,phone text,status text,created_at timestamptz,last_sign_in_at timestamptz,enrollments integer) on commit drop;
  truncate pg_temp.trainee_export;
  insert into pg_temp.trainee_export
    select p.full_name,u.email::text,u.phone::text,s.status,s.created_at,u.last_sign_in_at,
      (select count(*)::int from public.enrollments en where en.learner_id=s.user_id)
    from private.access_subjects s join public.profiles p on p.id=s.user_id join auth.users u on u.id=s.user_id
    where u.deleted_at is null
      and not exists(select 1 from private.staff_role_grants g where g.user_id=s.user_id and g.revoked_at is null)
      and (status_filter='all' or s.status=status_filter)
      and (clean_search='' or p.full_name ilike search_pattern escape E'\\' or u.email ilike search_pattern escape E'\\'
        or u.phone ilike search_pattern escape E'\\')
    order by s.created_at desc,s.user_id limit 5000;
  select count(*) into exported from pg_temp.trainee_export;
  perform private.write_audit('users.export',null,'تصدير قائمة المتدربين',jsonb_build_object('rows',exported));
  return query select * from pg_temp.trainee_export;
end;
$$;

-- ---- public wrappers and grants --------------------------------------------------------------------------------------
create function public.account_password_changed() returns void language sql volatile set search_path='' as $$ select private.account_password_changed(); $$;
create function public.admin_users_check_create(account_email text,full_name text,role_names text[]) returns jsonb
  language sql volatile set search_path='' as $$ select private.admin_users_check_create(account_email,full_name,role_names); $$;
create function public.admin_users_finish_create(new_user uuid,full_name text,role_names text[]) returns void
  language sql volatile set search_path='' as $$ select private.admin_users_finish_create(new_user,full_name,role_names); $$;
create function public.admin_users_prepare_password(target uuid) returns jsonb
  language sql volatile set search_path='' as $$ select private.admin_users_prepare_password(target); $$;
create function public.admin_users_check_email(target uuid,new_email text) returns jsonb
  language sql volatile set search_path='' as $$ select private.admin_users_check_email(target,new_email); $$;
create function public.admin_users_finish_email(target uuid,new_email text) returns void
  language sql volatile set search_path='' as $$ select private.admin_users_finish_email(target,new_email); $$;
create function public.admin_users_set_name(target uuid,full_name text) returns void
  language sql volatile set search_path='' as $$ select private.admin_users_set_name(target,full_name); $$;
create function public.admin_users_check_status(target uuid,enabled boolean) returns jsonb
  language sql volatile set search_path='' as $$ select private.admin_users_check_status(target,enabled); $$;
create function public.admin_users_search(search_text text default '',kind text default 'all',role_filter text default '',
  status_filter text default 'all',page_number integer default 1,page_size integer default 25) returns jsonb
  language sql stable set search_path='' as $$ select private.admin_users_search(search_text,kind,role_filter,status_filter,page_number,page_size); $$;
create function public.admin_users_detail(target uuid) returns jsonb
  language sql stable set search_path='' as $$ select private.admin_users_detail(target); $$;
create function public.admin_trainees_export(search_text text default '',status_filter text default 'all')
  returns table(full_name text,email text,phone text,status text,created_at timestamptz,last_sign_in_at timestamptz,enrollments integer)
  language sql volatile set search_path='' as $$ select * from private.admin_trainees_export(search_text,status_filter); $$;

revoke all on function private.flag_temporary_password(uuid),private.handle_user_app_metadata(),private.password_fingerprint(uuid),private.account_password_changed(),private.users_rate_limit(),
  private.users_guard_target(uuid,boolean),private.users_clean_email(text),private.users_clean_name(text),
  private.admin_users_check_create(text,text,text[]),private.admin_users_finish_create(uuid,text,text[]),
  private.admin_users_prepare_password(uuid),private.admin_users_check_email(uuid,text),private.admin_users_finish_email(uuid,text),
  private.admin_users_set_name(uuid,text),private.admin_users_check_status(uuid,boolean),
  private.admin_users_search(text,text,text,text,integer,integer),private.admin_users_detail(uuid),private.admin_trainees_export(text,text),
  public.account_password_changed(),public.admin_users_check_create(text,text,text[]),public.admin_users_finish_create(uuid,text,text[]),
  public.admin_users_prepare_password(uuid),public.admin_users_check_email(uuid,text),public.admin_users_finish_email(uuid,text),
  public.admin_users_set_name(uuid,text),public.admin_users_check_status(uuid,boolean),
  public.admin_users_search(text,text,text,text,integer,integer),public.admin_users_detail(uuid),public.admin_trainees_export(text,text)
  from public,anon,authenticated,service_role;
grant execute on function private.account_password_changed(),
  private.admin_users_check_create(text,text,text[]),private.admin_users_finish_create(uuid,text,text[]),
  private.admin_users_prepare_password(uuid),private.admin_users_check_email(uuid,text),private.admin_users_finish_email(uuid,text),
  private.admin_users_set_name(uuid,text),private.admin_users_check_status(uuid,boolean),
  private.admin_users_search(text,text,text,text,integer,integer),private.admin_users_detail(uuid),private.admin_trainees_export(text,text),
  public.account_password_changed(),public.admin_users_check_create(text,text,text[]),public.admin_users_finish_create(uuid,text,text[]),
  public.admin_users_prepare_password(uuid),public.admin_users_check_email(uuid,text),public.admin_users_finish_email(uuid,text),
  public.admin_users_set_name(uuid,text),public.admin_users_check_status(uuid,boolean),
  public.admin_users_search(text,text,text,text,integer,integer),public.admin_users_detail(uuid),public.admin_trainees_export(text,text)
  to authenticated;
commit;

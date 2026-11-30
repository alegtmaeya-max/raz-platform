-- Package 8, parts 3 and 4 (29 Nov 2026): flexible roles and permissions; the reason for granting or revoking a role is optional.
-- Forward migration; NOT applied to any environment without owner approval.
--  * The permission list is fixed by the code (src/lib/access/permissions.ts, mirrored in private.permission_catalog and checked by a test).
--    Every key is enforced by at least one database function; keys without an enforcement point are deliberately not offered.
--  * private.roles holds the five system roles (seeded with exactly the reach they had before) plus roles created by administrators.
--    system_admin keeps every permission implicitly; system roles cannot be deleted or deactivated; custom roles are deactivated, never deleted.
--  * Every role check in the training, registration, certificate, support, legal, organization, audit and account functions now asks
--    for a permission. Function bodies are the previous definitions with only the role check replaced.
--  * Granting a role requires holding every permission in it (no escalation); only a system administrator grants or revokes system_admin.
--  * Trainer-profile eligibility (private.training_trainer_account_valid and its guards) is still bound to the system role "trainer"; part 5 reworks it.
begin;

create table private.permission_catalog(
  key text primary key check(key ~ '^[a-z]+\.[a-z_]+$'),
  group_key text not null check(group_key ~ '^[a-z_]+$'),
  label_ar text not null check(char_length(btrim(label_ar)) between 2 and 80),
  description_ar text not null check(char_length(btrim(description_ar)) between 2 and 300),
  sort_order integer not null unique
);
insert into private.permission_catalog(key,group_key,label_ar,description_ar,sort_order) values
 ('training.manage','training','إدارة الدورات والدفعات','إضافة الدورات والمواعيد والجلسات وتعديلها ونشرها وإغلاقها.',10),
 ('trainers.assign','training','إسناد المدربين','اختيار المدرب لكل دفعة.',20),
 ('registrations.manage','training','التسجيل والمتدربون','كشف المسجلين في الدفعات وإعدادات التسجيل.',30),
 ('learning.manage','training','الحضور والاختبارات والواجبات','متابعة التعلّم في كل الدفعات: تسجيل الحضور، الاختبارات، تصحيح الواجبات والتقارير.',40),
 ('trainer.portal','training','مساحة المدرب','الدخول إلى مساحة المدرب ورؤية الدفعات المسندة إليه فقط.',50),
 ('certificates.issue','training','الشهادات','إصدار الشهادات وإلغاؤها ومتابعة المؤهلين لها.',60),
 ('support.reply','support','الرد على المتدربين','قراءة رسائل المتدربين في صندوق الدعم والرد عليها.',70),
 ('finance.view','finance','المالية','متابعة العمليات المالية عند تفعيل الدفع الإلكتروني.',80),
 ('users.view','admin','عرض المستخدمين','قائمة الحسابات وبياناتها.',90),
 ('users.manage','admin','إدارة المستخدمين','تعطيل الحسابات وتفعيلها وإنهاء الجلسات.',100),
 ('roles.manage','admin','إدارة الأدوار','إنشاء الأدوار وتعديل صلاحياتها ومنحها وسحبها.',110),
 ('audit.view','admin','سجل الإجراءات','مراجعة سجل الإجراءات.',120),
 ('settings.manage','admin','بيانات الجهة والإشعارات','بيانات الجهة وصفحة التواصل ومتابعة الإشعارات.',130),
 ('legal.manage','admin','النصوص النظامية','تحرير سياسة الخصوصية وشروط الاستخدام ونشرها.',140);
alter table private.permission_catalog enable row level security; alter table private.permission_catalog force row level security;
revoke all on private.permission_catalog from public,anon,authenticated,service_role;

create table private.roles(
  name text primary key check(name ~ '^[a-z][a-z0-9_]{2,40}$'),
  label_ar text not null check(char_length(btrim(label_ar)) between 2 and 60),
  description_ar text not null default '' check(char_length(description_ar)<=300),
  is_system boolean not null default false,
  active boolean not null default true,
  version integer not null default 1 check(version>0),
  created_by uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check(not is_system or active)
);
create unique index roles_label_idx on private.roles(lower(btrim(label_ar)));
create index roles_created_by_idx on private.roles(created_by) where created_by is not null;
insert into private.roles(name,label_ar,description_ar,is_system) values
 ('system_admin','مدير النظام','كل الصلاحيات: يضيف أعضاء الفريق ويحدد صلاحياتهم، ويراجع سجل الإجراءات.',true),
 ('training_admin','يدير الدورات','يضيف الدورات ومواعيدها وينشرها، ويتابع المتدربين والحضور والواجبات والشهادات.',true),
 ('trainer','مدرب','يرى المواعيد المسندة إليه فقط: يسجل الحضور ويصحح الواجبات.',true),
 ('finance','المالية','متابعة العمليات المالية عند تفعيل الدفع الإلكتروني.',true),
 ('support','يرد على المتدربين','يرد على رسائل المتدربين في صندوق الدعم فقط.',true);
alter table private.roles enable row level security; alter table private.roles force row level security;
revoke all on private.roles from public,anon,authenticated,service_role;

create table private.role_permissions(
  role_name text not null references private.roles(name) on delete restrict,
  permission_key text not null references private.permission_catalog(key) on delete restrict,
  primary key(role_name,permission_key)
);
create index role_permissions_permission_key_idx on private.role_permissions(permission_key);
-- system_admin is implicit "all"; the other system roles keep exactly what their role checks allowed before.
insert into private.role_permissions(role_name,permission_key) values
 ('training_admin','training.manage'),('training_admin','trainers.assign'),('training_admin','registrations.manage'),
 ('training_admin','learning.manage'),('training_admin','certificates.issue'),('training_admin','settings.manage'),('training_admin','legal.manage'),
 ('trainer','trainer.portal'),('finance','finance.view'),('support','support.reply');
alter table private.role_permissions enable row level security; alter table private.role_permissions force row level security;
revoke all on private.role_permissions from public,anon,authenticated,service_role;

-- Grants point at roles; the note on a grant or revocation is optional.
alter table private.staff_role_grants drop constraint staff_role_grants_role_name_check;
alter table private.staff_role_grants add constraint staff_role_grants_role_name_fkey foreign key(role_name) references private.roles(name) on delete restrict;
create index staff_role_grants_role_name_idx on private.staff_role_grants(role_name);
alter table private.staff_role_grants alter column grant_reason drop not null;

create function private.optional_note(value text) returns text language plpgsql immutable set search_path='' as $$
begin
  if value is null or btrim(value)='' then return null; end if;
  if char_length(btrim(value)) not between 3 and 500 then raise exception 'Note must contain 3 to 500 characters' using errcode='22023'; end if;
  return btrim(value);
end;$$;

create function private.user_has_permission(target uuid,required_permission text) returns boolean
language sql stable security definer set search_path='' as $$
  select target is not null and exists(select 1 from private.permission_catalog c where c.key=required_permission)
    and exists(select 1 from private.staff_role_grants g join private.roles r on r.name=g.role_name and r.active
      where g.user_id=target and g.revoked_at is null and (g.role_name='system_admin' or exists(
        select 1 from private.role_permissions p where p.role_name=r.name and p.permission_key=required_permission)));
$$;
create function private.has_permission(required_permission text) returns boolean
language sql stable security definer set search_path='' as $$
  select required_permission is not null and private.staff_verified() and private.user_has_permission(auth.uid(),required_permission);
$$;
create function private.effective_permissions(target uuid) returns text[]
language sql stable security definer set search_path='' as $$
  select coalesce(array_agg(k order by k),array[]::text[]) from (
    select c.key as k from private.permission_catalog c where private.user_has_permission(target,c.key)) x;
$$;

create or replace function private.access_context() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'user_id', auth.uid(),
    'status', coalesce((select status from private.access_subjects where user_id = auth.uid()), 'disabled'),
    'session_valid', private.session_valid(),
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

-- Trainer scope stays a row rule (offering_trainers); only the portal permission replaces the role check.
create or replace function private.is_assigned_trainer(target_offering uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select private.has_permission('trainer.portal') and (private.has_staff_role('system_admin') or exists (
    select 1 from private.offering_trainers t where t.trainer_id = auth.uid()
      and t.offering_id = target_offering and t.revoked_at is null));
$$;

create or replace function private.lock_admin_mutation(required_permission text) returns void
language plpgsql volatile security definer set search_path='' as $$
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Administrative mutation requires read committed isolation' using errcode = '25000';
  end if;
  if not private.has_permission(required_permission) then raise exception 'Administrative access denied' using errcode = '42501'; end if;
  if not private.mfa_recent() then raise exception 'Recent MFA verification required' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(741923, 1);
  if not private.has_permission(required_permission) then raise exception 'Administrative access denied' using errcode = '42501'; end if;
  if not private.mfa_recent() then raise exception 'Recent MFA verification required' using errcode = '42501'; end if;
end;$$;
create or replace function private.lock_admin_mutation() returns void
language plpgsql volatile security definer set search_path='' as $$
begin perform private.lock_admin_mutation('users.manage'); end;$$;

create or replace function private.lock_training_mutation(required_permission text) returns void
language plpgsql volatile security definer set search_path='' as $$
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Training mutation requires read committed isolation' using errcode = '25000';
  end if;
  if not private.has_permission(required_permission) then raise exception 'Training administration access denied' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(741923, 1);
  if not private.has_permission(required_permission) then raise exception 'Training administration access denied' using errcode = '42501'; end if;
end;$$;
create or replace function private.lock_training_mutation() returns void
language plpgsql volatile security definer set search_path='' as $$
begin perform private.lock_training_mutation('training.manage'); end;$$;

create or replace function private.support_assignment_active(target_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from private.access_subjects s join auth.users u on u.id=s.user_id
    where s.user_id=target_user and s.status='active' and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=statement_timestamp()) and private.user_has_permission(target_user,'support.reply'));
$$;

-- Granting and revoking roles: any role, no mandatory reason (the audit entry is automatic), no escalation.
create or replace function private.admin_set_role(target_user_id uuid,role_name text,enabled boolean,reason text)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare note text; previous_enabled boolean; target_status text; role_row private.roles%rowtype;
begin
  perform private.lock_admin_mutation('roles.manage');
  note := private.optional_note(reason);
  if target_user_id is null or enabled is null or role_name is null then
    raise exception 'Invalid role change' using errcode = '22023';
  end if;
  select * into role_row from private.roles r where r.name = admin_set_role.role_name;
  if not found or (enabled and not role_row.active) then raise exception 'Invalid role change' using errcode = '22023'; end if;
  if role_row.name = 'system_admin' and not private.has_staff_role('system_admin') then
    raise exception 'Only a system administrator can change this role' using errcode = '42501';
  end if;
  if enabled and exists(select 1 from private.role_permissions p where p.role_name = role_row.name and not private.has_permission(p.permission_key)) then
    raise exception 'Cannot grant permissions you do not hold' using errcode = '42501';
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
  if not enabled and role_name = 'system_admin' and target_user_id = auth.uid() then
    raise exception 'Cannot remove your own administrator role' using errcode = '23514';
  end if;
  if enabled then
    insert into private.staff_role_grants as g(user_id,role_name,granted_by,grant_reason)
    values(target_user_id,role_name,auth.uid(),note)
    on conflict on constraint staff_role_grants_pkey do update set granted_by=auth.uid(),granted_at=now(),
      grant_reason=excluded.grant_reason,revoked_at=null,revoked_by=null,revoke_reason=null;
  else
    update private.staff_role_grants g set revoked_at=now(),revoked_by=auth.uid(),revoke_reason=note
    where g.user_id=target_user_id and g.role_name=admin_set_role.role_name;
  end if;
  update private.access_subjects s set authz_version=s.authz_version+1,updated_at=now() where s.user_id=target_user_id;
  perform private.write_audit(case when enabled then 'roles.grant' else 'roles.revoke' end,target_user_id,coalesce(note,'بدون ملاحظة'),
    jsonb_build_object('role',role_name,'before',previous_enabled,'after',enabled));
end;
$$;

create function private.roles_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not (private.has_permission('roles.manage') or private.has_permission('users.view') or private.has_permission('users.manage')) then
    raise exception 'Role administration denied' using errcode='42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('name',r.name,'label',r.label_ar,'description',r.description_ar,
      'is_system',r.is_system,'active',r.active,'version',r.version,
      'permissions',case when r.name='system_admin' then (select coalesce(jsonb_agg(c.key order by c.sort_order),'[]') from private.permission_catalog c)
        else coalesce((select jsonb_agg(p.permission_key order by c.sort_order) from private.role_permissions p
          join private.permission_catalog c on c.key=p.permission_key where p.role_name=r.name),'[]') end,
      'holders',(select count(*)::integer from private.staff_role_grants g where g.role_name=r.name and g.revoked_at is null))
      order by r.is_system desc,r.created_at,r.name) from private.roles r),'[]');
end;$$;

create function private.role_save(target_name text,label text,description text,permission_keys text[],active boolean,expected_version integer)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare r private.roles%rowtype; clean_label text; clean_description text; keys text[]; creating boolean:=target_name is null;
begin
  perform private.lock_admin_mutation('roles.manage');
  clean_label:=btrim(coalesce(label,'')); clean_description:=btrim(coalesce(description,''));
  if char_length(clean_label) not between 2 and 60 then raise exception 'Role name must contain 2 to 60 characters' using errcode='22023'; end if;
  if char_length(clean_description)>300 then raise exception 'Role description is too long' using errcode='22023'; end if;
  if permission_keys is null or active is null then raise exception 'Invalid role' using errcode='22023'; end if;
  select coalesce(array_agg(x order by x),array[]::text[]) into keys from (select distinct x from unnest(permission_keys) x) d;
  if exists(select 1 from unnest(keys) x where not exists(select 1 from private.permission_catalog c where c.key=x)) then
    raise exception 'Unknown permission' using errcode='22023'; end if;
  if exists(select 1 from unnest(keys) x where not private.has_permission(x)) then
    raise exception 'Cannot grant permissions you do not hold' using errcode='42501'; end if;
  if creating then
    insert into private.roles(name,label_ar,description_ar,active,created_by)
      values('role_'||substr(replace(gen_random_uuid()::text,'-',''),1,10),clean_label,clean_description,active,auth.uid()) returning * into r;
  else
    select * into r from private.roles where name=target_name for update;
    if not found then raise exception 'Role unavailable' using errcode='22023'; end if;
    if r.name='system_admin' then raise exception 'The system administrator role is fixed' using errcode='42501'; end if;
    if r.version is distinct from expected_version then raise exception 'Role changed by someone else' using errcode='40001'; end if;
    if r.is_system and not active then raise exception 'System roles cannot be deactivated' using errcode='23514'; end if;
    if exists(select 1 from private.role_permissions p where p.role_name=r.name and not private.has_permission(p.permission_key)) then
      raise exception 'Cannot edit a role with permissions you do not hold' using errcode='42501'; end if;
    update private.roles set label_ar=clean_label,description_ar=clean_description,active=role_save.active,version=version+1,updated_at=clock_timestamp()
      where name=r.name returning * into r;
    delete from private.role_permissions where role_name=r.name;
  end if;
  insert into private.role_permissions(role_name,permission_key) select r.name,x from unnest(keys) x;
  perform private.write_audit(case when creating then 'roles.create' else 'roles.update' end,null,'إدارة الأدوار',
    jsonb_build_object('role',r.name,'label',r.label_ar,'active',r.active,'permissions',to_jsonb(keys)));
  return jsonb_build_object('name',r.name,'version',r.version);
end;$$;

-- Role checks replaced by permission checks (previous definitions, only the check changed).
-- private.admin_list_accounts (previous definition: 20260907123138_m1_access_control.sql)
create or replace function private.admin_list_accounts()
returns table(user_id uuid,full_name text,email text,status text,roles text[],created_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not private.has_permission('users.view') then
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

-- private.admin_search_accounts (previous definition: 20260908101727_account_readiness.sql)
create or replace function private.admin_search_accounts(search_text text default '',page_number integer default 1,page_size integer default 25)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare clean_search text; search_pattern text; result jsonb;
begin
  if not private.has_permission('users.view') then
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

-- private.admin_list_audit (previous definition: 20260913102340_audit_read_rate_limit.sql)
create or replace function private.admin_list_audit()
returns table(id uuid,actor_id uuid,action text,target_user_id uuid,reason text,created_at timestamptz,details jsonb)
language plpgsql volatile security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  checked_at timestamptz;
  recent_reads integer;
begin
  if not private.has_permission('audit.view') then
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
  if not private.has_permission('audit.view') then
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

-- private.certificate_candidates (previous definition: 20261129100000_certificate_short_codes.sql)
create or replace function private.certificate_candidates(target_offering uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_permission('certificates.issue') then raise exception 'Certificate administration denied' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('enrollment_id',e.id,'full_name',p.full_name,
      'eligibility',private.certificate_eligibility(e.id),
      'certificates',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'status',c.status,'verification_code',c.verification_code,'certificate_number',c.certificate_number,'issued_at',c.issued_at,'revoked_at',c.revoked_at,'revoke_reason',c.revoke_reason) order by c.issued_at desc,c.id)
        from private.certificates c where c.enrollment_id=e.id),'[]')) order by p.full_name,e.id)
    from public.enrollments e join public.profiles p on p.id=e.learner_id
    where e.offering_id=target_offering and e.status in ('active','completed')),'[]');
end;$$;

-- private.legal_admin_check (previous definition: 20261128150000_legal_documents.sql)
create or replace function private.legal_admin_check() returns void language plpgsql stable security definer set search_path='' as $$
begin
  if not private.subject_active() or not (private.has_permission('legal.manage') or private.has_permission('legal.manage')) then
    raise exception 'Administrator access required' using errcode='42501'; end if;
end;$$;

-- private.notification_health (previous definition: 20261125100000_notification_staleness.sql)
create or replace function private.notification_health() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not (private.has_permission('settings.manage') or private.has_permission('settings.manage')) then
    raise exception 'Administrator access required' using errcode='42501'; end if;
  return jsonb_build_object(
    'pending',(select count(*) from private.notification_outbox where status in ('pending','sending')),
    'failed',(select count(*) from private.notification_outbox where status='failed'),
    'expired',(select count(*) from private.notification_outbox where status='expired'),
    'recent_failures',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind,'attempts',f.attempts,'error',f.last_error,'created_at',f.created_at) order by f.created_at desc)
      from (select * from private.notification_outbox where status='failed' order by created_at desc limit 20) f),'[]'),
    'recent_expired',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'attempts',x.attempts,'reason',x.last_error,'created_at',x.created_at) order by x.created_at desc)
      from (select * from private.notification_outbox where status='expired' order by created_at desc limit 20) x),'[]'));
end;$$;

-- private.organization_save (previous definition: 20261128110000_organization_settings.sql)
create or replace function private.organization_save(new_name text,new_tagline text,new_email text,new_phone text,new_address text,new_hours text,expected_version integer,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare old private.organization_settings%rowtype; changed text[]:='{}'; clean_reason text:=btrim(coalesce(reason,''));
begin
  if not private.subject_active() or not (private.has_permission('settings.manage') or private.has_permission('settings.manage')) then
    raise exception 'Administrator access required' using errcode='42501'; end if;
  if char_length(clean_reason) not between 3 and 500 or expected_version is null or new_name is null then raise exception 'Invalid settings' using errcode='22023'; end if;
  select * into old from private.organization_settings where singleton for update;
  if old.version<>expected_version then raise exception 'Stale settings' using errcode='40001'; end if;
  if btrim(new_name)<>old.name then changed:=array_append(changed,'name'); end if;
  if btrim(coalesce(new_tagline,''))<>old.tagline then changed:=array_append(changed,'tagline'); end if;
  if btrim(coalesce(new_email,''))<>old.support_email then changed:=array_append(changed,'support_email'); end if;
  if btrim(coalesce(new_phone,''))<>old.phone then changed:=array_append(changed,'phone'); end if;
  if btrim(coalesce(new_address,''))<>old.address then changed:=array_append(changed,'address'); end if;
  if btrim(coalesce(new_hours,''))<>old.working_hours then changed:=array_append(changed,'working_hours'); end if;
  if cardinality(changed)=0 then return private.organization_public(); end if;
  update private.organization_settings set name=btrim(new_name),tagline=btrim(coalesce(new_tagline,'')),support_email=btrim(coalesce(new_email,'')),
    phone=btrim(coalesce(new_phone,'')),address=btrim(coalesce(new_address,'')),working_hours=btrim(coalesce(new_hours,'')),
    version=version+1,updated_by=auth.uid(),updated_at=clock_timestamp() where singleton;
  perform private.write_audit('organization.settings_saved',null,clean_reason,jsonb_build_object('fields',to_jsonb(changed)));
  return private.organization_public();
end;$$;

-- private.registration_roster (previous definition: 20261102112036_learner_registration.sql)
create or replace function private.registration_roster(target_offering uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_permission('registrations.manage') then raise exception 'Registration administration denied' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'learner_id',e.learner_id,'full_name',p.full_name,'status',e.status,'created_at',e.created_at) order by e.created_at,e.id)
    from public.enrollments e join public.profiles p on p.id=e.learner_id where e.offering_id=target_offering),'[]');
end;
$$;

-- private.registration_settings_read (previous definition: 20261102112036_learner_registration.sql)
create or replace function private.registration_settings_read() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_permission('registrations.manage') then raise exception 'Registration administration denied' using errcode='42501'; end if;
  return (select to_jsonb(s)||jsonb_build_object('policy',
    (select jsonb_build_object('id',p.id,'title',p.title,'body',p.body) from private.registration_policies p where p.id=s.policy_id))
    from private.registration_settings s);
end;
$$;

-- private.support_claim (previous definition: 20261102113757_support_and_reports.sql)
create or replace function private.support_claim(target_ticket uuid,expected_version integer) returns void language plpgsql volatile security definer set search_path='' as $$
declare t private.support_tickets%rowtype;
begin
  perform private.support_lock();
  if not private.has_permission('support.reply') then raise exception 'Support staff required' using errcode='42501';end if;
  select * into t from private.support_tickets where id=target_ticket for update;
  if not found or t.status='closed' then raise exception 'Ticket unavailable' using errcode='22023';end if;
  if t.assigned_to=auth.uid() then return;end if;
  if private.support_assignment_active(t.assigned_to) or t.version is distinct from expected_version then raise exception 'Ticket already claimed or changed' using errcode='40001';end if;
  update private.support_tickets set assigned_to=auth.uid(),version=version+1,updated_at=clock_timestamp() where id=t.id;
  perform private.write_audit('support.ticket_claimed',t.owner_id,'استلام تذكرة دعم',jsonb_build_object('ticket_id',t.id));
end;$$;

-- private.support_list (previous definition: 20261102113757_support_and_reports.sql)
create or replace function private.support_list(staff_view boolean,before_id uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.subject_active() or staff_view is null then raise exception 'Support access denied' using errcode='42501';end if;
  if staff_view and not private.has_permission('support.reply') then raise exception 'Support staff required' using errcode='42501';end if;
  return coalesce((select jsonb_agg(to_jsonb(t) order by t.id desc) from (
    select id,subject,status,version,created_at,updated_at,coalesce(assigned_to=auth.uid(),false) as assigned_to_me,not private.support_assignment_active(assigned_to) as unassigned
    from private.support_tickets where (before_id is null or id<before_id) and
      (case when staff_view then assigned_to=auth.uid() or (not private.support_assignment_active(assigned_to) and status<>'closed') else owner_id=auth.uid() end)
    order by id desc limit 51) t),'[]');
end;$$;

-- private.support_read (previous definition: 20261102113757_support_and_reports.sql)
create or replace function private.support_read(target_ticket uuid,staff_view boolean) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare t private.support_tickets%rowtype;
begin
  if not private.subject_active() or staff_view is null then raise exception 'Support access denied' using errcode='42501';end if;
  select * into t from private.support_tickets where id=target_ticket;
  if not found or (case when staff_view then not private.has_permission('support.reply') or t.assigned_to is distinct from auth.uid() else t.owner_id<>auth.uid() end) then raise exception 'Ticket access denied' using errcode='42501';end if;
  return jsonb_build_object('id',t.id,'subject',t.subject,'status',t.status,'version',t.version,'created_at',t.created_at,'staff_view',staff_view,
    'messages',coalesce((select jsonb_agg(jsonb_build_object('id',id,'staff_reply',staff_reply,'body',body,'created_at',created_at) order by created_at,id) from private.support_messages where ticket_id=t.id),'[]'));
end;$$;

-- private.support_reply (previous definition: 20261102113757_support_and_reports.sql)
create or replace function private.support_reply(target_ticket uuid,request_id uuid,body text,staff_view boolean) returns void language plpgsql volatile security definer set search_path='' as $$
declare t private.support_tickets%rowtype;old private.support_messages%rowtype;
begin
  perform private.support_lock();
  select * into t from private.support_tickets where id=target_ticket for update;
  if not found or staff_view is null or (case when staff_view then not private.has_permission('support.reply') or t.assigned_to is distinct from auth.uid() else t.owner_id<>auth.uid() end) then raise exception 'Ticket access denied' using errcode='42501';end if;
  select * into old from private.support_messages where id=request_id;
  if found then
    if old.actor_id<>auth.uid() or old.ticket_id<>target_ticket or old.staff_reply<>staff_view or old.body is distinct from btrim(body) then raise exception 'Request conflict' using errcode='40001';end if;
    return;
  end if;
  if t.status='closed' then raise exception 'Ticket closed' using errcode='23514';end if;
  if (select count(*) from private.support_messages where ticket_id=t.id)>=200 or (select count(*) from private.support_messages where actor_id=auth.uid() and created_at>clock_timestamp()-interval '1 minute')>=10 then raise exception 'Message limit' using errcode='54000';end if;
  insert into private.support_messages(id,ticket_id,actor_id,staff_reply,body) values(request_id,t.id,auth.uid(),staff_view,btrim(body));
  update private.support_tickets set status=case when staff_view then 'waiting' else 'open' end,version=version+1,updated_at=clock_timestamp() where id=t.id;
  perform private.write_audit('support.ticket_replied',t.owner_id,'إضافة رد إلى تذكرة الدعم',jsonb_build_object('ticket_id',t.id,'message_id',request_id,'staff_reply',staff_view));
end;$$;

-- private.support_transition (previous definition: 20261102113757_support_and_reports.sql)
create or replace function private.support_transition(target_ticket uuid,expected_version integer,operation text,reason text) returns void language plpgsql volatile security definer set search_path='' as $$
declare t private.support_tickets%rowtype;clean_reason text;
begin
  perform private.support_lock();
  if not private.has_permission('support.reply') then raise exception 'Support staff required' using errcode='42501';end if;
  select * into t from private.support_tickets where id=target_ticket for update;
  if not found or t.assigned_to is distinct from auth.uid() then raise exception 'Ticket access denied' using errcode='42501';end if;
  if t.version is distinct from expected_version then raise exception 'Ticket changed' using errcode='40001';end if;
  if operation is null or operation not in ('close','reopen','release') then raise exception 'Invalid transition' using errcode='22023';end if;
  clean_reason:=private.require_reason(reason);
  if operation='release' and t.status='closed' then raise exception 'Reopen before release' using errcode='23514';end if;
  update private.support_tickets set status=case operation when 'close' then 'closed' when 'reopen' then 'open' else status end,
    assigned_to=case when operation='release' then null else assigned_to end,version=version+1,updated_at=clock_timestamp() where id=t.id;
  perform private.write_audit('support.ticket_transition',t.owner_id,clean_reason,jsonb_build_object('ticket_id',t.id,'operation',operation,'before_status',t.status));
end;$$;

-- private.training_course_create_context (previous definition: 20260922195500_training_course_create_context.sql)
create or replace function private.training_course_create_context() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_permission('training.manage') then
    raise exception 'Training administration access denied' using errcode='42501';
  end if;
  return jsonb_build_object(
    'categories',coalesce((
      select jsonb_agg(to_jsonb(k) order by k.name,k.id)
      from private.training_categories k
    ),'[]'::jsonb)
  );
end;
$$;

-- private.training_course_page (previous definition: 20260922172054_training_course_page.sql)
create or replace function private.training_course_page(search_text text default '',filter_status text default '',
  filter_category_id uuid default null,page_number integer default 1,page_size integer default 25)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare clean_search text; search_pattern text;
begin
  if not private.has_permission('training.manage') then
    raise exception 'Training administration access denied' using errcode='42501';
  end if;
  if search_text is null or char_length(search_text)>160 or filter_status is null
    or filter_status not in ('','draft','published','archived')
    or page_number is null or page_number<1 or page_number>100000
    or page_size is null or page_size<1 or page_size>100 then
    raise exception 'Invalid course search or page' using errcode='22023';
  end if;
  clean_search:=btrim(search_text);
  search_pattern:='%'||replace(replace(replace(clean_search,E'\\',E'\\\\'), '%',E'\\%'),'_',E'\\_')||'%';
  return (
    with matching_courses as materialized (
      select c.*,count(o.id)::integer as offering_count,
        count(o.id) filter(where o.status='published')::integer as published_offering_count
      from public.courses c left join public.offerings o on o.course_id=c.id
      where (clean_search='' or c.title ilike search_pattern escape E'\\' or c.summary ilike search_pattern escape E'\\')
        and (filter_status='' or c.status::text=filter_status)
        and (filter_category_id is null or c.category_id=filter_category_id)
      group by c.id
    ), course_page as (
      select * from matching_courses order by created_at desc,id
      limit page_size offset ((page_number::bigint-1)*page_size::bigint)
    )
    select jsonb_build_object(
      'courses',coalesce((select jsonb_agg(to_jsonb(c) order by c.created_at desc,c.id) from course_page c),'[]'::jsonb),
      'categories',coalesce((select jsonb_agg(to_jsonb(k) order by k.name,k.id) from private.training_categories k),'[]'::jsonb),
      'total',(select count(*) from matching_courses),'page',page_number,'page_size',page_size)
  );
end;
$$;

-- private.training_course_workspace (previous definition: 20260922162145_training_course_workspace.sql)
create or replace function private.training_course_workspace(target_course_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_permission('training.manage') then
    raise exception 'Training administration access denied' using errcode='42501';
  end if;
  return jsonb_build_object(
    'course',(select to_jsonb(c) from public.courses c where c.id=target_course_id),
    'offerings',coalesce((select jsonb_agg(private.training_offering_row(o.id) order by o.starts_at,o.id)
      from public.offerings o where o.course_id=target_course_id),'[]'::jsonb),
    'categories',coalesce((select jsonb_agg(to_jsonb(k) order by k.name,k.id)
      from private.training_categories k),'[]'::jsonb),
    'sessions',coalesce((select jsonb_agg(to_jsonb(s) order by s.starts_at,s.id)
      from private.training_sessions s join public.offerings o on o.id=s.offering_id
      where o.course_id=target_course_id),'[]'::jsonb),
    'assignments',coalesce((select jsonb_agg(to_jsonb(a) order by a.offering_id,a.trainer_id)
      from private.training_assignments a join public.offerings o on o.id=a.offering_id
      where o.course_id=target_course_id),'[]'::jsonb)
  );
end;
$$;

-- private.training_offering_context (previous definition: 20260907140459_m2_training_management.sql)
create or replace function private.training_offering_context(offering_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare o public.offerings%rowtype; own_enrollment public.enrollments%rowtype; selected_terms uuid;
begin
  if not private.subject_active() then raise exception 'Offering access denied' using errcode='42501'; end if;
  select * into own_enrollment from public.enrollments e where e.offering_id=training_offering_context.offering_id
    and e.learner_id=auth.uid() and e.status in ('active','completed');
  if own_enrollment.id is null and not private.has_permission('training.manage') and not private.is_assigned_trainer(offering_id) then
    raise exception 'Offering access denied' using errcode='42501'; end if;
  select * into o from public.offerings where id=offering_id;
  if not found then raise exception 'Offering unavailable' using errcode='22023'; end if;
  selected_terms:=coalesce(own_enrollment.accepted_terms_version_id,o.terms_version_id);
  return jsonb_build_object('course',(select to_jsonb(c) from public.courses c where c.id=o.course_id),
    'offering',to_jsonb(o),'enrollment',case when own_enrollment.id is null then null else to_jsonb(own_enrollment) end,
    'terms',(select terms from private.offering_terms_versions where id=selected_terms),
    'sessions',coalesce((select jsonb_agg(to_jsonb(s) order by s.starts_at,s.id) from private.training_sessions s where s.offering_id=o.id and s.active),'[]'),
    'trainers',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'display_name',t.display_name,'bio',t.bio,'specialty',t.specialty,'active',t.active,'version',t.version) order by t.display_name,t.id)
      from private.training_trainers t join private.training_assignments a on a.trainer_id=t.id and a.active
      where a.offering_id=o.id and t.active),'[]'));
end;
$$;

-- private.training_offering_workspace (previous definition: 20260922192120_training_offering_workspace.sql)
create or replace function private.training_offering_workspace(target_offering_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  target public.offerings%rowtype;
begin
  if not private.has_permission('training.manage') then
    raise exception 'Training administration access denied' using errcode='42501';
  end if;

  select * into target from public.offerings where id=target_offering_id;
  if target.id is null then
    return jsonb_build_object(
      'courses','[]'::jsonb,
      'offerings','[]'::jsonb,
      'categories','[]'::jsonb,
      'trainers','[]'::jsonb,
      'sessions','[]'::jsonb,
      'assignments','[]'::jsonb,
      'trainer_accounts','[]'::jsonb
    );
  end if;

  return (
    with target_assignment_rows as materialized (
      select a.*
      from private.training_assignments a
      where a.offering_id=target.id
    ),
    assigned_trainer_ids as materialized (
      select distinct a.trainer_id
      from target_assignment_rows a
      where a.active
    ),
    related_assignment_rows as materialized (
      select a.*
      from private.training_assignments a
      where a.offering_id=target.id
        or (
          a.active
          and a.trainer_id in(select trainer_id from assigned_trainer_ids)
          and exists(
            select 1 from public.offerings o
            where o.id=a.offering_id and o.status in('published','closed')
          )
        )
    ),
    related_offering_ids as materialized (
      select target.id as id
      union
      select distinct a.offering_id
      from related_assignment_rows a
      where a.offering_id<>target.id
    )
    select jsonb_build_object(
      'courses',coalesce((
        select jsonb_agg(to_jsonb(c) order by c.created_at desc,c.id)
        from public.courses c
        where c.id=target.course_id
      ),'[]'::jsonb),
      'offerings',coalesce((
        select jsonb_agg(private.training_offering_row(o.id) order by o.starts_at,o.id)
        from public.offerings o
        where o.id in(select id from related_offering_ids)
      ),'[]'::jsonb),
      'categories',coalesce((
        select jsonb_agg(to_jsonb(k) order by k.name,k.id)
        from private.training_categories k
        where k.id=(select c.category_id from public.courses c where c.id=target.course_id)
      ),'[]'::jsonb),
      'trainers',coalesce((
        select jsonb_agg(to_jsonb(t) order by t.display_name,t.id)
        from private.training_trainers t
      ),'[]'::jsonb),
      'sessions',coalesce((
        select jsonb_agg(to_jsonb(s) order by s.starts_at,s.id)
        from private.training_sessions s
        where s.offering_id=target.id
          or (
            s.active
            and s.offering_id in(select id from related_offering_ids where id<>target.id)
          )
      ),'[]'::jsonb),
      'assignments',coalesce((
        select jsonb_agg(to_jsonb(a) order by a.offering_id,a.trainer_id)
        from related_assignment_rows a
      ),'[]'::jsonb),
      'trainer_accounts',coalesce((
        select jsonb_agg(
          jsonb_build_object('user_id',u.id,'full_name',p.full_name,'email',u.email)
          order by u.id
        )
        from auth.users u
        join public.profiles p on p.id=u.id
        join private.access_subjects access on access.user_id=u.id and access.status='active'
        join private.staff_role_grants grant_row on grant_row.user_id=u.id
          and grant_row.role_name='trainer' and grant_row.revoked_at is null
        where u.email_confirmed_at is not null
          and u.deleted_at is null
          and not coalesce(u.is_anonymous,false)
          and (u.banned_until is null or u.banned_until<=clock_timestamp())
      ),'[]'::jsonb)
    )
  );
end;
$$;

-- private.training_overview (previous definition: 20260922180417_training_overview.sql)
create or replace function private.training_overview()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_permission('training.manage') then
    raise exception 'Training administration access denied' using errcode='42501';
  end if;
  return (
    with recent_courses as materialized (
      select c.*,count(o.id)::integer as offering_count
      from public.courses c left join public.offerings o on o.course_id=c.id
      group by c.id
      order by case when c.status='draft' then 0 else 1 end,c.created_at desc,c.id
      limit 4
    ), next_offerings as materialized (
      select o.*,c.title as course_title,private.training_occupied(o.id) as occupied_seats
      from public.offerings o join public.courses c on c.id=o.course_id
      where o.ends_at>=now() and o.status<>'archived'
      order by o.starts_at,o.id
      limit 5
    )
    select jsonb_build_object(
      'course_count',(select count(*) from public.courses),
      'draft_count',(select count(*) from public.courses where status='draft'),
      'offering_count',(select count(*) from public.offerings),
      'published_offering_count',(select count(*) from public.offerings where status='published'),
      'recent_courses',coalesce((select jsonb_agg(to_jsonb(c) order by case when c.status='draft' then 0 else 1 end,c.created_at desc,c.id) from recent_courses c),'[]'::jsonb),
      'next_offerings',coalesce((select jsonb_agg(to_jsonb(o) order by o.starts_at,o.id) from next_offerings o),'[]'::jsonb)
    )
  );
end;
$$;

-- private.training_workspace (previous definition: 20260907140459_m2_training_management.sql)
create or replace function private.training_workspace() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_permission('training.manage') then raise exception 'Training administration access denied' using errcode='42501'; end if;
  return jsonb_build_object(
    'courses',coalesce((select jsonb_agg(to_jsonb(c) order by c.created_at desc,c.id) from public.courses c),'[]'),
    'offerings',coalesce((select jsonb_agg(private.training_offering_row(o.id) order by o.starts_at,o.id) from public.offerings o),'[]'),
    'categories',coalesce((select jsonb_agg(to_jsonb(k) order by k.name,k.id) from private.training_categories k),'[]'),
    'trainers',coalesce((select jsonb_agg(to_jsonb(t) order by t.display_name,t.id) from private.training_trainers t),'[]'),
    'sessions',coalesce((select jsonb_agg(to_jsonb(s) order by s.starts_at,s.id) from private.training_sessions s),'[]'),
    'assignments',coalesce((select jsonb_agg(to_jsonb(a) order by a.offering_id,a.trainer_id) from private.training_assignments a),'[]'),
    'trainer_accounts',coalesce((select jsonb_agg(jsonb_build_object('user_id',u.id,'full_name',p.full_name,'email',u.email) order by u.id)
      from auth.users u join public.profiles p on p.id=u.id join private.access_subjects a on a.user_id=u.id and a.status='active'
      join private.staff_role_grants g on g.user_id=u.id and g.role_name='trainer' and g.revoked_at is null
      where u.email_confirmed_at is not null and u.deleted_at is null and not coalesce(u.is_anonymous,false)
        and (u.banned_until is null or u.banned_until<=clock_timestamp())),'[]'));
end;
$$;

-- private.training_my_offerings (previous definition: 20260907140459_m2_training_management.sql)
create or replace function private.training_my_offerings() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_permission('trainer.portal') then raise exception 'Trainer access denied' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'course_title',c.title,'starts_at',o.starts_at,'ends_at',o.ends_at,'status',o.status) order by o.starts_at,o.id)
    from public.offerings o join public.courses c on c.id=o.course_id where private.is_assigned_trainer(o.id)),'[]');
end;
$$;

-- private.certificate_issue (previous definition: 20261129100000_certificate_short_codes.sql)
create or replace function private.certificate_issue(target_enrollment uuid,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare e public.enrollments%rowtype;eligibility jsonb;clean_reason text;result private.certificates%rowtype;snap jsonb;
  new_code text;display_year integer;sequence_value integer;display_number text;attempt integer:=0;
begin
  perform private.lock_training_mutation('certificates.issue');
  if not private.mfa_recent() then raise exception 'Recent verification required' using errcode='42501'; end if;
  clean_reason:=private.require_reason(reason);
  select * into e from public.enrollments where id=target_enrollment for update;
  if not found then raise exception 'Enrollment unavailable' using errcode='22023'; end if;
  if e.learner_id=auth.uid() then raise exception 'Self certification denied' using errcode='42501'; end if;
  select * into result from private.certificates where enrollment_id=e.id and status='issued';
  if found then return jsonb_build_object('id',result.id,'verification_code',result.verification_code,'certificate_number',result.certificate_number,'replayed',true); end if;
  eligibility:=private.certificate_eligibility(e.id);
  if not coalesce((eligibility->>'eligible')::boolean,false) then raise exception 'Completion requirements not met' using errcode='23514'; end if;
  select jsonb_build_object('learner_name',p.full_name,'course_title',c.title,'course_slug',c.slug,
      'offering_starts_at',o.starts_at,'offering_ends_at',o.ends_at,'delivery_mode',o.delivery_mode,
      'completion_requirements',t.terms->>'completion_requirements','eligibility',eligibility)
    into snap
    from public.profiles p,public.offerings o join public.courses c on c.id=o.course_id,private.offering_terms_versions t
    where p.id=e.learner_id and o.id=e.offering_id and t.id=e.accepted_terms_version_id;
  if snap->>'learner_name' is null or char_length(btrim(snap->>'learner_name'))<2 then raise exception 'Learner name required' using errcode='23514'; end if;
  -- Display number: gap-free per year because the counter update rolls back with a failed issue.
  display_year:=extract(year from clock_timestamp() at time zone 'Asia/Riyadh')::integer;
  insert into private.certificate_counters(year,last_value) values(display_year,1)
    on conflict(year) do update set last_value=private.certificate_counters.last_value+1 returning last_value into sequence_value;
  display_number:='RAZ-'||display_year||'-'||lpad(sequence_value::text,5,'0');
  loop
    attempt:=attempt+1; new_code:=private.certificate_new_code();
    begin
      insert into private.certificates(enrollment_id,verification_code,certificate_number,snapshot,issue_reason,issued_by)
        values(e.id,new_code,display_number,snap,clean_reason,auth.uid()) returning * into result;
      exit;
    exception when unique_violation then
      if attempt>=5 or exists(select 1 from private.certificates where certificate_number=display_number) then raise; end if;
    end;
  end loop;
  perform private.write_audit('certificate.issued',e.learner_id,clean_reason,
    jsonb_build_object('certificate_id',result.id,'enrollment_id',e.id,'certificate_number',display_number));
  return jsonb_build_object('id',result.id,'verification_code',result.verification_code,'certificate_number',result.certificate_number,'replayed',false);
end;$$;

-- private.certificate_revoke (previous definition: 20261108170340_certificates.sql)
create or replace function private.certificate_revoke(target_certificate uuid,reason text) returns void
language plpgsql volatile security definer set search_path='' as $$
declare c private.certificates%rowtype;clean_reason text;learner uuid;
begin
  perform private.lock_training_mutation('certificates.issue');
  if not private.mfa_recent() then raise exception 'Recent verification required' using errcode='42501'; end if;
  clean_reason:=private.require_reason(reason);
  select * into c from private.certificates where id=target_certificate for update;
  if not found then raise exception 'Certificate unavailable' using errcode='22023'; end if;
  if c.status='revoked' then return; end if;
  update private.certificates set status='revoked',revoked_by=auth.uid(),revoked_at=clock_timestamp(),revoke_reason=clean_reason where id=c.id;
  select learner_id into learner from public.enrollments where id=c.enrollment_id;
  perform private.write_audit('certificate.revoked',learner,clean_reason,jsonb_build_object('certificate_id',c.id,'enrollment_id',c.enrollment_id));
end;$$;

-- private.registration_configure (previous definition: 20261128150000_legal_documents.sql)
create or replace function private.registration_configure(title text,body text,enabled boolean,expected_version integer,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare settings private.registration_settings%rowtype; policy uuid; clean_reason text;
begin
  perform private.lock_training_mutation('registrations.manage');
  if not private.mfa_recent() then raise exception 'Recent verification required' using errcode='42501'; end if;
  clean_reason:=private.require_reason(reason);
  select * into settings from private.registration_settings where singleton for update;
  if expected_version is distinct from settings.version then raise exception 'Settings changed' using errcode='40001'; end if;
  if title is null or body is null or enabled is null or char_length(btrim(title)) not between 3 and 180
    or char_length(btrim(body)) not between 20 and 20000 then raise exception 'Invalid registration policy' using errcode='22023'; end if;
  if enabled and (private.legal_has_placeholder(title) or private.legal_has_placeholder(body)) then
    raise exception 'Placeholders remain' using errcode='22023'; end if;
  select p.id into policy from private.registration_policies p where p.id=settings.policy_id and p.title=btrim(registration_configure.title) and p.body=btrim(registration_configure.body);
  if policy is null then
    insert into private.registration_policies(title,body,created_by) values(btrim(title),btrim(body),auth.uid()) returning id into policy;
  end if;
  update private.registration_settings s set policy_id=policy,enabled=registration_configure.enabled,version=s.version+1 where s.singleton;
  perform private.write_audit('registration.configure',null,clean_reason,jsonb_build_object('policy_id',policy,'enabled',enabled));
  return private.registration_settings_read();
end;
$$;

-- private.training_assign_trainer (previous definition: 20260907140459_m2_training_management.sql)
create or replace function private.training_assign_trainer(offering_id uuid,trainer_id uuid,enabled boolean,expected_version integer,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; o public.offerings%rowtype; t private.training_trainers%rowtype;
begin
  perform private.lock_training_mutation('trainers.assign'); clean_reason:=private.require_reason(reason);
  select * into o from public.offerings where id=offering_id;
  select * into t from private.training_trainers where id=trainer_id;
  if o.id is null or t.id is null or enabled is null or (enabled and not t.active) or o.status='archived' then
    raise exception 'Editable offering and active trainer required' using errcode='22023'; end if;
  if expected_version is distinct from o.version then raise exception 'Training record changed; reload' using errcode='40001'; end if;
  if enabled and not private.training_trainer_account_valid(t.user_id) then
    raise exception 'Linked account requires active verified trainer role' using errcode='23514';
  end if;
  insert into private.training_assignments as a(offering_id,trainer_id,active) values(o.id,t.id,enabled)
    on conflict on constraint training_assignments_pkey do update set active=excluded.active;
  perform private.training_assert_schedule(o.id);
  if o.status in ('published','closed') then perform private.training_assert_offering(o.id); end if;
  if t.user_id is not null then
    if enabled then
      insert into private.offering_trainers as a(offering_id,trainer_id,assigned_by,reason) values(o.id,t.user_id,auth.uid(),clean_reason)
        on conflict on constraint offering_trainers_pkey do update set assigned_by=auth.uid(),assigned_at=clock_timestamp(),revoked_at=null,reason=excluded.reason;
    else update private.offering_trainers a set revoked_at=clock_timestamp(),reason=clean_reason where a.offering_id=o.id and a.trainer_id=t.user_id; end if;
  end if;
  update public.offerings set version=version+1 where id=o.id;
  perform private.write_audit('training.trainer.assign',t.user_id,clean_reason,
    jsonb_build_object('offering_id',o.id,'trainer_id',t.id,'enabled',enabled,'previous_version',expected_version,'version',expected_version+1));
  return private.training_offering_row(o.id);
end;
$$;

-- private.training_publish_offering (previous definition: 20260907165738_training_audit_defaults.sql)
create or replace function private.training_publish_offering(offering_id uuid,expected_version integer,expected_course_version integer) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare offered public.offerings%rowtype; course public.courses%rowtype;
begin
  perform private.lock_training_mutation('training.manage');
  select * into offered from public.offerings o where o.id=offering_id;
  if offered.id is null then
    raise exception 'Training record unavailable' using errcode='22023';
  end if;
  select * into course from public.courses c where c.id=offered.course_id;
  if expected_version is distinct from offered.version or expected_course_version is distinct from course.version then
    raise exception 'Training record changed; reload' using errcode='40001';
  end if;
  if course.status='archived' then
    raise exception 'Archived course cannot be published through an offering' using errcode='23514';
  end if;
  if course.status='draft' then
    perform private.training_transition('course',course.id,course.version,'published',
      'سجل تلقائي: نشر الدورة مع الدفعة التدريبية');
  end if;
  return private.training_transition('offering',offered.id,offered.version,'published',
    'سجل تلقائي: نشر الدفعة التدريبية');
end;
$$;

-- private.training_save (previous definition: 20260922152056_training_audit_field_diff.sql)
create or replace function private.training_save(entity text,payload jsonb,expected_version integer,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; ident uuid; allowed text[]; old_version integer; saved jsonb; old_json jsonb;
  k private.training_categories%rowtype; t private.training_trainers%rowtype; c public.courses%rowtype;
  o public.offerings%rowtype; s private.training_sessions%rowtype; parent_id uuid; occupied integer;
begin
  perform private.lock_training_mutation('training.manage');
  clean_reason:=private.require_reason(reason);
  if jsonb_typeof(payload) is distinct from 'object' or expected_version is null or expected_version<0 then
    raise exception 'Invalid training payload' using errcode='22023';
  end if;
  allowed:=case entity
    when 'category' then array['id','name','slug','description','active']
    when 'trainer' then array['id','display_name','bio','specialty','user_id','active']
    when 'course' then array['id','slug','title','summary','outcomes','audience','prerequisites','category_id']
    when 'offering' then array['id','course_id','starts_at','ends_at','registration_opens_at','registration_closes_at','delivery_mode','location','price_halalas','capacity','attendance_threshold_bps','completion_requirements']
    when 'session' then array['id','offering_id','title','starts_at','ends_at','active'] else null end;
  if allowed is null or exists(select 1 from jsonb_object_keys(payload) x where x<>all(allowed)) then
    raise exception 'Unknown entity or payload field' using errcode='22023';
  end if;
  ident:=nullif(payload->>'id','')::uuid;
  if (ident is null) <> (expected_version=0) then raise exception 'Version and identity mismatch' using errcode='40001'; end if;
  if ident is null then ident:=gen_random_uuid(); end if;
  if entity='category' then
    select * into k from private.training_categories where id=ident;
    old_version:=k.version; old_json:=to_jsonb(k);
    if expected_version<>coalesce(old_version,0) then raise exception 'Training record changed; reload' using errcode='40001'; end if;
    k:=jsonb_populate_record(null::private.training_categories,payload);
    if k.active=false and exists(select 1 from public.courses where category_id=ident and status='published') then
      raise exception 'Archive published courses before disabling their category' using errcode='23514'; end if;
    insert into private.training_categories as existing(id,name,slug,description,active,version)
      values(ident,btrim(k.name),k.slug,coalesce(k.description,''),coalesce(k.active,true),expected_version+1)
      on conflict(id) do update set name=excluded.name,slug=excluded.slug,description=excluded.description,active=excluded.active,version=excluded.version
      returning to_jsonb(existing) into saved;
  elsif entity='trainer' then
    select * into t from private.training_trainers where id=ident;
    old_version:=t.version; old_json:=to_jsonb(t);
    if expected_version<>coalesce(old_version,0) then raise exception 'Training record changed; reload' using errcode='40001'; end if;
    t:=jsonb_populate_record(null::private.training_trainers,payload);
    if coalesce(t.active,true) and not private.training_trainer_account_valid(t.user_id) then
      raise exception 'Linked account requires active verified trainer role' using errcode='23514'; end if;
    if t.active=false and exists(select 1 from private.training_assignments a join public.offerings offered on offered.id=a.offering_id
      where a.trainer_id=ident and a.active and offered.status in ('published','closed')) then
      raise exception 'Unassign trainer from published offerings before disabling profile' using errcode='23514'; end if;
    insert into private.training_trainers as existing(id,display_name,bio,specialty,user_id,active,version)
      values(ident,btrim(t.display_name),coalesce(t.bio,''),coalesce(t.specialty,''),t.user_id,coalesce(t.active,true),expected_version+1)
      on conflict(id) do update set display_name=excluded.display_name,bio=excluded.bio,specialty=excluded.specialty,user_id=excluded.user_id,
        active=excluded.active,version=excluded.version returning to_jsonb(existing) into saved;
    if old_json->>'user_id' is not null then
      update private.offering_trainers set revoked_at=clock_timestamp(),reason=clean_reason
        where trainer_id=(old_json->>'user_id')::uuid and offering_id in(select offering_id from private.training_assignments where trainer_id=ident);
    end if;
    if t.user_id is not null and coalesce(t.active,true) then
      insert into private.offering_trainers as existing(offering_id,trainer_id,assigned_by,reason)
        select a.offering_id,t.user_id,auth.uid(),clean_reason from private.training_assignments a where a.trainer_id=ident and a.active
        on conflict(offering_id,trainer_id) do update set assigned_by=auth.uid(),assigned_at=clock_timestamp(),revoked_at=null,reason=excluded.reason;
    end if;
  elsif entity='course' then
    select * into c from public.courses where id=ident;
    old_version:=c.version; old_json:=to_jsonb(c);
    if expected_version<>coalesce(old_version,0) then raise exception 'Training record changed; reload' using errcode='40001'; end if;
    c:=jsonb_populate_record(null::public.courses,payload);
    if c.outcomes is null or cardinality(c.outcomes)>30 or exists(select 1 from unnest(c.outcomes) x where x is null or char_length(x)>500) then
      raise exception 'Invalid course outcomes' using errcode='22023'; end if;
    insert into public.courses as existing(id,slug,title,summary,outcomes,audience,prerequisites,category_id,status,version)
      values(ident,c.slug,btrim(c.title),btrim(c.summary),c.outcomes,coalesce(c.audience,''),coalesce(c.prerequisites,''),c.category_id,coalesce(old_json->>'status','draft'),expected_version+1)
      on conflict(id) do update set slug=excluded.slug,title=excluded.title,summary=excluded.summary,outcomes=excluded.outcomes,audience=excluded.audience,
        prerequisites=excluded.prerequisites,category_id=excluded.category_id,version=excluded.version returning to_jsonb(existing) into saved;
    if saved->>'status'='published' then perform private.training_assert_course(ident); end if;
  elsif entity='offering' then
    select * into o from public.offerings where id=ident;
    old_version:=o.version; old_json:=to_jsonb(o);
    if expected_version<>coalesce(old_version,0) then raise exception 'Training record changed; reload' using errcode='40001'; end if;
    if expected_version>0 and (payload->>'course_id')::uuid is distinct from o.course_id then
      raise exception 'Offering course cannot change' using errcode='23514'; end if;
    o:=jsonb_populate_record(null::public.offerings,payload);
    if expected_version=0 and exists(
      select 1 from public.courses parent where parent.id=o.course_id and parent.status='archived'
    ) then
      raise exception 'Archived course cannot receive new offerings' using errcode='23514';
    end if;
    occupied:=private.training_occupied(ident);
    if o.capacity<occupied then raise exception 'Capacity is below occupied seats' using errcode='23514'; end if;
    if occupied>0 and exists(select 1 from unnest(array['starts_at','ends_at','delivery_mode','location','price_halalas','attendance_threshold_bps','completion_requirements']) key
      where (to_jsonb(o)->key) is distinct from (old_json->key)) then
      raise exception 'Occupied offering terms require the future enrollment change workflow' using errcode='23514'; end if;
    if o.registration_opens_at is null or o.registration_closes_at is null then
      raise exception 'Registration dates required' using errcode='22023'; end if;
    insert into public.offerings as existing(id,course_id,starts_at,ends_at,registration_opens_at,registration_closes_at,delivery_mode,location,
      price_halalas,capacity,attendance_threshold_bps,completion_requirements,status,version)
      values(ident,o.course_id,o.starts_at,o.ends_at,o.registration_opens_at,o.registration_closes_at,o.delivery_mode,coalesce(o.location,''),
        o.price_halalas,o.capacity,o.attendance_threshold_bps,coalesce(o.completion_requirements,''),coalesce(old_json->>'status','draft'),expected_version+1)
      on conflict(id) do update set starts_at=excluded.starts_at,ends_at=excluded.ends_at,registration_opens_at=excluded.registration_opens_at,
        registration_closes_at=excluded.registration_closes_at,delivery_mode=excluded.delivery_mode,location=excluded.location,
        price_halalas=excluded.price_halalas,capacity=excluded.capacity,attendance_threshold_bps=excluded.attendance_threshold_bps,
        completion_requirements=excluded.completion_requirements,version=excluded.version;
    perform private.training_assert_schedule(ident);
    if old_json->>'status' in ('published','closed') then perform private.training_assert_offering(ident); end if;
    perform private.training_terms_snapshot(ident);
    saved:=private.training_offering_row(ident);
  elsif entity='session' then
    select * into s from private.training_sessions where id=ident;
    old_version:=s.version; old_json:=to_jsonb(s);
    if expected_version<>coalesce(old_version,0) then raise exception 'Training record changed; reload' using errcode='40001'; end if;
    if expected_version>0 and (payload->>'offering_id')::uuid is distinct from s.offering_id then
      raise exception 'Session offering cannot change' using errcode='23514'; end if;
    s:=jsonb_populate_record(null::private.training_sessions,payload);
    parent_id:=s.offering_id;
    if not exists(select 1 from public.offerings where id=parent_id and status<>'archived') then
      raise exception 'Editable offering required' using errcode='23514'; end if;
    if private.training_occupied(parent_id)>0 and (expected_version=0 or s.starts_at is distinct from (old_json->>'starts_at')::timestamptz
      or s.ends_at is distinct from (old_json->>'ends_at')::timestamptz or coalesce(s.active,true) is distinct from (old_json->>'active')::boolean) then
      raise exception 'Occupied offering schedule requires the future enrollment change workflow' using errcode='23514'; end if;
    insert into private.training_sessions as existing(id,offering_id,title,starts_at,ends_at,active,version)
      values(ident,parent_id,btrim(s.title),s.starts_at,s.ends_at,coalesce(s.active,true),expected_version+1)
      on conflict(id) do update set title=excluded.title,starts_at=excluded.starts_at,ends_at=excluded.ends_at,active=excluded.active,version=excluded.version
      returning to_jsonb(existing) into saved;
    perform private.training_assert_schedule(parent_id);
    if exists(select 1 from public.offerings where id=parent_id and status in ('published','closed')) then
      perform private.training_assert_offering(parent_id);
    end if;
    update public.offerings set version=version+1 where id=parent_id;
  end if;
  perform private.write_audit('training.'||entity||case when expected_version=0 then '.create' else '.update' end,null,clean_reason,
    jsonb_build_object(
      'entity_id',ident,
      'previous_version',expected_version,
      'version',saved->'version',
      'changed_fields',private.training_audit_changed_fields(entity,old_json,saved),
      'changes',private.training_audit_operational_changes(entity,old_json,saved)));
  return saved;
end;
$$;

-- private.training_transition (previous definition: 20260921204731_archived_course_offering_transition_guard.sql)
create or replace function private.training_transition(entity text,entity_id uuid,expected_version integer,new_status text,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; previous_status text; old_version integer; saved jsonb;
begin
  perform private.lock_training_mutation('training.manage'); clean_reason:=private.require_reason(reason);
  if entity='course' then select c.status,c.version into previous_status,old_version from public.courses c where c.id=entity_id;
  elsif entity='offering' then select o.status,o.version into previous_status,old_version from public.offerings o where o.id=entity_id;
  else raise exception 'Unsupported transition entity' using errcode='22023'; end if;
  if old_version is null then raise exception 'Training record unavailable' using errcode='22023'; end if;
  if expected_version is distinct from old_version then raise exception 'Training record changed; reload' using errcode='40001'; end if;
  if not coalesce((previous_status='draft' and new_status in ('published','archived'))
    or (previous_status='published' and (new_status='archived' or (entity='offering' and new_status='closed')))
    or (entity='offering' and previous_status='closed' and new_status in ('published','archived'))
    or (previous_status='archived' and new_status='draft'),false) then
    raise exception 'Invalid status transition' using errcode='22023'; end if;
  if entity='course' then
    if new_status='archived' and exists(
      select 1 from public.offerings offered where offered.course_id=entity_id and offered.status<>'archived'
    ) then
      raise exception 'Archive course offerings before archiving course' using errcode='23514';
    end if;
    if new_status='published' then perform private.training_assert_course(entity_id); end if;
    update public.courses c set status=new_status,version=version+1 where c.id=entity_id returning to_jsonb(c) into saved;
  else
    if previous_status='archived' and private.training_occupied(entity_id)>0 then
      raise exception 'Occupied archived offering cannot be reopened as draft' using errcode='23514'; end if;
    if previous_status='archived' and new_status='draft' and exists(
      select 1 from public.offerings offered
      join public.courses parent on parent.id=offered.course_id
      where offered.id=entity_id and parent.status='archived'
    ) then
      raise exception 'Archived parent course must be restored before restoring offering' using errcode='23514';
    end if;
    if new_status='published' then perform private.training_assert_offering(entity_id,true); end if;
    update public.offerings o set status=new_status,version=version+1 where o.id=entity_id;
    saved:=private.training_offering_row(entity_id);
  end if;
  perform private.write_audit('training.'||entity||'.transition',null,clean_reason,
    jsonb_build_object('entity_id',entity_id,'previous_status',previous_status,'status',new_status,'previous_version',expected_version,'version',saved->'version'));
  return saved;
end;
$$;

-- private.staff_attention (previous definition: 20261123100000_staff_attention.sql)
create or replace function private.staff_attention() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare grading jsonb:='[]'; ready jsonb:='[]'; upcoming jsonb:='[]'; tickets jsonb:=null;
begin
  if not (private.has_permission('training.manage') or private.has_permission('learning.manage') or private.has_permission('certificates.issue')
    or private.has_permission('trainer.portal') or private.has_permission('support.reply') or private.has_permission('finance.view')) then
    raise exception 'Staff access required' using errcode='42501';
  end if;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.oldest),'[]') into grading from (
    select a.offering_id,c.title as course_title,count(*)::integer as pending,min(s.submitted_at) as oldest
    from private.learning_submissions s
    join private.learning_assignments a on a.id=s.assignment_id
    join public.offerings o on o.id=a.offering_id join public.courses c on c.id=o.course_id
    where private.learning_editor(a.offering_id)
      and not exists(select 1 from private.learning_submission_reviews r where r.submission_id=s.id)
      and not exists(select 1 from private.learning_submissions n where n.assignment_id=s.assignment_id
        and n.enrollment_id=s.enrollment_id and n.attempt_number>s.attempt_number)
    group by a.offering_id,c.title order by min(s.submitted_at) limit 5) x;

  if private.has_permission('certificates.issue') then
    select coalesce(jsonb_agg(to_jsonb(x) order by x.ends_at desc),'[]') into ready from (
      select base.offering_id,base.course_title,base.ends_at,count(*) filter(where f.ready)::integer as ready
      from (select o.id as offering_id,c.title as course_title,o.ends_at,e.id as enrollment_id
        from public.offerings o join public.courses c on c.id=o.course_id
        join public.enrollments e on e.offering_id=o.id and e.status in ('active','completed')
        where o.ends_at<=statement_timestamp() and o.ends_at>statement_timestamp()-interval '120 days') base
      cross join lateral (select coalesce((private.certificate_eligibility(base.enrollment_id)->>'eligible')::boolean,false)
        and not exists(select 1 from private.certificates k where k.enrollment_id=base.enrollment_id and k.status='issued') as ready) f
      group by base.offering_id,base.course_title,base.ends_at
      having count(*) filter(where f.ready)>0
      order by base.ends_at desc limit 5) x;
  end if;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.starts_at),'[]') into upcoming from (
    select s.id,s.title,s.starts_at,s.ends_at,s.offering_id,c.title as course_title,
      (select count(*)::integer from public.enrollments e where e.offering_id=s.offering_id and e.status in ('active','completed')) as learners
    from private.training_sessions s join public.offerings o on o.id=s.offering_id join public.courses c on c.id=o.course_id
    where s.active and o.status in ('published','closed') and s.ends_at>=statement_timestamp()
      and s.starts_at<statement_timestamp()+interval '7 days' and private.learning_editor(s.offering_id)
    order by s.starts_at limit 8) x;

  if private.has_permission('support.reply') then
    select jsonb_build_object('waiting',count(*)::integer,'oldest',min(t.updated_at)) into tickets
    from private.support_tickets t
    where t.status='open' and (t.assigned_to=auth.uid() or not private.support_assignment_active(t.assigned_to));
  end if;

  return jsonb_build_object('grading',grading,'certificates',ready,'sessions',upcoming,'support',tickets);
end;$$;

-- private.learning_editor (previous definition: 20261102112338_learning_operations.sql)
create or replace function private.learning_editor(target_offering uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select private.has_permission('learning.manage') or private.is_assigned_trainer(target_offering);
$$;

create function public.roles_list() returns jsonb language sql stable set search_path='' as $$ select private.roles_list(); $$;
create function public.role_save(target_name text,label text,description text,permission_keys text[],active boolean,expected_version integer)
  returns jsonb language sql volatile set search_path='' as $$ select private.role_save(target_name,label,description,permission_keys,active,expected_version); $$;
revoke all on function private.optional_note(text),private.user_has_permission(uuid,text),private.has_permission(text),private.effective_permissions(uuid),
  private.lock_admin_mutation(text),private.lock_training_mutation(text),private.roles_list(),private.role_save(text,text,text,text[],boolean,integer),
  public.roles_list(),public.role_save(text,text,text,text[],boolean,integer) from public,anon,authenticated,service_role;
grant execute on function private.roles_list(),private.role_save(text,text,text,text[],boolean,integer),
  public.roles_list(),public.role_save(text,text,text,text[],boolean,integer) to authenticated;
commit;

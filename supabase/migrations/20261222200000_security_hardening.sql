-- Security review before launch and payments.
-- 1) Delegated managers cannot act on an account, or take away a role, that carries permissions they do not hold.
-- 2) Files a learner uploads but has not handed in are limited per assignment, whatever submission id the browser sends.
-- 3) The learning report download is logged and rate limited like the other downloads.
-- 4) Objects created later start closed; every grant has to be written out (before any payment table exists).
-- Functions keep their signature, owner and grants (create or replace).

CREATE OR REPLACE FUNCTION private.admin_set_account_status(target_user_id uuid, enabled boolean, reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare clean_reason text; old_status text; next_status text; revoked_count integer;
begin
  perform private.lock_admin_mutation();
  clean_reason := private.require_reason(reason);
  if target_user_id is null or enabled is null then raise exception 'Invalid account change' using errcode = '22023'; end if;
  select s.status into old_status from private.access_subjects s where s.user_id=target_user_id;
  if not found then raise exception 'Account unavailable' using errcode = '22023'; end if;
  perform private.users_guard_target(target_user_id,true);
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
$function$;

CREATE OR REPLACE FUNCTION private.admin_revoke_sessions(target_user_id uuid, reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare clean_reason text; revoked_count integer;
begin
  perform private.lock_admin_mutation();
  clean_reason := private.require_reason(reason);
  if target_user_id is null or not exists(select 1 from private.access_subjects s where s.user_id=target_user_id) then
    raise exception 'Account unavailable' using errcode = '22023';
  end if;
  perform private.users_guard_target(target_user_id,true);
  insert into private.revoked_sessions(session_id,user_id,revoked_by,reason)
    select id,user_id,auth.uid(),clean_reason from auth.sessions where user_id=target_user_id
    on conflict(session_id) do nothing;
  get diagnostics revoked_count = row_count;
  update private.access_subjects s set authz_version=s.authz_version+1,updated_at=now() where s.user_id=target_user_id;
  perform private.write_audit('sessions.revoke_all',target_user_id,clean_reason,jsonb_build_object('count',revoked_count));
end;
$function$;

CREATE OR REPLACE FUNCTION private.admin_users_check_status(target uuid, enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  perform private.users_guard_target(target,true);
  return jsonb_build_object('ok',true);
end;
$function$;

CREATE OR REPLACE FUNCTION private.admin_users_set_name(target uuid, full_name text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare clean_name text; before_name text;
begin
  perform private.lock_admin_mutation('users.manage');
  perform private.users_rate_limit();
  clean_name:=private.users_clean_name(full_name);
  select p.full_name into before_name from public.profiles p where p.id=target for update;
  if not found then raise exception 'Account unavailable' using errcode='22023'; end if;
  perform private.users_guard_target(target,true);
  if before_name=clean_name then return; end if;
  update public.profiles p set full_name=clean_name where p.id=target;
  perform private.write_audit('users.name_change',target,'تعديل الاسم',jsonb_build_object('before',before_name,'after',clean_name));
end;
$function$;

CREATE OR REPLACE FUNCTION private.admin_users_finish_email(target uuid, new_email text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare clean_email text;
begin
  perform private.lock_admin_mutation('users.manage');
  perform private.users_guard_target(target,true);
  clean_email:=private.users_clean_email(new_email);
  if not exists(select 1 from auth.users u where u.id=target and lower(u.email)=clean_email) then
    raise exception 'Email was not changed' using errcode='22023';
  end if;
  update private.access_subjects s set authz_version=s.authz_version+1,updated_at=now() where s.user_id=target;
  perform private.write_audit('users.email_change',target,'تعديل البريد الإلكتروني',jsonb_build_object('email',clean_email));
end;
$function$;

CREATE OR REPLACE FUNCTION private.admin_set_role(target_user_id uuid, role_name text, enabled boolean, reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if exists(select 1 from private.role_permissions p where p.role_name = role_row.name and not private.has_permission(p.permission_key)) then
    raise exception 'Cannot grant or remove permissions you do not hold' using errcode = '42501';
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
$function$;

CREATE OR REPLACE FUNCTION private.file_upload_prepare(purpose text, parent uuid, file_name text, mime text, size bigint, submission_request uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare clean text; m private.learning_materials%rowtype; a private.learning_assignments%rowtype; e uuid; row private.learning_files%rowtype; stamp timestamptz:=clock_timestamp();
begin
  if purpose not in ('material','submission') or parent is null or file_name is null or mime is null or size is null then raise exception 'Invalid file' using errcode='22023'; end if;
  clean:=btrim(regexp_replace(regexp_replace(file_name,'[\x00-\x1f\x7f/\\<>:"|?*]+','_','g'),'\s+',' ','g'));
  clean:=right(clean,120);
  if char_length(clean)<1 or private.file_type_for(clean) is distinct from mime then raise exception 'File type not allowed' using errcode='22023'; end if;
  if size<1 or size>10485760 then raise exception 'File size not allowed' using errcode='22023'; end if;
  if purpose='material' then
    select * into m from private.learning_materials where id=parent;
    if not found then raise exception 'Material unavailable' using errcode='22023'; end if;
    perform private.learning_lock(m.offering_id);
    if (select count(*) from private.learning_files f where f.material_id=m.id and f.status<>'removed')>=10 then raise exception 'File limit reached' using errcode='23514'; end if;
    insert into private.learning_files(purpose,offering_id,material_id,uploader,display_name,mime_type,size_bytes)
      values('material',m.offering_id,m.id,auth.uid(),clean,mime,size) returning * into row;
  else
    if submission_request is null then raise exception 'Submission id required' using errcode='22023'; end if;
    select * into a from private.learning_assignments where id=parent;
    if not found then raise exception 'Assignment unavailable' using errcode='22023'; end if;
    e:=private.activity_learner_lock(a.offering_id);
    if not a.is_open or stamp<a.available_from or stamp>=a.due_at then raise exception 'Assignment window closed' using errcode='23514'; end if;
    if exists(select 1 from private.learning_submissions s where s.id=submission_request) then raise exception 'Submission already exists' using errcode='23505'; end if;
    if (select count(*) from private.learning_files f where f.submission_id=submission_request and f.status<>'removed')>=5 then raise exception 'File limit reached' using errcode='23514'; end if;
    -- The submission id comes from the browser, so files not handed in yet are also counted across ids.
    if (select count(*) from private.learning_files f where f.enrollment_id=e and f.assignment_id=a.id and f.status<>'removed' and not f.attached)>=10 then
      raise exception 'File limit reached' using errcode='23514'; end if;
    insert into private.learning_files(purpose,offering_id,assignment_id,enrollment_id,submission_id,uploader,display_name,mime_type,size_bytes)
      values('submission',a.offering_id,a.id,e,submission_request,auth.uid(),clean,mime,size) returning * into row;
  end if;
  return jsonb_build_object('id',row.id,'bucket','raz-files','path',row.id::text,'name',row.display_name);
end;$function$;

CREATE OR REPLACE FUNCTION private.learning_export_log(kind text, target_id uuid, row_count integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare offering uuid;
begin
  if kind is null or kind not in ('assignment','feedback','assessment','matrix','report') or row_count is null or row_count<0 then raise exception 'Invalid export' using errcode='22023';end if;
  offering:=case kind when 'assignment' then (select x.offering_id from private.learning_assignments x where x.id=target_id)
    when 'feedback' then (select x.offering_id from private.learning_feedback_forms x where x.id=target_id)
    when 'assessment' then (select x.offering_id from private.learning_assessments x where x.id=target_id)
    else (select x.id from public.offerings x where x.id=target_id) end;
  if offering is null then raise exception 'Activity unavailable' using errcode='22023';end if;
  if not private.learning_editor(offering) then raise exception 'Results access denied' using errcode='42501';end if;
  if (select count(*) from private.audit_events a where a.actor_id=auth.uid() and a.action='learning.results_exported' and a.created_at>now()-interval '10 minutes')>=30 then
    raise exception 'Export temporarily limited' using errcode='PT429'; end if;
  perform private.write_audit('learning.results_exported',null,'تصدير جدول نتائج المتدربين CSV',jsonb_build_object('kind',kind,'target_id',target_id,'offering_id',offering,'rows',row_count));
end;$function$;

-- Supabase opens new objects in public to visitors and signed-in users by default. Existing grants do not change.
alter default privileges for role postgres in schema public revoke all on tables from anon,authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon,authenticated;
alter default privileges for role postgres in schema public revoke all on functions from anon,authenticated;
-- PostgreSQL itself lets everyone run a new function; that default can only be changed for all schemas at once.
alter default privileges for role postgres revoke execute on functions from public;

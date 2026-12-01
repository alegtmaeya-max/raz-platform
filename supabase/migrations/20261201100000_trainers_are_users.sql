-- Package 8, part 5 (1 Dec 2026): trainers are users.
-- * A trainer is an account holding the role "trainer" plus a trainer profile (name shown to trainees, specialty, biography).
-- * The profile is created automatically when the role is granted (including when an account is created with it) and
--   deactivated when the role is revoked. Assignments (training_assignments, offering_trainers) and past records are never touched.
-- * The profile name follows the account name; specialty and biography are edited from the user page (trainer_profile_save).
-- * training_trainers.user_id becomes NOT NULL. The migration stops with an error, changing nothing, if any profile has no account.
begin;

do $$
begin
  if exists(select 1 from private.training_trainers where user_id is null) then
    raise exception 'Trainer profiles without an account exist; link or remove them before this migration' using errcode='23514';
  end if;
end;
$$;

-- Name shown to trainees: the account name, else the part of the email before @, else a neutral word.
create function private.trainer_display_name(target uuid) returns text
language sql stable security definer set search_path='' as $$
  select coalesce(
    (select left(btrim(p.full_name),160) from public.profiles p where p.id=target and char_length(btrim(p.full_name))>=2),
    (select left(split_part(u.email::text,'@',1),160) from auth.users u where u.id=target and char_length(split_part(coalesce(u.email::text,''),'@',1))>=2),
    'مدرب');
$$;

-- Accounts that already hold the trainer role get their profile.
insert into private.training_trainers(display_name,user_id,active)
select private.trainer_display_name(g.user_id),g.user_id,true
from (select distinct user_id from private.staff_role_grants where role_name='trainer' and revoked_at is null) g
where not exists(select 1 from private.training_trainers t where t.user_id=g.user_id);

alter table private.training_trainers alter column user_id set not null;

-- Granting the role creates (or reactivates) the profile; revoking it deactivates the profile.
create function private.trainer_profile_follow_role() returns trigger
language plpgsql volatile security definer set search_path='' as $$
begin
  if new.role_name<>'trainer' then return new; end if;
  if new.revoked_at is null then
    insert into private.training_trainers as existing(display_name,user_id,active)
      values(private.trainer_display_name(new.user_id),new.user_id,true)
      on conflict(user_id) do update set active=true,version=existing.version+1 where not existing.active;
  else
    update private.training_trainers t set active=false,version=t.version+1 where t.user_id=new.user_id and t.active;
  end if;
  return new;
end;
$$;
create trigger staff_role_grants_trainer_profile after insert or update of revoked_at on private.staff_role_grants
  for each row execute function private.trainer_profile_follow_role();

create function private.trainer_profile_follow_name() returns trigger
language plpgsql volatile security definer set search_path='' as $$
begin
  update private.training_trainers t set display_name=private.trainer_display_name(new.id),version=t.version+1
    where t.user_id=new.id and t.display_name is distinct from private.trainer_display_name(new.id);
  return new;
end;
$$;
create trigger profiles_trainer_name after update of full_name on public.profiles
  for each row when (old.full_name is distinct from new.full_name) execute function private.trainer_profile_follow_name();

-- Specialty and biography, edited from the user page. Requires the same permission as the rest of that page.
create function private.trainer_profile_save(target uuid,new_bio text,new_specialty text,expected_version integer) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare t private.training_trainers%rowtype; clean_bio text:=btrim(coalesce(new_bio,'')); clean_specialty text:=btrim(coalesce(new_specialty,'')); changed text[]:='{}';
begin
  perform private.lock_admin_mutation('users.manage');
  if target is null or expected_version is null or char_length(clean_bio)>4000 or char_length(clean_specialty)>300 then
    raise exception 'Invalid trainer profile' using errcode='22023';
  end if;
  select * into t from private.training_trainers where user_id=target for update;
  if not found then raise exception 'Trainer profile unavailable' using errcode='22023'; end if;
  if t.version is distinct from expected_version then raise exception 'Training record changed; reload' using errcode='40001'; end if;
  if t.bio<>clean_bio then changed:=array_append(changed,'bio'); end if;
  if t.specialty<>clean_specialty then changed:=array_append(changed,'specialty'); end if;
  if cardinality(changed)=0 then return jsonb_build_object('id',t.id,'version',t.version); end if;
  update private.training_trainers set bio=clean_bio,specialty=clean_specialty,version=version+1 where id=t.id returning * into t;
  perform private.write_audit('trainer.profile_update',target,'تعديل ملف المدرب',jsonb_build_object('changed_fields',to_jsonb(changed),'version',t.version));
  return jsonb_build_object('id',t.id,'version',t.version);
end;
$$;

create function public.trainer_profile_save(target uuid,new_bio text,new_specialty text,expected_version integer) returns jsonb
  language sql volatile set search_path='' as $$ select private.trainer_profile_save(target,new_bio,new_specialty,expected_version); $$;

revoke all on function private.trainer_display_name(uuid),private.trainer_profile_follow_role(),private.trainer_profile_follow_name(),
  private.trainer_profile_save(uuid,text,text,integer),public.trainer_profile_save(uuid,text,text,integer) from public,anon,authenticated,service_role;
grant execute on function private.trainer_profile_save(uuid,text,text,integer),public.trainer_profile_save(uuid,text,text,integer) to authenticated;
-- The user page edits the profile with a version check, so the detail now returns the profile version (same body otherwise; grants are kept).
create or replace function private.admin_users_detail(target uuid) returns jsonb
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
    'trainer',(select jsonb_build_object('id',t.id,'display_name',t.display_name,'bio',t.bio,'specialty',t.specialty,'active',t.active,'version',t.version)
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
commit;

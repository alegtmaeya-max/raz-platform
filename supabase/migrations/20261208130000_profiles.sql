-- Package 9 (8 Dec 2026): a profile for every user, by role.
--  * public.profiles gains phone (normalised +9665XXXXXXXX) and updated_at. The direct column grant on full_name is withdrawn: the name and phone are
--    edited only through private.profile_update (validated, audited), so nothing can rename a user around the audit trail or around trainer approval.
--  * A trainer's public name, specialty and biography change only after management approves a revision (private.trainer_profile_revisions).
--    One pending revision per trainer; a newer submission supersedes it; revisions are never deleted.
--  * Because the account name used to flow straight into the trainer's public display name, a name edited by the user from the profile page no longer
--    does: the trainer submits a revision for that. Names edited by staff keep following.
begin;

alter table public.profiles add column phone text, add column updated_at timestamptz not null default now();
alter table public.profiles add constraint profiles_phone_format check (phone is null or phone ~ '^\+9665[0-9]{8}$');
revoke update (full_name) on public.profiles from authenticated;

-- 05XXXXXXXX, 5XXXXXXXX and +9665XXXXXXXX (spaces, dashes and Arabic-Indic digits tolerated) become +9665XXXXXXXX; empty clears; anything else is refused.
create function private.normalize_saudi_phone(input text) returns text
language plpgsql immutable set search_path='' as $$
declare cleaned text;
begin
  if input is null or btrim(input)='' then return null; end if;
  cleaned:=regexp_replace(translate(input,'٠١٢٣٤٥٦٧٨٩','0123456789'),'[\s\-().]','','g');
  if cleaned ~ '^05[0-9]{8}$' then return '+966'||substr(cleaned,2); end if;
  if cleaned ~ '^5[0-9]{8}$' then return '+966'||cleaned; end if;
  if cleaned ~ '^\+9665[0-9]{8}$' then return cleaned; end if;
  raise exception 'Invalid phone' using errcode='22023';
end;
$$;

create function private.profiles_touch() returns trigger language plpgsql set search_path='' as $$
begin new.updated_at:=now(); return new; end;$$;
create trigger profiles_touch before update of full_name,phone on public.profiles for each row execute function private.profiles_touch();

-- The name a user edits from the profile page does not become a trainer's public name by itself.
create or replace function private.trainer_profile_follow_name() returns trigger
language plpgsql volatile security definer set search_path='' as $$
begin
  if coalesce(current_setting('raz.self_profile_edit',true),'')='on' then return new; end if;
  update private.training_trainers t set display_name=private.trainer_display_name(new.id),version=t.version+1
    where t.user_id=new.id and t.display_name is distinct from private.trainer_display_name(new.id);
  return new;
end;
$$;

create table private.trainer_profile_revisions (
  id uuid primary key default gen_random_uuid(),
  trainer_id uuid not null references private.training_trainers(id) on delete restrict,
  display_name text not null check(char_length(btrim(display_name)) between 2 and 160),
  specialty text not null default '' check(char_length(specialty)<=300),
  bio text not null default '' check(char_length(bio)<=4000),
  status text not null default 'pending' check(status in ('pending','approved','returned','superseded')),
  submitted_by uuid not null references auth.users(id) on delete restrict,
  submitted_at timestamptz not null default clock_timestamp(),
  reviewed_by uuid references auth.users(id) on delete restrict,
  reviewed_at timestamptz,
  review_reason text check(review_reason is null or char_length(btrim(review_reason)) between 3 and 500),
  check((status in ('pending','superseded') and reviewed_by is null and reviewed_at is null and review_reason is null)
    or (status='approved' and reviewed_by is not null and reviewed_at is not null)
    or (status='returned' and reviewed_by is not null and reviewed_at is not null and review_reason is not null))
);
create unique index trainer_profile_one_pending_idx on private.trainer_profile_revisions(trainer_id) where status='pending';
create index trainer_profile_revisions_trainer_idx on private.trainer_profile_revisions(trainer_id,submitted_at desc);
create index trainer_profile_revisions_submitted_by_idx on private.trainer_profile_revisions(submitted_by);
create index trainer_profile_revisions_reviewed_by_idx on private.trainer_profile_revisions(reviewed_by);
create index trainer_profile_revisions_queue_idx on private.trainer_profile_revisions(submitted_at,id) where status='pending';
alter table private.trainer_profile_revisions enable row level security;
alter table private.trainer_profile_revisions force row level security;
revoke all on private.trainer_profile_revisions from public,anon,authenticated,service_role;

-- Revisions are history: content never changes, a pending one moves to exactly one outcome, nothing is deleted.
create function private.trainer_profile_revision_guard() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op in ('DELETE','TRUNCATE') then raise exception 'Trainer profile revisions are history' using errcode='42501'; end if;
  if old.status<>'pending' then raise exception 'Trainer profile revision already decided' using errcode='42501'; end if;
  if new.trainer_id is distinct from old.trainer_id or new.display_name is distinct from old.display_name or new.specialty is distinct from old.specialty
    or new.bio is distinct from old.bio or new.submitted_by is distinct from old.submitted_by or new.submitted_at is distinct from old.submitted_at then
    raise exception 'Trainer profile revision content is fixed' using errcode='42501';
  end if;
  return new;
end;
$$;
create trigger trainer_profile_revision_update before update or delete on private.trainer_profile_revisions for each row execute function private.trainer_profile_revision_guard();
create trigger trainer_profile_revision_truncate before truncate on private.trainer_profile_revisions for each statement execute function private.trainer_profile_revision_guard();

create function private.trainer_profile_lock(target_trainer uuid) returns void
language plpgsql volatile security definer set search_path='' as $$
begin
  if current_setting('transaction_isolation')<>'read committed' then raise exception 'Profile mutation requires read committed isolation' using errcode='25000'; end if;
  perform pg_advisory_xact_lock(741924,hashtext(target_trainer::text));
end;$$;

-- The signed-in user's own profile: basics, roles and permissions, learner and trainer summaries, and (for staff) their own last 10 actions.
create function private.profile_read() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=auth.uid(); perms text[]; result jsonb; trainer_json jsonb:=null; trainer_row private.training_trainers%rowtype; pending_row private.trainer_profile_revisions%rowtype;
  last_row private.trainer_profile_revisions%rowtype; profile_status text;
begin
  if uid is null or not private.subject_active() then raise exception 'Account unavailable' using errcode='42501'; end if;
  perms:=private.effective_permissions(uid);
  if 'trainer.portal'=any(perms) then
    select * into trainer_row from private.training_trainers where user_id=uid;
    if found then
      select * into pending_row from private.trainer_profile_revisions where trainer_id=trainer_row.id and status='pending';
      select * into last_row from private.trainer_profile_revisions where trainer_id=trainer_row.id order by submitted_at desc,id desc limit 1;
      profile_status:=case when pending_row.id is not null then 'pending' when last_row.id is not null and last_row.status='returned' then 'returned' else 'approved' end;
      trainer_json:=jsonb_build_object(
        'assigned_offerings',(select count(*) from public.offerings o where private.is_assigned_trainer(o.id)),
        'profile',jsonb_build_object('id',trainer_row.id,'display_name',trainer_row.display_name,'specialty',trainer_row.specialty,'bio',trainer_row.bio,
          'active',trainer_row.active,'version',trainer_row.version,'status',profile_status),
        'pending',case when pending_row.id is not null then jsonb_build_object('id',pending_row.id,'display_name',pending_row.display_name,'specialty',pending_row.specialty,
          'bio',pending_row.bio,'submitted_at',pending_row.submitted_at) end,
        'returned',case when profile_status='returned' then jsonb_build_object('id',last_row.id,'reason',last_row.review_reason,'reviewed_at',last_row.reviewed_at,
          'display_name',last_row.display_name,'specialty',last_row.specialty,'bio',last_row.bio) end);
    end if;
  end if;
  select jsonb_build_object(
    'user',jsonb_build_object('user_id',p.id,'full_name',p.full_name,'email',u.email::text,'phone',p.phone,'created_at',s.created_at),
    'roles',coalesce((select jsonb_agg(jsonb_build_object('name',r.name,'label',r.label_ar,'description',r.description_ar) order by r.label_ar)
      from private.staff_role_grants g join private.roles r on r.name=g.role_name and r.active where g.user_id=uid and g.revoked_at is null),'[]'::jsonb),
    'permissions',coalesce((select jsonb_agg(jsonb_build_object('key',c.key,'label',c.label_ar,'description',c.description_ar,'group',c.group_key) order by c.sort_order)
      from private.permission_catalog c where c.key=any(perms)),'[]'::jsonb),
    'is_staff',cardinality(perms)>0,
    'learner',jsonb_build_object(
      'active',(select count(*) from public.enrollments e where e.learner_id=uid and e.status='active'),
      'completed',(select count(*) from public.enrollments e where e.learner_id=uid and e.status='completed'),
      'cancelled',(select count(*) from public.enrollments e where e.learner_id=uid and e.status='cancelled'),
      'certificates',(select count(*) from private.certificates c join public.enrollments e on e.id=c.enrollment_id where e.learner_id=uid and c.status='issued')),
    'trainer',trainer_json,
    'recent_actions',case when cardinality(perms)>0 then coalesce((select jsonb_agg(jsonb_build_object('action',a.action,'created_at',a.created_at,'reason',a.reason) order by a.created_at desc,a.id desc)
      from (select * from private.audit_events x where x.actor_id=uid order by x.created_at desc,x.id desc limit 10) a),'[]'::jsonb) else '[]'::jsonb end)
    into result
  from public.profiles p join auth.users u on u.id=p.id join private.access_subjects s on s.user_id=p.id where p.id=uid;
  if result is null then raise exception 'Account unavailable' using errcode='22023'; end if;
  return result;
end;
$$;

-- Name and phone, by the user themself (private.subject_active already refuses disabled accounts and ones that must change their password). The audit entry lists the fields that changed, never the old or new phone.
create function private.profile_update(new_name text,new_phone text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare uid uuid:=auth.uid(); clean_name text; clean_phone text; cur public.profiles%rowtype; changed text[]:='{}';
begin
  if uid is null or not private.subject_active() then raise exception 'Account unavailable' using errcode='42501'; end if;
  clean_name:=regexp_replace(btrim(coalesce(new_name,'')),'\s+',' ','g');
  if char_length(clean_name) not between 3 and 100 then raise exception 'Invalid name' using errcode='22023'; end if;
  clean_phone:=private.normalize_saudi_phone(new_phone);
  if (select count(*) from private.audit_events a where a.actor_id=uid and a.action='profile.updated' and a.created_at>now()-interval '10 minutes')>=20 then
    raise exception 'Profile updates temporarily limited' using errcode='PT429';
  end if;
  select * into cur from public.profiles where id=uid for update;
  if not found then raise exception 'Account unavailable' using errcode='22023'; end if;
  if cur.full_name is distinct from clean_name then changed:=array_append(changed,'full_name'); end if;
  if cur.phone is distinct from clean_phone then changed:=array_append(changed,'phone'); end if;
  if cardinality(changed)=0 then return jsonb_build_object('changed',to_jsonb(changed),'full_name',cur.full_name,'phone',cur.phone); end if;
  perform set_config('raz.self_profile_edit','on',true);
  update public.profiles set full_name=clean_name,phone=clean_phone where id=uid;
  perform set_config('raz.self_profile_edit','',true);
  perform private.write_audit('profile.updated',uid,'تعديل الملف الشخصي',jsonb_build_object('changed_fields',to_jsonb(changed)));
  return jsonb_build_object('changed',to_jsonb(changed),'full_name',clean_name,'phone',clean_phone);
end;
$$;

-- A trainer's revision of the public profile. Needs trainer.portal and a linked trainer profile; a pending revision is replaced.
create function private.trainer_profile_submit(new_display_name text,new_specialty text,new_bio text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare uid uuid:=auth.uid(); t private.training_trainers%rowtype; clean_name text:=regexp_replace(btrim(coalesce(new_display_name,'')),'\s+',' ','g');
  clean_specialty text:=btrim(coalesce(new_specialty,'')); clean_bio text:=btrim(coalesce(new_bio,'')); old_pending uuid; created uuid; changed text[]:='{}';
begin
  if uid is null or not private.has_permission('trainer.portal') then raise exception 'Trainer access denied' using errcode='42501'; end if;
  select * into t from private.training_trainers where user_id=uid;
  if not found or not t.active then raise exception 'Trainer profile unavailable' using errcode='22023'; end if;
  if char_length(clean_name) not between 2 and 160 or char_length(clean_specialty)>300 or char_length(clean_bio)>4000 then
    raise exception 'Invalid trainer profile' using errcode='22023';
  end if;
  perform private.trainer_profile_lock(t.id);
  select * into t from private.training_trainers where id=t.id;
  if t.display_name is distinct from clean_name then changed:=array_append(changed,'display_name'); end if;
  if t.specialty is distinct from clean_specialty then changed:=array_append(changed,'specialty'); end if;
  if t.bio is distinct from clean_bio then changed:=array_append(changed,'bio'); end if;
  if cardinality(changed)=0 then raise exception 'No changes to submit' using errcode='22023'; end if;
  update private.trainer_profile_revisions set status='superseded' where trainer_id=t.id and status='pending' returning id into old_pending;
  insert into private.trainer_profile_revisions(trainer_id,display_name,specialty,bio,submitted_by) values(t.id,clean_name,clean_specialty,clean_bio,uid) returning id into created;
  perform private.write_audit('trainer_profile.submitted',uid,'إرسال تعديل ملف المدرب للاعتماد',
    jsonb_build_object('revision_id',created,'trainer_id',t.id,'superseded',old_pending,'changed_fields',to_jsonb(changed)));
  return jsonb_build_object('id',created,'replaced',old_pending is not null);
end;
$$;

create function private.trainer_profile_can_review() returns boolean
language sql stable security definer set search_path='' as $$ select private.has_permission('trainers.assign') or private.has_permission('training.manage'); $$;

-- Management decision on a pending revision. Approving replaces the public profile and raises its version; returning needs a reason.
create function private.trainer_profile_review(revision_id uuid,approve boolean,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare rev private.trainer_profile_revisions%rowtype; t private.training_trainers%rowtype; clean_reason text; changed text[]:='{}'; new_version integer;
begin
  if not private.trainer_profile_can_review() then raise exception 'Training administration access denied' using errcode='42501'; end if;
  if revision_id is null or approve is null then raise exception 'Invalid review' using errcode='22023'; end if;
  select * into rev from private.trainer_profile_revisions where id=revision_id;
  if not found then raise exception 'Revision unavailable' using errcode='22023'; end if;
  perform private.trainer_profile_lock(rev.trainer_id);
  if not private.trainer_profile_can_review() then raise exception 'Training administration access denied' using errcode='42501'; end if;
  select * into rev from private.trainer_profile_revisions where id=revision_id for update;
  if rev.status<>'pending' then raise exception 'Revision already decided' using errcode='40001'; end if;
  select * into t from private.training_trainers where id=rev.trainer_id for update;
  if approve then
    if t.display_name is distinct from rev.display_name then changed:=array_append(changed,'display_name'); end if;
    if t.specialty is distinct from rev.specialty then changed:=array_append(changed,'specialty'); end if;
    if t.bio is distinct from rev.bio then changed:=array_append(changed,'bio'); end if;
    update private.training_trainers set display_name=rev.display_name,specialty=rev.specialty,bio=rev.bio,version=version+1 where id=t.id returning version into new_version;
    update private.trainer_profile_revisions set status='approved',reviewed_by=auth.uid(),reviewed_at=clock_timestamp() where id=rev.id;
    perform private.write_audit('trainer_profile.approved',t.user_id,'اعتماد ملف المدرب',
      jsonb_build_object('revision_id',rev.id,'trainer_id',t.id,'version',new_version,'changed_fields',to_jsonb(changed)));
    return jsonb_build_object('id',rev.id,'status','approved','version',new_version);
  end if;
  clean_reason:=private.require_reason(reason);
  update private.trainer_profile_revisions set status='returned',reviewed_by=auth.uid(),reviewed_at=clock_timestamp(),review_reason=clean_reason where id=rev.id;
  perform private.write_audit('trainer_profile.returned',t.user_id,clean_reason,jsonb_build_object('revision_id',rev.id,'trainer_id',t.id));
  return jsonb_build_object('id',rev.id,'status','returned');
end;
$$;

-- Pending revisions for reviewers, oldest first, with the current public profile beside each, paged by (submitted_at, id).
create function private.trainer_profile_queue(after_submitted_at timestamptz default null,after_id uuid default null,page_size integer default 20) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare rows jsonb; total integer; last_at timestamptz; last_id uuid; more boolean;
begin
  if not private.trainer_profile_can_review() then raise exception 'Training administration access denied' using errcode='42501'; end if;
  if page_size is null or page_size<1 or page_size>50 or (after_submitted_at is null)<>(after_id is null) then raise exception 'Invalid page' using errcode='22023'; end if;
  select count(*) into total from private.trainer_profile_revisions where status='pending';
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'trainer_id',x.trainer_id,'user_id',x.user_id,'full_name',x.full_name,'submitted_at',x.submitted_at,
      'current',jsonb_build_object('display_name',x.cur_name,'specialty',x.cur_specialty,'bio',x.cur_bio,'version',x.cur_version),
      'proposed',jsonb_build_object('display_name',x.display_name,'specialty',x.specialty,'bio',x.bio)) order by x.submitted_at,x.id),'[]'::jsonb),
    count(*)>page_size into rows,more from (
    select r.id,r.trainer_id,t.user_id,p.full_name,r.submitted_at,t.display_name as cur_name,t.specialty as cur_specialty,t.bio as cur_bio,t.version as cur_version,
      r.display_name,r.specialty,r.bio
    from private.trainer_profile_revisions r join private.training_trainers t on t.id=r.trainer_id join public.profiles p on p.id=t.user_id
    where r.status='pending' and (after_submitted_at is null or (r.submitted_at,r.id)>(after_submitted_at,after_id))
    order by r.submitted_at,r.id limit page_size+1) x;
  if more then
    rows:=rows-page_size;
    last_at:=(rows->(page_size-1)->>'submitted_at')::timestamptz; last_id:=(rows->(page_size-1)->>'id')::uuid;
  end if;
  return jsonb_build_object('total',total,'rows',rows,'next',case when more then jsonb_build_object('submitted_at',last_at,'id',last_id) end);
end;
$$;

-- Pending count for the «يحتاج انتباهك» card and the trainers page heading.
create function private.trainer_profile_pending_count() returns integer
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.trainer_profile_can_review() then return 0; end if;
  return (select count(*)::integer from private.trainer_profile_revisions where status='pending');
end;$$;

create function public.profile_read() returns jsonb language sql stable set search_path='' as $$ select private.profile_read(); $$;
create function public.profile_update(new_name text,new_phone text) returns jsonb language sql volatile set search_path='' as $$ select private.profile_update(new_name,new_phone); $$;
create function public.trainer_profile_submit(new_display_name text,new_specialty text,new_bio text) returns jsonb
  language sql volatile set search_path='' as $$ select private.trainer_profile_submit(new_display_name,new_specialty,new_bio); $$;
create function public.trainer_profile_review(revision_id uuid,approve boolean,reason text) returns jsonb
  language sql volatile set search_path='' as $$ select private.trainer_profile_review(revision_id,approve,reason); $$;
create function public.trainer_profile_queue(after_submitted_at timestamptz default null,after_id uuid default null,page_size integer default 20) returns jsonb
  language sql stable set search_path='' as $$ select private.trainer_profile_queue(after_submitted_at,after_id,page_size); $$;

-- The attention card gains the pending trainer profiles (same body otherwise; previous definition: 20261129120000_roles_permissions.sql).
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

  return jsonb_build_object('grading',grading,'certificates',ready,'sessions',upcoming,'support',tickets,'trainer_profiles',private.trainer_profile_pending_count());
end;$$;

-- The user page shows the contact phone and the state of the trainer's profile (same body otherwise; previous definition: 20261201100000_trainers_are_users.sql).
create or replace function private.admin_users_detail(target uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not private.has_permission('users.view') then raise exception 'Administrative access denied' using errcode='42501'; end if;
  select jsonb_build_object(
    'user',jsonb_build_object('user_id',s.user_id,'full_name',p.full_name,'email',u.email::text,'phone',u.phone::text,'contact_phone',p.phone,'status',s.status,
      'status_reason',s.status_reason,'created_at',s.created_at,'last_sign_in_at',u.last_sign_in_at,'must_change_password',s.must_change_password,
      'banned',(u.banned_until is not null and u.banned_until>now())),
    'roles',coalesce((select jsonb_agg(jsonb_build_object('name',g.role_name,'label',r.label_ar,'active',r.active,'granted_at',g.granted_at) order by r.label_ar)
      from private.staff_role_grants g join private.roles r on r.name=g.role_name where g.user_id=s.user_id and g.revoked_at is null),'[]'::jsonb),
    'trainer',(select jsonb_build_object('id',t.id,'display_name',t.display_name,'bio',t.bio,'specialty',t.specialty,'active',t.active,'version',t.version,
        'profile_status',case when exists(select 1 from private.trainer_profile_revisions r where r.trainer_id=t.id and r.status='pending') then 'pending'
          when (select r.status from private.trainer_profile_revisions r where r.trainer_id=t.id order by r.submitted_at desc,r.id desc limit 1)='returned' then 'returned'
          else 'approved' end)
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

revoke all on function
  private.normalize_saudi_phone(text),private.profiles_touch(),private.trainer_profile_revision_guard(),private.trainer_profile_lock(uuid),
  private.profile_read(),private.profile_update(text,text),private.trainer_profile_submit(text,text,text),private.trainer_profile_can_review(),
  private.trainer_profile_review(uuid,boolean,text),private.trainer_profile_queue(timestamptz,uuid,integer),private.trainer_profile_pending_count(),
  public.profile_read(),public.profile_update(text,text),public.trainer_profile_submit(text,text,text),public.trainer_profile_review(uuid,boolean,text),
  public.trainer_profile_queue(timestamptz,uuid,integer)
  from public,anon,authenticated,service_role;
grant execute on function
  private.profile_read(),private.profile_update(text,text),private.trainer_profile_submit(text,text,text),private.trainer_profile_can_review(),
  private.trainer_profile_review(uuid,boolean,text),private.trainer_profile_queue(timestamptz,uuid,integer),private.trainer_profile_pending_count(),
  public.profile_read(),public.profile_update(text,text),public.trainer_profile_submit(text,text,text),public.trainer_profile_review(uuid,boolean,text),
  public.trainer_profile_queue(timestamptz,uuid,integer)
  to authenticated;
commit;

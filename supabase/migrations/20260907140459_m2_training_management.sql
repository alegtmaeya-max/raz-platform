-- M2: single-center training management. No real course, trainer or staff grant is seeded.
begin;

create table private.training_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug)<=120),
  description text not null default '' check (char_length(description)<=2000),
  active boolean not null default true,
  version integer not null default 1 check (version>0)
);
create table private.training_trainers (
  id uuid primary key default gen_random_uuid(),
  display_name text not null check (char_length(btrim(display_name)) between 2 and 160),
  bio text not null default '' check (char_length(bio)<=4000),
  specialty text not null default '' check (char_length(specialty)<=300),
  user_id uuid unique references private.access_subjects(user_id) on delete restrict,
  active boolean not null default true,
  version integer not null default 1 check (version>0)
);
alter table public.courses
  add column category_id uuid references private.training_categories(id) on delete restrict,
  add column audience text not null default '' check (char_length(audience)<=2000),
  add column prerequisites text not null default '' check (char_length(prerequisites)<=2000),
  add column version integer not null default 1 check(version>0);
create index courses_category_idx on public.courses(category_id);
alter table public.offerings
  add column registration_opens_at timestamptz,
  add column registration_closes_at timestamptz,
  add column location text not null default '' check (char_length(location)<=500),
  add column completion_requirements text not null default '' check (char_length(completion_requirements)<=4000),
  add column version integer not null default 1 check(version>0),
  add column terms_version_id uuid;
-- Existing development rows retain their dates and requirements; no publication is performed.
update public.offerings set registration_opens_at=starts_at-interval '30 days', registration_closes_at=starts_at,
  completion_requirements='Attendance threshold: ' || attendance_threshold_bps::text || ' basis points';
alter table public.offerings alter column registration_opens_at set not null,
  alter column registration_closes_at set not null,
  add constraint offering_registration_window check(registration_opens_at<registration_closes_at and registration_closes_at<=starts_at),
  add constraint offering_finite_dates check(isfinite(starts_at) and isfinite(ends_at) and isfinite(registration_opens_at) and isfinite(registration_closes_at));

create table private.training_sessions (
  id uuid primary key default gen_random_uuid(),
  offering_id uuid not null references public.offerings(id) on delete restrict,
  title text not null check(char_length(btrim(title)) between 2 and 180),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  active boolean not null default true,
  version integer not null default 1 check(version>0),
  check(ends_at>starts_at and isfinite(starts_at) and isfinite(ends_at))
);
create index training_sessions_offering_idx on private.training_sessions(offering_id);
create table private.training_assignments (
  offering_id uuid not null references public.offerings(id) on delete restrict,
  trainer_id uuid not null references private.training_trainers(id) on delete restrict,
  active boolean not null default true,
  primary key(offering_id,trainer_id)
);
create index training_assignments_trainer_idx on private.training_assignments(trainer_id);
create table private.offering_terms_versions (
  id uuid primary key default gen_random_uuid(),
  offering_id uuid not null references public.offerings(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  terms jsonb not null check(jsonb_typeof(terms)='object')
);
create index offering_terms_versions_offering_idx on private.offering_terms_versions(offering_id);
alter table public.offerings add constraint offerings_terms_version_fk foreign key(terms_version_id) references private.offering_terms_versions(id) on delete restrict;
create index offerings_terms_version_idx on public.offerings(terms_version_id);
alter table public.enrollments add column accepted_terms_version_id uuid references private.offering_terms_versions(id) on delete restrict;
create index enrollments_terms_version_idx on public.enrollments(accepted_terms_version_id);

alter table private.training_categories enable row level security;
alter table private.training_categories force row level security;
alter table private.training_trainers enable row level security;
alter table private.training_trainers force row level security;
alter table private.training_sessions enable row level security;
alter table private.training_sessions force row level security;
alter table private.training_assignments enable row level security;
alter table private.training_assignments force row level security;
alter table private.offering_terms_versions enable row level security;
alter table private.offering_terms_versions force row level security;
revoke all on private.training_categories,private.training_trainers,private.training_sessions,private.training_assignments,private.offering_terms_versions from public,anon,authenticated,service_role;

create function private.training_terms_snapshot(target_offering uuid) returns uuid
language plpgsql volatile security definer set search_path='' as $$
declare snapshot_id uuid;
begin
  insert into private.offering_terms_versions(offering_id,terms)
    select o.id,jsonb_build_object('course_id',o.course_id,'course_title',c.title,'starts_at',o.starts_at,'ends_at',o.ends_at,
      'delivery_mode',o.delivery_mode,'location',o.location,'price_halalas',o.price_halalas,'currency',o.currency,
      'attendance_threshold_bps',o.attendance_threshold_bps,'completion_requirements',o.completion_requirements)
    from public.offerings o join public.courses c on c.id=o.course_id where o.id=target_offering
    returning id into snapshot_id;
  update public.offerings set terms_version_id=snapshot_id where id=target_offering;
  return snapshot_id;
end;
$$;
select private.training_terms_snapshot(id) from public.offerings;
update public.enrollments e set accepted_terms_version_id=o.terms_version_id from public.offerings o where o.id=e.offering_id;
alter table public.enrollments alter column accepted_terms_version_id set not null;
create trigger offering_terms_append_only before update or delete or truncate on private.offering_terms_versions
  for each statement execute function private.reject_audit_mutation();

-- This trigger binds terms, not admission/payment. M3 must provide a guarded reservation RPC.
-- Compatibility for trusted integrations: omitted new registration dates default before start.
create function private.training_offering_defaults() returns trigger
language plpgsql set search_path='' as $$
begin
  new.registration_opens_at:=coalesce(new.registration_opens_at,new.starts_at-interval '30 days');
  new.registration_closes_at:=coalesce(new.registration_closes_at,new.starts_at);
  return new;
end;
$$;
create trigger training_offering_defaults before insert on public.offerings for each row execute function private.training_offering_defaults();
create function private.training_bind_terms() returns trigger
language plpgsql volatile security definer set search_path='' as $$
declare current_terms uuid;
begin
  perform pg_advisory_xact_lock(741923,1);
  if tg_op='UPDATE' then
    if new.offering_id is distinct from old.offering_id or new.learner_id is distinct from old.learner_id
      or new.accepted_terms_version_id is distinct from old.accepted_terms_version_id then
      raise exception 'Enrollment identity and accepted terms are immutable' using errcode='23514';
    end if;
    return new;
  end if;
  select o.terms_version_id into current_terms from public.offerings o where o.id=new.offering_id for update;
  if current_terms is null then current_terms:=private.training_terms_snapshot(new.offering_id); end if;
  if new.accepted_terms_version_id is not null and new.accepted_terms_version_id is distinct from current_terms then
    raise exception 'Current offering terms required' using errcode='23514';
  end if;
  new.accepted_terms_version_id:=current_terms;
  return new;
end;
$$;
create trigger training_bind_enrollment_terms before insert or update on public.enrollments
  for each row execute function private.training_bind_terms();

create function private.lock_training_mutation() returns void
language plpgsql volatile security definer set search_path='' as $$
begin
  if current_setting('transaction_isolation')<>'read committed' then
    raise exception 'Training mutation requires read committed isolation' using errcode='25000';
  end if;
  perform pg_advisory_xact_lock(741923,1);
  if not private.has_staff_role('training_admin') then
    raise exception 'Training administration access denied' using errcode='42501';
  end if;
end;
$$;
create function private.training_occupied(target_offering uuid) returns integer
language sql stable security definer set search_path='' as $$
  select count(*)::integer from public.enrollments where offering_id=target_offering and status in ('pending','active','completed');
$$;
create function private.training_offering_row(target_offering uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select to_jsonb(o)||jsonb_build_object('occupied_seats',private.training_occupied(o.id)) from public.offerings o where o.id=target_offering;
$$;
create function private.training_assert_course(target_course uuid) returns void
language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from public.courses c join private.training_categories k on k.id=c.category_id and k.active
    where c.id=target_course and nullif(btrim(c.audience),'') is not null and cardinality(c.outcomes)>0
      and not exists(select 1 from unnest(c.outcomes) x where nullif(btrim(x),'') is null)) then
    raise exception 'Course requires active category, audience and outcomes' using errcode='23514';
  end if;
end;
$$;
create function private.training_assert_schedule(target_offering uuid) returns void
language plpgsql stable security definer set search_path='' as $$
begin
  if exists(select 1 from private.training_sessions s join public.offerings o on o.id=s.offering_id
    where o.id=target_offering and s.active and (s.starts_at<o.starts_at or s.ends_at>o.ends_at)) then
    raise exception 'Sessions must be within offering dates' using errcode='23514';
  end if;
  if exists(select 1 from private.training_sessions a join private.training_sessions b on a.offering_id=b.offering_id and a.id<b.id
    where a.offering_id=target_offering and a.active and b.active and a.starts_at<b.ends_at and b.starts_at<a.ends_at) then
    raise exception 'Offering sessions overlap' using errcode='23514';
  end if;
  if exists(select 1 from private.training_assignments a
    join private.training_assignments b on b.trainer_id=a.trainer_id and b.offering_id<>a.offering_id and b.active
    join public.offerings other on other.id=b.offering_id and other.status in ('published','closed')
    join private.training_sessions s on s.offering_id=a.offering_id and s.active
    join private.training_sessions t on t.offering_id=b.offering_id and t.active
    where a.offering_id=target_offering and a.active and s.starts_at<t.ends_at and t.starts_at<s.ends_at) then
    raise exception 'Trainer has an overlapping assigned session' using errcode='23514';
  end if;
end;
$$;
create function private.training_trainer_account_valid(target_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select target_user is null or exists(select 1 from private.access_subjects a
    join private.staff_role_grants g on g.user_id=a.user_id join auth.users u on u.id=a.user_id
    where a.user_id=target_user and a.status='active' and g.role_name='trainer' and g.revoked_at is null
      and u.email_confirmed_at is not null and nullif(btrim(u.email),'') is not null
      and u.deleted_at is null and not coalesce(u.is_anonymous,false)
      and (u.banned_until is null or u.banned_until<=clock_timestamp()));
$$;
create function private.training_assert_offering(target_offering uuid,future_registration boolean default false) returns void
language plpgsql stable security definer set search_path='' as $$
declare o public.offerings%rowtype;
begin
  select * into o from public.offerings where id=target_offering;
  if not found then raise exception 'Offering unavailable' using errcode='22023'; end if;
  if not exists(select 1 from public.courses c where c.id=o.course_id and c.status='published') then
    raise exception 'Offering requires published course' using errcode='23514';
  end if;
  perform private.training_assert_course(o.course_id);
  if nullif(btrim(o.completion_requirements),'') is null or (o.delivery_mode='in_person' and nullif(btrim(o.location),'') is null)
    or (future_registration and o.registration_closes_at<=clock_timestamp()) then
    raise exception 'Offering requires completion terms, location and future registration deadline' using errcode='23514';
  end if;
  if not exists(select 1 from private.training_assignments a join private.training_trainers t on t.id=a.trainer_id and t.active
    where a.offering_id=o.id and a.active) then
    raise exception 'Offering requires an active assigned trainer' using errcode='23514';
  end if;
  if exists(select 1 from private.training_assignments assigned join private.training_trainers person on person.id=assigned.trainer_id
    where assigned.offering_id=o.id and assigned.active and not private.training_trainer_account_valid(person.user_id)) then
    raise exception 'Linked account requires active verified trainer role' using errcode='23514';
  end if;
  if not exists(select 1 from private.training_sessions s where s.offering_id=o.id and s.active) then
    raise exception 'Offering requires an active session' using errcode='23514';
  end if;
  perform private.training_assert_schedule(o.id);
end;
$$;

create function private.training_workspace() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_staff_role('training_admin') then raise exception 'Training administration access denied' using errcode='42501'; end if;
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

create function private.training_save(entity text,payload jsonb,expected_version integer,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; ident uuid; allowed text[]; old_version integer; saved jsonb; old_json jsonb;
  k private.training_categories%rowtype; t private.training_trainers%rowtype; c public.courses%rowtype;
  o public.offerings%rowtype; s private.training_sessions%rowtype; parent_id uuid; occupied integer;
begin
  perform private.lock_training_mutation();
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
    jsonb_build_object('entity_id',ident,'previous_version',expected_version,'version',saved->'version'));
  return saved;
end;
$$;

create function private.training_transition(entity text,entity_id uuid,expected_version integer,new_status text,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; previous_status text; old_version integer; saved jsonb;
begin
  perform private.lock_training_mutation(); clean_reason:=private.require_reason(reason);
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
    if new_status='published' then perform private.training_assert_course(entity_id); end if;
    update public.courses c set status=new_status,version=version+1 where c.id=entity_id returning to_jsonb(c) into saved;
  else
    if previous_status='archived' and private.training_occupied(entity_id)>0 then
      raise exception 'Occupied archived offering cannot be reopened as draft' using errcode='23514'; end if;
    if new_status='published' then perform private.training_assert_offering(entity_id,true); end if;
    update public.offerings o set status=new_status,version=version+1 where o.id=entity_id;
    saved:=private.training_offering_row(entity_id);
  end if;
  perform private.write_audit('training.'||entity||'.transition',null,clean_reason,
    jsonb_build_object('entity_id',entity_id,'previous_status',previous_status,'status',new_status,'previous_version',expected_version,'version',saved->'version'));
  return saved;
end;
$$;

create function private.training_assign_trainer(offering_id uuid,trainer_id uuid,enabled boolean,expected_version integer,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; o public.offerings%rowtype; t private.training_trainers%rowtype;
begin
  perform private.lock_training_mutation(); clean_reason:=private.require_reason(reason);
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

create function private.training_catalog() returns jsonb
language sql stable security definer set search_path='' as $$
  with visible_courses as (select * from public.courses where status='published'),
  visible_offerings as (select o.* from public.offerings o join visible_courses c on c.id=o.course_id where o.status='published'),
  visible_assignments as (select a.* from private.training_assignments a join visible_offerings o on o.id=a.offering_id
    join private.training_trainers t on t.id=a.trainer_id and t.active where a.active)
  select jsonb_build_object(
    'courses',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'slug',c.slug,'title',c.title,'summary',c.summary,'outcomes',c.outcomes,
      'audience',c.audience,'prerequisites',c.prerequisites,'category_id',c.category_id,'status',c.status,'version',c.version) order by c.created_at desc,c.id) from visible_courses c),'[]'),
    'offerings',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'course_id',o.course_id,'starts_at',o.starts_at,'ends_at',o.ends_at,
      'registration_opens_at',o.registration_opens_at,'registration_closes_at',o.registration_closes_at,'delivery_mode',o.delivery_mode,
      'location',o.location,'price_halalas',o.price_halalas,'currency',o.currency,'capacity',o.capacity,
      'attendance_threshold_bps',o.attendance_threshold_bps,'completion_requirements',o.completion_requirements,
      'status',o.status,'version',o.version) order by o.starts_at,o.id) from visible_offerings o),'[]'),
    'categories',coalesce((select jsonb_agg(to_jsonb(k) order by k.name,k.id) from private.training_categories k
      where k.active and exists(select 1 from visible_courses c where c.category_id=k.id)),'[]'),
    'trainers',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'display_name',t.display_name,'bio',t.bio,'specialty',t.specialty,
      'active',t.active,'version',t.version) order by t.display_name,t.id) from private.training_trainers t
      where t.active and exists(select 1 from visible_assignments a where a.trainer_id=t.id)),'[]'),
    'sessions',coalesce((select jsonb_agg(to_jsonb(s) order by s.starts_at,s.id) from private.training_sessions s
      join visible_offerings o on o.id=s.offering_id where s.active),'[]'),
    'assignments',coalesce((select jsonb_agg(to_jsonb(a) order by a.offering_id,a.trainer_id) from visible_assignments a),'[]'));
$$;

create function private.training_offering_context(offering_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare o public.offerings%rowtype; own_enrollment public.enrollments%rowtype; selected_terms uuid;
begin
  if not private.subject_active() then raise exception 'Offering access denied' using errcode='42501'; end if;
  select * into own_enrollment from public.enrollments e where e.offering_id=training_offering_context.offering_id
    and e.learner_id=auth.uid() and e.status in ('active','completed');
  if own_enrollment.id is null and not private.has_staff_role('training_admin') and not private.is_assigned_trainer(offering_id) then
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
create function private.training_my_offerings() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_staff_role('trainer') then raise exception 'Trainer access denied' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'course_title',c.title,'starts_at',o.starts_at,'ends_at',o.ends_at,'status',o.status) order by o.starts_at,o.id)
    from public.offerings o join public.courses c on c.id=o.course_id where private.is_assigned_trainer(o.id)),'[]');
end;
$$;
create function private.training_my_enrollments() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.subject_active() then raise exception 'Learner access denied' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'status',e.status,'offering_id',o.id,'course_title',c.title,
      'starts_at',o.starts_at,'ends_at',o.ends_at) order by o.starts_at desc,e.id)
    from public.enrollments e join public.offerings o on o.id=e.offering_id join public.courses c on c.id=o.course_id where e.learner_id=auth.uid()),'[]');
end;
$$;

-- Public wrappers run with caller privileges; private helpers are granted individually.
create function public.training_workspace() returns jsonb language sql stable set search_path='' as $$ select private.training_workspace(); $$;
create function public.training_save(entity text,payload jsonb,expected_version integer,reason text) returns jsonb
  language sql volatile set search_path='' as $$ select private.training_save(entity,payload,expected_version,reason); $$;
create function public.training_transition(entity text,entity_id uuid,expected_version integer,new_status text,reason text) returns jsonb
  language sql volatile set search_path='' as $$ select private.training_transition(entity,entity_id,expected_version,new_status,reason); $$;
create function public.training_assign_trainer(offering_id uuid,trainer_id uuid,enabled boolean,expected_version integer,reason text) returns jsonb
  language sql volatile set search_path='' as $$ select private.training_assign_trainer(offering_id,trainer_id,enabled,expected_version,reason); $$;
create function public.training_offering_context(offering_id uuid) returns jsonb language sql stable set search_path='' as $$ select private.training_offering_context(offering_id); $$;
create function public.training_my_offerings() returns jsonb language sql stable set search_path='' as $$ select private.training_my_offerings(); $$;
create function public.training_my_enrollments() returns jsonb language sql stable set search_path='' as $$ select private.training_my_enrollments(); $$;
create function public.training_catalog() returns jsonb language sql stable set search_path='' as $$ select private.training_catalog(); $$;

-- Do not alter M1 grants. Newly introduced internal helpers remain uncallable by clients.
do $$ declare signature text; begin
  for signature in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('private','public') and (p.proname like 'training\_%' escape '\' or p.proname='lock_training_mutation')
  loop execute 'revoke all on function '||signature||' from public,anon,authenticated,service_role'; end loop;
end $$;
grant execute on function private.training_workspace(),private.training_save(text,jsonb,integer,text),private.training_transition(text,uuid,integer,text,text),
  private.training_assign_trainer(uuid,uuid,boolean,integer,text),private.training_offering_context(uuid),private.training_my_offerings(),private.training_my_enrollments(),
  public.training_workspace(),public.training_save(text,jsonb,integer,text),public.training_transition(text,uuid,integer,text,text),
  public.training_assign_trainer(uuid,uuid,boolean,integer,text),public.training_offering_context(uuid),public.training_my_offerings(),public.training_my_enrollments() to authenticated;
-- Anon can execute only this explicitly public-safe private helper, never private table reads.
grant usage on schema private to anon;
grant execute on function private.training_catalog(),public.training_catalog() to anon,authenticated;

commit;

-- Package 10a-2 (owner notes after 10a).
-- 1) Registration must not close in the past: checked when an offering is created or its closing time changes (an untouched past closing on a
--    closed/archived or running offering never blocks unrelated edits).
-- 2) Completion requirements are optional: publishing no longer needs them, and the terms snapshot carries generated text from the attendance
--    rate when they are empty, so the learner sees exactly what they accepted.
-- Forward-only; no constraint inspects existing rows.

create function private.training_assert_registration_window(creating boolean,previous_closes timestamptz,new_closes timestamptz,offering_status text) returns void
language plpgsql stable security definer set search_path='' as $$
begin
  if offering_status in ('closed','archived') then return; end if;
  if (creating or new_closes is distinct from previous_closes) and new_closes<=clock_timestamp() then
    raise exception 'Registration close must be in the future' using errcode='23514';
  end if;
end;
$$;
revoke all on function private.training_assert_registration_window(boolean,timestamptz,timestamptz,text) from public,anon,authenticated,service_role;

create function private.completion_terms_text(attendance_bps integer) returns text
language sql immutable set search_path='' as $$
  select 'حضور '||translate(trim(trailing '.' from trim(trailing '0' from to_char(attendance_bps/100.0,'FM990.00'))),'0123456789.','٠١٢٣٤٥٦٧٨٩٫')||'٪ من مدة الجلسات على الأقل';
$$;
revoke all on function private.completion_terms_text(integer) from public,anon,authenticated,service_role;

create or replace function private.training_terms_snapshot(target_offering uuid) returns uuid
language plpgsql volatile security definer set search_path='' as $$
declare snapshot_id uuid;
begin
  insert into private.offering_terms_versions(offering_id,terms)
    select o.id,jsonb_build_object('course_id',o.course_id,'course_title',c.title,'starts_at',o.starts_at,'ends_at',o.ends_at,
      'delivery_mode',o.delivery_mode,'location',o.location,'price_halalas',o.price_halalas,'currency',o.currency,
      'attendance_threshold_bps',o.attendance_threshold_bps,
      'completion_requirements',coalesce(nullif(btrim(o.completion_requirements),''),private.completion_terms_text(o.attendance_threshold_bps)))
    from public.offerings o join public.courses c on c.id=o.course_id where o.id=target_offering
    returning id into snapshot_id;
  update public.offerings set terms_version_id=snapshot_id where id=target_offering;
  return snapshot_id;
end;
$$;

-- private.training_assert_offering (previous definition: 20260907140459_m2_training_management.sql)
create or replace function private.training_assert_offering(target_offering uuid,future_registration boolean default false) returns void
language plpgsql stable security definer set search_path='' as $$
declare o public.offerings%rowtype;
begin
  select * into o from public.offerings where id=target_offering;
  if not found then raise exception 'Offering unavailable' using errcode='22023'; end if;
  if not exists(select 1 from public.courses c where c.id=o.course_id and c.status='published') then
    raise exception 'Offering requires published course' using errcode='23514';
  end if;
  perform private.training_assert_course(o.course_id);
  if (o.delivery_mode='in_person' and nullif(btrim(o.location),'') is null)
    or (future_registration and o.registration_closes_at<=clock_timestamp()) then
    raise exception 'Offering requires location and future registration deadline' using errcode='23514';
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

-- private.training_save (previous definition: 20261129120000_roles_permissions.sql)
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
    perform private.training_assert_registration_window(expected_version=0,(old_json->>'registration_closes_at')::timestamptz,
      o.registration_closes_at,coalesce(old_json->>'status','draft'));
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

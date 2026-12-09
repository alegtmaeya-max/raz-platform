-- Package 10a (9 Dec 2026): easier data entry and visible errors.
--  * private.training_assert_schedule now names the first session that falls outside the offering dates (title and times in the error detail),
--    so the interface can tell the user which session to move.
--  * private.training_reschedule_offering: moves an offering's dates and registration window, and (optionally) every session by the same offset, in one
--    transaction. Allowed only while the offering has no pending/active/completed enrolment and is not archived. Audited.
--  * A trainer assigned to an offering cannot enrol in it as a learner (private.registration_enroll_free), and a learner enrolled in an offering cannot be
--    assigned as its trainer (private.training_assign_trainer).
--  * private.offering_viewer_state: tells the signed-in user whether they are the trainer of an offering or already enrolled, so the pages can hide the
--    enrol button and show the right message.
--  * private.my_enrollment_count: how many enrolments the signed-in user has, for deciding whether to show the learner sections.
-- Nothing here changes an existing enrolment, certificate or session row.
begin;

-- previous definition: 20260907140459_m2_training_management.sql (same body; only the first error gains a detail)
create or replace function private.training_assert_schedule(target_offering uuid) returns void
language plpgsql stable security definer set search_path='' as $$
declare outside record;
begin
  select s.title,s.starts_at,s.ends_at into outside from private.training_sessions s join public.offerings o on o.id=s.offering_id
    where o.id=target_offering and s.active and (s.starts_at<o.starts_at or s.ends_at>o.ends_at) order by s.starts_at limit 1;
  if found then
    raise exception 'Sessions must be within offering dates' using errcode='23514',
      detail=jsonb_build_object('title',outside.title,'starts_at',outside.starts_at,'ends_at',outside.ends_at)::text;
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

create function private.training_reschedule_offering(offering_id uuid,expected_version integer,new_starts timestamptz,new_ends timestamptz,
  new_registration_opens timestamptz,new_registration_closes timestamptz,shift_sessions boolean,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; o public.offerings%rowtype; delta interval; moved integer:=0;
begin
  perform private.lock_training_mutation('training.manage');
  clean_reason:=private.require_reason(reason);
  if offering_id is null or expected_version is null or new_starts is null or new_ends is null or new_registration_opens is null
    or new_registration_closes is null or shift_sessions is null or new_ends<=new_starts then
    raise exception 'Invalid schedule' using errcode='22023';
  end if;
  select * into o from public.offerings where id=offering_id for update;
  if not found then raise exception 'Training record unavailable' using errcode='22023'; end if;
  if expected_version<>o.version then raise exception 'Training record changed; reload' using errcode='40001'; end if;
  if o.status='archived' then raise exception 'Editable offering required' using errcode='23514'; end if;
  if private.training_occupied(o.id)>0 then
    raise exception 'Occupied offering terms require the future enrollment change workflow' using errcode='23514'; end if;
  delta:=new_starts-o.starts_at;
  if shift_sessions then
    update private.training_sessions s set starts_at=s.starts_at+delta,ends_at=s.ends_at+delta,version=s.version+1 where s.offering_id=o.id;
    get diagnostics moved=row_count;
  end if;
  update public.offerings x set starts_at=new_starts,ends_at=new_ends,registration_opens_at=new_registration_opens,
    registration_closes_at=new_registration_closes,version=x.version+1 where x.id=o.id;
  perform private.training_assert_schedule(o.id);
  if o.status in ('published','closed') then perform private.training_assert_offering(o.id); end if;
  perform private.training_terms_snapshot(o.id);
  perform private.write_audit('training.offering.reschedule',null,clean_reason,
    jsonb_build_object('offering_id',o.id,'previous_version',expected_version,'version',expected_version+1,
      'previous_starts_at',o.starts_at,'previous_ends_at',o.ends_at,'starts_at',new_starts,'ends_at',new_ends,
      'shift_sessions',shift_sessions,'moved_sessions',moved,'shift_seconds',extract(epoch from delta)::bigint));
  return private.training_offering_row(o.id);
end;
$$;

create function public.training_reschedule_offering(offering_id uuid,expected_version integer,new_starts timestamptz,new_ends timestamptz,
  new_registration_opens timestamptz,new_registration_closes timestamptz,shift_sessions boolean,reason text default null) returns jsonb
language sql volatile set search_path='' as $$
  select private.training_reschedule_offering(offering_id,expected_version,new_starts,new_ends,new_registration_opens,new_registration_closes,shift_sessions,
    coalesce(nullif(btrim(reason),''),'سجل تلقائي: تعديل موعد دفعة تدريبية'));
$$;

-- A trainer cannot be a learner in the same offering (previous definition: 20261128150000_legal_documents.sql).
create or replace function private.registration_enroll_free(target_offering uuid,expected_terms uuid,expected_policy uuid,full_name text,accepted boolean,
  expected_privacy uuid default null,expected_legal_terms uuid default null) returns uuid
language plpgsql volatile security definer set search_path='' as $$
declare o public.offerings%rowtype; existing public.enrollments%rowtype; settings private.registration_settings%rowtype; result uuid;
  current_legal jsonb; current_privacy uuid; current_legal_terms uuid;
begin
  if current_setting('transaction_isolation')<>'read committed' then raise exception 'Read committed required' using errcode='25000'; end if;
  if not private.subject_active() then raise exception 'Active learner session required' using errcode='42501'; end if;
  if accepted is distinct from true or full_name is null or char_length(btrim(full_name)) not between 2 and 160 then
    raise exception 'Name and explicit consent required' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(741923,1);
  if not private.subject_active() then raise exception 'Active learner session required' using errcode='42501'; end if;
  -- Replay returns only the caller's previously successful free admission.
  select * into existing from public.enrollments e where e.offering_id=target_offering and e.learner_id=auth.uid();
  if found then
    if existing.status in ('active','completed') and existing.accepted_terms_version_id=expected_terms
      and exists(select 1 from private.registration_consents rc where rc.enrollment_id=existing.id and rc.policy_id=expected_policy)
      then return existing.id; end if;
    raise exception 'Existing enrollment requires review' using errcode='23505';
  end if;
  select * into settings from private.registration_settings;
  if not settings.enabled then raise exception 'Registration disabled' using errcode='55000'; end if;
  select * into o from public.offerings where id=target_offering for update;
  if not found or o.status<>'published' or not exists(select 1 from public.courses c where c.id=o.course_id and c.status='published') then
    raise exception 'Offering unavailable' using errcode='22023'; end if;
  if private.is_offering_trainer_account(o.id,auth.uid()) then
    raise exception 'Trainer cannot enroll in own offering' using errcode='23514'; end if;
  current_legal:=private.legal_current();
  current_privacy:=nullif(current_legal#>>'{privacy,id}','')::uuid;
  current_legal_terms:=nullif(current_legal#>>'{terms,id}','')::uuid;
  if o.terms_version_id is distinct from expected_terms or settings.policy_id is distinct from expected_policy
    or current_privacy is distinct from expected_privacy or current_legal_terms is distinct from expected_legal_terms then
    raise exception 'Terms changed; review again' using errcode='40001'; end if;
  if o.price_halalas<>0 or o.currency<>'SAR' then raise exception 'Payment required' using errcode='23514'; end if;
  if o.registration_opens_at>clock_timestamp() or o.registration_closes_at<=clock_timestamp() then
    raise exception 'Registration window closed' using errcode='23514'; end if;
  if private.training_occupied(o.id)>=o.capacity then raise exception 'No seats available' using errcode='23514'; end if;
  update public.profiles p set full_name=btrim(registration_enroll_free.full_name) where p.id=auth.uid();
  insert into public.enrollments(learner_id,offering_id,status,accepted_terms_version_id)
    values(auth.uid(),o.id,'active',expected_terms) returning id into result;
  insert into private.registration_consents(enrollment_id,policy_id,session_id,privacy_document_id,terms_document_id)
    values(result,expected_policy,private.current_session_id(),current_privacy,current_legal_terms);
  perform private.write_audit('registration.free_confirmed',auth.uid(),'موافقة المتدرب وتأكيد التسجيل المجاني',
    jsonb_build_object('enrollment_id',result,'offering_id',o.id,'terms_id',expected_terms,'policy_id',expected_policy,
      'privacy_document_id',current_privacy,'terms_document_id',current_legal_terms));
  return result;
end;
$$;

-- True when the user is, or is being assigned as, a trainer of the offering (either assignment table).
create function private.is_offering_trainer_account(target_offering uuid,target_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select target_user is not null and (
    exists(select 1 from private.offering_trainers ot where ot.offering_id=target_offering and ot.trainer_id=target_user and ot.revoked_at is null)
    or exists(select 1 from private.training_assignments a join private.training_trainers t on t.id=a.trainer_id
      where a.offering_id=target_offering and a.active and t.user_id=target_user));
$$;

-- A learner enrolled in an offering cannot be assigned as its trainer (previous definition: 20261129120000_roles_permissions.sql).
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
  if enabled and t.user_id is not null and exists(select 1 from public.enrollments e
    where e.offering_id=o.id and e.learner_id=t.user_id and e.status in ('pending','active','completed')) then
    raise exception 'Enrolled learner cannot be assigned as trainer' using errcode='23514';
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

-- What the signed-in user is to an offering: its trainer, enrolled in it, or neither. Counts nothing about other people.
create function private.offering_viewer_state(target_offering uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null then return jsonb_build_object('trainer',false,'enrolled',false); end if;
  return jsonb_build_object('trainer',private.is_offering_trainer_account(target_offering,auth.uid()),
    'enrolled',exists(select 1 from public.enrollments e where e.offering_id=target_offering and e.learner_id=auth.uid() and e.status in ('pending','active','completed')));
end;
$$;

create function private.my_enrollment_count() returns integer
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null then return 0; end if;
  return (select count(*)::integer from public.enrollments e where e.learner_id=auth.uid());
end;
$$;

create function public.offering_viewer_state(target_offering uuid) returns jsonb language sql stable set search_path='' as $$ select private.offering_viewer_state(target_offering); $$;
create function public.my_enrollment_count() returns integer language sql stable set search_path='' as $$ select private.my_enrollment_count(); $$;

revoke all on function
  private.training_reschedule_offering(uuid,integer,timestamptz,timestamptz,timestamptz,timestamptz,boolean,text),
  private.is_offering_trainer_account(uuid,uuid),private.offering_viewer_state(uuid),private.my_enrollment_count(),
  public.training_reschedule_offering(uuid,integer,timestamptz,timestamptz,timestamptz,timestamptz,boolean,text),
  public.offering_viewer_state(uuid),public.my_enrollment_count()
  from public,anon,authenticated,service_role;
grant execute on function
  private.training_reschedule_offering(uuid,integer,timestamptz,timestamptz,timestamptz,timestamptz,boolean,text),
  private.offering_viewer_state(uuid),private.my_enrollment_count(),
  public.training_reschedule_offering(uuid,integer,timestamptz,timestamptz,timestamptz,timestamptz,boolean,text),
  public.offering_viewer_state(uuid),public.my_enrollment_count()
  to authenticated;
commit;

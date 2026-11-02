-- M3 free admission. Disabled by default; no Auth settings or live rows are changed.
begin;
create table private.registration_policies (
  id uuid primary key default gen_random_uuid(),
  title text not null check(char_length(btrim(title)) between 3 and 180),
  body text not null check(char_length(btrim(body)) between 20 and 20000),
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid not null references public.profiles(id)
);
create table private.registration_settings (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false,
  policy_id uuid references private.registration_policies(id),
  version integer not null default 1 check(version>0),
  check(not enabled or policy_id is not null)
);
insert into private.registration_settings(singleton) values(true);
create table private.registration_consents (
  enrollment_id uuid primary key references public.enrollments(id),
  policy_id uuid not null references private.registration_policies(id),
  accepted_at timestamptz not null default clock_timestamp(),
  session_id uuid not null
);
create index registration_consents_policy_idx on private.registration_consents(policy_id);
alter table private.registration_policies enable row level security;
alter table private.registration_policies force row level security;
alter table private.registration_settings enable row level security;
alter table private.registration_settings force row level security;
alter table private.registration_consents enable row level security;
alter table private.registration_consents force row level security;
revoke all on private.registration_policies,private.registration_settings,private.registration_consents from public,anon,authenticated,service_role;
create trigger registration_policy_immutable before update or delete or truncate on private.registration_policies
  for each statement execute function private.reject_audit_mutation();
create trigger registration_consent_immutable before update or delete or truncate on private.registration_consents
  for each statement execute function private.reject_audit_mutation();

create function private.registration_settings_read() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_staff_role('training_admin') then raise exception 'Registration administration denied' using errcode='42501'; end if;
  return (select to_jsonb(s)||jsonb_build_object('policy',
    (select jsonb_build_object('id',p.id,'title',p.title,'body',p.body) from private.registration_policies p where p.id=s.policy_id))
    from private.registration_settings s);
end;
$$;
create function private.registration_configure(title text,body text,enabled boolean,expected_version integer,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare settings private.registration_settings%rowtype; policy uuid; clean_reason text;
begin
  perform private.lock_training_mutation();
  if not private.mfa_recent() then raise exception 'Recent verification required' using errcode='42501'; end if;
  clean_reason:=private.require_reason(reason);
  select * into settings from private.registration_settings for update;
  if expected_version is distinct from settings.version then raise exception 'Settings changed' using errcode='40001'; end if;
  if title is null or body is null or enabled is null or char_length(btrim(title)) not between 3 and 180
    or char_length(btrim(body)) not between 20 and 20000 then raise exception 'Invalid registration policy' using errcode='22023'; end if;
  select p.id into policy from private.registration_policies p where p.id=settings.policy_id and p.title=btrim(registration_configure.title) and p.body=btrim(registration_configure.body);
  if policy is null then
    insert into private.registration_policies(title,body,created_by) values(btrim(title),btrim(body),auth.uid()) returning id into policy;
  end if;
  update private.registration_settings s set policy_id=policy,enabled=registration_configure.enabled,version=s.version+1;
  perform private.write_audit('registration.configure',null,clean_reason,jsonb_build_object('policy_id',policy,'enabled',enabled));
  return private.registration_settings_read();
end;
$$;

create function private.registration_context(target_offering uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare o public.offerings%rowtype; settings private.registration_settings%rowtype;
begin
  if not private.subject_active() then raise exception 'Active learner session required' using errcode='42501'; end if;
  select * into o from public.offerings where id=target_offering;
  if not found or o.status<>'published' or not exists(select 1 from public.courses c where c.id=o.course_id and c.status='published') then return null; end if;
  select * into settings from private.registration_settings;
  return jsonb_build_object('offering_id',o.id,'terms_id',o.terms_version_id,
    'terms',(select terms from private.offering_terms_versions where id=o.terms_version_id),
    'enabled',settings.enabled,'open',o.registration_opens_at<=statement_timestamp() and o.registration_closes_at>statement_timestamp(),
    'remaining',greatest(o.capacity-private.training_occupied(o.id),0),
    'full_name',(select full_name from public.profiles where id=auth.uid()),
    'policy',(select jsonb_build_object('id',p.id,'title',p.title,'body',p.body) from private.registration_policies p where p.id=settings.policy_id),
    'enrollment',(select jsonb_build_object('id',e.id,'status',e.status) from public.enrollments e where e.offering_id=o.id and e.learner_id=auth.uid()));
end;
$$;

create function private.registration_enroll_free(target_offering uuid,expected_terms uuid,expected_policy uuid,full_name text,accepted boolean) returns uuid
language plpgsql volatile security definer set search_path='' as $$
declare o public.offerings%rowtype; existing public.enrollments%rowtype; settings private.registration_settings%rowtype; result uuid;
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
  if o.terms_version_id is distinct from expected_terms or settings.policy_id is distinct from expected_policy then
    raise exception 'Terms changed; review again' using errcode='40001'; end if;
  if o.price_halalas<>0 or o.currency<>'SAR' then raise exception 'Payment required' using errcode='23514'; end if;
  if o.registration_opens_at>clock_timestamp() or o.registration_closes_at<=clock_timestamp() then
    raise exception 'Registration window closed' using errcode='23514'; end if;
  if private.training_occupied(o.id)>=o.capacity then raise exception 'No seats available' using errcode='23514'; end if;
  update public.profiles p set full_name=btrim(registration_enroll_free.full_name) where p.id=auth.uid();
  insert into public.enrollments(learner_id,offering_id,status,accepted_terms_version_id)
    values(auth.uid(),o.id,'active',expected_terms) returning id into result;
  insert into private.registration_consents(enrollment_id,policy_id,session_id) values(result,expected_policy,private.current_session_id());
  perform private.write_audit('registration.free_confirmed',auth.uid(),'موافقة المتدرب وتأكيد التسجيل المجاني',
    jsonb_build_object('enrollment_id',result,'offering_id',o.id,'terms_id',expected_terms,'policy_id',expected_policy));
  return result;
end;
$$;

create function private.registration_roster(target_offering uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_staff_role('training_admin') then raise exception 'Registration administration denied' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'learner_id',e.learner_id,'full_name',p.full_name,'status',e.status,'created_at',e.created_at) order by e.created_at,e.id)
    from public.enrollments e join public.profiles p on p.id=e.learner_id where e.offering_id=target_offering),'[]');
end;
$$;

create function public.registration_settings_read() returns jsonb language sql stable set search_path='' as $$ select private.registration_settings_read(); $$;
create function public.registration_configure(title text,body text,enabled boolean,expected_version integer,reason text) returns jsonb language sql volatile set search_path='' as $$ select private.registration_configure(title,body,enabled,expected_version,reason); $$;
create function public.registration_context(target_offering uuid) returns jsonb language sql stable set search_path='' as $$ select private.registration_context(target_offering); $$;
create function public.registration_enroll_free(target_offering uuid,expected_terms uuid,expected_policy uuid,full_name text,accepted boolean) returns uuid language sql volatile set search_path='' as $$ select private.registration_enroll_free(target_offering,expected_terms,expected_policy,full_name,accepted); $$;
create function public.registration_roster(target_offering uuid) returns jsonb language sql stable set search_path='' as $$ select private.registration_roster(target_offering); $$;
revoke all on function private.registration_settings_read(),private.registration_configure(text,text,boolean,integer,text),private.registration_context(uuid),private.registration_enroll_free(uuid,uuid,uuid,text,boolean),private.registration_roster(uuid),
  public.registration_settings_read(),public.registration_configure(text,text,boolean,integer,text),public.registration_context(uuid),public.registration_enroll_free(uuid,uuid,uuid,text,boolean),public.registration_roster(uuid) from public,anon,authenticated,service_role;
grant execute on function private.registration_settings_read(),private.registration_configure(text,text,boolean,integer,text),private.registration_context(uuid),private.registration_enroll_free(uuid,uuid,uuid,text,boolean),private.registration_roster(uuid),
  public.registration_settings_read(),public.registration_configure(text,text,boolean,integer,text),public.registration_context(uuid),public.registration_enroll_free(uuid,uuid,uuid,text,boolean),public.registration_roster(uuid) to authenticated;
commit;

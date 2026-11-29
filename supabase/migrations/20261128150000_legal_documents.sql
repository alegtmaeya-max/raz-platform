-- Editable legal texts (28 Nov 2026): privacy policy and terms of use live in the database, are edited in
-- /admin/legal, and are shown publicly only once published. Forward migration; nothing is published here.
-- * Every save creates/updates ONE draft per document; publishing turns the draft into the next numbered version.
-- * Published versions are immutable and never deleted. Publishing is rejected while "[" or "]" remain in the text.
-- * Accepted versions are recorded at account creation (from sign-up metadata, by the auth trigger) and at
--   free enrollment (registration_consents). The registration policy keeps its own table; enabling it with
--   unfilled brackets is rejected.
begin;
create table private.legal_documents (
  id uuid primary key default gen_random_uuid(),
  doc_type text not null check(doc_type in ('privacy','terms')),
  status text not null check(status in ('draft','published')),
  version integer check(version>0),
  revision integer not null default 1 check(revision>0),
  title text not null check(char_length(btrim(title)) between 3 and 180),
  body text not null check(char_length(btrim(body)) between 20 and 60000),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default clock_timestamp(),
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default clock_timestamp(),
  published_by uuid references public.profiles(id),
  published_at timestamptz,
  check((status='draft' and version is null and published_at is null and published_by is null)
     or (status='published' and version is not null and published_at is not null))
);
create unique index legal_documents_version_idx on private.legal_documents(doc_type,version) where status='published';
create unique index legal_documents_one_draft_idx on private.legal_documents(doc_type) where status='draft';
create index legal_documents_created_by_idx on private.legal_documents(created_by) where created_by is not null;
create index legal_documents_updated_by_idx on private.legal_documents(updated_by) where updated_by is not null;
create index legal_documents_published_by_idx on private.legal_documents(published_by) where published_by is not null;
alter table private.legal_documents enable row level security; alter table private.legal_documents force row level security;
revoke all on private.legal_documents from public,anon,authenticated,service_role;

create function private.legal_documents_guard() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='DELETE' then raise exception 'Legal documents are append-only' using errcode='42501'; end if;
  if old.status='published' then raise exception 'Published legal text is immutable' using errcode='42501'; end if;
  if new.id<>old.id or new.doc_type<>old.doc_type then raise exception 'Legal document identity is immutable' using errcode='42501'; end if;
  return new;
end;$$;
create trigger legal_documents_guard before update or delete on private.legal_documents for each row execute function private.legal_documents_guard();
create trigger legal_documents_no_truncate before truncate on private.legal_documents for each statement execute function private.reject_audit_mutation();

create table private.legal_acceptances (
  user_id uuid not null references public.profiles(id),
  document_id uuid not null references private.legal_documents(id),
  accepted_at timestamptz not null default clock_timestamp(),
  source text not null check(source in ('signup')),
  primary key(user_id,document_id)
);
create index legal_acceptances_document_id_idx on private.legal_acceptances(document_id);
alter table private.legal_acceptances enable row level security; alter table private.legal_acceptances force row level security;
revoke all on private.legal_acceptances from public,anon,authenticated,service_role;
create trigger legal_acceptances_immutable before update or delete or truncate on private.legal_acceptances
  for each statement execute function private.reject_audit_mutation();

-- Sign-up records the versions the person agreed to. The browser passes the document ids in the sign-up
-- metadata; only ids of PUBLISHED documents of the right type are stored, anything else is ignored.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare kind text; doc uuid;
begin
  insert into public.profiles(id) values(new.id);
  insert into private.access_subjects(user_id) values(new.id);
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

create function private.legal_has_placeholder(value text) returns boolean language sql immutable set search_path='' as $$
  select coalesce(value ~ '[\[\]]',false);
$$;

create function private.legal_admin_check() returns void language plpgsql stable security definer set search_path='' as $$
begin
  if not private.subject_active() or not (private.has_staff_role('system_admin') or private.has_staff_role('training_admin')) then
    raise exception 'Administrator access required' using errcode='42501'; end if;
end;$$;

-- Newest published version of each document: ids and numbers for consent screens, without the body.
create function private.legal_current() returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'privacy',(select jsonb_build_object('id',d.id,'version',d.version,'title',d.title,'published_at',d.published_at)
      from private.legal_documents d where d.doc_type='privacy' and d.status='published' order by d.version desc limit 1),
    'terms',(select jsonb_build_object('id',d.id,'version',d.version,'title',d.title,'published_at',d.published_at)
      from private.legal_documents d where d.doc_type='terms' and d.status='published' order by d.version desc limit 1));
$$;

create function private.legal_public(kind text) returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',d.id,'doc_type',d.doc_type,'version',d.version,'title',d.title,'body',d.body,'published_at',d.published_at)
  from private.legal_documents d where d.doc_type=kind and d.status='published' order by d.version desc limit 1;
$$;

create function private.legal_admin_one(kind text) returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('doc_type',kind,
    'draft',(select jsonb_build_object('id',d.id,'title',d.title,'body',d.body,'revision',d.revision,'updated_at',d.updated_at)
      from private.legal_documents d where d.doc_type=kind and d.status='draft'),
    'latest',(select jsonb_build_object('id',d.id,'version',d.version,'title',d.title,'body',d.body,'published_at',d.published_at)
      from private.legal_documents d where d.doc_type=kind and d.status='published' order by d.version desc limit 1),
    'history',coalesce((select jsonb_agg(jsonb_build_object('version',d.version,'title',d.title,'published_at',d.published_at) order by d.version desc)
      from private.legal_documents d where d.doc_type=kind and d.status='published'),'[]'::jsonb));
$$;

create function private.legal_admin_overview() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform private.legal_admin_check();
  return jsonb_build_object('privacy',private.legal_admin_one('privacy'),'terms',private.legal_admin_one('terms'));
end;$$;

create function private.legal_admin_version(kind text,wanted integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform private.legal_admin_check();
  return (select jsonb_build_object('id',d.id,'version',d.version,'title',d.title,'body',d.body,'published_at',d.published_at)
    from private.legal_documents d where d.doc_type=kind and d.status='published' and d.version=wanted);
end;$$;

create function private.legal_save_draft(kind text,new_title text,new_body text,expected_revision integer,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare d private.legal_documents%rowtype; clean_reason text:=btrim(coalesce(reason,'')); t text:=btrim(coalesce(new_title,'')); b text:=btrim(coalesce(new_body,''));
begin
  perform private.legal_admin_check();
  if kind not in ('privacy','terms') or expected_revision is null or expected_revision<0
    or char_length(clean_reason) not between 3 and 500 or char_length(t) not between 3 and 180 or char_length(b) not between 20 and 60000 then
    raise exception 'Invalid legal text' using errcode='22023'; end if;
  select * into d from private.legal_documents x where x.doc_type=kind and x.status='draft' for update;
  if not found then
    if expected_revision<>0 then raise exception 'Stale legal draft' using errcode='40001'; end if;
    insert into private.legal_documents(doc_type,status,title,body,created_by,updated_by) values(kind,'draft',t,b,auth.uid(),auth.uid());
  else
    if d.revision<>expected_revision then raise exception 'Stale legal draft' using errcode='40001'; end if;
    if d.title=t and d.body=b then return private.legal_admin_one(kind); end if;
    update private.legal_documents x set title=t,body=b,revision=x.revision+1,updated_by=auth.uid(),updated_at=clock_timestamp() where x.id=d.id;
  end if;
  perform private.write_audit('legal.draft_saved',null,clean_reason,jsonb_build_object('doc_type',kind));
  return private.legal_admin_one(kind);
exception when unique_violation then
  raise exception 'Stale legal draft' using errcode='40001';
end;$$;

create function private.legal_publish(kind text,expected_revision integer,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare d private.legal_documents%rowtype; clean_reason text:=btrim(coalesce(reason,'')); latest private.legal_documents%rowtype; next_version integer;
begin
  perform private.legal_admin_check();
  if kind not in ('privacy','terms') or expected_revision is null or char_length(clean_reason) not between 3 and 500 then
    raise exception 'Invalid legal text' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(741923,3);
  select * into d from private.legal_documents x where x.doc_type=kind and x.status='draft' for update;
  if not found then raise exception 'No draft to publish' using errcode='22023'; end if;
  if d.revision<>expected_revision then raise exception 'Stale legal draft' using errcode='40001'; end if;
  if private.legal_has_placeholder(d.title) or private.legal_has_placeholder(d.body) then
    raise exception 'Placeholders remain' using errcode='22023'; end if;
  select * into latest from private.legal_documents x where x.doc_type=kind and x.status='published' order by x.version desc limit 1;
  if found and latest.title=d.title and latest.body=d.body then raise exception 'No changes to publish' using errcode='22023'; end if;
  next_version:=coalesce(latest.version,0)+1;
  update private.legal_documents x set status='published',version=next_version,published_by=auth.uid(),published_at=clock_timestamp(),
    updated_by=auth.uid(),updated_at=clock_timestamp() where x.id=d.id;
  perform private.write_audit('legal.published',null,clean_reason,jsonb_build_object('doc_type',kind,'version',next_version));
  return private.legal_admin_one(kind);
end;$$;

create function public.legal_current() returns jsonb language sql stable set search_path='' as $$select private.legal_current();$$;
create function public.legal_public(kind text) returns jsonb language sql stable set search_path='' as $$select private.legal_public(kind);$$;
create function public.legal_admin_overview() returns jsonb language sql stable set search_path='' as $$select private.legal_admin_overview();$$;
create function public.legal_admin_version(kind text,wanted integer) returns jsonb language sql stable set search_path='' as $$select private.legal_admin_version(kind,wanted);$$;
create function public.legal_save_draft(kind text,new_title text,new_body text,expected_revision integer,reason text) returns jsonb
  language sql volatile set search_path='' as $$select private.legal_save_draft(kind,new_title,new_body,expected_revision,reason);$$;
create function public.legal_publish(kind text,expected_revision integer,reason text) returns jsonb
  language sql volatile set search_path='' as $$select private.legal_publish(kind,expected_revision,reason);$$;

revoke all on function private.legal_documents_guard(),private.legal_has_placeholder(text),private.legal_admin_check(),private.legal_current(),private.legal_public(text),
  private.legal_admin_one(text),private.legal_admin_overview(),private.legal_admin_version(text,integer),private.legal_save_draft(text,text,text,integer,text),
  private.legal_publish(text,integer,text),public.legal_current(),public.legal_public(text),public.legal_admin_overview(),public.legal_admin_version(text,integer),
  public.legal_save_draft(text,text,text,integer,text),public.legal_publish(text,integer,text) from public,anon,authenticated,service_role;
grant execute on function private.legal_current(),private.legal_public(text),public.legal_current(),public.legal_public(text) to anon,authenticated,service_role;
grant execute on function private.legal_admin_overview(),private.legal_admin_version(text,integer),private.legal_save_draft(text,text,text,integer,text),private.legal_publish(text,integer,text),
  public.legal_admin_overview(),public.legal_admin_version(text,integer),public.legal_save_draft(text,text,text,integer,text),public.legal_publish(text,integer,text) to authenticated;

-- Enrollment records which privacy/terms versions were shown and accepted.
alter table private.registration_consents
  add column privacy_document_id uuid references private.legal_documents(id),
  add column terms_document_id uuid references private.legal_documents(id);
create index registration_consents_privacy_document_idx on private.registration_consents(privacy_document_id) where privacy_document_id is not null;
create index registration_consents_terms_document_idx on private.registration_consents(terms_document_id) where terms_document_id is not null;

create or replace function private.registration_context(target_offering uuid) returns jsonb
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
    'legal',private.legal_current(),
    'enrollment',(select jsonb_build_object('id',e.id,'status',e.status) from public.enrollments e where e.offering_id=o.id and e.learner_id=auth.uid()));
end;
$$;

drop function public.registration_enroll_free(uuid,uuid,uuid,text,boolean);
drop function private.registration_enroll_free(uuid,uuid,uuid,text,boolean);
create function private.registration_enroll_free(target_offering uuid,expected_terms uuid,expected_policy uuid,full_name text,accepted boolean,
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
create function public.registration_enroll_free(target_offering uuid,expected_terms uuid,expected_policy uuid,full_name text,accepted boolean,
  expected_privacy uuid default null,expected_legal_terms uuid default null) returns uuid language sql volatile set search_path='' as $$
  select private.registration_enroll_free(target_offering,expected_terms,expected_policy,full_name,accepted,expected_privacy,expected_legal_terms); $$;
revoke all on function private.registration_enroll_free(uuid,uuid,uuid,text,boolean,uuid,uuid),public.registration_enroll_free(uuid,uuid,uuid,text,boolean,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.registration_enroll_free(uuid,uuid,uuid,text,boolean,uuid,uuid),public.registration_enroll_free(uuid,uuid,uuid,text,boolean,uuid,uuid) to authenticated;

-- Same body as 20261102154606, plus: registration cannot be switched on while the policy still has "[" or "]".
create or replace function private.registration_configure(title text,body text,enabled boolean,expected_version integer,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare settings private.registration_settings%rowtype; policy uuid; clean_reason text;
begin
  perform private.lock_training_mutation();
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
commit;

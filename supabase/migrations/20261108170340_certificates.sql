-- M8 certificates: server-side eligibility, immutable issuance snapshot, reasoned
-- revocation and a bounded public verification lookup. No payment dependency;
-- free enrollments qualify now and paid ones once M4 confirms them as active.
begin;
create table private.certificates (
  id uuid primary key default gen_random_uuid(),
  enrollment_id uuid not null references public.enrollments(id),
  verification_code text not null unique check(verification_code ~ '^[A-F0-9]{32}$'),
  snapshot jsonb not null check(jsonb_typeof(snapshot)='object'),
  status text not null default 'issued' check(status in ('issued','revoked')),
  issue_reason text not null check(char_length(btrim(issue_reason)) between 3 and 500),
  issued_by uuid not null references public.profiles(id),
  issued_at timestamptz not null default clock_timestamp(),
  revoked_by uuid references public.profiles(id),
  revoked_at timestamptz,
  revoke_reason text check(revoke_reason is null or char_length(btrim(revoke_reason)) between 3 and 500),
  check((status='issued' and revoked_at is null and revoked_by is null and revoke_reason is null)
    or (status='revoked' and revoked_at is not null and revoked_by is not null and revoke_reason is not null))
);
-- One valid certificate per enrollment; a revoked one stays in history and a correction is a new issue.
create unique index certificates_one_issued_idx on private.certificates(enrollment_id) where status='issued';
create index certificates_enrollment_idx on private.certificates(enrollment_id);
alter table private.certificates enable row level security;
alter table private.certificates force row level security;
revoke all on private.certificates from public,anon,authenticated,service_role;

create function private.protect_certificate() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op<>'UPDATE' then raise exception 'Certificate history is immutable' using errcode='42501'; end if;
  if old.status<>'issued' or new.status<>'revoked'
    or (to_jsonb(new)-array['status','revoked_by','revoked_at','revoke_reason'])
       is distinct from (to_jsonb(old)-array['status','revoked_by','revoked_at','revoke_reason']) then
    raise exception 'Only revocation of an issued certificate is allowed' using errcode='42501';
  end if;
  return new;
end;$$;
create trigger certificate_history_guard before update or delete on private.certificates for each row execute function private.protect_certificate();
create trigger certificate_no_truncate before truncate on private.certificates for each statement execute function private.reject_audit_mutation();

-- Eligibility is computed from raw saved durations, never from a rounded display value.
create function private.certificate_eligibility(target_enrollment uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare e public.enrollments%rowtype;o public.offerings%rowtype;threshold integer;n integer;recorded integer;stale integer;scheduled bigint;attended bigint;meets boolean;ended boolean;
begin
  select * into e from public.enrollments where id=target_enrollment;
  if not found then return null; end if;
  select * into o from public.offerings where id=e.offering_id;
  select (t.terms->>'attendance_threshold_bps')::integer into threshold from private.offering_terms_versions t where t.id=e.accepted_terms_version_id;
  select count(*)::integer,count(a.session_id)::integer,count(*) filter(where a.session_id is not null and a.session_version<>x.version)::integer,
      coalesce(sum(greatest(0,floor(extract(epoch from x.ends_at))-ceil(extract(epoch from x.starts_at))))::bigint,0),
      coalesce(sum(case when a.session_version=x.version then a.attended_seconds else 0 end),0)::bigint
    into n,recorded,stale,scheduled,attended
    from private.training_sessions x left join private.learning_attendance a on a.session_id=x.id and a.enrollment_id=e.id
    where x.offering_id=e.offering_id and x.active;
  meets:=n>0 and stale=0 and threshold is not null and public.meets_attendance(attended,scheduled,threshold);
  ended:=o.ends_at<=statement_timestamp();
  return jsonb_build_object('enrollment_id',e.id,'enrollment_status',e.status,'offering_ended',ended,
    'attendance_threshold_bps',threshold,'session_count',n,'recorded_sessions',recorded,'stale_sessions',stale,
    'scheduled_seconds',scheduled,'attended_seconds',attended,'meets_attendance',meets,
    'eligible',e.status in ('active','completed') and ended and meets);
end;$$;

create function private.certificate_candidates(target_offering uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_staff_role('training_admin') then raise exception 'Certificate administration denied' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('enrollment_id',e.id,'full_name',p.full_name,
      'eligibility',private.certificate_eligibility(e.id),
      'certificates',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'status',c.status,'verification_code',c.verification_code,'issued_at',c.issued_at,'revoked_at',c.revoked_at,'revoke_reason',c.revoke_reason) order by c.issued_at desc,c.id)
        from private.certificates c where c.enrollment_id=e.id),'[]')) order by p.full_name,e.id)
    from public.enrollments e join public.profiles p on p.id=e.learner_id
    where e.offering_id=target_offering and e.status in ('active','completed')),'[]');
end;$$;

create function private.certificate_issue(target_enrollment uuid,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare e public.enrollments%rowtype;eligibility jsonb;clean_reason text;result private.certificates%rowtype;snap jsonb;
begin
  perform private.lock_training_mutation();
  if not private.mfa_recent() then raise exception 'Recent verification required' using errcode='42501'; end if;
  clean_reason:=private.require_reason(reason);
  select * into e from public.enrollments where id=target_enrollment for update;
  if not found then raise exception 'Enrollment unavailable' using errcode='22023'; end if;
  if e.learner_id=auth.uid() then raise exception 'Self certification denied' using errcode='42501'; end if;
  select * into result from private.certificates where enrollment_id=e.id and status='issued';
  if found then return jsonb_build_object('id',result.id,'verification_code',result.verification_code,'replayed',true); end if;
  eligibility:=private.certificate_eligibility(e.id);
  if not coalesce((eligibility->>'eligible')::boolean,false) then raise exception 'Completion requirements not met' using errcode='23514'; end if;
  select jsonb_build_object('learner_name',p.full_name,'course_title',c.title,'course_slug',c.slug,
      'offering_starts_at',o.starts_at,'offering_ends_at',o.ends_at,'delivery_mode',o.delivery_mode,
      'completion_requirements',t.terms->>'completion_requirements','eligibility',eligibility)
    into snap
    from public.profiles p,public.offerings o join public.courses c on c.id=o.course_id,private.offering_terms_versions t
    where p.id=e.learner_id and o.id=e.offering_id and t.id=e.accepted_terms_version_id;
  if snap->>'learner_name' is null or char_length(btrim(snap->>'learner_name'))<2 then raise exception 'Learner name required' using errcode='23514'; end if;
  insert into private.certificates(enrollment_id,verification_code,snapshot,issue_reason,issued_by)
    values(e.id,upper(replace(gen_random_uuid()::text,'-','')),snap,clean_reason,auth.uid()) returning * into result;
  perform private.write_audit('certificate.issued',e.learner_id,clean_reason,jsonb_build_object('certificate_id',result.id,'enrollment_id',e.id));
  return jsonb_build_object('id',result.id,'verification_code',result.verification_code,'replayed',false);
end;$$;

create function private.certificate_revoke(target_certificate uuid,reason text) returns void
language plpgsql volatile security definer set search_path='' as $$
declare c private.certificates%rowtype;clean_reason text;learner uuid;
begin
  perform private.lock_training_mutation();
  if not private.mfa_recent() then raise exception 'Recent verification required' using errcode='42501'; end if;
  clean_reason:=private.require_reason(reason);
  select * into c from private.certificates where id=target_certificate for update;
  if not found then raise exception 'Certificate unavailable' using errcode='22023'; end if;
  if c.status='revoked' then return; end if;
  update private.certificates set status='revoked',revoked_by=auth.uid(),revoked_at=clock_timestamp(),revoke_reason=clean_reason where id=c.id;
  select learner_id into learner from public.enrollments where id=c.enrollment_id;
  perform private.write_audit('certificate.revoked',learner,clean_reason,jsonb_build_object('certificate_id',c.id,'enrollment_id',c.enrollment_id));
end;$$;

create function private.certificate_mine() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'status',c.status,'verification_code',c.verification_code,
      'issued_at',c.issued_at,'revoked_at',c.revoked_at,'snapshot',c.snapshot-'eligibility') order by c.issued_at desc,c.id)
    from private.certificates c join public.enrollments e on e.id=c.enrollment_id where e.learner_id=auth.uid()),'[]');
end;$$;

-- Public verification discloses only what the printed certificate already shows.
create function private.certificate_verify(code text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare c private.certificates%rowtype;clean text;
begin
  clean:=upper(btrim(coalesce(code,'')));
  if clean !~ '^[A-F0-9]{32}$' then return null; end if;
  select * into c from private.certificates where verification_code=clean;
  if not found then return null; end if;
  return jsonb_build_object('status',c.status,'learner_name',c.snapshot->>'learner_name','course_title',c.snapshot->>'course_title',
    'offering_ends_at',c.snapshot->>'offering_ends_at','issued_at',c.issued_at,'revoked_at',c.revoked_at);
end;$$;

create function public.certificate_candidates(target_offering uuid) returns jsonb language sql stable set search_path='' as $$select private.certificate_candidates(target_offering);$$;
create function public.certificate_issue(target_enrollment uuid,reason text) returns jsonb language sql volatile set search_path='' as $$select private.certificate_issue(target_enrollment,reason);$$;
create function public.certificate_revoke(target_certificate uuid,reason text) returns void language sql volatile set search_path='' as $$select private.certificate_revoke(target_certificate,reason);$$;
create function public.certificate_mine() returns jsonb language sql stable set search_path='' as $$select private.certificate_mine();$$;
create function public.certificate_verify(code text) returns jsonb language sql stable set search_path='' as $$select private.certificate_verify(code);$$;
revoke all on function private.protect_certificate(),private.certificate_eligibility(uuid) from public,anon,authenticated,service_role;
revoke all on function private.certificate_candidates(uuid),private.certificate_issue(uuid,text),private.certificate_revoke(uuid,text),private.certificate_mine(),private.certificate_verify(text),
  public.certificate_candidates(uuid),public.certificate_issue(uuid,text),public.certificate_revoke(uuid,text),public.certificate_mine(),public.certificate_verify(text) from public,anon,authenticated,service_role;
grant execute on function private.certificate_candidates(uuid),private.certificate_issue(uuid,text),private.certificate_revoke(uuid,text),private.certificate_mine(),
  public.certificate_candidates(uuid),public.certificate_issue(uuid,text),public.certificate_revoke(uuid,text),public.certificate_mine() to authenticated;
grant execute on function private.certificate_verify(text),public.certificate_verify(text) to anon,authenticated;
commit;

-- Package 5 (29 Nov 2026): short certificate verification codes.
-- * New certificates get a 12-character Crockford Base32 code (60 random bits), shown as XXXX-XXXX-XXXX, and a
--   separate printable display number RAZ-YYYY-NNNNN (year in Asia/Riyadh, gap-free counter per year).
-- * Certificates issued before this migration keep their 32-character hex code, which stays valid for verification.
-- * Public verification accepts either form, case-insensitively, with spaces/hyphens, and reads O as 0 and I/L as 1.
-- The display number is NOT a credential: lookup is by verification code only.
begin;
alter table private.certificates drop constraint certificates_verification_code_check;
alter table private.certificates add constraint certificates_verification_code_check
  check(verification_code ~ '^[A-F0-9]{32}$' or verification_code ~ '^[0-9A-HJKMNP-TV-Z]{12}$');
alter table private.certificates add column certificate_number text unique
  check(certificate_number is null or certificate_number ~ '^RAZ-[0-9]{4}-[0-9]{5,}$');

create table private.certificate_counters(
  year integer primary key check(year between 2020 and 9999),
  last_value integer not null check(last_value>0)
);
alter table private.certificate_counters enable row level security; alter table private.certificate_counters force row level security;
revoke all on private.certificate_counters from public,anon,authenticated,service_role;

create function private.certificate_new_code() returns text language plpgsql volatile set search_path='' as $$
declare h text:=replace(gen_random_uuid()::text,'-',''); n bigint; alphabet constant text:='0123456789ABCDEFGHJKMNPQRSTVWXYZ'; result text:=''; i integer;
begin
  -- 60 random bits: hex digits 1-12 and 14-16 (digit 13 is the fixed UUID version nibble).
  n:=('x'||substr(h,1,12)||substr(h,14,3))::bit(60)::bigint;
  for i in reverse 11..0 loop result:=result||substr(alphabet,((n>>(5*i))&31)::integer+1,1); end loop;
  return result;
end;$$;

-- Canonical form of a typed code, or null. Crockford: ignore case, spaces and hyphens; O->0, I and L->1; U is not used.
create function private.certificate_normalize_code(code text) returns text language sql immutable set search_path='' as $$
  select case when c ~ '^[0-9A-HJKMNP-TV-Z]{12}$' or c ~ '^[A-F0-9]{32}$' then c end
  from (select translate(upper(regexp_replace(coalesce(code,''),'[\s-]','','g')),'OIL','011') as c) x;
$$;

create or replace function private.certificate_issue(target_enrollment uuid,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare e public.enrollments%rowtype;eligibility jsonb;clean_reason text;result private.certificates%rowtype;snap jsonb;
  new_code text;display_year integer;sequence_value integer;display_number text;attempt integer:=0;
begin
  perform private.lock_training_mutation();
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

create or replace function private.certificate_verify(code text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare c private.certificates%rowtype;clean text;
begin
  if code is null or char_length(code)>80 then return null; end if;
  clean:=private.certificate_normalize_code(code);
  if clean is null then return null; end if;
  select * into c from private.certificates where verification_code=clean;
  if not found then return null; end if;
  return jsonb_build_object('status',c.status,'learner_name',c.snapshot->>'learner_name','course_title',c.snapshot->>'course_title',
    'offering_ends_at',c.snapshot->>'offering_ends_at','issued_at',c.issued_at,'revoked_at',c.revoked_at,'certificate_number',c.certificate_number);
end;$$;

create or replace function private.certificate_mine() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'status',c.status,'verification_code',c.verification_code,'certificate_number',c.certificate_number,
      'issued_at',c.issued_at,'revoked_at',c.revoked_at,'snapshot',c.snapshot-'eligibility') order by c.issued_at desc,c.id)
    from private.certificates c join public.enrollments e on e.id=c.enrollment_id where e.learner_id=auth.uid()),'[]');
end;$$;

create or replace function private.certificate_candidates(target_offering uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_staff_role('training_admin') then raise exception 'Certificate administration denied' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('enrollment_id',e.id,'full_name',p.full_name,
      'eligibility',private.certificate_eligibility(e.id),
      'certificates',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'status',c.status,'verification_code',c.verification_code,'certificate_number',c.certificate_number,'issued_at',c.issued_at,'revoked_at',c.revoked_at,'revoke_reason',c.revoke_reason) order by c.issued_at desc,c.id)
        from private.certificates c where c.enrollment_id=e.id),'[]')) order by p.full_name,e.id)
    from public.enrollments e join public.profiles p on p.id=e.learner_id
    where e.offering_id=target_offering and e.status in ('active','completed')),'[]');
end;$$;

revoke all on function private.certificate_new_code(),private.certificate_normalize_code(text) from public,anon,authenticated,service_role;
commit;

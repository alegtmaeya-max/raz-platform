-- Package 6c (1 Dec 2026): certificate eligibility rules per default / course / offering.
--  * private.certificate_rule_versions: every save is a new immutable version (who, when, why). The rule in force for an offering is the latest
--    version of its own rule, else of its course's rule, else of the default rule, else the built-in one (75% attendance, nothing else required).
--  * private.certificate_eligibility now applies it. Attendance must reach the STRICTER of the threshold the learner accepted in the offering terms
--    and the rule's minimum, so a rule can never make a certificate easier than what the learner was told. A rule can also require every assessment
--    of the offering to be passed and/or every assignment to be graded at or above its pass score.
--  * The verdict of an issued certificate never changes: certificate_issue stores the eligibility it decided on (now including the rule that applied)
--    inside the certificate's own snapshot, and certificates are immutable. Rules only affect certificates that have not been issued yet.
begin;

create table private.certificate_rule_versions (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('default','course','offering')),
  course_id uuid references public.courses(id),
  offering_id uuid references public.offerings(id),
  version integer not null check (version>=1),
  min_attendance_bps integer not null check (min_attendance_bps>=5000),
  require_assessments boolean not null,
  require_assignments boolean not null,
  note text not null check (char_length(btrim(note)) between 3 and 500),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default clock_timestamp(),
  check (min_attendance_bps<=10000),
  check ((scope='default' and course_id is null and offering_id is null)
    or (scope='course' and course_id is not null and offering_id is null)
    or (scope='offering' and offering_id is not null and course_id is null))
);
create unique index certificate_rule_default_idx on private.certificate_rule_versions(version) where scope='default';
create unique index certificate_rule_course_idx on private.certificate_rule_versions(course_id,version) where scope='course';
create unique index certificate_rule_offering_idx on private.certificate_rule_versions(offering_id,version) where scope='offering';
create index certificate_rule_course_fk_idx on private.certificate_rule_versions(course_id);
create index certificate_rule_offering_fk_idx on private.certificate_rule_versions(offering_id);
create index certificate_rule_created_by_idx on private.certificate_rule_versions(created_by);
alter table private.certificate_rule_versions enable row level security;
alter table private.certificate_rule_versions force row level security;
revoke all on private.certificate_rule_versions from public,anon,authenticated,service_role;

create function private.certificate_rule_immutable() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'Certificate rules are immutable' using errcode='42501'; end;$$;
create trigger certificate_rule_guard before update or delete on private.certificate_rule_versions for each row execute function private.certificate_rule_immutable();
create trigger certificate_rule_no_truncate before truncate on private.certificate_rule_versions for each statement execute function private.certificate_rule_immutable();

-- The rule in force for an offering (see the header for the order). Always returns an object.
create function private.certificate_rule_for(target_offering uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce((
    select jsonb_build_object('scope',v.scope,'version',v.version,'min_attendance_bps',v.min_attendance_bps,
      'require_assessments',v.require_assessments,'require_assignments',v.require_assignments)
    from private.certificate_rule_versions v join public.offerings o on o.id=target_offering
    where (v.scope='offering' and v.offering_id=o.id) or (v.scope='course' and v.course_id=o.course_id) or v.scope='default'
    order by case v.scope when 'offering' then 1 when 'course' then 2 else 3 end,v.version desc limit 1),
    jsonb_build_object('scope','built_in','version',0,'min_attendance_bps',7500,'require_assessments',false,'require_assignments',false));
$$;

-- Same attendance computation as before (raw saved seconds), with the rule's extra requirements. Keys that existed keep their meaning.
create or replace function private.certificate_eligibility(target_enrollment uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare e public.enrollments%rowtype;o public.offerings%rowtype;threshold integer;effective integer;rule jsonb;n integer;recorded integer;stale integer;
  scheduled bigint;attended bigint;meets boolean;ended boolean;assess_total integer;assess_passed integer;assign_total integer;assign_passed integer;
  need_assess boolean;need_assign boolean;
begin
  select * into e from public.enrollments where id=target_enrollment;
  if not found then return null; end if;
  select * into o from public.offerings where id=e.offering_id;
  select (t.terms->>'attendance_threshold_bps')::integer into threshold from private.offering_terms_versions t where t.id=e.accepted_terms_version_id;
  rule:=private.certificate_rule_for(e.offering_id);
  effective:=greatest(coalesce(threshold,0),(rule->>'min_attendance_bps')::integer);
  need_assess:=(rule->>'require_assessments')::boolean; need_assign:=(rule->>'require_assignments')::boolean;
  select count(*)::integer,count(a.session_id)::integer,count(*) filter(where a.session_id is not null and a.session_version<>x.version)::integer,
      coalesce(sum(greatest(0,floor(extract(epoch from x.ends_at))-ceil(extract(epoch from x.starts_at))))::bigint,0),
      coalesce(sum(case when a.session_version=x.version then a.attended_seconds else 0 end),0)::bigint
    into n,recorded,stale,scheduled,attended
    from private.training_sessions x left join private.learning_attendance a on a.session_id=x.id and a.enrollment_id=e.id
    where x.offering_id=e.offering_id and x.active;
  select count(*)::integer,count(*) filter(where exists(select 1 from private.learning_attempts t
      where t.assessment_id=s.id and t.enrollment_id=e.id and t.status='submitted' and t.passed))::integer
    into assess_total,assess_passed from private.learning_assessments s where s.offering_id=e.offering_id;
  select count(*)::integer,count(*) filter(where exists(select 1 from private.learning_submissions u
      join lateral (select r.decision,r.score from private.learning_submission_reviews r where r.submission_id=u.id order by r.version desc limit 1) r on true
      where u.assignment_id=g.id and u.enrollment_id=e.id and r.decision='graded' and r.score>=g.pass_score))::integer
    into assign_total,assign_passed from private.learning_assignments g where g.offering_id=e.offering_id;
  meets:=n>0 and stale=0 and threshold is not null and public.meets_attendance(attended,scheduled,effective);
  ended:=o.ends_at<=statement_timestamp();
  return jsonb_build_object('enrollment_id',e.id,'enrollment_status',e.status,'offering_ended',ended,
    'attendance_threshold_bps',effective,'terms_threshold_bps',threshold,'session_count',n,'recorded_sessions',recorded,'stale_sessions',stale,
    'scheduled_seconds',scheduled,'attended_seconds',attended,'meets_attendance',meets,
    'rule',rule,'assessments_total',assess_total,'assessments_passed',assess_passed,'meets_assessments',(not need_assess) or assess_passed=assess_total,
    'assignments_total',assign_total,'assignments_passed',assign_passed,'meets_assignments',(not need_assign) or assign_passed=assign_total,
    'eligible',e.status in ('active','completed') and ended and meets and ((not need_assess) or assess_passed=assess_total)
      and ((not need_assign) or assign_passed=assign_total));
end;$$;

-- Offering heading data gains the rule in force.
create or replace function private.certificate_offering_info(target uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not private.has_permission('certificates.issue') then raise exception 'Certificate administration denied' using errcode='42501'; end if;
  select jsonb_build_object('id',o.id,'course_title',c.title,'starts_at',o.starts_at,'ends_at',o.ends_at,'ended',o.ends_at<=statement_timestamp(),'status',o.status,
      'rule',private.certificate_rule_for(o.id))
    into result from public.offerings o join public.courses c on c.id=o.course_id where o.id=target;
  if result is null then raise exception 'Offering unavailable' using errcode='22023'; end if;
  return result;
end;
$$;

-- Saves a new version of a rule. scope: 'default' (target ignored), 'course' (target is the course) or 'offering' (target is the offering).
create function private.certificate_rule_save(scope text,target uuid,min_attendance_bps integer,require_assessments boolean,require_assignments boolean,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; next_version integer; created uuid; the_course uuid; the_offering uuid;
begin
  perform private.lock_training_mutation('certificates.issue');
  clean_reason:=private.require_reason(reason);
  if scope is null or scope not in ('default','course','offering') or min_attendance_bps is null or min_attendance_bps<5000 or min_attendance_bps>10000
    or require_assessments is null or require_assignments is null then
    raise exception 'Invalid rule' using errcode='22023';
  end if;
  if scope='course' then
    if target is null or not exists(select 1 from public.courses where id=target) then raise exception 'Course unavailable' using errcode='22023'; end if;
    the_course:=target;
  elsif scope='offering' then
    if target is null or not exists(select 1 from public.offerings where id=target) then raise exception 'Offering unavailable' using errcode='22023'; end if;
    the_offering:=target;
  end if;
  select coalesce(max(v.version),0)+1 into next_version from private.certificate_rule_versions v
    where v.scope=certificate_rule_save.scope and v.course_id is not distinct from the_course and v.offering_id is not distinct from the_offering;
  insert into private.certificate_rule_versions(scope,course_id,offering_id,version,min_attendance_bps,require_assessments,require_assignments,note,created_by)
    values(certificate_rule_save.scope,the_course,the_offering,next_version,certificate_rule_save.min_attendance_bps,
      certificate_rule_save.require_assessments,certificate_rule_save.require_assignments,clean_reason,auth.uid()) returning id into created;
  perform private.write_audit('certificate.rule_saved',null,clean_reason,jsonb_build_object('rule_id',created,'scope',scope,'course_id',the_course,'offering_id',the_offering,
    'version',next_version,'min_attendance_bps',min_attendance_bps,'require_assessments',require_assessments,'require_assignments',require_assignments));
  return jsonb_build_object('id',created,'version',next_version);
end;$$;

-- Everything the rules page shows: the built-in rule, the default rule, and the latest rule of each course and offering that has its own.
create function private.certificate_rules_read() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_permission('certificates.issue') then raise exception 'Certificate administration denied' using errcode='42501'; end if;
  return jsonb_build_object(
    'built_in',jsonb_build_object('scope','built_in','version',0,'min_attendance_bps',7500,'require_assessments',false,'require_assignments',false),
    'default',(select to_jsonb(x) from (select v.version,v.min_attendance_bps,v.require_assessments,v.require_assignments,v.note,v.created_at
      from private.certificate_rule_versions v where v.scope='default' order by v.version desc limit 1) x),
    'courses',coalesce((select jsonb_agg(to_jsonb(x) order by x.title,x.course_id) from (
      select v.course_id,c.title,v.version,v.min_attendance_bps,v.require_assessments,v.require_assignments,v.note,v.created_at
      from private.certificate_rule_versions v join public.courses c on c.id=v.course_id
      where v.scope='course' and v.version=(select max(m.version) from private.certificate_rule_versions m where m.scope='course' and m.course_id=v.course_id) limit 200) x),'[]'::jsonb),
    'offerings',coalesce((select jsonb_agg(to_jsonb(x) order by x.starts_at desc,x.offering_id) from (
      select v.offering_id,c.title,o.starts_at,o.ends_at,v.version,v.min_attendance_bps,v.require_assessments,v.require_assignments,v.note,v.created_at
      from private.certificate_rule_versions v join public.offerings o on o.id=v.offering_id join public.courses c on c.id=o.course_id
      where v.scope='offering' and v.version=(select max(m.version) from private.certificate_rule_versions m where m.scope='offering' and m.offering_id=v.offering_id) limit 200) x),'[]'::jsonb));
end;$$;

create function public.certificate_rule_save(scope text,target uuid,min_attendance_bps integer,require_assessments boolean,require_assignments boolean,reason text) returns jsonb
  language sql volatile set search_path='' as $$ select private.certificate_rule_save(scope,target,min_attendance_bps,require_assessments,require_assignments,reason); $$;
create function public.certificate_rules_read() returns jsonb language sql stable set search_path='' as $$ select private.certificate_rules_read(); $$;

revoke all on function
  private.certificate_rule_immutable(),private.certificate_rule_for(uuid),
  private.certificate_rule_save(text,uuid,integer,boolean,boolean,text),private.certificate_rules_read(),
  public.certificate_rule_save(text,uuid,integer,boolean,boolean,text),public.certificate_rules_read()
  from public,anon,authenticated,service_role;
grant execute on function
  private.certificate_rule_save(text,uuid,integer,boolean,boolean,text),private.certificate_rules_read(),
  public.certificate_rule_save(text,uuid,integer,boolean,boolean,text),public.certificate_rules_read()
  to authenticated;
commit;

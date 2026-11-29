-- Administrative purge of the demo course «دورة 1» (28 Nov 2026), approved by the owner (RAZ-NEXT-PACKAGES, package 2).
-- Scope: exactly the rows listed in docs/archive/demo-course-1-dev-2026-11-28.json, matched by id. On a database that
-- does not hold them (fresh install, qa, production) this migration changes nothing but the delete guard below.
-- auth.users, public.profiles, staff_role_grants and audit_events are not touched.
--
-- Why a migration and not plain DELETEs: private.offering_terms_versions is append-only (statement trigger rejects every
-- DELETE). The barrier is NOT disabled. It is narrowed: DELETE is now rejected row by row unless the row's id sits in
-- private.terms_purge_allowlist, a table no API role can write. UPDATE and TRUNCATE stay rejected as before.
-- The purge also refuses to run if any learner or learning record hangs off the demo offering.
begin;
create table private.terms_purge_allowlist (
  terms_version_id uuid primary key,
  reason text not null check(char_length(reason) between 8 and 300),
  created_at timestamptz not null default clock_timestamp()
);
alter table private.terms_purge_allowlist enable row level security; alter table private.terms_purge_allowlist force row level security;
revoke all on private.terms_purge_allowlist from public,anon,authenticated,service_role;

create function private.offering_terms_delete_guard() returns trigger language plpgsql set search_path='' as $$
begin
  if exists(select 1 from private.terms_purge_allowlist where terms_version_id=old.id) then return old; end if;
  raise exception 'Audit events are append-only' using errcode='42501';
end;$$;
drop trigger offering_terms_append_only on private.offering_terms_versions;
create trigger offering_terms_append_only before update or truncate on private.offering_terms_versions
  for each statement execute function private.reject_audit_mutation();
create trigger offering_terms_delete_guard before delete on private.offering_terms_versions
  for each row execute function private.offering_terms_delete_guard();

do $purge$
declare
  demo_course constant uuid:='6a43ddd5-f876-4ee7-a482-a7182f5b751f';
  demo_offering constant uuid:='634aa46e-a0eb-4d43-b5af-af0e86f6a103';
  demo_category constant uuid:='3362c4ad-12fd-4e22-acce-ef70963a8949';
  demo_session constant uuid:='f990e306-a1d8-496a-bdc8-9cf546cc08b8';
begin
  if not exists(select 1 from public.courses where id=demo_course and slug='co1' and title='دورة 1') then return; end if;
  if exists(select 1 from public.enrollments where offering_id=demo_offering)
    or exists(select 1 from private.learning_materials where offering_id=demo_offering)
    or exists(select 1 from private.learning_assessments where offering_id=demo_offering)
    or exists(select 1 from private.learning_assignments where offering_id=demo_offering)
    or exists(select 1 from private.learning_feedback_forms where offering_id=demo_offering)
    or exists(select 1 from private.learning_files where offering_id=demo_offering)
    or exists(select 1 from private.offering_trainers where offering_id=demo_offering)
    or exists(select 1 from private.learning_attendance where session_id=demo_session)
    or exists(select 1 from private.session_meeting_links where session_id=demo_session)
    or exists(select 1 from public.offerings where course_id=demo_course and id<>demo_offering)
    or exists(select 1 from private.training_sessions where offering_id=demo_offering and id<>demo_session) then
    raise exception 'Demo course purge aborted: learner or learning records exist' using errcode='23503';
  end if;
  insert into private.terms_purge_allowlist(terms_version_id,reason)
    select id,'Demo course purge approved 2026-11-28' from private.offering_terms_versions where offering_id=demo_offering;
  update public.offerings set terms_version_id=null where id=demo_offering;
  delete from private.offering_terms_versions where offering_id=demo_offering;
  delete from private.training_assignments where offering_id=demo_offering;
  delete from private.training_sessions where id=demo_session;
  delete from public.offerings where id=demo_offering;
  delete from public.courses where id=demo_course;
  delete from private.training_categories k where k.id=demo_category and k.slug='c1' and not exists(select 1 from public.courses c where c.category_id=k.id);
end;
$purge$;
commit;

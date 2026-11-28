-- Covering indexes for the 23 foreign keys the Supabase performance advisor reported (28 Nov 2026).
-- Forward migration, additive only: no table, column or function changes. The tables are small today;
-- the indexes keep deletes/updates on public.profiles, enrollments, offerings and the other referenced
-- tables from scanning these child tables once they grow. Nullable columns get a partial index
-- (`where col is not null`), the same pattern as learning_files_material_idx; a foreign-key check
-- always compares against a non-null value, so the planner can still use it.
-- Not included on purpose: private.audit_events.actor_id (hot append-only table, owner decision pending).
begin;
create index audit_events_target_user_id_idx on private.audit_events(target_user_id) where target_user_id is not null;
create index bootstrap_history_target_user_id_idx on private.bootstrap_history(target_user_id);
create index certificates_issued_by_idx on private.certificates(issued_by);
create index certificates_revoked_by_idx on private.certificates(revoked_by) where revoked_by is not null;
create index learning_assessments_created_by_idx on private.learning_assessments(created_by);
create index learning_assignment_drafts_enrollment_id_idx on private.learning_assignment_drafts(enrollment_id);
create index learning_assignments_created_by_idx on private.learning_assignments(created_by);
create index learning_attendance_revisions_actor_id_idx on private.learning_attendance_revisions(actor_id);
create index learning_feedback_forms_created_by_idx on private.learning_feedback_forms(created_by);
create index learning_files_assignment_id_idx on private.learning_files(assignment_id) where assignment_id is not null;
create index learning_files_enrollment_id_idx on private.learning_files(enrollment_id) where enrollment_id is not null;
create index learning_files_offering_id_idx on private.learning_files(offering_id);
create index learning_files_uploader_idx on private.learning_files(uploader);
create index learning_material_revisions_actor_id_idx on private.learning_material_revisions(actor_id);
create index learning_submission_reviews_actor_id_idx on private.learning_submission_reviews(actor_id);
create index notification_outbox_user_id_idx on private.notification_outbox(user_id);
create index offering_trainers_assigned_by_idx on private.offering_trainers(assigned_by);
create index registration_policies_created_by_idx on private.registration_policies(created_by);
create index registration_settings_policy_id_idx on private.registration_settings(policy_id) where policy_id is not null;
create index revoked_sessions_revoked_by_idx on private.revoked_sessions(revoked_by) where revoked_by is not null;
create index staff_role_grants_granted_by_idx on private.staff_role_grants(granted_by) where granted_by is not null;
create index staff_role_grants_revoked_by_idx on private.staff_role_grants(revoked_by) where revoked_by is not null;
create index support_messages_actor_id_idx on private.support_messages(actor_id);
commit;

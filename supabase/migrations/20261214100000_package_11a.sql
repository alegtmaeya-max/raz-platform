-- Package 11a: no action requires a written reason any more.
-- The audit log keeps who did what, to which item and when; the reason column stays and is simply null when nothing is written.
-- Forward-only. Every replaced function body differs from the one on dev ONLY by the removed reason rule (md5 of the old bodies is in docs/PACKAGE-11A-2026-12-14.md).
-- One shared validator (private.require_reason) enforced the rule for 26 functions, so replacing it releases all of them without touching their bodies.

-- 1. The shared validator: blank means no reason (null); a written reason is trimmed and may not exceed 500 characters.
create or replace function private.require_reason(value text) returns text language plpgsql immutable set search_path='' as $$
begin
  if value is not null and char_length(btrim(value)) > 500 then
    raise exception 'Reason must not exceed 500 characters' using errcode = '22023';
  end if;
  return nullif(btrim(coalesce(value,'')),'');
end;
$$;

-- 2. Functions that checked the reason themselves.
CREATE OR REPLACE FUNCTION private.legal_publish(kind text, expected_revision integer, reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare d private.legal_documents%rowtype; clean_reason text:=nullif(btrim(coalesce(reason,'')),''); latest private.legal_documents%rowtype; next_version integer;
begin
  perform private.legal_admin_check();
  if kind not in ('privacy','terms') or expected_revision is null or char_length(coalesce(clean_reason,'')) > 500 then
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
end;$function$;

CREATE OR REPLACE FUNCTION private.legal_save_draft(kind text, new_title text, new_body text, expected_revision integer, reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare d private.legal_documents%rowtype; clean_reason text:=nullif(btrim(coalesce(reason,'')),''); t text:=btrim(coalesce(new_title,'')); b text:=btrim(coalesce(new_body,''));
begin
  perform private.legal_admin_check();
  if kind not in ('privacy','terms') or expected_revision is null or expected_revision<0
    or char_length(coalesce(clean_reason,'')) > 500 or char_length(t) not between 3 and 180 or char_length(b) not between 20 and 60000 then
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
end;$function$;

CREATE OR REPLACE FUNCTION private.organization_save(new_name text, new_tagline text, new_email text, new_phone text, new_address text, new_hours text, expected_version integer, reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare old private.organization_settings%rowtype; changed text[]:='{}'; clean_reason text:=nullif(btrim(coalesce(reason,'')),'');
begin
  if not private.subject_active() or not (private.has_permission('settings.manage') or private.has_permission('settings.manage')) then
    raise exception 'Administrator access required' using errcode='42501'; end if;
  if char_length(coalesce(clean_reason,'')) > 500 or expected_version is null or new_name is null then raise exception 'Invalid settings' using errcode='22023'; end if;
  select * into old from private.organization_settings where singleton for update;
  if old.version<>expected_version then raise exception 'Stale settings' using errcode='40001'; end if;
  if btrim(new_name)<>old.name then changed:=array_append(changed,'name'); end if;
  if btrim(coalesce(new_tagline,''))<>old.tagline then changed:=array_append(changed,'tagline'); end if;
  if btrim(coalesce(new_email,''))<>old.support_email then changed:=array_append(changed,'support_email'); end if;
  if btrim(coalesce(new_phone,''))<>old.phone then changed:=array_append(changed,'phone'); end if;
  if btrim(coalesce(new_address,''))<>old.address then changed:=array_append(changed,'address'); end if;
  if btrim(coalesce(new_hours,''))<>old.working_hours then changed:=array_append(changed,'working_hours'); end if;
  if cardinality(changed)=0 then return private.organization_public(); end if;
  update private.organization_settings set name=btrim(new_name),tagline=btrim(coalesce(new_tagline,'')),support_email=btrim(coalesce(new_email,'')),
    phone=btrim(coalesce(new_phone,'')),address=btrim(coalesce(new_address,'')),working_hours=btrim(coalesce(new_hours,'')),
    version=version+1,updated_by=auth.uid(),updated_at=clock_timestamp() where singleton;
  perform private.write_audit('organization.settings_saved',null,clean_reason,jsonb_build_object('fields',to_jsonb(changed)));
  return private.organization_public();
end;$function$;

-- 3. Public entry points: reason becomes optional (default null). Bodies and privileges are untouched (CREATE OR REPLACE keeps the ACL).
CREATE OR REPLACE FUNCTION public.activity_close(kind text, target_id uuid, reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$select private.activity_close(kind,target_id,reason);$function$;

CREATE OR REPLACE FUNCTION public.activity_delete(kind text, target_id uuid, expected_version integer, reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$select private.activity_delete(kind,target_id,expected_version,reason);$function$;

CREATE OR REPLACE FUNCTION public.activity_update(kind text, target_id uuid, expected_version integer, changes jsonb, reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$select private.activity_update(kind,target_id,expected_version,changes,reason);$function$;

CREATE OR REPLACE FUNCTION public.admin_revoke_sessions(target_user_id uuid, reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select private.admin_revoke_sessions(target_user_id,reason); $function$;

CREATE OR REPLACE FUNCTION public.admin_set_account_status(target_user_id uuid, enabled boolean, reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select private.admin_set_account_status(target_user_id,enabled,reason); $function$;

CREATE OR REPLACE FUNCTION public.admin_set_role(target_user_id uuid, role_name text, enabled boolean, reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select private.admin_set_role(target_user_id,role_name,enabled,reason); $function$;

CREATE OR REPLACE FUNCTION public.assessment_close(target_assessment uuid, reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$select private.assessment_close(target_assessment,reason);$function$;

CREATE OR REPLACE FUNCTION public.assignment_review(target_submission uuid, expected_version integer, decision text, score integer, comment text, reason text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE sql
 SET search_path TO ''
AS $function$select private.assignment_review(target_submission,expected_version,decision,score,comment,reason);$function$;

CREATE OR REPLACE FUNCTION public.certificate_issue(target_enrollment uuid, reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$select private.certificate_issue(target_enrollment,reason);$function$;

CREATE OR REPLACE FUNCTION public.certificate_issue_all(target_offering uuid, reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select private.certificate_issue_all(target_offering,reason); $function$;

CREATE OR REPLACE FUNCTION public.certificate_resend(target_certificate uuid, reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select private.certificate_resend(target_certificate,reason); $function$;

CREATE OR REPLACE FUNCTION public.certificate_revoke(target_certificate uuid, reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$select private.certificate_revoke(target_certificate,reason);$function$;

CREATE OR REPLACE FUNCTION public.certificate_rule_save(scope text, target uuid, min_attendance_bps integer, require_assessments boolean, require_assignments boolean, reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select private.certificate_rule_save(scope,target,min_attendance_bps,require_assessments,require_assignments,reason); $function$;

CREATE OR REPLACE FUNCTION public.certificate_template_save(target_course uuid, content jsonb, approve boolean, reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select private.certificate_template_save(target_course,content,approve,reason); $function$;

CREATE OR REPLACE FUNCTION public.learning_attendance_save(target_enrollment uuid, target_session uuid, periods jsonb, expected_version integer, reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select private.learning_attendance_save(target_enrollment,target_session,periods,expected_version,reason); $function$;

CREATE OR REPLACE FUNCTION public.learning_material_delete(target_offering uuid, material_id uuid, expected_version integer, reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$select private.learning_material_delete(target_offering,material_id,expected_version,reason);$function$;

CREATE OR REPLACE FUNCTION public.legal_publish(kind text, expected_revision integer, reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$select private.legal_publish(kind,expected_revision,reason);$function$;

CREATE OR REPLACE FUNCTION public.legal_save_draft(kind text, new_title text, new_body text, expected_revision integer, reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$select private.legal_save_draft(kind,new_title,new_body,expected_revision,reason);$function$;

CREATE OR REPLACE FUNCTION public.organization_save(new_name text, new_tagline text, new_email text, new_phone text, new_address text, new_hours text, expected_version integer, reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$select private.organization_save(new_name,new_tagline,new_email,new_phone,new_address,new_hours,expected_version,reason);$function$;

CREATE OR REPLACE FUNCTION public.registration_configure(title text, body text, enabled boolean, expected_version integer, reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select private.registration_configure(title,body,enabled,expected_version,reason); $function$;

CREATE OR REPLACE FUNCTION public.session_delivery_correct(target_session uuid, new_started timestamp with time zone, new_ended timestamp with time zone, trainer uuid, note text, reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$select private.session_delivery_correct(target_session,new_started,new_ended,trainer,note,reason);$function$;

CREATE OR REPLACE FUNCTION public.support_transition(target_ticket uuid, expected_version integer, operation text, reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$select private.support_transition(target_ticket,expected_version,operation,reason);$function$;

CREATE OR REPLACE FUNCTION public.trainer_profile_review(revision_id uuid, approve boolean, reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select private.trainer_profile_review(revision_id,approve,reason); $function$;

CREATE OR REPLACE FUNCTION public.learning_material_edit(target_offering uuid, material_id uuid, title text, body text, url text, published boolean, available_from timestamp with time zone, available_until timestamp with time zone, expected_version integer, reason text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE sql
 SET search_path TO ''
AS $function$select private.learning_material_edit(target_offering,material_id,title,body,url,published,available_from,available_until,expected_version,reason);$function$;

-- 4. Columns that held the reason may now be empty.
alter table private.audit_events alter column reason drop not null;
alter table private.certificates alter column issue_reason drop not null;
alter table private.learning_activity_revisions alter column reason drop not null;
alter table private.learning_attendance_revisions alter column reason drop not null;
alter table private.learning_submission_reviews alter column reason drop not null;
alter table private.offering_trainers alter column reason drop not null;
alter table private.revoked_sessions alter column reason drop not null;
alter table private.session_delivery_revisions alter column reason drop not null;
alter table private.certificate_template_versions alter column note drop not null;
alter table private.certificate_rule_versions alter column note drop not null;

-- 5. Length rules become "empty, or at most 500 characters" (previously 3 to 500). terms_purge_allowlist is not an action reason and is not touched.
alter table private.access_subjects drop constraint access_subjects_status_reason_check, add constraint access_subjects_status_reason_check check (char_length(status_reason) <= 500);
alter table private.audit_events drop constraint audit_events_reason_check, add constraint audit_events_reason_check check (char_length(reason) <= 500);
alter table private.certificates drop constraint certificates_issue_reason_check, add constraint certificates_issue_reason_check check (char_length(btrim(issue_reason)) <= 500);
alter table private.certificates drop constraint certificates_revoke_reason_check, add constraint certificates_revoke_reason_check check (char_length(btrim(revoke_reason)) <= 500);
alter table private.learning_activity_revisions drop constraint learning_activity_revisions_reason_check, add constraint learning_activity_revisions_reason_check check (char_length(btrim(reason)) <= 500);
alter table private.learning_submission_reviews drop constraint learning_submission_reviews_reason_check, add constraint learning_submission_reviews_reason_check check (char_length(btrim(reason)) <= 500);
alter table private.offering_trainers drop constraint offering_trainers_reason_check, add constraint offering_trainers_reason_check check (char_length(reason) <= 500);
alter table private.revoked_sessions drop constraint revoked_sessions_reason_check, add constraint revoked_sessions_reason_check check (char_length(reason) <= 500);
alter table private.session_delivery_revisions drop constraint session_delivery_revisions_reason_check, add constraint session_delivery_revisions_reason_check check (char_length(btrim(reason)) <= 500);
alter table private.staff_role_grants drop constraint staff_role_grants_grant_reason_check, add constraint staff_role_grants_grant_reason_check check (char_length(grant_reason) <= 500);
alter table private.staff_role_grants drop constraint staff_role_grants_revoke_reason_check, add constraint staff_role_grants_revoke_reason_check check (char_length(revoke_reason) <= 500);
alter table private.certificate_template_versions drop constraint certificate_template_versions_note_check, add constraint certificate_template_versions_note_check check (char_length(btrim(note)) <= 500);
alter table private.certificate_rule_versions drop constraint certificate_rule_versions_note_check, add constraint certificate_rule_versions_note_check check (char_length(btrim(note)) <= 500);
alter table private.trainer_profile_revisions drop constraint trainer_profile_revisions_review_reason_check, add constraint trainer_profile_revisions_review_reason_check check (char_length(btrim(review_reason)) <= 500);

-- 6. Revoking a certificate and returning a trainer profile no longer need a reason / note.
alter table private.certificates drop constraint certificates_check, add constraint certificates_check check (
  (status = 'issued' and revoked_at is null and revoked_by is null and revoke_reason is null)
  or (status = 'revoked' and revoked_at is not null and revoked_by is not null));
alter table private.trainer_profile_revisions drop constraint trainer_profile_revisions_check, add constraint trainer_profile_revisions_check check (
  (status in ('pending','superseded') and reviewed_by is null and reviewed_at is null and review_reason is null)
  or (status = 'approved' and reviewed_by is not null and reviewed_at is not null)
  or (status = 'returned' and reviewed_by is not null and reviewed_at is not null));

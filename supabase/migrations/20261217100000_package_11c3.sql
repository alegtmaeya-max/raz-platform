-- Package 11C-3: a closed activity disappears for learners who never worked on it, and deleted materials can be listed for restore.
-- Forward-only; nothing here is applied by the executor. Two function bodies are replaced (md5 of prosrc proven against live dev) and one
-- read-only function is added.
--
-- Hidden only from the learner's LIST: a learner with a submission, a saved draft, an attempt or a feedback response still sees the item
-- exactly as before, editors/trainers see everything, and no report reads these two functions, so reports are unchanged.
begin;

-- private.activity_workspace: live prosrc md5 8fb303e1e492a341634b7be2bdc66b5d before this package. The only differences are the extra
-- `is_open or <learner has work>` conditions on the assignments and feedback lists.
CREATE OR REPLACE FUNCTION private.activity_workspace(target_offering uuid, learner_only boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare editor boolean;e uuid;
begin
  if not private.subject_active() or learner_only is null then raise exception 'Learning access denied' using errcode='42501';end if;
  editor:=not learner_only and private.learning_editor(target_offering);
  select id into e from public.enrollments where offering_id=target_offering and learner_id=auth.uid() and status in ('active','completed');
  if not editor and e is null then raise exception 'Learning access denied' using errcode='42501';end if;
  return jsonb_build_object('can_edit',editor,
    'assignments',coalesce((select jsonb_agg((to_jsonb(a)-array['instructions','created_by']) order by a.due_at,a.id) from private.learning_assignments a where a.offering_id=target_offering and (editor or (a.available_from<=statement_timestamp() and (a.is_open or exists(select 1 from private.learning_submissions s where s.assignment_id=a.id and s.enrollment_id=e) or exists(select 1 from private.learning_assignment_drafts d where d.assignment_id=a.id and d.enrollment_id=e))))),'[]'),
    'feedback',coalesce((select jsonb_agg((to_jsonb(f)-'created_by')||jsonb_build_object('own_rating',case when not editor then (select r.rating from private.learning_feedback_responses r where r.form_id=f.id and r.enrollment_id=e) else null end,
      'summary',case when editor then (select jsonb_build_object('responses',count(*),'average',avg(r.rating),'distribution',jsonb_build_array(count(*) filter(where r.rating=1),count(*) filter(where r.rating=2),count(*) filter(where r.rating=3),count(*) filter(where r.rating=4),count(*) filter(where r.rating=5))) from private.learning_feedback_responses r where r.form_id=f.id) else null end) order by f.created_at,f.id)
      from private.learning_feedback_forms f where f.offering_id=target_offering and (editor or (f.available_from<=statement_timestamp() and (f.is_open or exists(select 1 from private.learning_feedback_responses r where r.form_id=f.id and r.enrollment_id=e))))),'[]'));
end;$function$
;

-- private.assessment_workspace: live prosrc md5 9bb9d682fa878ec9f5e35ce77e8dfb55 before this package. The only difference is the extra
-- `is_open or <learner has an attempt>` condition on the assessments list.
CREATE OR REPLACE FUNCTION private.assessment_workspace(target_offering uuid, learner_only boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare editor boolean;own_id uuid;
begin
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501';end if;
  if learner_only is null then raise exception 'Viewer mode required' using errcode='22023';end if;
  editor:=not learner_only and private.learning_editor(target_offering);
  select id into own_id from public.enrollments where offering_id=target_offering and learner_id=auth.uid() and status in ('active','completed');
  if not editor and own_id is null then raise exception 'Assessment access denied' using errcode='42501';end if;
  return jsonb_build_object('can_edit',editor,
    'assessments',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'title',a.title,'instructions',a.instructions,'duration_minutes',a.duration_minutes,'max_attempts',a.max_attempts,'pass_bps',a.pass_bps,'available_from',a.available_from,'available_until',a.available_until,'is_open',a.is_open,'version',a.version,'instructions_edited_at',a.instructions_edited_at,'learner_work',editor and exists(select 1 from private.learning_attempts w where w.assessment_id=a.id),
      'question_count',jsonb_array_length(a.questions),'questions',case when editor then a.questions when exists(select 1 from private.learning_attempts t where t.assessment_id=a.id and t.enrollment_id=own_id and t.status='in_progress' and t.deadline>statement_timestamp()) then (select jsonb_agg(q.value-'correct' order by q.ordinality) from jsonb_array_elements(a.questions) with ordinality q) else '[]'::jsonb end) order by a.created_at,a.id)
      from private.learning_assessments a where a.offering_id=target_offering and (editor or (a.available_from<=statement_timestamp() and (a.is_open or exists(select 1 from private.learning_attempts w2 where w2.assessment_id=a.id and w2.enrollment_id=own_id))))),'[]'),
    'attempts',coalesce((select jsonb_agg((to_jsonb(t)-'answers')||jsonb_build_object('status',case when t.status='in_progress' and t.deadline<=statement_timestamp() then 'expired' else t.status end,
      'draft',case when not editor and t.enrollment_id=own_id and t.status='in_progress' and t.deadline>statement_timestamp() then (select jsonb_build_object('answers',d.answers,'version',d.version,'updated_at',d.updated_at) from private.learning_attempt_drafts d where d.attempt_id=t.id) else null end) order by t.started_at,t.id)
      from private.learning_attempts t join private.learning_assessments a on a.id=t.assessment_id where a.offering_id=target_offering and (editor or t.enrollment_id=own_id)),'[]'));
end;$function$
;

-- Deleted materials of one offering, for the «المواد المحذوفة» section. Editors only; title, version and deletion time only (no body,
-- link or files). Restoring goes through the existing learning_material_restore, which returns the material as an unpublished draft.
create function private.learning_materials_deleted(target_offering uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501'; end if;
  if target_offering is null or not private.learning_editor(target_offering) then raise exception 'Learning access denied' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'title',m.title,'version',m.version,'deleted_at',m.deleted_at) order by m.deleted_at desc,m.id)
    from private.learning_materials m where m.offering_id=target_offering and m.deleted_at is not null),'[]'::jsonb);
end;$$;
create function public.learning_materials_deleted(target_offering uuid) returns jsonb language sql stable set search_path='' as $$select private.learning_materials_deleted(target_offering);$$;

revoke all on function private.learning_materials_deleted(uuid), public.learning_materials_deleted(uuid) from public,anon,authenticated,service_role;
grant execute on function private.learning_materials_deleted(uuid), public.learning_materials_deleted(uuid) to authenticated;

commit;

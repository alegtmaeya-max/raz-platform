-- Package 11C-1: delete-or-archive for categories, courses, offerings, sessions, activities, materials and accounts.
-- Database only: no screen calls these functions yet (11C-2). Forward-only; nothing here is applied by the executor.
--
-- Shape shared by every entity:
--   x_delete_preview(id)                                  read-only plan: what would happen right now and why
--   x_delete_or_archive(id, expected_version, reason)     re-checks under the lock, then deletes or archives (reason is optional)
-- A plan is {entity,id,version,action,blockers,refusals,will_remove,will_archive}; action is delete | archive | refuse.
--   blockers  = reasons a real delete is not possible (rows that must be kept), each {key,count}
--   refusals  = reasons nothing may happen at all (the action is refused, not downgraded to archive)
-- Keys are stable tokens; 11C-2 turns them into Arabic.
begin;

create function private.preview_items(items jsonb) returns jsonb language sql immutable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('key',e.key,'count',e.value::bigint) order by e.key),'[]'::jsonb)
  from jsonb_each_text(items) e where e.value::bigint>0;
$$;
create function private.delete_plan(entity text,target uuid,version integer,action text,blockers jsonb,refusals jsonb,will_remove jsonb,will_archive jsonb)
returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object('entity',entity,'id',target,'version',version,'action',action,'blockers',blockers,'refusals',refusals,
    'will_remove',will_remove,'will_archive',will_archive);
$$;

-- ---- 1. Categories -------------------------------------------------------------------------------------------------------
create function private.training_category_delete_preview(target uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare k private.training_categories%rowtype; blockers jsonb; refusals jsonb:='[]'::jsonb; act text;
begin
  if not private.has_permission('training.manage') then raise exception 'Training administration access denied' using errcode='42501'; end if;
  select * into k from private.training_categories c where c.id=target;
  if not found then raise exception 'Training record unavailable' using errcode='22023'; end if;
  blockers:=private.preview_items(jsonb_build_object('courses',(select count(*) from public.courses c where c.category_id=target)));
  if jsonb_array_length(blockers)>0 then
    refusals:=case when not k.active then private.preview_items(jsonb_build_object('already_archived',1))
      else private.preview_items(jsonb_build_object('published_courses',(select count(*) from public.courses c where c.category_id=target and c.status='published'))) end;
  end if;
  act:=case when jsonb_array_length(blockers)=0 then 'delete' when jsonb_array_length(refusals)>0 then 'refuse' else 'archive' end;
  return private.delete_plan('category',target,k.version,act,blockers,refusals,'[]'::jsonb,'[]'::jsonb);
end;$$;

create function private.training_category_delete_or_archive(target uuid,expected_version integer,reason text default null) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; k private.training_categories%rowtype; plan jsonb;
begin
  perform private.lock_training_mutation('training.manage'); clean_reason:=private.require_reason(reason);
  select * into k from private.training_categories c where c.id=target for update;
  if not found then raise exception 'Training record unavailable' using errcode='22023'; end if;
  if expected_version is distinct from k.version then raise exception 'Training record changed; reload' using errcode='40001'; end if;
  plan:=private.training_category_delete_preview(target);
  if plan->>'action'='delete' then
    delete from private.training_categories c where c.id=target;
    perform private.write_audit('training.category.deleted',null,clean_reason,jsonb_build_object('entity_id',target,'version',k.version,'snapshot',to_jsonb(k)));
    return jsonb_build_object('result','deleted','plan',plan);
  elsif plan->>'action'='archive' then
    update private.training_categories c set active=false,version=c.version+1 where c.id=target;
    perform private.write_audit('training.category.archived',null,clean_reason,jsonb_build_object('entity_id',target,'version',k.version+1));
    return jsonb_build_object('result','archived','plan',plan);
  end if;
  return jsonb_build_object('result','refused','plan',plan);
end;$$;

-- ---- 2. Sessions ---------------------------------------------------------------------------------------------------------
create function private.training_session_delete_preview(target uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare s private.training_sessions%rowtype; o public.offerings%rowtype; blockers jsonb; refusals jsonb; removal jsonb; act text; other_active integer;
begin
  if not private.has_permission('training.manage') then raise exception 'Training administration access denied' using errcode='42501'; end if;
  select * into s from private.training_sessions x where x.id=target;
  if not found then raise exception 'Training record unavailable' using errcode='22023'; end if;
  select * into o from public.offerings x where x.id=s.offering_id;
  other_active:=(select count(*) from private.training_sessions x where x.offering_id=s.offering_id and x.active and x.id<>target);
  blockers:=private.preview_items(jsonb_build_object(
    'attendance',(select count(*) from private.learning_attendance a where a.session_id=target),
    'deliveries',(select count(*) from private.session_deliveries d where d.session_id=target)
      +(select count(*) from private.session_delivery_revisions r where r.session_id=target)));
  -- The schedule of an offering that has enrolments, or that is archived, is changed only through the enrolment-change workflow.
  refusals:=private.preview_items(jsonb_build_object(
    'offering_archived',(o.status='archived')::int,
    'occupied_offering',(private.training_occupied(o.id)>0)::int,
    'last_session',(o.status in ('published','closed') and s.active and other_active=0)::int));
  if jsonb_array_length(blockers)>0 and not s.active then refusals:=refusals||private.preview_items(jsonb_build_object('already_cancelled',1)); end if;
  removal:=private.preview_items(jsonb_build_object('meeting_links',(select count(*) from private.session_meeting_links l where l.session_id=target)));
  act:=case when jsonb_array_length(refusals)>0 then 'refuse' when jsonb_array_length(blockers)=0 then 'delete' else 'archive' end;
  return private.delete_plan('session',target,s.version,act,blockers,refusals,removal,'[]'::jsonb);
end;$$;

create function private.training_session_delete_or_archive(target uuid,expected_version integer,reason text default null) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; s private.training_sessions%rowtype; plan jsonb; parent uuid;
begin
  perform private.lock_training_mutation('training.manage'); clean_reason:=private.require_reason(reason);
  select * into s from private.training_sessions x where x.id=target for update;
  if not found then raise exception 'Training record unavailable' using errcode='22023'; end if;
  if expected_version is distinct from s.version then raise exception 'Training record changed; reload' using errcode='40001'; end if;
  parent:=s.offering_id;
  perform 1 from public.offerings o where o.id=parent for update;
  plan:=private.training_session_delete_preview(target);
  if plan->>'action'='refuse' then return jsonb_build_object('result','refused','plan',plan); end if;
  if plan->>'action'='delete' then
    delete from private.session_meeting_links l where l.session_id=target;
    delete from private.training_sessions x where x.id=target;
  else
    update private.training_sessions x set active=false,version=x.version+1 where x.id=target;
  end if;
  update public.offerings o set version=o.version+1 where o.id=parent;
  perform private.training_assert_schedule(parent);
  if exists(select 1 from public.offerings o where o.id=parent and o.status in ('published','closed')) then perform private.training_assert_offering(parent); end if;
  perform private.write_audit('training.session.'||case plan->>'action' when 'delete' then 'deleted' else 'archived' end,null,clean_reason,
    jsonb_build_object('entity_id',target,'offering_id',parent,'version',s.version,'snapshot',to_jsonb(s)));
  return jsonb_build_object('result',case plan->>'action' when 'delete' then 'deleted' else 'archived' end,'plan',plan);
end;$$;

-- Restoring a category or a cancelled session (courses and offerings are restored by training_transition: archived -> draft).
create function private.training_restore(entity text,target uuid,expected_version integer,reason text default null) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; k private.training_categories%rowtype; s private.training_sessions%rowtype; parent uuid;
begin
  perform private.lock_training_mutation('training.manage'); clean_reason:=private.require_reason(reason);
  if entity='category' then
    select * into k from private.training_categories c where c.id=target for update;
    if not found then raise exception 'Training record unavailable' using errcode='22023'; end if;
    if expected_version is distinct from k.version then raise exception 'Training record changed; reload' using errcode='40001'; end if;
    if k.active then return jsonb_build_object('result','unchanged'); end if;
    update private.training_categories c set active=true,version=c.version+1 where c.id=target;
    perform private.write_audit('training.category.restored',null,clean_reason,jsonb_build_object('entity_id',target,'version',k.version+1));
  elsif entity='session' then
    select * into s from private.training_sessions x where x.id=target for update;
    if not found then raise exception 'Training record unavailable' using errcode='22023'; end if;
    if expected_version is distinct from s.version then raise exception 'Training record changed; reload' using errcode='40001'; end if;
    if s.active then return jsonb_build_object('result','unchanged'); end if;
    parent:=s.offering_id;
    if not exists(select 1 from public.offerings o where o.id=parent and o.status<>'archived') then raise exception 'Editable offering required' using errcode='23514'; end if;
    if private.training_occupied(parent)>0 then raise exception 'Occupied offering schedule requires the future enrollment change workflow' using errcode='23514'; end if;
    update private.training_sessions x set active=true,version=x.version+1 where x.id=target;
    update public.offerings o set version=o.version+1 where o.id=parent;
    perform private.training_assert_schedule(parent);
    perform private.write_audit('training.session.restored',null,clean_reason,jsonb_build_object('entity_id',target,'offering_id',parent,'version',s.version+1));
  else raise exception 'Unsupported restore entity' using errcode='22023'; end if;
  return jsonb_build_object('result','restored');
end;$$;

-- ---- 3. Offerings --------------------------------------------------------------------------------------------------------
-- What keeps an offering from being deleted, and what goes with it. Materials (and their immutable revisions), stored files,
-- delivered sessions, any enrolment and certificate settings are history that must stay, so they block a real delete.
-- A published or closed offering is archived first; only a draft or an archived offering is ever deleted.
create function private.offering_delete_state(target uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare o public.offerings%rowtype; blockers jsonb; removal jsonb;
begin
  select * into o from public.offerings x where x.id=target;
  if not found then raise exception 'Training record unavailable' using errcode='22023'; end if;
  blockers:=private.preview_items(jsonb_build_object(
    'enrollments',(select count(*) from public.enrollments e where e.offering_id=target),
    'live_status',(o.status in ('published','closed'))::int,
    'deliveries',(select count(*) from private.session_deliveries d join private.training_sessions s on s.id=d.session_id where s.offering_id=target)
      +(select count(*) from private.session_delivery_revisions r join private.training_sessions s on s.id=r.session_id where s.offering_id=target),
    'materials',(select count(*) from private.learning_materials m where m.offering_id=target),
    'files',(select count(*) from private.learning_files f where f.offering_id=target),
    'certificate_settings',(select count(*) from private.certificate_rule_versions v where v.offering_id=target)));
  removal:=private.preview_items(jsonb_build_object(
    'sessions',(select count(*) from private.training_sessions s where s.offering_id=target),
    'meeting_links',(select count(*) from private.session_meeting_links l join private.training_sessions s on s.id=l.session_id where s.offering_id=target),
    'trainer_assignments',(select count(*) from private.training_assignments a where a.offering_id=target),
    'trainer_grants',(select count(*) from private.offering_trainers t where t.offering_id=target),
    'terms_versions',(select count(*) from private.offering_terms_versions v where v.offering_id=target),
    'assignments',(select count(*) from private.learning_assignments a where a.offering_id=target),
    'assessments',(select count(*) from private.learning_assessments a where a.offering_id=target),
    'feedback_forms',(select count(*) from private.learning_feedback_forms f where f.offering_id=target)));
  return jsonb_build_object('blockers',blockers,'will_remove',removal,'status',o.status,'version',o.version,'course_id',o.course_id);
end;$$;

-- Removes the offering and what hangs off it. Callers have already shown that nothing in offering_delete_state().blockers exists.
create function private.offering_delete_rows(target uuid) returns void
language plpgsql volatile security definer set search_path='' as $$
begin
  perform set_config('raz.activity_edit','on',true);
  delete from private.learning_assignments x where x.offering_id=target;
  delete from private.learning_assessments x where x.offering_id=target;
  delete from private.learning_feedback_forms x where x.offering_id=target;
  perform set_config('raz.activity_edit','off',true);
  delete from private.session_meeting_links l where l.session_id in (select s.id from private.training_sessions s where s.offering_id=target);
  delete from private.training_sessions x where x.offering_id=target;
  delete from private.training_assignments x where x.offering_id=target;
  delete from private.offering_trainers x where x.offering_id=target;
  -- offering_terms_versions is append-only; the delete guard admits only ids on this allowlist (see purge_demo_course_one).
  insert into private.terms_purge_allowlist(terms_version_id,reason)
    select v.id,'Offering deleted through the delete action' from private.offering_terms_versions v where v.offering_id=target on conflict do nothing;
  -- An archived offering is read-only, so it is reopened as a draft in the same statement that releases its terms.
  update public.offerings o set terms_version_id=null,status=case when o.status='archived' then 'draft' else o.status end where o.id=target;
  delete from private.offering_terms_versions v where v.offering_id=target;
  delete from public.offerings o where o.id=target;
end;$$;

create function private.training_offering_delete_preview(target uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare st jsonb; refusals jsonb:='[]'::jsonb; act text;
begin
  if not private.has_permission('training.manage') then raise exception 'Training administration access denied' using errcode='42501'; end if;
  st:=private.offering_delete_state(target);
  if jsonb_array_length(st->'blockers')>0 and st->>'status'='archived' then refusals:=private.preview_items(jsonb_build_object('already_archived',1)); end if;
  act:=case when jsonb_array_length(refusals)>0 then 'refuse' when jsonb_array_length(st->'blockers')=0 then 'delete' else 'archive' end;
  return private.delete_plan('offering',target,(st->>'version')::integer,act,st->'blockers',refusals,
    case when act='delete' then st->'will_remove' else '[]'::jsonb end,'[]'::jsonb);
end;$$;

create function private.training_offering_delete_or_archive(target uuid,expected_version integer,reason text default null) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; o public.offerings%rowtype; plan jsonb;
begin
  perform private.lock_training_mutation('training.manage'); clean_reason:=private.require_reason(reason);
  select * into o from public.offerings x where x.id=target for update;
  if not found then raise exception 'Training record unavailable' using errcode='22023'; end if;
  if expected_version is distinct from o.version then raise exception 'Training record changed; reload' using errcode='40001'; end if;
  plan:=private.training_offering_delete_preview(target);
  if plan->>'action'='delete' then
    perform private.offering_delete_rows(target);
    perform private.write_audit('training.offering.deleted',null,clean_reason,jsonb_build_object('entity_id',target,'course_id',o.course_id,'version',o.version,
      'removed',plan->'will_remove','snapshot',to_jsonb(o)));
    return jsonb_build_object('result','deleted','plan',plan);
  elsif plan->>'action'='archive' then
    perform private.training_transition('offering',target,expected_version,'archived',reason);
    return jsonb_build_object('result','archived','plan',plan);
  end if;
  return jsonb_build_object('result','refused','plan',plan);
end;$$;

-- ---- 4. Courses ----------------------------------------------------------------------------------------------------------
-- A course is deleted together with its offerings when every one of them can be deleted. Otherwise it is archived together with
-- its offerings in one transaction, unless a published offering that has not ended still holds pending or active learners.
create function private.course_delete_state(target uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare c public.courses%rowtype; off record; st jsonb; stuck integer:=0; running integer:=0; total integer:=0; live integer:=0; to_archive integer:=0;
begin
  select * into c from public.courses x where x.id=target;
  if not found then raise exception 'Training record unavailable' using errcode='22023'; end if;
  for off in select o.id,o.status,o.ends_at from public.offerings o where o.course_id=target loop
    total:=total+1; st:=private.offering_delete_state(off.id);
    if jsonb_array_length(st->'blockers')>0 then stuck:=stuck+1; end if;
    if off.status<>'archived' then to_archive:=to_archive+1; end if;
    if off.status in ('published','closed') and off.ends_at>clock_timestamp()
      and exists(select 1 from public.enrollments e where e.offering_id=off.id and e.status in ('pending','active')) then running:=running+1; end if;
  end loop;
  return jsonb_build_object('status',c.status,'version',c.version,'offerings',total,'offerings_not_deletable',stuck,'offerings_to_archive',to_archive,
    'running_with_learners',running,
    'certificate_settings',(select count(*) from private.certificate_rule_versions v where v.course_id=target)
      +(select count(*) from private.certificate_template_versions v where v.course_id=target),
    'sessions',(select count(*) from private.training_sessions s join public.offerings o on o.id=s.offering_id where o.course_id=target));
end;$$;

create function private.training_course_delete_preview(target uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare st jsonb; blockers jsonb; refusals jsonb; removal jsonb:='[]'::jsonb; archiving jsonb:='[]'::jsonb; act text;
begin
  if not private.has_permission('training.manage') then raise exception 'Training administration access denied' using errcode='42501'; end if;
  st:=private.course_delete_state(target);
  blockers:=private.preview_items(jsonb_build_object('offerings_not_deletable',(st->>'offerings_not_deletable')::int,
    'course_published',(st->>'status'='published')::int,'certificate_settings',(st->>'certificate_settings')::int));
  refusals:=private.preview_items(jsonb_build_object('running_with_learners',(st->>'running_with_learners')::int));
  if jsonb_array_length(blockers)>0 and st->>'status'='archived' then refusals:=refusals||private.preview_items(jsonb_build_object('already_archived',1)); end if;
  act:=case when jsonb_array_length(refusals)>0 then 'refuse' when jsonb_array_length(blockers)=0 then 'delete' else 'archive' end;
  if act='delete' then removal:=private.preview_items(jsonb_build_object('offerings',(st->>'offerings')::int,'sessions',(st->>'sessions')::int)); end if;
  if act='archive' then archiving:=private.preview_items(jsonb_build_object('offerings',(st->>'offerings_to_archive')::int,'course',(st->>'status'<>'archived')::int)); end if;
  return private.delete_plan('course',target,(st->>'version')::integer,act,blockers,refusals,removal,archiving);
end;$$;

create function private.training_course_delete_or_archive(target uuid,expected_version integer,reason text default null) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; c public.courses%rowtype; plan jsonb; off record; deleted_offerings integer:=0;
begin
  perform private.lock_training_mutation('training.manage'); clean_reason:=private.require_reason(reason);
  select * into c from public.courses x where x.id=target for update;
  if not found then raise exception 'Training record unavailable' using errcode='22023'; end if;
  if expected_version is distinct from c.version then raise exception 'Training record changed; reload' using errcode='40001'; end if;
  perform 1 from public.offerings o where o.course_id=target for update;
  plan:=private.training_course_delete_preview(target);
  if plan->>'action'='delete' then
    for off in select o.id from public.offerings o where o.course_id=target loop
      perform private.offering_delete_rows(off.id); deleted_offerings:=deleted_offerings+1;
    end loop;
    delete from public.courses x where x.id=target;
    perform private.write_audit('training.course.deleted',null,clean_reason,jsonb_build_object('entity_id',target,'version',c.version,
      'offerings_deleted',deleted_offerings,'snapshot',to_jsonb(c)));
    return jsonb_build_object('result','deleted','plan',plan);
  elsif plan->>'action'='archive' then
    for off in select o.id,o.version from public.offerings o where o.course_id=target and o.status<>'archived' order by o.id loop
      perform private.training_transition('offering',off.id,off.version,'archived',reason);
    end loop;
    if c.status<>'archived' then perform private.training_transition('course',target,expected_version,'archived',reason); end if;
    return jsonb_build_object('result','archived','plan',plan);
  end if;
  return jsonb_build_object('result','refused','plan',plan);
end;$$;

-- ---- 5. Assignments, assessments, feedback forms and materials -----------------------------------------------------------
create function private.activity_delete_preview(kind text,target_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare offering uuid; v integer; open_now boolean; blockers jsonb; refusals jsonb:='[]'::jsonb; act text;
begin
  if kind is null or kind not in ('assignment','feedback','assessment') then raise exception 'Unknown activity' using errcode='22023'; end if;
  if kind='assignment' then select x.offering_id,x.version,x.is_open into offering,v,open_now from private.learning_assignments x where x.id=target_id;
  elsif kind='feedback' then select x.offering_id,x.version,x.is_open into offering,v,open_now from private.learning_feedback_forms x where x.id=target_id;
  else select x.offering_id,x.version,x.is_open into offering,v,open_now from private.learning_assessments x where x.id=target_id; end if;
  if offering is null then raise exception 'Activity unavailable' using errcode='22023'; end if;
  if not private.learning_editor(offering) then raise exception 'Learning editor denied' using errcode='42501'; end if;
  blockers:=case kind
    when 'assignment' then private.preview_items(jsonb_build_object(
      'submissions',(select count(*) from private.learning_submissions x where x.assignment_id=target_id),
      'drafts',(select count(*) from private.learning_assignment_drafts x where x.assignment_id=target_id),
      'files',(select count(*) from private.learning_files x where x.assignment_id=target_id)))
    when 'feedback' then private.preview_items(jsonb_build_object('responses',(select count(*) from private.learning_feedback_responses x where x.form_id=target_id)))
    else private.preview_items(jsonb_build_object('attempts',(select count(*) from private.learning_attempts x where x.assessment_id=target_id))) end;
  if jsonb_array_length(blockers)>0 and not open_now then refusals:=private.preview_items(jsonb_build_object('already_closed',1)); end if;
  act:=case when jsonb_array_length(blockers)=0 then 'delete' when jsonb_array_length(refusals)>0 then 'refuse' else 'close' end;
  return private.delete_plan(kind,target_id,v,act,blockers,refusals,'[]'::jsonb,'[]'::jsonb);
end;$$;

-- Deletes an untouched activity, closes one that has learner work (closing keeps every result and the learners' own submissions).
create function private.activity_delete_or_close(kind text,target_id uuid,expected_version integer,reason text default null) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare plan jsonb; offering uuid;
begin
  plan:=private.activity_delete_preview(kind,target_id);
  offering:=case kind when 'assignment' then (select x.offering_id from private.learning_assignments x where x.id=target_id)
    when 'feedback' then (select x.offering_id from private.learning_feedback_forms x where x.id=target_id)
    else (select x.offering_id from private.learning_assessments x where x.id=target_id) end;
  perform private.learning_lock(offering);
  plan:=private.activity_delete_preview(kind,target_id);
  if expected_version is distinct from (plan->>'version')::integer then raise exception 'Activity changed; reload' using errcode='40001'; end if;
  if plan->>'action'='delete' then
    perform private.activity_delete(kind,target_id,expected_version,reason);
    return jsonb_build_object('result','deleted','plan',plan);
  elsif plan->>'action'='close' then
    if kind='assessment' then perform private.assessment_close(target_id,reason); else perform private.activity_close(kind,target_id,reason); end if;
    return jsonb_build_object('result','closed','plan',plan);
  end if;
  return jsonb_build_object('result','refused','plan',plan);
end;$$;

create function private.activity_reopen(kind text,target_id uuid,reason text default null) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare offering uuid; clean_reason text; changed boolean;
begin
  if kind is null or kind not in ('assignment','feedback','assessment') then raise exception 'Unknown activity' using errcode='22023'; end if;
  offering:=case kind when 'assignment' then (select x.offering_id from private.learning_assignments x where x.id=target_id)
    when 'feedback' then (select x.offering_id from private.learning_feedback_forms x where x.id=target_id)
    else (select x.offering_id from private.learning_assessments x where x.id=target_id) end;
  if offering is null then raise exception 'Activity unavailable' using errcode='22023'; end if;
  perform private.learning_lock(offering); clean_reason:=private.require_reason(reason);
  if kind='assignment' then update private.learning_assignments set is_open=true where id=target_id and not is_open;
  elsif kind='feedback' then update private.learning_feedback_forms set is_open=true where id=target_id and not is_open;
  else update private.learning_assessments set is_open=true where id=target_id and not is_open; end if;
  changed:=found;
  if changed then perform private.write_audit('learning.'||kind||'_reopened',null,clean_reason,jsonb_build_object('activity_id',target_id,'offering_id',offering)); end if;
  return jsonb_build_object('result',case when changed then 'reopened' else 'unchanged' end);
end;$$;

create function private.learning_material_restore(target_offering uuid,material_id uuid,expected_version integer,reason text default null) returns void
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; row private.learning_materials%rowtype;
begin
  perform private.learning_lock(target_offering); clean_reason:=private.require_reason(reason);
  select * into row from private.learning_materials m where m.id=material_id and m.offering_id=target_offering and m.deleted_at is not null for update;
  if not found then raise exception 'Material unavailable' using errcode='22023'; end if;
  if row.version is distinct from expected_version then raise exception 'Activity changed; reload' using errcode='40001'; end if;
  -- Restored as an unpublished draft: it reaches learners again only when an editor publishes it.
  update private.learning_materials m set deleted_at=null,published=false,version=m.version+1 where m.id=row.id returning * into row;
  insert into private.learning_material_revisions(material_id,version,snapshot,actor_id) values(row.id,row.version,to_jsonb(row),auth.uid());
  perform private.write_audit('learning.material_restored',null,clean_reason,jsonb_build_object('material_id',row.id,'offering_id',target_offering,'version',row.version));
end;$$;

-- ---- 6. Accounts ---------------------------------------------------------------------------------------------------------
-- A third account state, «archived»: the person cannot sign in (every access check reads status='active'), the name stays on
-- records and certificates, and lists hide the account unless the «archived» filter is chosen. «disabled» stays the temporary stop.
alter table private.access_subjects drop constraint access_subjects_status_check,
  add constraint access_subjects_status_check check (status in ('active','disabled','archived'));

-- Entering or leaving «archived» is allowed only inside the archive/restore functions below, so the older enable/disable path
-- cannot quietly turn an archived account back on.
create function private.guard_account_archive() returns trigger language plpgsql set search_path='' as $$
begin
  if new.status is distinct from old.status and (new.status='archived' or old.status='archived')
    and coalesce(current_setting('raz.account_archive',true),'')<>'on' then
    raise exception 'Archive and restore accounts through the archive action' using errcode='23514';
  end if;
  return new;
end;$$;
create trigger guard_account_archive before update of status on private.access_subjects
  for each row execute function private.guard_account_archive();

-- Consent records are append-only. Deleting a never-used account must remove its own sign-up acceptances, so the delete guard is
-- narrowed exactly as for offering terms: a row may go only when its account sits on an allowlist no API role can write.
create table private.account_purge_allowlist (
  user_id uuid primary key,
  reason text not null check(char_length(reason) between 8 and 300),
  created_at timestamptz not null default clock_timestamp()
);
alter table private.account_purge_allowlist enable row level security; alter table private.account_purge_allowlist force row level security;
revoke all on private.account_purge_allowlist from public,anon,authenticated,service_role;
create function private.legal_acceptances_delete_guard() returns trigger language plpgsql set search_path='' as $$
begin
  if exists(select 1 from private.account_purge_allowlist a where a.user_id=old.user_id) then return old; end if;
  raise exception 'Audit events are append-only' using errcode='42501';
end;$$;
drop trigger legal_acceptances_immutable on private.legal_acceptances;
create trigger legal_acceptances_immutable before update or truncate on private.legal_acceptances
  for each statement execute function private.reject_audit_mutation();
create trigger legal_acceptances_delete_guard before delete on private.legal_acceptances
  for each row execute function private.legal_acceptances_delete_guard();

-- What a real delete may remove together with the account: rows that exist for every account and carry no history of their own.
-- Every OTHER row that points at the person (found from pg_constraint, so a table added later blocks deletion until it is classified
-- here) means the account has activity and is archived instead.
create function private.admin_user_delete_state(target uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare fk record; n bigint; found_rows jsonb:='{}'::jsonb; removal jsonb;
begin
  for fk in
    select distinct c.conrelid::regclass::text as tbl,a.attname::text as col
    from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and a.attnum=any(c.conkey)
    where c.contype='f' and c.confdeltype<>'c'
      and c.confrelid in ('auth.users'::regclass,'public.profiles'::regclass,'private.access_subjects'::regclass)
      and c.conrelid not in ('private.access_subjects'::regclass,'public.profiles'::regclass)
      and split_part(c.conrelid::regclass::text,'.',1) in ('public','private')
      and not (c.conrelid::regclass::text in ('private.legal_acceptances','private.notification_outbox') and a.attname='user_id')
      and not (c.conrelid::regclass::text='private.revoked_sessions' and a.attname='user_id')
    order by 1,2
  loop
    execute format('select count(*) from %s where %I=$1',fk.tbl,fk.col) into n using target;
    if n>0 then found_rows:=found_rows||jsonb_build_object(fk.tbl||'.'||fk.col,n); end if;
  end loop;
  removal:=private.preview_items(jsonb_build_object(
    'legal_acceptances',(select count(*) from private.legal_acceptances x where x.user_id=target),
    'notifications',(select count(*) from private.notification_outbox x where x.user_id=target),
    'revoked_sessions',(select count(*) from private.revoked_sessions x where x.user_id=target)));
  return jsonb_build_object('blockers',private.preview_items(found_rows),'will_remove',removal);
end;$$;

create function private.admin_user_delete_preview(target uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare st text; ver bigint; found_state jsonb; refusals jsonb:='[]'::jsonb; act text;
begin
  if not private.has_permission('users.manage') then raise exception 'Administrative access denied' using errcode='42501'; end if;
  select s.status,s.authz_version into st,ver from private.access_subjects s where s.user_id=target;
  if not found then raise exception 'Account unavailable' using errcode='22023'; end if;
  found_state:=private.admin_user_delete_state(target);
  refusals:=private.preview_items(jsonb_build_object('self',(target=auth.uid())::int,
    'already_archived',(st='archived' and jsonb_array_length(found_state->'blockers')>0)::int));
  act:=case when jsonb_array_length(refusals)>0 then 'refuse' when jsonb_array_length(found_state->'blockers')=0 then 'delete' else 'archive' end;
  return jsonb_build_object('entity','user','id',target,'version',ver,'status',st,'action',act,'blockers',found_state->'blockers','refusals',refusals,
    'will_remove',case when act='delete' then found_state->'will_remove' else '[]'::jsonb end,'will_archive','[]'::jsonb);
end;$$;

-- Step 2 of 4 in the delete flow (the Edge function runs: preview -> prepare -> data -> Auth delete). The account is disabled and its
-- sessions are revoked first, so whatever happens next it cannot act. The audit rows written by this flow carry the id in details and
-- never in target_user_id, because that column is a foreign key to the account that is about to disappear.
create function private.admin_user_delete_prepare(target uuid,reason text default null) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; plan jsonb;
begin
  perform private.lock_admin_mutation('users.manage'); perform private.users_rate_limit(); clean_reason:=private.require_reason(reason);
  if target is null then raise exception 'Account unavailable' using errcode='22023'; end if;
  if not exists(select 1 from private.access_subjects s where s.user_id=target) then
    -- A repeated request after the data step already ran: only the Auth user is left to remove.
    if exists(select 1 from private.audit_events a where a.action='users.delete_data' and a.details->>'user_id'=target::text) then
      return jsonb_build_object('state','data_removed'); end if;
    raise exception 'Account unavailable' using errcode='22023';
  end if;
  perform private.users_guard_target(target);
  plan:=private.admin_user_delete_preview(target);
  if plan->>'action'<>'delete' then raise exception 'Account has activity; archive it instead' using errcode='23514',hint='RAZ_ACCOUNT_HAS_ACTIVITY'; end if;
  update private.access_subjects s set status='disabled',status_reason=clean_reason,authz_version=s.authz_version+1,updated_at=now()
    where s.user_id=target and s.status<>'disabled';
  insert into private.revoked_sessions(session_id,user_id,revoked_by,reason)
    select x.id,x.user_id,auth.uid(),clean_reason from auth.sessions x where x.user_id=target on conflict(session_id) do nothing;
  perform private.write_audit('users.delete_prepared',null,clean_reason,jsonb_build_object('user_id',target));
  return jsonb_build_object('state','prepared','plan',plan);
end;$$;

-- Step 3 of 4: one transaction removes the account's own rows. Auth cannot delete the user while access_subjects still points at it.
create function private.admin_user_delete_data(target uuid,reason text default null) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; plan jsonb; status_now text; removed jsonb;
begin
  perform private.lock_admin_mutation('users.manage'); perform private.users_rate_limit(); clean_reason:=private.require_reason(reason);
  select s.status into status_now from private.access_subjects s where s.user_id=target for update;
  if not found then raise exception 'Account unavailable' using errcode='22023'; end if;
  perform private.users_guard_target(target);
  if status_now<>'disabled' then raise exception 'Prepare the account before removing its data' using errcode='23514'; end if;
  plan:=private.admin_user_delete_preview(target);
  if plan->>'action'<>'delete' then raise exception 'Account has activity; archive it instead' using errcode='23514',hint='RAZ_ACCOUNT_HAS_ACTIVITY'; end if;
  removed:=plan->'will_remove';
  insert into private.account_purge_allowlist(user_id,reason) values(target,'Account delete action');
  delete from private.legal_acceptances x where x.user_id=target;
  delete from private.notification_outbox x where x.user_id=target;
  delete from private.revoked_sessions x where x.user_id=target;
  delete from private.access_subjects x where x.user_id=target;
  delete from public.profiles x where x.id=target;
  perform private.write_audit('users.delete_data',null,clean_reason,jsonb_build_object('user_id',target,'removed',removed));
  return jsonb_build_object('state','data_removed');
end;$$;

-- Archive: the account stops working and leaves the lists, but nothing is removed. The Edge function bans the Auth user right after.
create function private.admin_user_archive(target uuid,reason text default null) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; old_status text; revoked_count integer;
begin
  perform private.lock_admin_mutation('users.manage'); perform private.users_rate_limit(); clean_reason:=private.require_reason(reason);
  perform private.users_guard_target(target);
  select s.status into old_status from private.access_subjects s where s.user_id=target for update;
  if old_status='archived' then return jsonb_build_object('result','unchanged'); end if;
  if exists(select 1 from private.staff_role_grants g where g.user_id=target and g.role_name='system_admin' and g.revoked_at is null)
    and not exists(select 1 from private.eligible_system_administrators() e(user_id) where e.user_id<>target) then
    raise exception 'Cannot archive the last active system administrator' using errcode='23514'; end if;
  perform set_config('raz.account_archive','on',true);
  update private.access_subjects s set status='archived',status_reason=clean_reason,authz_version=s.authz_version+1,updated_at=now() where s.user_id=target;
  perform set_config('raz.account_archive','off',true);
  insert into private.revoked_sessions(session_id,user_id,revoked_by,reason)
    select x.id,x.user_id,auth.uid(),clean_reason from auth.sessions x where x.user_id=target on conflict(session_id) do nothing;
  get diagnostics revoked_count=row_count;
  perform private.write_audit('sessions.revoke_all',target,clean_reason,jsonb_build_object('count',revoked_count));
  perform private.write_audit('accounts.archive',target,clean_reason,jsonb_build_object('before',old_status,'after','archived'));
  return jsonb_build_object('result','archived');
end;$$;

create function private.admin_user_unarchive(target uuid,reason text default null) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; old_status text;
begin
  perform private.lock_admin_mutation('users.manage'); perform private.users_rate_limit(); clean_reason:=private.require_reason(reason);
  perform private.users_guard_target(target);
  select s.status into old_status from private.access_subjects s where s.user_id=target for update;
  -- A repeated request after the Auth ban could not be lifted: nothing to change in the database, the Edge function lifts the ban.
  if old_status='active' then return jsonb_build_object('result','unchanged'); end if;
  if old_status is distinct from 'archived' then raise exception 'Account is not archived' using errcode='23514'; end if;
  perform set_config('raz.account_archive','on',true);
  update private.access_subjects s set status='active',status_reason=clean_reason,authz_version=s.authz_version+1,updated_at=now() where s.user_id=target;
  perform set_config('raz.account_archive','off',true);
  perform private.write_audit('accounts.restore',target,clean_reason,jsonb_build_object('before','archived','after','active'));
  return jsonb_build_object('result','restored');
end;$$;

-- ---- 7. Lists: archived accounts are hidden unless the «archived» filter is chosen ----------------------------------------
-- For learners the status filter is an ENROLMENT status; the value 'archived' switches the list to archived accounts only.
-- admin_users_search: replaces the live body (d755846f8065f35673b5682c4e40c331 = md5 of prosrc before this package)
CREATE OR REPLACE FUNCTION private.admin_users_search(search_text text DEFAULT ''::text, kind text DEFAULT 'all'::text, role_filter text DEFAULT ''::text, status_filter text DEFAULT 'all'::text, page_number integer DEFAULT 1, page_size integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare clean_search text; search_pattern text; result jsonb;
begin
  if not private.has_permission('users.view') then raise exception 'Administrative access denied' using errcode='42501'; end if;
  if search_text is null or char_length(search_text)>160 or page_number is null or page_number<1 or page_size is null
    or page_size<1 or page_size>100 or kind not in ('all','staff','trainee','trainer')
    or status_filter not in ('all','active','disabled','archived') or role_filter is null or char_length(role_filter)>41 then
    raise exception 'Invalid user search or page' using errcode='22023';
  end if;
  clean_search:=btrim(search_text);
  search_pattern:='%'||replace(replace(replace(clean_search,E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_')||'%';
  with matching as materialized (
    select s.user_id,p.full_name,u.email::text as email,u.phone::text as phone,s.status,s.created_at,u.last_sign_in_at,s.must_change_password,
      coalesce((select array_agg(g.role_name order by g.role_name) from private.staff_role_grants g
        where g.user_id=s.user_id and g.revoked_at is null),array[]::text[]) as roles
      from private.access_subjects s join public.profiles p on p.id=s.user_id join auth.users u on u.id=s.user_id
      where u.deleted_at is null
        and (clean_search='' or p.full_name ilike search_pattern escape E'\\' or u.email ilike search_pattern escape E'\\'
          or u.phone ilike search_pattern escape E'\\' or s.user_id::text=lower(clean_search))
        and ((status_filter='all' and s.status<>'archived') or s.status=status_filter)
  ), filtered as (
    select m.* from matching m
    where (kind='all'
        or (kind='staff' and cardinality(m.roles)>0)
        or (kind='trainee' and cardinality(m.roles)=0)
        or (kind='trainer' and 'trainer'=any(m.roles)))
      and (role_filter='' or role_filter=any(m.roles))
  ), page as (
    select f.* from filtered f order by f.created_at desc,f.user_id
      limit page_size offset ((page_number::bigint-1)*page_size::bigint)
  )
  select jsonb_build_object(
    'users',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc,x.user_id) from page x),'[]'::jsonb),
    'total',(select count(*) from filtered),'page',page_number,'page_size',page_size) into result;
  return result;
end;
$function$
;

-- admin_trainees_export: replaces the live body (7f3a1ea4371d6d73f88f65706bafaa72 = md5 of prosrc before this package)
CREATE OR REPLACE FUNCTION private.admin_trainees_export(search_text text DEFAULT ''::text, status_filter text DEFAULT 'all'::text)
 RETURNS TABLE(full_name text, email text, phone text, status text, created_at timestamp with time zone, last_sign_in_at timestamp with time zone, enrollments integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare clean_search text; search_pattern text; exported integer;
begin
  if not private.has_permission('users.view') then raise exception 'Administrative access denied' using errcode='42501'; end if;
  if search_text is null or char_length(search_text)>160 or status_filter not in ('all','active','disabled','archived') then
    raise exception 'Invalid export request' using errcode='22023';
  end if;
  if (select count(*) from private.audit_events a where a.actor_id=auth.uid() and a.action='users.export'
      and a.created_at>now()-interval '10 minutes')>=5 then
    raise exception 'Export temporarily limited' using errcode='PT429';
  end if;
  clean_search:=btrim(search_text);
  search_pattern:='%'||replace(replace(replace(clean_search,E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_')||'%';
  create temporary table if not exists pg_temp.trainee_export(full_name text,email text,phone text,status text,created_at timestamptz,last_sign_in_at timestamptz,enrollments integer) on commit drop;
  truncate pg_temp.trainee_export;
  insert into pg_temp.trainee_export
    select p.full_name,u.email::text,u.phone::text,s.status,s.created_at,u.last_sign_in_at,
      (select count(*)::int from public.enrollments en where en.learner_id=s.user_id)
    from private.access_subjects s join public.profiles p on p.id=s.user_id join auth.users u on u.id=s.user_id
    where u.deleted_at is null
      and not exists(select 1 from private.staff_role_grants g where g.user_id=s.user_id and g.revoked_at is null)
      and ((status_filter='all' and s.status<>'archived') or s.status=status_filter)
      and (clean_search='' or p.full_name ilike search_pattern escape E'\\' or u.email ilike search_pattern escape E'\\'
        or u.phone ilike search_pattern escape E'\\')
    order by s.created_at desc,s.user_id limit 5000;
  select count(*) into exported from pg_temp.trainee_export;
  perform private.write_audit('users.export',null,'تصدير قائمة المتدربين',jsonb_build_object('rows',exported));
  return query select * from pg_temp.trainee_export;
end;
$function$
;

-- learner_matches: replaces the live body (bb90db34e59f8122f3eb0cc63dfe8015 = md5 of prosrc before this package)
CREATE OR REPLACE FUNCTION private.learner_matches(search_text text, course_filter uuid, offering_filter uuid, status_filter text)
 RETURNS TABLE(user_id uuid, sort_name text, full_name text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare clean_search text:=btrim(coalesce(search_text,'')); search_pattern text;
begin
  search_pattern:='%'||replace(replace(replace(clean_search,E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_')||'%';
  return query
    select s.user_id,lower(coalesce(p.full_name,'')),p.full_name,s.created_at
    from private.access_subjects s join public.profiles p on p.id=s.user_id join auth.users u on u.id=s.user_id
    where u.deleted_at is null
      and ((status_filter='archived') = (s.status='archived'))
      and (not exists(select 1 from private.staff_role_grants g where g.user_id=s.user_id and g.revoked_at is null)
        or exists(select 1 from public.enrollments se where se.learner_id=s.user_id))
      and (clean_search='' or p.full_name ilike search_pattern escape E'\\' or u.email ilike search_pattern escape E'\\'
        or p.phone ilike search_pattern escape E'\\' or u.phone ilike search_pattern escape E'\\' or s.user_id::text=lower(clean_search))
      and ((course_filter is null and offering_filter is null and status_filter in ('','archived')) or exists(
        select 1 from public.enrollments e join public.offerings o on o.id=e.offering_id
        where e.learner_id=s.user_id and (course_filter is null or o.course_id=course_filter)
          and (offering_filter is null or e.offering_id=offering_filter) and (status_filter in ('','archived') or e.status=status_filter)));
end;$function$
;

-- learners_valid_filters: replaces the live body (a40cb6381fbb2ccef6f0ab637cfb8119 = md5 of prosrc before this package)
CREATE OR REPLACE FUNCTION private.learners_valid_filters(search_text text, course_filter uuid, offering_filter uuid, status_filter text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select search_text is not null and char_length(search_text)<=160 and status_filter is not null
    and status_filter in ('','pending','active','completed','cancelled','archived');
$function$
;

-- ---- 8. Public wrappers and grants -------------------------------------------------------------------------------------------
create function public.training_category_delete_preview(target uuid) returns jsonb language sql volatile set search_path='' as $$select private.training_category_delete_preview(target);$$;
create function public.training_category_delete_or_archive(target uuid,expected_version integer,reason text default null) returns jsonb language sql volatile set search_path='' as $$select private.training_category_delete_or_archive(target,expected_version,reason);$$;
create function public.training_course_delete_preview(target uuid) returns jsonb language sql volatile set search_path='' as $$select private.training_course_delete_preview(target);$$;
create function public.training_course_delete_or_archive(target uuid,expected_version integer,reason text default null) returns jsonb language sql volatile set search_path='' as $$select private.training_course_delete_or_archive(target,expected_version,reason);$$;
create function public.training_offering_delete_preview(target uuid) returns jsonb language sql volatile set search_path='' as $$select private.training_offering_delete_preview(target);$$;
create function public.training_offering_delete_or_archive(target uuid,expected_version integer,reason text default null) returns jsonb language sql volatile set search_path='' as $$select private.training_offering_delete_or_archive(target,expected_version,reason);$$;
create function public.training_session_delete_preview(target uuid) returns jsonb language sql volatile set search_path='' as $$select private.training_session_delete_preview(target);$$;
create function public.training_session_delete_or_archive(target uuid,expected_version integer,reason text default null) returns jsonb language sql volatile set search_path='' as $$select private.training_session_delete_or_archive(target,expected_version,reason);$$;
create function public.training_restore(entity text,target uuid,expected_version integer,reason text default null) returns jsonb language sql volatile set search_path='' as $$select private.training_restore(entity,target,expected_version,reason);$$;
create function public.activity_delete_preview(kind text,target_id uuid) returns jsonb language sql volatile set search_path='' as $$select private.activity_delete_preview(kind,target_id);$$;
create function public.activity_delete_or_close(kind text,target_id uuid,expected_version integer,reason text default null) returns jsonb language sql volatile set search_path='' as $$select private.activity_delete_or_close(kind,target_id,expected_version,reason);$$;
create function public.activity_reopen(kind text,target_id uuid,reason text default null) returns jsonb language sql volatile set search_path='' as $$select private.activity_reopen(kind,target_id,reason);$$;
create function public.learning_material_restore(target_offering uuid,material_id uuid,expected_version integer,reason text default null) returns void language sql volatile set search_path='' as $$select private.learning_material_restore(target_offering,material_id,expected_version,reason);$$;
create function public.admin_user_delete_preview(target uuid) returns jsonb language sql volatile set search_path='' as $$select private.admin_user_delete_preview(target);$$;
create function public.admin_user_delete_prepare(target uuid,reason text default null) returns jsonb language sql volatile set search_path='' as $$select private.admin_user_delete_prepare(target,reason);$$;
create function public.admin_user_delete_data(target uuid,reason text default null) returns jsonb language sql volatile set search_path='' as $$select private.admin_user_delete_data(target,reason);$$;
create function public.admin_user_archive(target uuid,reason text default null) returns jsonb language sql volatile set search_path='' as $$select private.admin_user_archive(target,reason);$$;
create function public.admin_user_unarchive(target uuid,reason text default null) returns jsonb language sql volatile set search_path='' as $$select private.admin_user_unarchive(target,reason);$$;

revoke all on function private.training_category_delete_preview(uuid),
  private.training_category_delete_or_archive(uuid,integer,text),
  private.training_course_delete_preview(uuid),
  private.training_course_delete_or_archive(uuid,integer,text),
  private.training_offering_delete_preview(uuid),
  private.training_offering_delete_or_archive(uuid,integer,text),
  private.training_session_delete_preview(uuid),
  private.training_session_delete_or_archive(uuid,integer,text),
  private.training_restore(text,uuid,integer,text),
  private.activity_delete_preview(text,uuid),
  private.activity_delete_or_close(text,uuid,integer,text),
  private.activity_reopen(text,uuid,text),
  private.learning_material_restore(uuid,uuid,integer,text),
  private.admin_user_delete_preview(uuid),
  private.admin_user_delete_prepare(uuid,text),
  private.admin_user_delete_data(uuid,text),
  private.admin_user_archive(uuid,text),
  private.admin_user_unarchive(uuid,text),
  public.training_category_delete_preview(uuid),
  public.training_category_delete_or_archive(uuid,integer,text),
  public.training_course_delete_preview(uuid),
  public.training_course_delete_or_archive(uuid,integer,text),
  public.training_offering_delete_preview(uuid),
  public.training_offering_delete_or_archive(uuid,integer,text),
  public.training_session_delete_preview(uuid),
  public.training_session_delete_or_archive(uuid,integer,text),
  public.training_restore(text,uuid,integer,text),
  public.activity_delete_preview(text,uuid),
  public.activity_delete_or_close(text,uuid,integer,text),
  public.activity_reopen(text,uuid,text),
  public.learning_material_restore(uuid,uuid,integer,text),
  public.admin_user_delete_preview(uuid),
  public.admin_user_delete_prepare(uuid,text),
  public.admin_user_delete_data(uuid,text),
  public.admin_user_archive(uuid,text),
  public.admin_user_unarchive(uuid,text),
  private.preview_items(jsonb),
  private.delete_plan(text,uuid,integer,text,jsonb,jsonb,jsonb,jsonb),
  private.offering_delete_state(uuid),
  private.offering_delete_rows(uuid),
  private.course_delete_state(uuid),
  private.admin_user_delete_state(uuid),
  private.guard_account_archive(),
  private.legal_acceptances_delete_guard()
  from public,anon,authenticated,service_role;
-- The API roles reach the entity functions only through the public wrappers; the account steps run from the admin-users Edge function as the signed-in administrator.
grant execute on function private.training_category_delete_preview(uuid),
  private.training_category_delete_or_archive(uuid,integer,text),
  private.training_course_delete_preview(uuid),
  private.training_course_delete_or_archive(uuid,integer,text),
  private.training_offering_delete_preview(uuid),
  private.training_offering_delete_or_archive(uuid,integer,text),
  private.training_session_delete_preview(uuid),
  private.training_session_delete_or_archive(uuid,integer,text),
  private.training_restore(text,uuid,integer,text),
  private.activity_delete_preview(text,uuid),
  private.activity_delete_or_close(text,uuid,integer,text),
  private.activity_reopen(text,uuid,text),
  private.learning_material_restore(uuid,uuid,integer,text),
  private.admin_user_delete_preview(uuid),
  private.admin_user_delete_prepare(uuid,text),
  private.admin_user_delete_data(uuid,text),
  private.admin_user_archive(uuid,text),
  private.admin_user_unarchive(uuid,text),
  public.training_category_delete_preview(uuid),
  public.training_category_delete_or_archive(uuid,integer,text),
  public.training_course_delete_preview(uuid),
  public.training_course_delete_or_archive(uuid,integer,text),
  public.training_offering_delete_preview(uuid),
  public.training_offering_delete_or_archive(uuid,integer,text),
  public.training_session_delete_preview(uuid),
  public.training_session_delete_or_archive(uuid,integer,text),
  public.training_restore(text,uuid,integer,text),
  public.activity_delete_preview(text,uuid),
  public.activity_delete_or_close(text,uuid,integer,text),
  public.activity_reopen(text,uuid,text),
  public.learning_material_restore(uuid,uuid,integer,text),
  public.admin_user_delete_preview(uuid),
  public.admin_user_delete_prepare(uuid,text),
  public.admin_user_delete_data(uuid,text),
  public.admin_user_archive(uuid,text),
  public.admin_user_unarchive(uuid,text)
  to authenticated;

commit;

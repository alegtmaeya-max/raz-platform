-- Package 10a-2, items 3 and 4: editing and deleting learning items after they are added, and result tables.
-- Rules in one place:
--   * An assignment, a quiz (assessment), a rating form or a material can be edited by an assigned trainer or an administrator (private.learning_editor).
--   * Before any learner work exists every field can change. After it, only the title, the instructions, an EXTENDED deadline/availability end, an EARLIER
--     availability start and a HIGHER number of allowed submissions/attempts may change. Questions, correct answers, full score and pass score are locked.
--   * Every edit is a new version: the full snapshot, the changed fields and the reason are kept (private.learning_activity_revisions) and audited.
--   * An item is deleted only when no learner work exists; a material is hidden (soft delete) because its revisions and files are kept.
--   * Results (summary, learner table, per-question) are read by the same editors and only for their own offering.
-- Forward-only. Existing rows keep their values; version starts at 1.
begin;

alter table private.learning_assignments add column version integer not null default 1 check(version>0),
  add column edited_at timestamptz, add column instructions_edited_at timestamptz;
alter table private.learning_feedback_forms add column version integer not null default 1 check(version>0),
  add column edited_at timestamptz, add column instructions_edited_at timestamptz;
alter table private.learning_assessments add column version integer not null default 1 check(version>0),
  add column edited_at timestamptz, add column instructions_edited_at timestamptz;
alter table private.learning_materials add column deleted_at timestamptz, add column edited_at timestamptz;

create table private.learning_activity_revisions (
  kind text not null check(kind in ('assignment','feedback','assessment')),
  activity_id uuid not null,version integer not null check(version>0),
  snapshot jsonb not null,changed_fields text[] not null,reason text not null check(char_length(btrim(reason)) between 3 and 500),
  actor_id uuid not null references public.profiles(id),created_at timestamptz not null default clock_timestamp(),
  primary key(kind,activity_id,version)
);
create index learning_activity_revisions_actor_id_idx on private.learning_activity_revisions(actor_id);
alter table private.learning_activity_revisions enable row level security;
alter table private.learning_activity_revisions force row level security;
revoke all on private.learning_activity_revisions from public,anon,authenticated,service_role;
create trigger learning_activity_revisions_immutable before update or delete or truncate on private.learning_activity_revisions
  for each statement execute function private.reject_audit_mutation();

-- The two guards that made published items immutable now let the audited edit and delete functions through (a transaction-local switch that only they set).
create or replace function private.protect_learning_activity() returns trigger language plpgsql set search_path='' as $$
begin
  if current_setting('raz.activity_edit',true)='on' then if tg_op='DELETE' then return old; end if; return new; end if;
  if tg_op<>'UPDATE' then raise exception 'Published activity is immutable' using errcode='42501';end if;
  if (to_jsonb(new)-'is_open') is distinct from (to_jsonb(old)-'is_open') then raise exception 'Published activity is immutable' using errcode='42501';end if;
  return new;
end;$$;
create or replace function private.protect_assessment_history() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_table_name='learning_assessments' and current_setting('raz.activity_edit',true)='on' then if tg_op='DELETE' then return old; end if; return new; end if;
  if tg_op<>'UPDATE' then raise exception 'Assessment history is immutable' using errcode='42501'; end if;
  if tg_table_name='learning_assessments' then
    if to_jsonb(new)-'is_open' is distinct from to_jsonb(old)-'is_open' then raise exception 'Published assessment is immutable' using errcode='42501';end if;
  else
    if old.status<>'in_progress' or new.status='in_progress' or
      (to_jsonb(new)-array['status','answers','correct_count','total_count','passed','submitted_at']) is distinct from
      (to_jsonb(old)-array['status','answers','correct_count','total_count','passed','submitted_at']) then
      raise exception 'Attempt history is immutable' using errcode='42501';
    end if;
  end if;
  return new;
end;$$;

create function private.assessment_validate_questions(questions jsonb) returns void
language plpgsql immutable set search_path='' as $$
declare q jsonb;c jsonb;
begin
  if questions is null or jsonb_typeof(questions)<>'array' or jsonb_array_length(questions) not between 1 and 30 then raise exception 'Invalid questions' using errcode='22023';end if;
  for q in select value from jsonb_array_elements(questions) loop
    if jsonb_typeof(q)<>'object' or (q-array['text','choices','correct'])<>'{}'::jsonb or jsonb_typeof(q->'text') is distinct from 'string'
      or char_length(btrim(q->>'text')) not between 2 and 2000 or jsonb_typeof(q->'choices') is distinct from 'array'
      or jsonb_typeof(q->'correct') is distinct from 'number' then raise exception 'Invalid question' using errcode='22023';end if;
    if jsonb_array_length(q->'choices') not between 2 and 6 or (q->>'correct') !~ '^[0-5]$'
      or (q->>'correct')::integer>=jsonb_array_length(q->'choices') then raise exception 'Invalid choices' using errcode='22023';end if;
    for c in select value from jsonb_array_elements(q->'choices') loop
      if jsonb_typeof(c)<>'string' or char_length(btrim(c#>>'{}')) not between 1 and 500 then raise exception 'Invalid choice' using errcode='22023';end if;
    end loop;
    if (select count(distinct btrim(value#>>'{}')) from jsonb_array_elements(q->'choices'))<>jsonb_array_length(q->'choices') then raise exception 'Duplicate choices' using errcode='22023';end if;
  end loop;
end;$$;

-- One function edits all three kinds: the kind decides the editable fields and which of them survive learner work.
create function private.activity_update(kind text,target_id uuid,expected_version integer,changes jsonb,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text;offering uuid;allowed text[];after_work text[];used boolean;changed text[];k text;stamp timestamptz:=clock_timestamp();
  a private.learning_assignments%rowtype;na private.learning_assignments%rowtype;
  f private.learning_feedback_forms%rowtype;nf private.learning_feedback_forms%rowtype;
  s private.learning_assessments%rowtype;ns private.learning_assessments%rowtype;
  old_row jsonb;new_row jsonb;new_version integer;
begin
  if kind is null or kind not in ('assignment','feedback','assessment') or changes is null or jsonb_typeof(changes)<>'object' or expected_version is null then
    raise exception 'Invalid edit' using errcode='22023';end if;
  clean_reason:=private.require_reason(reason);
  offering:=case kind when 'assignment' then (select x.offering_id from private.learning_assignments x where x.id=target_id)
    when 'feedback' then (select x.offering_id from private.learning_feedback_forms x where x.id=target_id)
    else (select x.offering_id from private.learning_assessments x where x.id=target_id) end;
  if offering is null then raise exception 'Activity unavailable' using errcode='22023';end if;
  perform private.learning_lock(offering);
  if kind='assignment' then
    allowed:=array['title','instructions','available_from','due_at','max_submissions','max_score','pass_score'];
    after_work:=array['title','instructions','available_from','due_at','max_submissions'];
    select * into a from private.learning_assignments x where x.id=target_id for update;
    if a.version is distinct from expected_version then raise exception 'Activity changed; reload' using errcode='40001';end if;
    used:=exists(select 1 from private.learning_submissions x where x.assignment_id=a.id) or exists(select 1 from private.learning_assignment_drafts x where x.assignment_id=a.id)
      or exists(select 1 from private.learning_files x where x.assignment_id=a.id);
    na:=jsonb_populate_record(a,changes);old_row:=to_jsonb(a);new_row:=to_jsonb(na);
  elsif kind='feedback' then
    allowed:=array['title','question','available_from','available_until'];
    after_work:=array['title','available_from','available_until'];
    select * into f from private.learning_feedback_forms x where x.id=target_id for update;
    if f.version is distinct from expected_version then raise exception 'Activity changed; reload' using errcode='40001';end if;
    used:=exists(select 1 from private.learning_feedback_responses x where x.form_id=f.id);
    nf:=jsonb_populate_record(f,changes);old_row:=to_jsonb(f);new_row:=to_jsonb(nf);
  else
    allowed:=array['title','instructions','questions','duration_minutes','max_attempts','pass_bps','available_from','available_until'];
    after_work:=array['title','instructions','available_from','available_until','max_attempts'];
    select * into s from private.learning_assessments x where x.id=target_id for update;
    if s.version is distinct from expected_version then raise exception 'Activity changed; reload' using errcode='40001';end if;
    used:=exists(select 1 from private.learning_attempts x where x.assessment_id=s.id);
    ns:=jsonb_populate_record(s,changes);old_row:=to_jsonb(s);new_row:=to_jsonb(ns);
  end if;
  if exists(select 1 from jsonb_object_keys(changes) x where x<>all(allowed)) then raise exception 'Unknown field' using errcode='22023';end if;
  changed:=array(select x from jsonb_object_keys(changes) x where (new_row->x) is distinct from (old_row->x) order by x);
  if cardinality(changed)=0 then raise exception 'No changes' using errcode='22023';end if;
  if kind='assessment' and 'questions'=any(changed) then perform private.assessment_validate_questions(ns.questions);end if;
  if used then
    foreach k in array changed loop
      if k<>all(after_work) then raise exception 'Field locked after learner work: %',k using errcode='23514';end if;
    end loop;
    -- Only widen: a later deadline/end, an earlier start, more submissions or attempts.
    if kind='assignment' and (na.due_at<a.due_at or na.available_from>a.available_from or na.max_submissions<a.max_submissions) then
      raise exception 'Dates may only be extended after learner work' using errcode='23514';end if;
    if kind='feedback' and (nf.available_until<f.available_until or nf.available_from>f.available_from) then
      raise exception 'Dates may only be extended after learner work' using errcode='23514';end if;
    if kind='assessment' and (ns.available_until<s.available_until or ns.available_from>s.available_from or ns.max_attempts<s.max_attempts) then
      raise exception 'Dates may only be extended after learner work' using errcode='23514';end if;
  end if;
  perform set_config('raz.activity_edit','on',true);
  if kind='assignment' then
    update private.learning_assignments x set title=btrim(na.title),instructions=btrim(na.instructions),available_from=na.available_from,due_at=na.due_at,
      max_submissions=na.max_submissions,max_score=na.max_score,pass_score=na.pass_score,version=a.version+1,edited_at=stamp,
      instructions_edited_at=case when 'instructions'=any(changed) then stamp else a.instructions_edited_at end where x.id=a.id returning * into na;
    new_row:=to_jsonb(na);new_version:=na.version;
  elsif kind='feedback' then
    update private.learning_feedback_forms x set title=btrim(nf.title),question=btrim(nf.question),available_from=nf.available_from,available_until=nf.available_until,
      version=f.version+1,edited_at=stamp,instructions_edited_at=case when 'question'=any(changed) then stamp else f.instructions_edited_at end where x.id=f.id returning * into nf;
    new_row:=to_jsonb(nf);new_version:=nf.version;
  else
    update private.learning_assessments x set title=btrim(ns.title),instructions=ns.instructions,questions=ns.questions,duration_minutes=ns.duration_minutes,
      max_attempts=ns.max_attempts,pass_bps=ns.pass_bps,available_from=ns.available_from,available_until=ns.available_until,version=s.version+1,edited_at=stamp,
      instructions_edited_at=case when 'instructions'=any(changed) then stamp else s.instructions_edited_at end where x.id=s.id returning * into ns;
    new_row:=to_jsonb(ns);new_version:=ns.version;
  end if;
  perform set_config('raz.activity_edit','off',true);
  insert into private.learning_activity_revisions(kind,activity_id,version,snapshot,changed_fields,reason,actor_id)
    values(kind,target_id,new_version,new_row,changed,clean_reason,auth.uid());
  perform private.write_audit('learning.'||kind||'_edited',null,clean_reason,jsonb_build_object('activity_id',target_id,'offering_id',offering,'version',new_version,
    'changed_fields',to_jsonb(changed),'after_learner_work',used));
  return jsonb_build_object('id',target_id,'version',new_version,'changed_fields',to_jsonb(changed));
end;$$;

-- Delete only an item nobody has worked on; the last snapshot stays in the revisions and the audit.
create function private.activity_delete(kind text,target_id uuid,expected_version integer,reason text) returns void
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text;offering uuid;current_version integer;snapshot jsonb;
begin
  if kind is null or kind not in ('assignment','feedback','assessment') or expected_version is null then raise exception 'Invalid delete' using errcode='22023';end if;
  clean_reason:=private.require_reason(reason);
  offering:=case kind when 'assignment' then (select x.offering_id from private.learning_assignments x where x.id=target_id)
    when 'feedback' then (select x.offering_id from private.learning_feedback_forms x where x.id=target_id)
    else (select x.offering_id from private.learning_assessments x where x.id=target_id) end;
  if offering is null then raise exception 'Activity unavailable' using errcode='22023';end if;
  perform private.learning_lock(offering);
  if kind='assignment' then
    select x.version,to_jsonb(x) into current_version,snapshot from private.learning_assignments x where x.id=target_id for update;
    if exists(select 1 from private.learning_submissions x where x.assignment_id=target_id) or exists(select 1 from private.learning_assignment_drafts x where x.assignment_id=target_id)
      or exists(select 1 from private.learning_files x where x.assignment_id=target_id) then raise exception 'Learner work exists; close instead of deleting' using errcode='23514';end if;
  elsif kind='feedback' then
    select x.version,to_jsonb(x) into current_version,snapshot from private.learning_feedback_forms x where x.id=target_id for update;
    if exists(select 1 from private.learning_feedback_responses x where x.form_id=target_id) then raise exception 'Learner work exists; close instead of deleting' using errcode='23514';end if;
  else
    select x.version,to_jsonb(x) into current_version,snapshot from private.learning_assessments x where x.id=target_id for update;
    if exists(select 1 from private.learning_attempts x where x.assessment_id=target_id) then raise exception 'Learner work exists; close instead of deleting' using errcode='23514';end if;
  end if;
  if current_version is distinct from expected_version then raise exception 'Activity changed; reload' using errcode='40001';end if;
  insert into private.learning_activity_revisions(kind,activity_id,version,snapshot,changed_fields,reason,actor_id)
    values(kind,target_id,current_version+1,snapshot,array['deleted'],clean_reason,auth.uid());
  perform set_config('raz.activity_edit','on',true);
  if kind='assignment' then delete from private.learning_assignments where id=target_id;
  elsif kind='feedback' then delete from private.learning_feedback_forms where id=target_id;
  else delete from private.learning_assessments where id=target_id; end if;
  perform set_config('raz.activity_edit','off',true);
  perform private.write_audit('learning.'||kind||'_deleted',null,clean_reason,jsonb_build_object('activity_id',target_id,'offering_id',offering,'version',current_version));
end;$$;

-- Materials keep their revisions and files, so «delete» hides the material from everyone and is audited.
create function private.learning_material_edit(target_offering uuid,material_id uuid,title text,body text,url text,published boolean,available_from timestamptz,available_until timestamptz,expected_version integer,reason text) returns uuid
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text;result uuid;
begin
  clean_reason:=private.require_reason(reason);
  perform private.learning_lock(target_offering);
  if material_id is null or not exists(select 1 from private.learning_materials m where m.id=material_id and m.offering_id=target_offering and m.deleted_at is null) then
    raise exception 'Material unavailable' using errcode='22023';end if;
  result:=private.learning_material_save(target_offering,material_id,title,body,url,published,available_from,available_until,expected_version);
  update private.learning_materials m set edited_at=clock_timestamp() where m.id=result;
  perform private.write_audit('learning.material_edited',null,clean_reason,jsonb_build_object('material_id',result,'offering_id',target_offering,
    'version',(select m.version from private.learning_materials m where m.id=result)));
  return result;
end;$$;
create function private.learning_material_delete(target_offering uuid,material_id uuid,expected_version integer,reason text) returns void
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text;row private.learning_materials%rowtype;
begin
  clean_reason:=private.require_reason(reason);
  perform private.learning_lock(target_offering);
  select * into row from private.learning_materials m where m.id=material_id and m.offering_id=target_offering and m.deleted_at is null for update;
  if not found then raise exception 'Material unavailable' using errcode='22023';end if;
  if row.version is distinct from expected_version then raise exception 'Activity changed; reload' using errcode='40001';end if;
  update private.learning_materials m set deleted_at=clock_timestamp(),published=false,version=m.version+1 where m.id=row.id returning * into row;
  insert into private.learning_material_revisions(material_id,version,snapshot,actor_id) values(row.id,row.version,to_jsonb(row),auth.uid());
  perform private.write_audit('learning.material_deleted',null,clean_reason,jsonb_build_object('material_id',row.id,'offering_id',target_offering,'version',row.version));
end;$$;
create or replace function private.learning_workspace(target_offering uuid,learner_only boolean) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare editor boolean;own_id uuid;
begin
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501'; end if;
  if learner_only is null then raise exception 'Viewer mode required' using errcode='22023'; end if;
  editor:=not learner_only and private.learning_editor(target_offering);
  select id into own_id from public.enrollments where offering_id=target_offering and learner_id=auth.uid() and status in ('active','completed');
  if not editor and own_id is null then raise exception 'Learning access denied' using errcode='42501'; end if;
  return jsonb_build_object('can_edit',editor,
    'materials',coalesce((select jsonb_agg(to_jsonb(m) order by m.title,m.id) from private.learning_materials m where m.offering_id=target_offering and m.deleted_at is null
      and (editor or (m.published and m.available_from<=statement_timestamp() and (m.available_until is null or m.available_until>statement_timestamp())))),'[]'),
    'sessions',coalesce((select jsonb_agg(to_jsonb(s) order by s.starts_at,s.id) from private.training_sessions s where s.offering_id=target_offering and s.active),'[]'),
    'learners',case when editor then coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'full_name',p.full_name) order by e.id) from public.enrollments e join public.profiles p on p.id=e.learner_id where e.offering_id=target_offering and e.status in ('active','completed')),'[]') else '[]'::jsonb end,
    'attendance',coalesce((select jsonb_agg(to_jsonb(a)||jsonb_build_object('needs_review',a.session_version<>s.version,'meets_threshold',
      case when a.session_version=s.version then public.meets_attendance(a.attended_seconds,a.scheduled_seconds,(t.terms->>'attendance_threshold_bps')::integer) else false end) order by s.starts_at,e.id)
      from private.learning_attendance a join public.enrollments e on e.id=a.enrollment_id join private.training_sessions s on s.id=a.session_id
      join private.offering_terms_versions t on t.id=e.accepted_terms_version_id where e.offering_id=target_offering and (editor or e.id=own_id)),'[]'));
end;
$$;

-- The quiz workspace now also carries the version (for the edit form) and when the instructions last changed (for the learner's note).
create or replace function private.assessment_workspace(target_offering uuid,learner_only boolean) returns jsonb
language plpgsql stable security definer set search_path='' as $$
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
      from private.learning_assessments a where a.offering_id=target_offering and (editor or a.available_from<=statement_timestamp())),'[]'),
    'attempts',coalesce((select jsonb_agg((to_jsonb(t)-'answers')||jsonb_build_object('status',case when t.status='in_progress' and t.deadline<=statement_timestamp() then 'expired' else t.status end,
      'draft',case when not editor and t.enrollment_id=own_id and t.status='in_progress' and t.deadline>statement_timestamp() then (select jsonb_build_object('answers',d.answers,'version',d.version,'updated_at',d.updated_at) from private.learning_attempt_drafts d where d.attempt_id=t.id) else null end) order by t.started_at,t.id)
      from private.learning_attempts t join private.learning_assessments a on a.id=t.assessment_id where a.offering_id=target_offering and (editor or t.enrollment_id=own_id)),'[]'));
end;$$;

-- One learner's state on one item. Used by the result tables and the learning report so both always agree.
create function private.learning_cell(kind text,item uuid,enrollment uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare latest private.learning_submissions%rowtype;review private.learning_submission_reviews%rowtype;total integer;finished integer;running integer;
  last_at timestamptz;passed boolean;best_correct integer;best_total integer;pass_at integer;
begin
  if kind='assignment' then
    select * into latest from private.learning_submissions x where x.assignment_id=item and x.enrollment_id=enrollment order by x.attempt_number desc limit 1;
    if latest.id is null then return jsonb_build_object('status','not_submitted','attempts',0);end if;
    select count(*)::integer into total from private.learning_submissions x where x.assignment_id=item and x.enrollment_id=enrollment;
    select * into review from private.learning_submission_reviews y where y.submission_id=latest.id order by y.version desc limit 1;
    select a.pass_score into pass_at from private.learning_assignments a where a.id=item;
    return jsonb_build_object('status',case when review.submission_id is null then 'awaiting' when review.decision='revise' then 'needs_revision' else 'approved' end,
      'attempts',total,'last_at',latest.submitted_at,'score',review.score,'submission_id',latest.id,
      'passed',case when review.decision='graded' then review.score>=pass_at else null end);
  end if;
  select count(*)::integer,count(*) filter(where x.status in ('submitted','expired'))::integer,count(*) filter(where x.status='in_progress')::integer,max(x.submitted_at),
    bool_or(x.passed) filter(where x.status in ('submitted','expired'))
    into total,finished,running,last_at,passed from private.learning_attempts x where x.assessment_id=item and x.enrollment_id=enrollment;
  if total=0 then return jsonb_build_object('status','not_started','attempts',0);end if;
  select x.correct_count,x.total_count into best_correct,best_total from private.learning_attempts x
    where x.assessment_id=item and x.enrollment_id=enrollment and x.status in ('submitted','expired') order by x.correct_count desc,x.attempt_number desc limit 1;
  return jsonb_build_object('status',case when finished=0 then 'in_progress' when passed then 'passed' else 'failed' end,'attempts',total,'last_at',last_at,
    'score',best_correct,'full',best_total,'passed',case when finished=0 then null else coalesce(passed,false) end);
end;$$;

create function private.activity_results(kind text,target_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare offering uuid;head jsonb;rows jsonb;questions jsonb;summary jsonb;enrolled integer;
  a private.learning_assignments%rowtype;s private.learning_assessments%rowtype;f private.learning_feedback_forms%rowtype;
begin
  if kind is null or kind not in ('assignment','feedback','assessment') then raise exception 'Invalid kind' using errcode='22023';end if;
  offering:=case kind when 'assignment' then (select x.offering_id from private.learning_assignments x where x.id=target_id)
    when 'feedback' then (select x.offering_id from private.learning_feedback_forms x where x.id=target_id)
    else (select x.offering_id from private.learning_assessments x where x.id=target_id) end;
  if offering is null then raise exception 'Activity unavailable' using errcode='22023';end if;
  if not private.learning_editor(offering) then raise exception 'Results access denied' using errcode='42501';end if;
  select count(*)::integer into enrolled from public.enrollments e where e.offering_id=offering and e.status in ('active','completed');
  if kind='feedback' then
    select * into f from private.learning_feedback_forms x where x.id=target_id;
    return jsonb_build_object('kind',kind,'id',f.id,'title',f.title,'question',f.question,'version',f.version,'enrolled',enrolled,'rows','[]'::jsonb,
      'learner_work',exists(select 1 from private.learning_feedback_responses x where x.form_id=f.id),
      'summary',(select jsonb_build_object('enrolled',enrolled,'responses',count(*),'average',round(avg(r.rating),2),
        'distribution',jsonb_build_array(count(*) filter(where r.rating=1),count(*) filter(where r.rating=2),count(*) filter(where r.rating=3),count(*) filter(where r.rating=4),count(*) filter(where r.rating=5)))
        from private.learning_feedback_responses r where r.form_id=f.id));
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('enrollment_id',e.id,'full_name',p.full_name)||private.learning_cell(kind,target_id,e.id) order by p.full_name,e.id),'[]') into rows
    from public.enrollments e join public.profiles p on p.id=e.learner_id where e.offering_id=offering and e.status in ('active','completed');
  if kind='assignment' then
    select * into a from private.learning_assignments x where x.id=target_id;
    select jsonb_build_object('enrolled',enrolled,'submitted',count(*) filter(where c->>'status'<>'not_submitted'),'awaiting',count(*) filter(where c->>'status'='awaiting'),
      'approved',count(*) filter(where c->>'status'='approved'),'passed',count(*) filter(where (c->>'passed')::boolean),
      'average',round(avg((c->>'score')::numeric) filter(where c->>'status'='approved'),2),
      'pass_rate',case when count(*) filter(where c->>'status'='approved')=0 then null else round(100.0*count(*) filter(where (c->>'passed')::boolean)/count(*) filter(where c->>'status'='approved'),1) end)
      into summary from jsonb_array_elements(rows) c;
    return jsonb_build_object('kind',kind,'id',a.id,'title',a.title,'version',a.version,'full_score',a.max_score,'pass_score',a.pass_score,'enrolled',enrolled,'summary',summary,'rows',rows,
      'learner_work',exists(select 1 from private.learning_submissions x where x.assignment_id=a.id) or exists(select 1 from private.learning_assignment_drafts x where x.assignment_id=a.id)
        or exists(select 1 from private.learning_files x where x.assignment_id=a.id));
  end if;
  select * into s from private.learning_assessments x where x.id=target_id;
  select jsonb_build_object('enrolled',enrolled,'submitted',count(*) filter(where c->>'status' in ('passed','failed')),'started',count(*) filter(where c->>'status'<>'not_started'),
    'passed',count(*) filter(where c->>'status'='passed'),'average',round(avg((c->>'score')::numeric) filter(where c->>'status' in ('passed','failed')),2),
    'pass_rate',case when count(*) filter(where c->>'status' in ('passed','failed'))=0 then null else round(100.0*count(*) filter(where c->>'status'='passed')/count(*) filter(where c->>'status' in ('passed','failed')),1) end)
    into summary from jsonb_array_elements(rows) c;
  select coalesce(jsonb_agg(jsonb_build_object('index',qs.ord,'text',qs.q->>'text','answered',counts.answered,
      'correct_percent',case when counts.answered=0 then null else round(100.0*counts.correct/counts.answered,1) end) order by qs.ord),'[]') into questions
    from jsonb_array_elements(s.questions) with ordinality as qs(q,ord)
    cross join lateral(select count(*)::integer answered,count(*) filter(where (l.answers->>(qs.ord::integer-1))::integer=(qs.q->>'correct')::integer)::integer correct
      from (select distinct on (x.enrollment_id) x.answers from private.learning_attempts x where x.assessment_id=s.id and x.status='submitted' order by x.enrollment_id,x.attempt_number desc) l) counts;
  return jsonb_build_object('kind',kind,'id',s.id,'title',s.title,'version',s.version,'full_score',jsonb_array_length(s.questions),'pass_bps',s.pass_bps,'enrolled',enrolled,'summary',summary,'rows',rows,'questions',questions,
    'learner_work',exists(select 1 from private.learning_attempts x where x.assessment_id=s.id));
end;$$;

-- Learners × items (assignments and quizzes) with the attendance rate. Rating forms are anonymous and stay out.
create function private.learning_matrix(target_offering uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare items jsonb;
begin
  if not private.learning_editor(target_offering) then raise exception 'Reporting access denied' using errcode='42501';end if;
  select coalesce(jsonb_agg(i order by i->>'order'),'[]') into items from (
    select jsonb_build_object('id',a.id,'kind','assignment','title',a.title,'full',a.max_score,'order','1'||to_char(a.created_at,'YYYYMMDDHH24MISSUS')||a.id) i from private.learning_assignments a where a.offering_id=target_offering
    union all
    select jsonb_build_object('id',q.id,'kind','assessment','title',q.title,'full',jsonb_array_length(q.questions),'order','2'||to_char(q.created_at,'YYYYMMDDHH24MISSUS')||q.id) from private.learning_assessments q where q.offering_id=target_offering) x;
  return jsonb_build_object('offering_id',target_offering,'generated_at',statement_timestamp(),'items',items,
    'rows',coalesce((select jsonb_agg(jsonb_build_object('enrollment_id',e.id,'full_name',p.full_name,'attendance_percent',att.percent,
      'cells',(select coalesce(jsonb_object_agg(i->>'id',private.learning_cell(i->>'kind',(i->>'id')::uuid,e.id)),'{}') from jsonb_array_elements(items) i)) order by p.full_name,e.id)
      from public.enrollments e join public.profiles p on p.id=e.learner_id
      cross join lateral(select case when sum(greatest(0,floor(extract(epoch from x.ends_at))-ceil(extract(epoch from x.starts_at))))=0 then null else round(100.0*coalesce(sum(case when a.session_version=x.version then a.attended_seconds else 0 end),0)
        /sum(greatest(0,floor(extract(epoch from x.ends_at))-ceil(extract(epoch from x.starts_at)))),1) end percent
        from private.training_sessions x left join private.learning_attendance a on a.session_id=x.id and a.enrollment_id=e.id where x.offering_id=e.offering_id and x.active) att
      where e.offering_id=target_offering and e.status in ('active','completed')),'[]'));
end;$$;

-- A CSV download is an access to learner data: it is audited (who, which table, how many rows) before the file is handed out.
create function private.learning_export_log(kind text,target_id uuid,row_count integer) returns void
language plpgsql volatile security definer set search_path='' as $$
declare offering uuid;
begin
  if kind is null or kind not in ('assignment','feedback','assessment','matrix') or row_count is null or row_count<0 then raise exception 'Invalid export' using errcode='22023';end if;
  offering:=case kind when 'assignment' then (select x.offering_id from private.learning_assignments x where x.id=target_id)
    when 'feedback' then (select x.offering_id from private.learning_feedback_forms x where x.id=target_id)
    when 'assessment' then (select x.offering_id from private.learning_assessments x where x.id=target_id)
    else (select x.id from public.offerings x where x.id=target_id) end;
  if offering is null then raise exception 'Activity unavailable' using errcode='22023';end if;
  if not private.learning_editor(offering) then raise exception 'Results access denied' using errcode='42501';end if;
  perform private.write_audit('learning.results_exported',null,'تصدير جدول نتائج المتدربين CSV',jsonb_build_object('kind',kind,'target_id',target_id,'offering_id',offering,'rows',row_count));
end;$$;

create function public.activity_update(kind text,target_id uuid,expected_version integer,changes jsonb,reason text) returns jsonb language sql volatile set search_path='' as $$select private.activity_update(kind,target_id,expected_version,changes,reason);$$;
create function public.activity_delete(kind text,target_id uuid,expected_version integer,reason text) returns void language sql volatile set search_path='' as $$select private.activity_delete(kind,target_id,expected_version,reason);$$;
create function public.learning_material_edit(target_offering uuid,material_id uuid,title text,body text,url text,published boolean,available_from timestamptz,available_until timestamptz,expected_version integer,reason text) returns uuid language sql volatile set search_path='' as $$select private.learning_material_edit(target_offering,material_id,title,body,url,published,available_from,available_until,expected_version,reason);$$;
create function public.learning_material_delete(target_offering uuid,material_id uuid,expected_version integer,reason text) returns void language sql volatile set search_path='' as $$select private.learning_material_delete(target_offering,material_id,expected_version,reason);$$;
create function public.activity_results(kind text,target_id uuid) returns jsonb language sql stable set search_path='' as $$select private.activity_results(kind,target_id);$$;
create function public.learning_matrix(target_offering uuid) returns jsonb language sql stable set search_path='' as $$select private.learning_matrix(target_offering);$$;
create function public.learning_export_log(kind text,target_id uuid,row_count integer) returns void language sql volatile set search_path='' as $$select private.learning_export_log(kind,target_id,row_count);$$;

revoke all on function private.assessment_validate_questions(jsonb),private.activity_update(text,uuid,integer,jsonb,text),private.activity_delete(text,uuid,integer,text),
  private.learning_material_edit(uuid,uuid,text,text,text,boolean,timestamptz,timestamptz,integer,text),private.learning_material_delete(uuid,uuid,integer,text),
  private.learning_cell(text,uuid,uuid),private.activity_results(text,uuid),private.learning_matrix(uuid),private.learning_export_log(text,uuid,integer),
  public.activity_update(text,uuid,integer,jsonb,text),public.activity_delete(text,uuid,integer,text),
  public.learning_material_edit(uuid,uuid,text,text,text,boolean,timestamptz,timestamptz,integer,text),public.learning_material_delete(uuid,uuid,integer,text),
  public.activity_results(text,uuid),public.learning_matrix(uuid),public.learning_export_log(text,uuid,integer) from public,anon,authenticated,service_role;
grant execute on function private.activity_update(text,uuid,integer,jsonb,text),private.activity_delete(text,uuid,integer,text),
  private.learning_material_edit(uuid,uuid,text,text,text,boolean,timestamptz,timestamptz,integer,text),private.learning_material_delete(uuid,uuid,integer,text),
  private.activity_results(text,uuid),private.learning_matrix(uuid),private.learning_export_log(text,uuid,integer),
  public.activity_update(text,uuid,integer,jsonb,text),public.activity_delete(text,uuid,integer,text),
  public.learning_material_edit(uuid,uuid,text,text,text,boolean,timestamptz,timestamptz,integer,text),public.learning_material_delete(uuid,uuid,integer,text),
  public.activity_results(text,uuid),public.learning_matrix(uuid),public.learning_export_log(text,uuid,integer) to authenticated;
commit;

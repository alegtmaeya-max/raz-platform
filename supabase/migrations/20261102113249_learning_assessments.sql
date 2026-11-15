-- Formative assessments only: no certificate or accepted completion-rule mutation.
begin;
create table private.learning_assessments (
  id uuid primary key default gen_random_uuid(),offering_id uuid not null references public.offerings(id),
  title text not null check(char_length(btrim(title)) between 2 and 180),instructions text not null check(char_length(instructions)<=4000),
  questions jsonb not null, duration_minutes integer not null check(duration_minutes between 1 and 180),
  max_attempts integer not null check(max_attempts between 1 and 5),pass_bps integer not null check(pass_bps between 0 and 10000),
  available_from timestamptz not null,available_until timestamptz not null,is_open boolean not null default true,
  created_by uuid not null references public.profiles(id),created_at timestamptz not null default clock_timestamp(),
  check(isfinite(available_from) and isfinite(available_until) and available_until>available_from)
);
create index learning_assessments_offering_idx on private.learning_assessments(offering_id);
create table private.learning_attempts (
  id uuid primary key default gen_random_uuid(),assessment_id uuid not null references private.learning_assessments(id),
  enrollment_id uuid not null references public.enrollments(id),attempt_number integer not null check(attempt_number>0),
  started_at timestamptz not null,deadline timestamptz not null,
  status text not null default 'in_progress' check(status in ('in_progress','submitted','expired')),
  answers jsonb,correct_count integer,total_count integer,passed boolean,submitted_at timestamptz,
  unique(assessment_id,enrollment_id,attempt_number),check(deadline>started_at),
  check((status='in_progress' and answers is null and correct_count is null and total_count is null and passed is null and submitted_at is null)
    or (status<>'in_progress' and answers is not null and correct_count>=0 and total_count>0 and correct_count<=total_count and passed is not null and submitted_at is not null))
);
create unique index learning_one_open_attempt_idx on private.learning_attempts(assessment_id,enrollment_id) where status='in_progress';
create index learning_attempts_enrollment_idx on private.learning_attempts(enrollment_id);
create table private.learning_attempt_drafts (
  attempt_id uuid primary key references private.learning_attempts(id),answers jsonb not null,
  version integer not null default 1 check(version>0),updated_at timestamptz not null default clock_timestamp()
);
alter table private.learning_attempt_drafts enable row level security;alter table private.learning_attempt_drafts force row level security;
revoke all on private.learning_attempt_drafts from public,anon,authenticated,service_role;
alter table private.learning_assessments enable row level security;alter table private.learning_assessments force row level security;
alter table private.learning_attempts enable row level security;alter table private.learning_attempts force row level security;
revoke all on private.learning_assessments,private.learning_attempts from public,anon,authenticated,service_role;

create function private.protect_assessment_history() returns trigger language plpgsql set search_path='' as $$
begin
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
create trigger assessment_history_guard before update or delete on private.learning_assessments for each row execute function private.protect_assessment_history();
create trigger attempt_history_guard before update or delete on private.learning_attempts for each row execute function private.protect_assessment_history();
create trigger assessment_no_truncate before truncate on private.learning_assessments for each statement execute function private.reject_audit_mutation();
create trigger attempt_no_truncate before truncate on private.learning_attempts for each statement execute function private.reject_audit_mutation();

create function private.assessment_publish(target_offering uuid,title text,instructions text,questions jsonb,duration_minutes integer,max_attempts integer,pass_bps integer,available_from timestamptz,available_until timestamptz) returns uuid
language plpgsql volatile security definer set search_path='' as $$
declare q jsonb;c jsonb;result uuid;
begin
  perform private.learning_lock(target_offering);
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
  if (select count(*) from private.learning_assessments where offering_id=target_offering)>=30 then raise exception 'Assessment limit reached' using errcode='23514';end if;
  insert into private.learning_assessments(offering_id,title,instructions,questions,duration_minutes,max_attempts,pass_bps,available_from,available_until,created_by)
    values(target_offering,btrim(title),instructions,questions,duration_minutes,max_attempts,pass_bps,available_from,available_until,auth.uid()) returning id into result;
  perform private.write_audit('learning.assessment_published',null,'نشر اختبار تعليمي',jsonb_build_object('assessment_id',result,'offering_id',target_offering));
  return result;
end;$$;

create function private.assessment_close(target_assessment uuid,reason text) returns void
language plpgsql volatile security definer set search_path='' as $$
declare target_offering uuid;clean_reason text;
begin
  select offering_id into target_offering from private.learning_assessments where id=target_assessment;
  perform private.learning_lock(target_offering);clean_reason:=private.require_reason(reason);
  update private.learning_assessments set is_open=false where id=target_assessment and is_open;
  if found then perform private.write_audit('learning.assessment_closed',null,clean_reason,jsonb_build_object('assessment_id',target_assessment));end if;
end;$$;

create function private.assessment_learner_lock(target_assessment uuid) returns uuid
language plpgsql volatile security definer set search_path='' as $$
declare result uuid;
begin
  if current_setting('transaction_isolation')<>'read committed' then raise exception 'Read committed required' using errcode='25000';end if;
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501';end if;
  perform pg_advisory_xact_lock(741923,1);
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501';end if;
  select e.id into result from public.enrollments e join private.learning_assessments a on a.offering_id=e.offering_id
    where a.id=target_assessment and e.learner_id=auth.uid() and e.status in ('active','completed');
  if result is null then raise exception 'Assessment access denied' using errcode='42501';end if;
  return result;
end;$$;

create function private.assessment_start(target_assessment uuid) returns uuid
language plpgsql volatile security definer set search_path='' as $$
declare enrollment uuid;a private.learning_assessments%rowtype;t private.learning_attempts%rowtype;stamp timestamptz;n integer;result uuid;
begin
  enrollment:=private.assessment_learner_lock(target_assessment);stamp:=clock_timestamp();
  select * into a from private.learning_assessments where id=target_assessment;
  select * into t from private.learning_attempts where assessment_id=a.id and enrollment_id=enrollment and status='in_progress';
  if found then
    if t.deadline>stamp then return t.id;end if;
    update private.learning_attempts set status='expired',answers='[]',correct_count=0,total_count=jsonb_array_length(a.questions),passed=false,submitted_at=stamp where id=t.id;
    perform private.write_audit('learning.attempt_expired',auth.uid(),'انتهت مدة الاختبار',jsonb_build_object('attempt_id',t.id));
  end if;
  if not a.is_open or stamp<a.available_from or stamp>=a.available_until then raise exception 'Assessment is closed' using errcode='23514';end if;
  select count(*) into n from private.learning_attempts where assessment_id=a.id and enrollment_id=enrollment;
  if n>=a.max_attempts then raise exception 'Attempt limit reached' using errcode='23514';end if;
  insert into private.learning_attempts(assessment_id,enrollment_id,attempt_number,started_at,deadline)
    values(a.id,enrollment,n+1,stamp,least(stamp+make_interval(mins=>a.duration_minutes),a.available_until)) returning id into result;
  perform private.write_audit('learning.attempt_started',auth.uid(),'بدء محاولة اختبار',jsonb_build_object('attempt_id',result,'assessment_id',a.id));
  return result;
end;$$;

create function private.assessment_submit(target_attempt uuid,answers jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare a private.learning_assessments%rowtype;t private.learning_attempts%rowtype;enrollment uuid;stamp timestamptz;i integer;correct integer:=0;n integer;
begin
  select * into t from private.learning_attempts where id=target_attempt;
  enrollment:=private.assessment_learner_lock(t.assessment_id);
  select * into t from private.learning_attempts where id=target_attempt and enrollment_id=enrollment for update;
  if not found then raise exception 'Attempt access denied' using errcode='42501';end if;
  if t.status<>'in_progress' then return jsonb_build_object('status',t.status,'correct_count',t.correct_count,'total_count',t.total_count,'passed',t.passed);end if;
  select * into a from private.learning_assessments where id=t.assessment_id;n:=jsonb_array_length(a.questions);stamp:=clock_timestamp();
  if stamp>=t.deadline then
    update private.learning_attempts set status='expired',answers='[]',correct_count=0,total_count=n,passed=false,submitted_at=stamp where id=t.id returning * into t;
  else
    if answers is null or jsonb_typeof(answers)<>'array' or jsonb_array_length(answers)<>n then raise exception 'Complete all answers' using errcode='22023';end if;
    for i in 0..n-1 loop
      if jsonb_typeof(answers->i) is distinct from 'number' or (answers->>i) !~ '^[0-5]$' or (answers->>i)::integer>=jsonb_array_length(a.questions->i->'choices') then raise exception 'Invalid answer' using errcode='22023';end if;
      if (answers->>i)::integer=(a.questions->i->>'correct')::integer then correct:=correct+1;end if;
    end loop;
    update private.learning_attempts set status='submitted',answers=assessment_submit.answers,correct_count=correct,total_count=n,passed=correct::bigint*10000>=n::bigint*a.pass_bps,submitted_at=stamp where id=t.id returning * into t;
  end if;
  perform private.write_audit('learning.attempt_finished',auth.uid(),'إنهاء محاولة اختبار',jsonb_build_object('attempt_id',t.id,'status',t.status));
  return jsonb_build_object('status',t.status,'correct_count',t.correct_count,'total_count',t.total_count,'passed',t.passed);
end;$$;

create function private.assessment_save_draft(target_attempt uuid,answers jsonb,expected_version integer) returns integer
language plpgsql volatile security definer set search_path='' as $$
declare t private.learning_attempts%rowtype;a private.learning_assessments%rowtype;enrollment uuid;i integer;n integer;old_version integer;new_version integer;
begin
  select * into t from private.learning_attempts where id=target_attempt;
  enrollment:=private.assessment_learner_lock(t.assessment_id);
  select * into t from private.learning_attempts where id=target_attempt and enrollment_id=enrollment;
  if not found then raise exception 'Attempt access denied' using errcode='42501';end if;
  if t.status<>'in_progress' or t.deadline<=clock_timestamp() then raise exception 'Attempt finished' using errcode='23514';end if;
  select * into a from private.learning_assessments where id=t.assessment_id;n:=jsonb_array_length(a.questions);
  if answers is null or jsonb_typeof(answers)<>'array' or jsonb_array_length(answers)<>n then raise exception 'Invalid draft' using errcode='22023';end if;
  for i in 0..n-1 loop
    if answers->i='null'::jsonb then continue;end if;
    if jsonb_typeof(answers->i) is distinct from 'number' or (answers->>i) !~ '^[0-5]$' or (answers->>i)::integer>=jsonb_array_length(a.questions->i->'choices') then raise exception 'Invalid draft answer' using errcode='22023';end if;
  end loop;
  select version into old_version from private.learning_attempt_drafts where attempt_id=t.id;
  if coalesce(old_version,0) is distinct from expected_version then raise exception 'Draft changed' using errcode='40001';end if;
  insert into private.learning_attempt_drafts as d(attempt_id,answers) values(t.id,assessment_save_draft.answers)
    on conflict(attempt_id) do update set answers=excluded.answers,version=d.version+1,updated_at=clock_timestamp() returning version into new_version;
  return new_version;
end;$$;

create function private.assessment_workspace(target_offering uuid,learner_only boolean) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare editor boolean;own_id uuid;
begin
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501';end if;
  if learner_only is null then raise exception 'Viewer mode required' using errcode='22023';end if;
  editor:=not learner_only and private.learning_editor(target_offering);
  select id into own_id from public.enrollments where offering_id=target_offering and learner_id=auth.uid() and status in ('active','completed');
  if not editor and own_id is null then raise exception 'Assessment access denied' using errcode='42501';end if;
  return jsonb_build_object('can_edit',editor,
    'assessments',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'title',a.title,'instructions',a.instructions,'duration_minutes',a.duration_minutes,'max_attempts',a.max_attempts,'pass_bps',a.pass_bps,'available_from',a.available_from,'available_until',a.available_until,'is_open',a.is_open,
      'question_count',jsonb_array_length(a.questions),'questions',case when editor then a.questions when exists(select 1 from private.learning_attempts t where t.assessment_id=a.id and t.enrollment_id=own_id and t.status='in_progress' and t.deadline>statement_timestamp()) then (select jsonb_agg(q.value-'correct' order by q.ordinality) from jsonb_array_elements(a.questions) with ordinality q) else '[]'::jsonb end) order by a.created_at,a.id)
      from private.learning_assessments a where a.offering_id=target_offering and (editor or a.available_from<=statement_timestamp())),'[]'),
    'attempts',coalesce((select jsonb_agg((to_jsonb(t)-'answers')||jsonb_build_object('status',case when t.status='in_progress' and t.deadline<=statement_timestamp() then 'expired' else t.status end,
      'draft',case when not editor and t.enrollment_id=own_id and t.status='in_progress' and t.deadline>statement_timestamp() then (select jsonb_build_object('answers',d.answers,'version',d.version,'updated_at',d.updated_at) from private.learning_attempt_drafts d where d.attempt_id=t.id) else null end) order by t.started_at,t.id)
      from private.learning_attempts t join private.learning_assessments a on a.id=t.assessment_id where a.offering_id=target_offering and (editor or t.enrollment_id=own_id)),'[]'));
end;$$;
create function public.assessment_publish(target_offering uuid,title text,instructions text,questions jsonb,duration_minutes integer,max_attempts integer,pass_bps integer,available_from timestamptz,available_until timestamptz) returns uuid language sql volatile set search_path='' as $$select private.assessment_publish(target_offering,title,instructions,questions,duration_minutes,max_attempts,pass_bps,available_from,available_until);$$;
create function public.assessment_close(target_assessment uuid,reason text) returns void language sql volatile set search_path='' as $$select private.assessment_close(target_assessment,reason);$$;
create function public.assessment_start(target_assessment uuid) returns uuid language sql volatile set search_path='' as $$select private.assessment_start(target_assessment);$$;
create function public.assessment_submit(target_attempt uuid,answers jsonb) returns jsonb language sql volatile set search_path='' as $$select private.assessment_submit(target_attempt,answers);$$;
create function public.assessment_workspace(target_offering uuid,learner_only boolean default false) returns jsonb language sql stable set search_path='' as $$select private.assessment_workspace(target_offering,learner_only);$$;
create function public.assessment_save_draft(target_attempt uuid,answers jsonb,expected_version integer) returns integer language sql volatile set search_path='' as $$select private.assessment_save_draft(target_attempt,answers,expected_version);$$;
revoke all on function private.assessment_save_draft(uuid,jsonb,integer),public.assessment_save_draft(uuid,jsonb,integer) from public,anon,authenticated,service_role;
grant execute on function private.assessment_save_draft(uuid,jsonb,integer),public.assessment_save_draft(uuid,jsonb,integer) to authenticated;
revoke all on function private.protect_assessment_history(),private.assessment_learner_lock(uuid) from public,anon,authenticated,service_role;
revoke all on function private.assessment_publish(uuid,text,text,jsonb,integer,integer,integer,timestamptz,timestamptz),private.assessment_close(uuid,text),private.assessment_start(uuid),private.assessment_submit(uuid,jsonb),private.assessment_workspace(uuid,boolean),public.assessment_publish(uuid,text,text,jsonb,integer,integer,integer,timestamptz,timestamptz),public.assessment_close(uuid,text),public.assessment_start(uuid),public.assessment_submit(uuid,jsonb),public.assessment_workspace(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function private.assessment_publish(uuid,text,text,jsonb,integer,integer,integer,timestamptz,timestamptz),private.assessment_close(uuid,text),private.assessment_start(uuid),private.assessment_submit(uuid,jsonb),private.assessment_workspace(uuid,boolean),public.assessment_publish(uuid,text,text,jsonb,integer,integer,integer,timestamptz,timestamptz),public.assessment_close(uuid,text),public.assessment_start(uuid),public.assessment_submit(uuid,jsonb),public.assessment_workspace(uuid,boolean) to authenticated;
commit;

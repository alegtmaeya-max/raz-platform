-- Text assignments and optional experience ratings. No certificate/payment mutation.
begin;
create table private.learning_assignments (
  id uuid primary key,offering_id uuid not null references public.offerings(id),
  title text not null check(char_length(btrim(title)) between 2 and 180),
  instructions text not null check(char_length(btrim(instructions)) between 10 and 12000),
  available_from timestamptz not null,due_at timestamptz not null,is_open boolean not null default true,
  max_submissions integer not null check(max_submissions between 1 and 5),
  max_score integer not null check(max_score between 1 and 1000),pass_score integer not null,
  created_by uuid not null references public.profiles(id),created_at timestamptz not null default clock_timestamp(),
  check(pass_score between 0 and max_score),check(isfinite(available_from) and isfinite(due_at) and due_at>available_from)
);
create index learning_assignments_offering_idx on private.learning_assignments(offering_id);
create table private.learning_assignment_drafts (
  assignment_id uuid not null references private.learning_assignments(id),enrollment_id uuid not null references public.enrollments(id),
  body text not null check(char_length(body)<=20000),version integer not null default 1 check(version>0),
  updated_at timestamptz not null default clock_timestamp(),primary key(assignment_id,enrollment_id)
);
create table private.learning_submissions (
  id uuid primary key,assignment_id uuid not null references private.learning_assignments(id),enrollment_id uuid not null references public.enrollments(id),
  attempt_number integer not null check(attempt_number between 1 and 5),body text not null check(char_length(btrim(body)) between 1 and 20000),
  submitted_at timestamptz not null default clock_timestamp(),unique(assignment_id,enrollment_id,attempt_number)
);
create index learning_submissions_enrollment_idx on private.learning_submissions(enrollment_id);
create table private.learning_submission_reviews (
  submission_id uuid not null references private.learning_submissions(id),version integer not null check(version>0),
  decision text not null check(decision in ('graded','revise')),score integer,
  comment text not null check(char_length(btrim(comment)) between 3 and 6000),reason text not null check(char_length(btrim(reason)) between 3 and 500),
  actor_id uuid not null references public.profiles(id),created_at timestamptz not null default clock_timestamp(),
  primary key(submission_id,version),check((decision='graded' and score is not null and score>=0) or (decision='revise' and score is null))
);
create table private.learning_feedback_forms (
  id uuid primary key,offering_id uuid not null references public.offerings(id),
  title text not null check(char_length(btrim(title)) between 2 and 180),question text not null check(char_length(btrim(question)) between 5 and 500),
  available_from timestamptz not null,available_until timestamptz not null,is_open boolean not null default true,
  created_by uuid not null references public.profiles(id),created_at timestamptz not null default clock_timestamp(),
  check(isfinite(available_from) and isfinite(available_until) and available_until>available_from)
);
create index learning_feedback_forms_offering_idx on private.learning_feedback_forms(offering_id);
create table private.learning_feedback_responses (
  form_id uuid not null references private.learning_feedback_forms(id),enrollment_id uuid not null references public.enrollments(id),
  rating integer not null check(rating between 1 and 5),created_at timestamptz not null default clock_timestamp(),primary key(form_id,enrollment_id)
);
create index learning_feedback_responses_enrollment_idx on private.learning_feedback_responses(enrollment_id);

alter table private.learning_assignments enable row level security;alter table private.learning_assignments force row level security;
alter table private.learning_assignment_drafts enable row level security;alter table private.learning_assignment_drafts force row level security;
alter table private.learning_submissions enable row level security;alter table private.learning_submissions force row level security;
alter table private.learning_submission_reviews enable row level security;alter table private.learning_submission_reviews force row level security;
alter table private.learning_feedback_forms enable row level security;alter table private.learning_feedback_forms force row level security;
alter table private.learning_feedback_responses enable row level security;alter table private.learning_feedback_responses force row level security;
revoke all on private.learning_assignments,private.learning_assignment_drafts,private.learning_submissions,private.learning_submission_reviews,private.learning_feedback_forms,private.learning_feedback_responses from public,anon,authenticated,service_role;
create trigger submissions_immutable before update or delete or truncate on private.learning_submissions for each statement execute function private.reject_audit_mutation();
create trigger submission_reviews_immutable before update or delete or truncate on private.learning_submission_reviews for each statement execute function private.reject_audit_mutation();
create trigger feedback_responses_immutable before update or delete or truncate on private.learning_feedback_responses for each statement execute function private.reject_audit_mutation();
create function private.protect_learning_activity() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op<>'UPDATE' then raise exception 'Published activity is immutable' using errcode='42501';end if;
  if (to_jsonb(new)-'is_open') is distinct from (to_jsonb(old)-'is_open') then raise exception 'Published activity is immutable' using errcode='42501';end if;
  return new;
end;$$;
create trigger assignments_immutable before update or delete on private.learning_assignments for each row execute function private.protect_learning_activity();
create trigger feedback_forms_immutable before update or delete on private.learning_feedback_forms for each row execute function private.protect_learning_activity();
create trigger assignments_no_truncate before truncate on private.learning_assignments for each statement execute function private.reject_audit_mutation();
create trigger feedback_forms_no_truncate before truncate on private.learning_feedback_forms for each statement execute function private.reject_audit_mutation();

create function private.activity_learner_lock(target_offering uuid) returns uuid language plpgsql volatile security definer set search_path='' as $$
declare enrollment uuid;
begin
  if current_setting('transaction_isolation')<>'read committed' then raise exception 'Read committed required' using errcode='25000';end if;
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501';end if;
  perform pg_advisory_xact_lock(741923,1);
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501';end if;
  select id into enrollment from public.enrollments where offering_id=target_offering and learner_id=auth.uid() and status in ('active','completed');
  if enrollment is null then raise exception 'Learning access denied' using errcode='42501';end if;
  return enrollment;
end;$$;

create function private.assignment_publish(request_id uuid,target_offering uuid,title text,instructions text,available_from timestamptz,due_at timestamptz,max_submissions integer,max_score integer,pass_score integer) returns uuid
language plpgsql volatile security definer set search_path='' as $$
declare previous private.learning_assignments%rowtype;
begin
  perform private.learning_lock(target_offering);
  select * into previous from private.learning_assignments where id=request_id;
  if found then
    if row(previous.offering_id,previous.title,previous.instructions,previous.available_from,previous.due_at,previous.max_submissions,previous.max_score,previous.pass_score,previous.created_by)
      is distinct from row(target_offering,btrim(title),btrim(instructions),available_from,due_at,max_submissions,max_score,pass_score,auth.uid()) then raise exception 'Request changed' using errcode='40001';end if;
    return previous.id;
  end if;
  if (select count(*) from private.learning_assignments where offering_id=target_offering)>=30 then raise exception 'Assignment limit reached' using errcode='54000';end if;
  insert into private.learning_assignments(id,offering_id,title,instructions,available_from,due_at,max_submissions,max_score,pass_score,created_by)
    values(request_id,target_offering,btrim(title),btrim(instructions),available_from,due_at,max_submissions,max_score,pass_score,auth.uid());
  perform private.write_audit('learning.assignment_published',null,'نشر واجب تعليمي',jsonb_build_object('assignment_id',request_id,'offering_id',target_offering));
  return request_id;
end;$$;

create function private.assignment_write(target_assignment uuid,request_id uuid,body text,expected_version integer,submit boolean) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare a private.learning_assignments%rowtype;e uuid;previous private.learning_submissions%rowtype;latest private.learning_submissions%rowtype;
  last_decision text;old_version integer;next_version integer;n integer;stamp timestamptz;
begin
  select * into a from private.learning_assignments where id=target_assignment;
  e:=private.activity_learner_lock(a.offering_id);
  select * into a from private.learning_assignments where id=target_assignment;
  if body is null or char_length(body)>20000 or submit is null or expected_version is null or expected_version<0 then raise exception 'Invalid submission' using errcode='22023';end if;
  if submit then
    select * into previous from private.learning_submissions where id=request_id;
    if found then
      if previous.assignment_id<>a.id or previous.enrollment_id<>e or previous.body is distinct from btrim(body) then raise exception 'Request changed' using errcode='40001';end if;
      return jsonb_build_object('submission_id',previous.id,'attempt_number',previous.attempt_number);
    end if;
  end if;
  stamp:=clock_timestamp();
  if not a.is_open or stamp<a.available_from or stamp>=a.due_at then raise exception 'Assignment window closed' using errcode='23514';end if;
  select * into latest from private.learning_submissions where assignment_id=a.id and enrollment_id=e order by attempt_number desc limit 1;
  n:=coalesce(latest.attempt_number,0);
  if n>0 then
    select decision into last_decision from private.learning_submission_reviews where submission_id=latest.id order by version desc limit 1;
    if last_decision is distinct from 'revise' then raise exception 'Review required before resubmission' using errcode='23514';end if;
  end if;
  if n>=a.max_submissions then raise exception 'Submission limit reached' using errcode='23514';end if;
  select version into old_version from private.learning_assignment_drafts where assignment_id=a.id and enrollment_id=e;
  if coalesce(old_version,0) is distinct from expected_version then raise exception 'Draft changed' using errcode='40001';end if;
  if submit and (request_id is null or char_length(btrim(body))<1) then raise exception 'Answer required' using errcode='22023';end if;
  insert into private.learning_assignment_drafts as d(assignment_id,enrollment_id,body) values(a.id,e,assignment_write.body)
    on conflict(assignment_id,enrollment_id) do update set body=excluded.body,version=d.version+1,updated_at=stamp returning version into next_version;
  if submit then
    insert into private.learning_submissions(id,assignment_id,enrollment_id,attempt_number,body,submitted_at) values(request_id,a.id,e,n+1,btrim(body),stamp);
    perform private.write_audit('learning.assignment_submitted',auth.uid(),'تسليم نسخة واجب',jsonb_build_object('assignment_id',a.id,'submission_id',request_id,'attempt_number',n+1));
  end if;
  return jsonb_build_object('draft_version',next_version,'submission_id',case when submit then request_id else null end,'attempt_number',case when submit then n+1 else n end);
end;$$;

create function private.assignment_review(target_submission uuid,expected_version integer,decision text,score integer,comment text,reason text) returns integer
language plpgsql volatile security definer set search_path='' as $$
declare s private.learning_submissions%rowtype;a private.learning_assignments%rowtype;old_version integer;clean_reason text;learner uuid;
begin
  select * into s from private.learning_submissions where id=target_submission;
  select * into a from private.learning_assignments where id=s.assignment_id;
  perform private.learning_lock(a.offering_id);
  -- Closing may have committed while this request waited for the shared lock.
  select * into a from private.learning_assignments where id=s.assignment_id;
  select learner_id into learner from public.enrollments where id=s.enrollment_id;
  if learner=auth.uid() then raise exception 'Self review denied' using errcode='42501';end if;
  if exists(select 1 from private.learning_submissions x where x.assignment_id=a.id and x.enrollment_id=s.enrollment_id and x.attempt_number>s.attempt_number) then raise exception 'A newer submission exists' using errcode='40001';end if;
  select max(version) into old_version from private.learning_submission_reviews where submission_id=s.id;
  if coalesce(old_version,0) is distinct from expected_version then raise exception 'Review changed' using errcode='40001';end if;
  if decision is null or decision not in ('graded','revise') or (decision='graded' and (score is null or score<0 or score>a.max_score)) or (decision='revise' and score is not null) then raise exception 'Invalid grade' using errcode='22023';end if;
  if decision='revise' and (s.attempt_number>=a.max_submissions or clock_timestamp()>=a.due_at or not a.is_open) then raise exception 'No resubmission available' using errcode='23514';end if;
  clean_reason:=private.require_reason(reason);
  insert into private.learning_submission_reviews(submission_id,version,decision,score,comment,reason,actor_id)
    values(s.id,coalesce(old_version,0)+1,decision,score,btrim(comment),clean_reason,auth.uid());
  perform private.write_audit('learning.assignment_reviewed',learner,clean_reason,jsonb_build_object('submission_id',s.id,'version',coalesce(old_version,0)+1,'decision',decision));
  return coalesce(old_version,0)+1;
end;$$;

create function private.activity_close(kind text,target_id uuid,reason text) returns void language plpgsql volatile security definer set search_path='' as $$
declare offering uuid;changed boolean;clean_reason text;
begin
  if kind='assignment' then select offering_id into offering from private.learning_assignments where id=target_id;
  elsif kind='feedback' then select offering_id into offering from private.learning_feedback_forms where id=target_id;
  else raise exception 'Unknown activity' using errcode='22023';end if;
  perform private.learning_lock(offering);clean_reason:=private.require_reason(reason);
  if kind='assignment' then update private.learning_assignments set is_open=false where id=target_id and is_open;
  else update private.learning_feedback_forms set is_open=false where id=target_id and is_open;end if;
  changed:=found;
  if changed then perform private.write_audit('learning.activity_closed',null,clean_reason,jsonb_build_object('kind',kind,'id',target_id));end if;
end;$$;

create function private.assignment_detail(target_assignment uuid,learner_only boolean) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a private.learning_assignments%rowtype;e uuid;editor boolean;n integer;last_decision text;latest_id uuid;
begin
  if not private.subject_active() or learner_only is null then raise exception 'Learning access denied' using errcode='42501';end if;
  select * into a from private.learning_assignments where id=target_assignment;
  if not found then raise exception 'Assignment unavailable' using errcode='22023';end if;
  editor:=not learner_only and private.learning_editor(a.offering_id);
  select id into e from public.enrollments where offering_id=a.offering_id and learner_id=auth.uid() and status in ('active','completed');
  if not editor and (e is null or a.available_from>statement_timestamp()) then raise exception 'Learning access denied' using errcode='42501';end if;
  select id,attempt_number into latest_id,n from private.learning_submissions where assignment_id=a.id and enrollment_id=e order by attempt_number desc limit 1;
  select decision into last_decision from private.learning_submission_reviews where submission_id=latest_id order by version desc limit 1;
  return jsonb_build_object('assignment',to_jsonb(a)-'created_by','can_edit',editor,
    'can_submit',not editor and a.is_open and a.available_from<=statement_timestamp() and a.due_at>statement_timestamp() and coalesce(n,0)<a.max_submissions and (n is null or coalesce(last_decision='revise',false)),
    'draft',case when editor then null else (select jsonb_build_object('body',d.body,'version',d.version,'updated_at',d.updated_at) from private.learning_assignment_drafts d where d.assignment_id=a.id and d.enrollment_id=e) end,
    'submissions',case when editor then '[]'::jsonb else coalesce((select jsonb_agg((to_jsonb(s)-'enrollment_id')||jsonb_build_object('reviews',coalesce((select jsonb_agg(to_jsonb(r)-array['actor_id','reason'] order by r.version) from private.learning_submission_reviews r where r.submission_id=s.id),'[]')) order by s.attempt_number desc) from private.learning_submissions s where s.assignment_id=a.id and s.enrollment_id=e),'[]') end);
end;$$;

create function private.assignment_queue(target_assignment uuid,before_id uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare offering uuid;
begin
  select offering_id into offering from private.learning_assignments where id=target_assignment;
  if not private.learning_editor(offering) then raise exception 'Review access denied' using errcode='42501';end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.id desc) from (
    select s.id,s.enrollment_id,p.full_name,s.attempt_number,s.submitted_at,
      (select jsonb_build_object('version',r.version,'decision',r.decision,'score',r.score) from private.learning_submission_reviews r where r.submission_id=s.id order by r.version desc limit 1) review
    from private.learning_submissions s join public.enrollments e on e.id=s.enrollment_id join public.profiles p on p.id=e.learner_id
    where s.assignment_id=target_assignment and (before_id is null or s.id<before_id)
      and not exists(select 1 from private.learning_submissions newer where newer.assignment_id=s.assignment_id and newer.enrollment_id=s.enrollment_id and newer.attempt_number>s.attempt_number)
    order by s.id desc limit 51) x),'[]');
end;$$;
create function private.assignment_submission_read(target_assignment uuid,target_submission uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare offering uuid;s private.learning_submissions%rowtype;
begin
  select offering_id into offering from private.learning_assignments where id=target_assignment;
  if not private.learning_editor(offering) then raise exception 'Review access denied' using errcode='42501';end if;
  select * into s from private.learning_submissions where id=target_submission and assignment_id=target_assignment;
  if not found then raise exception 'Submission unavailable' using errcode='22023';end if;
  return to_jsonb(s)||jsonb_build_object('full_name',(select p.full_name from public.enrollments e join public.profiles p on p.id=e.learner_id where e.id=s.enrollment_id),
    'history',(select jsonb_agg(jsonb_build_object('id',x.id,'attempt_number',x.attempt_number,'submitted_at',x.submitted_at) order by x.attempt_number desc) from private.learning_submissions x where x.assignment_id=s.assignment_id and x.enrollment_id=s.enrollment_id),
    'is_latest',not exists(select 1 from private.learning_submissions newer where newer.assignment_id=s.assignment_id and newer.enrollment_id=s.enrollment_id and newer.attempt_number>s.attempt_number),
    'reviews',coalesce((select jsonb_agg(to_jsonb(r)-'actor_id' order by version) from private.learning_submission_reviews r where r.submission_id=s.id),'[]'));
end;$$;

create function private.feedback_publish(request_id uuid,target_offering uuid,title text,question text,available_from timestamptz,available_until timestamptz) returns uuid
language plpgsql volatile security definer set search_path='' as $$
declare previous private.learning_feedback_forms%rowtype;
begin
  perform private.learning_lock(target_offering);
  select * into previous from private.learning_feedback_forms where id=request_id;
  if found then
    if row(previous.offering_id,previous.title,previous.question,previous.available_from,previous.available_until,previous.created_by)
      is distinct from row(target_offering,btrim(title),btrim(question),available_from,available_until,auth.uid()) then raise exception 'Request changed' using errcode='40001';end if;
    return previous.id;
  end if;
  if (select count(*) from private.learning_feedback_forms where offering_id=target_offering)>=10 then raise exception 'Feedback form limit' using errcode='54000';end if;
  insert into private.learning_feedback_forms(id,offering_id,title,question,available_from,available_until,created_by) values(request_id,target_offering,btrim(title),btrim(question),available_from,available_until,auth.uid());
  perform private.write_audit('learning.feedback_published',null,'نشر تقييم تجربة اختياري',jsonb_build_object('form_id',request_id,'offering_id',target_offering));
  return request_id;
end;$$;
create function private.feedback_submit(target_form uuid,rating integer) returns void language plpgsql volatile security definer set search_path='' as $$
declare f private.learning_feedback_forms%rowtype;e uuid;previous integer;
begin
  select * into f from private.learning_feedback_forms where id=target_form;
  e:=private.activity_learner_lock(f.offering_id);
  select * into f from private.learning_feedback_forms where id=target_form;
  select r.rating into previous from private.learning_feedback_responses r where r.form_id=f.id and r.enrollment_id=e;
  if found then
    if previous is distinct from rating then raise exception 'Response already submitted' using errcode='40001';end if;
    return;
  end if;
  if not f.is_open or clock_timestamp()<f.available_from or clock_timestamp()>=f.available_until then raise exception 'Feedback window closed' using errcode='23514';end if;
  insert into private.learning_feedback_responses(form_id,enrollment_id,rating) values(f.id,e,rating);
  perform private.write_audit('learning.feedback_submitted',auth.uid(),'تقديم تقييم تجربة اختياري',jsonb_build_object('form_id',f.id));
end;$$;

create function private.activity_workspace(target_offering uuid,learner_only boolean) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare editor boolean;e uuid;
begin
  if not private.subject_active() or learner_only is null then raise exception 'Learning access denied' using errcode='42501';end if;
  editor:=not learner_only and private.learning_editor(target_offering);
  select id into e from public.enrollments where offering_id=target_offering and learner_id=auth.uid() and status in ('active','completed');
  if not editor and e is null then raise exception 'Learning access denied' using errcode='42501';end if;
  return jsonb_build_object('can_edit',editor,
    'assignments',coalesce((select jsonb_agg((to_jsonb(a)-array['instructions','created_by']) order by a.due_at,a.id) from private.learning_assignments a where a.offering_id=target_offering and (editor or a.available_from<=statement_timestamp())),'[]'),
    'feedback',coalesce((select jsonb_agg((to_jsonb(f)-'created_by')||jsonb_build_object('own_rating',case when not editor then (select r.rating from private.learning_feedback_responses r where r.form_id=f.id and r.enrollment_id=e) else null end,
      'summary',case when editor then (select jsonb_build_object('responses',count(*),'average',avg(r.rating),'distribution',jsonb_build_array(count(*) filter(where r.rating=1),count(*) filter(where r.rating=2),count(*) filter(where r.rating=3),count(*) filter(where r.rating=4),count(*) filter(where r.rating=5))) from private.learning_feedback_responses r where r.form_id=f.id) else null end) order by f.created_at,f.id)
      from private.learning_feedback_forms f where f.offering_id=target_offering and (editor or f.available_from<=statement_timestamp())),'[]'));
end;$$;

create function public.assignment_publish(request_id uuid,target_offering uuid,title text,instructions text,available_from timestamptz,due_at timestamptz,max_submissions integer,max_score integer,pass_score integer) returns uuid language sql volatile set search_path='' as $$select private.assignment_publish(request_id,target_offering,title,instructions,available_from,due_at,max_submissions,max_score,pass_score);$$;
create function public.assignment_write(target_assignment uuid,request_id uuid,body text,expected_version integer,submit boolean) returns jsonb language sql volatile set search_path='' as $$select private.assignment_write(target_assignment,request_id,body,expected_version,submit);$$;
create function public.assignment_review(target_submission uuid,expected_version integer,decision text,score integer,comment text,reason text) returns integer language sql volatile set search_path='' as $$select private.assignment_review(target_submission,expected_version,decision,score,comment,reason);$$;
create function public.activity_close(kind text,target_id uuid,reason text) returns void language sql volatile set search_path='' as $$select private.activity_close(kind,target_id,reason);$$;
create function public.assignment_detail(target_assignment uuid,learner_only boolean) returns jsonb language sql stable set search_path='' as $$select private.assignment_detail(target_assignment,learner_only);$$;
create function public.assignment_queue(target_assignment uuid,before_id uuid default null) returns jsonb language sql stable set search_path='' as $$select private.assignment_queue(target_assignment,before_id);$$;
create function public.assignment_submission_read(target_assignment uuid,target_submission uuid) returns jsonb language sql stable set search_path='' as $$select private.assignment_submission_read(target_assignment,target_submission);$$;
create function public.feedback_publish(request_id uuid,target_offering uuid,title text,question text,available_from timestamptz,available_until timestamptz) returns uuid language sql volatile set search_path='' as $$select private.feedback_publish(request_id,target_offering,title,question,available_from,available_until);$$;
create function public.feedback_submit(target_form uuid,rating integer) returns void language sql volatile set search_path='' as $$select private.feedback_submit(target_form,rating);$$;
create function public.activity_workspace(target_offering uuid,learner_only boolean) returns jsonb language sql stable set search_path='' as $$select private.activity_workspace(target_offering,learner_only);$$;
revoke all on function private.protect_learning_activity(),private.activity_learner_lock(uuid) from public,anon,authenticated,service_role;
revoke all on function private.assignment_publish(uuid,uuid,text,text,timestamptz,timestamptz,integer,integer,integer),private.assignment_write(uuid,uuid,text,integer,boolean),private.assignment_review(uuid,integer,text,integer,text,text),private.activity_close(text,uuid,text),private.assignment_detail(uuid,boolean),private.assignment_queue(uuid,uuid),private.assignment_submission_read(uuid,uuid),private.feedback_publish(uuid,uuid,text,text,timestamptz,timestamptz),private.feedback_submit(uuid,integer),private.activity_workspace(uuid,boolean),public.assignment_publish(uuid,uuid,text,text,timestamptz,timestamptz,integer,integer,integer),public.assignment_write(uuid,uuid,text,integer,boolean),public.assignment_review(uuid,integer,text,integer,text,text),public.activity_close(text,uuid,text),public.assignment_detail(uuid,boolean),public.assignment_queue(uuid,uuid),public.assignment_submission_read(uuid,uuid),public.feedback_publish(uuid,uuid,text,text,timestamptz,timestamptz),public.feedback_submit(uuid,integer),public.activity_workspace(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function private.assignment_publish(uuid,uuid,text,text,timestamptz,timestamptz,integer,integer,integer),private.assignment_write(uuid,uuid,text,integer,boolean),private.assignment_review(uuid,integer,text,integer,text,text),private.activity_close(text,uuid,text),private.assignment_detail(uuid,boolean),private.assignment_queue(uuid,uuid),private.assignment_submission_read(uuid,uuid),private.feedback_publish(uuid,uuid,text,text,timestamptz,timestamptz),private.feedback_submit(uuid,integer),private.activity_workspace(uuid,boolean),public.assignment_publish(uuid,uuid,text,text,timestamptz,timestamptz,integer,integer,integer),public.assignment_write(uuid,uuid,text,integer,boolean),public.assignment_review(uuid,integer,text,integer,text,text),public.activity_close(text,uuid,text),public.assignment_detail(uuid,boolean),public.assignment_queue(uuid,uuid),public.assignment_submission_read(uuid,uuid),public.feedback_publish(uuid,uuid,text,text,timestamptz,timestamptz),public.feedback_submit(uuid,integer),public.activity_workspace(uuid,boolean) to authenticated;
commit;

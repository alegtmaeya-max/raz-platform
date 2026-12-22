-- Package 7e (launch readiness review, item 10): a learner can withdraw from a batch by themselves.
-- Practice used by training centres: withdrawal is allowed until the batch ends, it keeps every record (attendance, submissions, audit),
-- releases the seat at once, and issues no certificate. A completed enrollment or one that already has a certificate cannot be withdrawn.
-- The existing status «cancelled» is reused, so every report, seat count and reminder that already skips cancelled enrollments keeps working;
-- the new table only says that the learner (not staff) ended it, and whether the batch had started. No reason is asked (owner decision).
-- Returning to the same batch is not self-service: the registration function treats an existing enrollment as «requires review».
begin;

create table private.enrollment_withdrawals (
  enrollment_id uuid primary key references public.enrollments(id),
  withdrawn_at timestamptz not null default clock_timestamp(),
  after_start boolean not null
);
alter table private.enrollment_withdrawals enable row level security;
alter table private.enrollment_withdrawals force row level security;
revoke all on private.enrollment_withdrawals from public,anon,authenticated;

create function private.learner_withdraw(target_enrollment uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare e public.enrollments%rowtype; o public.offerings%rowtype; started boolean;
begin
  if auth.uid() is null or not private.subject_active() then raise exception 'Learning access denied' using errcode='42501'; end if;
  select * into e from public.enrollments where id=target_enrollment and learner_id=auth.uid() for update;
  if not found then raise exception 'Learning access denied' using errcode='42501'; end if;
  if e.status='cancelled' then return jsonb_build_object('id',e.id,'status','cancelled','already',true); end if;
  if e.status not in ('pending','active') then raise exception 'Enrollment cannot be withdrawn' using errcode='23514'; end if;
  select * into o from public.offerings where id=e.offering_id;
  if o.ends_at<=clock_timestamp() then raise exception 'Offering already ended' using errcode='23514'; end if;
  if exists(select 1 from private.certificates c where c.enrollment_id=e.id) then raise exception 'Certificate already issued' using errcode='23514'; end if;
  started:=o.starts_at<=clock_timestamp();
  update public.enrollments set status='cancelled' where id=e.id;
  insert into private.enrollment_withdrawals(enrollment_id,after_start) values(e.id,started);
  perform private.write_audit('enrollment.withdrawn',auth.uid(),'انسحاب المتدرب من الدفعة',
    jsonb_build_object('enrollment_id',e.id,'offering_id',e.offering_id,'after_start',started));
  return jsonb_build_object('id',e.id,'status','cancelled','already',false,'after_start',started);
end;$$;

create function public.learner_withdraw(target_enrollment uuid) returns jsonb language sql volatile set search_path='' as $$select private.learner_withdraw(target_enrollment);$$;

revoke all on function private.learner_withdraw(uuid),public.learner_withdraw(uuid) from public,anon,authenticated,service_role;
grant execute on function private.learner_withdraw(uuid),public.learner_withdraw(uuid) to authenticated;

commit;

-- Email notification outbox (24 Nov 2026).
-- Rows reference user_id, never an address: the sender resolves the confirmed email
-- at claim time. Payloads carry only ids and course/assignment titles, no learner text.
-- Delivery is done by an Edge Function that calls the service_role-only RPCs below;
-- scheduling (pg_cron + pg_net) lives in supabase/ops/notifications-schedule.sql.
begin;
create table private.notification_outbox (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  kind text not null check(kind in ('enrollment_confirmed','session_reminder','submission_reviewed','certificate_issued','support_replied')),
  dedupe_key text not null unique check(char_length(dedupe_key) between 3 and 200),
  payload jsonb not null default '{}' check(jsonb_typeof(payload)='object' and pg_column_size(payload)<=2048),
  status text not null default 'pending' check(status in ('pending','sending','sent','failed')),
  attempts integer not null default 0 check(attempts>=0),
  next_attempt_at timestamptz not null default clock_timestamp(),
  locked_until timestamptz,
  last_error text check(last_error is null or char_length(last_error)<=300),
  created_at timestamptz not null default clock_timestamp(),
  sent_at timestamptz
);
create index notification_outbox_due_idx on private.notification_outbox(next_attempt_at) where status in ('pending','sending');
create index notification_outbox_cleanup_idx on private.notification_outbox(status,created_at) where status in ('sent','failed');
alter table private.notification_outbox enable row level security; alter table private.notification_outbox force row level security;
revoke all on private.notification_outbox from public,anon,authenticated,service_role;

create function private.notification_enqueue(target_user uuid,notification_kind text,key text,body jsonb) returns void
language sql volatile security definer set search_path='' as $$
  insert into private.notification_outbox(user_id,kind,dedupe_key,payload) values(target_user,notification_kind,key,coalesce(body,'{}'))
  on conflict(dedupe_key) do nothing;
$$;

-- Event hooks: triggers keep the already-applied business functions untouched.
create function private.notify_enrollment() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.status='active' then
    perform private.notification_enqueue(new.learner_id,'enrollment_confirmed','enrollment:'||new.id,
      (select jsonb_build_object('offering_id',o.id,'course_title',c.title,'starts_at',o.starts_at)
       from public.offerings o join public.courses c on c.id=o.course_id where o.id=new.offering_id));
  end if;
  return null;
end;$$;
create trigger notify_enrollment after insert on public.enrollments for each row execute function private.notify_enrollment();

create function private.notify_certificate() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.status='issued' then
    perform private.notification_enqueue(e.learner_id,'certificate_issued','certificate:'||new.id,
      jsonb_build_object('offering_id',e.offering_id,'course_title',c.title))
    from public.enrollments e join public.offerings o on o.id=e.offering_id join public.courses c on c.id=o.course_id where e.id=new.enrollment_id;
  end if;
  return null;
end;$$;
create trigger notify_certificate after insert on private.certificates for each row execute function private.notify_certificate();

create function private.notify_support_reply() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.staff_reply then
    perform private.notification_enqueue(t.owner_id,'support_replied','support:'||new.id,jsonb_build_object('ticket_id',t.id))
    from private.support_tickets t where t.id=new.ticket_id and t.owner_id<>new.actor_id;
  end if;
  return null;
end;$$;
create trigger notify_support_reply after insert on private.support_messages for each row execute function private.notify_support_reply();

create function private.notify_submission_review() returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform private.notification_enqueue(e.learner_id,'submission_reviewed','review:'||new.submission_id||':'||new.version,
    jsonb_build_object('offering_id',a.offering_id,'assignment_title',a.title,'decision',new.decision))
  from private.learning_submissions s join private.learning_assignments a on a.id=s.assignment_id
  join public.enrollments e on e.id=s.enrollment_id where s.id=new.submission_id;
  return null;
end;$$;
create trigger notify_submission_review after insert on private.learning_submission_reviews for each row execute function private.notify_submission_review();

-- Called by the schedule: one reminder per learner per session starting within 24 hours.
create function private.notification_enqueue_session_reminders() returns integer
language plpgsql volatile security definer set search_path='' as $$
declare added integer;
begin
  with ins as (
    insert into private.notification_outbox(user_id,kind,dedupe_key,payload)
    select e.learner_id,'session_reminder','reminder:'||s.id||':'||e.learner_id,
      jsonb_build_object('offering_id',s.offering_id,'course_title',c.title,'session_title',s.title,'starts_at',s.starts_at)
    from private.training_sessions s join public.offerings o on o.id=s.offering_id join public.courses c on c.id=o.course_id
    join public.enrollments e on e.offering_id=s.offering_id and e.status='active'
    where s.active and o.status in ('published','closed') and s.starts_at>statement_timestamp() and s.starts_at<=statement_timestamp()+interval '24 hours'
    on conflict(dedupe_key) do nothing returning 1)
  select count(*) into added from ins;
  return added;
end;$$;

-- Claims due rows for the sender. SKIP LOCKED lets overlapping runs share the queue;
-- a crashed sender's rows return to the queue when the 5-minute lock lapses.
create function private.notification_claim(batch integer default 20) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare result jsonb;
begin
  if batch is null or batch not between 1 and 50 then raise exception 'Invalid batch' using errcode='22023'; end if;
  with due as (
    select id from private.notification_outbox
    where (status='pending' and next_attempt_at<=clock_timestamp()) or (status='sending' and locked_until<=clock_timestamp())
    order by next_attempt_at,id limit batch for update skip locked),
  claimed as (
    update private.notification_outbox o set status='sending',attempts=o.attempts+1,locked_until=clock_timestamp()+interval '5 minutes'
    from due where o.id=due.id returning o.*)
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'kind',c.kind,'payload',c.payload,'attempts',c.attempts,
      'email',u.email,'name',nullif(p.full_name,''))),'[]') into result
  from claimed c join public.profiles p on p.id=c.user_id
  left join auth.users u on u.id=c.user_id and u.email_confirmed_at is not null and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp());
  return result;
end;$$;

create function private.notification_complete(target uuid,delivered boolean,failure text default null,permanent boolean default false) returns void
language plpgsql volatile security definer set search_path='' as $$
declare row private.notification_outbox%rowtype;
begin
  select * into row from private.notification_outbox where id=target and status='sending' for update;
  if not found then return; end if;
  if delivered then
    update private.notification_outbox set status='sent',sent_at=clock_timestamp(),locked_until=null,last_error=null where id=target;
  elsif permanent or row.attempts>=6 then
    update private.notification_outbox set status='failed',locked_until=null,last_error=left(coalesce(failure,'failed'),300) where id=target;
  else
    -- Backoff: 2, 4, 8, 16, 32 minutes.
    update private.notification_outbox set status='pending',locked_until=null,last_error=left(coalesce(failure,'failed'),300),
      next_attempt_at=clock_timestamp()+make_interval(mins=>power(2,row.attempts)::integer) where id=target;
  end if;
end;$$;

create function private.notification_cleanup() returns integer language plpgsql volatile security definer set search_path='' as $$
declare removed integer;
begin
  with gone as (delete from private.notification_outbox
    where (status='sent' and created_at<clock_timestamp()-interval '30 days') or (status='failed' and created_at<clock_timestamp()-interval '90 days') returning 1)
  select count(*) into removed from gone;
  return removed;
end;$$;

-- Administration view: counts plus the latest permanent failures, never addresses or bodies.
create function private.notification_health() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not (private.has_staff_role('system_admin') or private.has_staff_role('training_admin')) then
    raise exception 'Administrator access required' using errcode='42501'; end if;
  return jsonb_build_object(
    'pending',(select count(*) from private.notification_outbox where status in ('pending','sending')),
    'failed',(select count(*) from private.notification_outbox where status='failed'),
    'recent_failures',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind,'attempts',f.attempts,'error',f.last_error,'created_at',f.created_at) order by f.created_at desc)
      from (select * from private.notification_outbox where status='failed' order by created_at desc limit 20) f),'[]'));
end;$$;

create function public.notification_claim(batch integer default 20) returns jsonb language sql volatile set search_path='' as $$select private.notification_claim(batch);$$;
create function public.notification_complete(target uuid,delivered boolean,failure text default null,permanent boolean default false) returns void language sql volatile set search_path='' as $$select private.notification_complete(target,delivered,failure,permanent);$$;
create function public.notification_health() returns jsonb language sql stable set search_path='' as $$select private.notification_health();$$;

revoke all on function private.notification_enqueue(uuid,text,text,jsonb),private.notify_enrollment(),private.notify_certificate(),private.notify_support_reply(),private.notify_submission_review(),
  private.notification_enqueue_session_reminders(),private.notification_claim(integer),private.notification_complete(uuid,boolean,text,boolean),private.notification_cleanup(),private.notification_health(),
  public.notification_claim(integer),public.notification_complete(uuid,boolean,text,boolean),public.notification_health() from public,anon,authenticated,service_role;
grant execute on function private.notification_claim(integer),private.notification_complete(uuid,boolean,text,boolean),
  public.notification_claim(integer),public.notification_complete(uuid,boolean,text,boolean) to service_role;
grant execute on function private.notification_health(),public.notification_health() to authenticated;
commit;

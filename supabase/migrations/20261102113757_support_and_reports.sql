begin;
create table private.support_tickets (
  id uuid primary key,owner_id uuid not null references public.profiles(id),
  subject text not null check(char_length(btrim(subject)) between 3 and 180),
  status text not null default 'open' check(status in ('open','waiting','closed')),
  assigned_to uuid references public.profiles(id),version integer not null default 1 check(version>0),
  created_at timestamptz not null default clock_timestamp(),updated_at timestamptz not null default clock_timestamp()
);
create index support_tickets_owner_idx on private.support_tickets(owner_id,id);
create index support_tickets_assigned_idx on private.support_tickets(assigned_to,id);
create table private.support_messages (
  id uuid primary key,ticket_id uuid not null references private.support_tickets(id),
  actor_id uuid not null references public.profiles(id),staff_reply boolean not null,
  body text not null check(char_length(btrim(body)) between 1 and 6000),created_at timestamptz not null default clock_timestamp()
);
create index support_messages_ticket_idx on private.support_messages(ticket_id,created_at,id);
alter table private.support_tickets enable row level security;alter table private.support_tickets force row level security;
alter table private.support_messages enable row level security;alter table private.support_messages force row level security;
revoke all on private.support_tickets,private.support_messages from public,anon,authenticated,service_role;
create trigger support_messages_immutable before update or delete or truncate on private.support_messages for each statement execute function private.reject_audit_mutation();

create function private.support_assignment_active(target_user uuid) returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from private.staff_role_grants g join private.access_subjects s on s.user_id=g.user_id join auth.users u on u.id=g.user_id
    where g.user_id=target_user and g.role_name='support' and g.revoked_at is null and s.status='active' and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=statement_timestamp()));
$$;

create function private.support_lock() returns void language plpgsql volatile security definer set search_path='' as $$
begin
  if current_setting('transaction_isolation')<>'read committed' then raise exception 'Read committed required' using errcode='25000';end if;
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501';end if;
  perform pg_advisory_xact_lock(741923,1);
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501';end if;
end;$$;
create function private.support_create(request_id uuid,subject text,body text) returns uuid language plpgsql volatile security definer set search_path='' as $$
declare existing private.support_tickets%rowtype;
begin
  perform private.support_lock();
  select * into existing from private.support_tickets where id=request_id;
  if found then
    if existing.owner_id<>auth.uid() or existing.subject is distinct from btrim(subject) or not exists(select 1 from private.support_messages m where m.id=request_id and m.body=btrim(support_create.body)) then raise exception 'Request conflict' using errcode='40001';end if;
    return existing.id;
  end if;
  if (select count(*) from private.support_tickets where owner_id=auth.uid() and created_at>clock_timestamp()-interval '1 hour')>=5
    or (select count(*) from private.support_tickets where owner_id=auth.uid() and status<>'closed')>=10 then raise exception 'Support request limit' using errcode='54000';end if;
  insert into private.support_tickets(id,owner_id,subject) values(request_id,auth.uid(),btrim(subject));
  insert into private.support_messages(id,ticket_id,actor_id,staff_reply,body) values(request_id,request_id,auth.uid(),false,btrim(body));
  perform private.write_audit('support.ticket_created',auth.uid(),'فتح تذكرة دعم',jsonb_build_object('ticket_id',request_id));
  return request_id;
end;$$;
create function private.support_list(staff_view boolean,before_id uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.subject_active() or staff_view is null then raise exception 'Support access denied' using errcode='42501';end if;
  if staff_view and not private.has_staff_role('support') then raise exception 'Support staff required' using errcode='42501';end if;
  return coalesce((select jsonb_agg(to_jsonb(t) order by t.id desc) from (
    select id,subject,status,version,created_at,updated_at,coalesce(assigned_to=auth.uid(),false) as assigned_to_me,not private.support_assignment_active(assigned_to) as unassigned
    from private.support_tickets where (before_id is null or id<before_id) and
      (case when staff_view then assigned_to=auth.uid() or (not private.support_assignment_active(assigned_to) and status<>'closed') else owner_id=auth.uid() end)
    order by id desc limit 51) t),'[]');
end;$$;
create function private.support_read(target_ticket uuid,staff_view boolean) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare t private.support_tickets%rowtype;
begin
  if not private.subject_active() or staff_view is null then raise exception 'Support access denied' using errcode='42501';end if;
  select * into t from private.support_tickets where id=target_ticket;
  if not found or (case when staff_view then not private.has_staff_role('support') or t.assigned_to is distinct from auth.uid() else t.owner_id<>auth.uid() end) then raise exception 'Ticket access denied' using errcode='42501';end if;
  return jsonb_build_object('id',t.id,'subject',t.subject,'status',t.status,'version',t.version,'created_at',t.created_at,'staff_view',staff_view,
    'messages',coalesce((select jsonb_agg(jsonb_build_object('id',id,'staff_reply',staff_reply,'body',body,'created_at',created_at) order by created_at,id) from private.support_messages where ticket_id=t.id),'[]'));
end;$$;
create function private.support_claim(target_ticket uuid,expected_version integer) returns void language plpgsql volatile security definer set search_path='' as $$
declare t private.support_tickets%rowtype;
begin
  perform private.support_lock();
  if not private.has_staff_role('support') then raise exception 'Support staff required' using errcode='42501';end if;
  select * into t from private.support_tickets where id=target_ticket for update;
  if not found or t.status='closed' then raise exception 'Ticket unavailable' using errcode='22023';end if;
  if t.assigned_to=auth.uid() then return;end if;
  if private.support_assignment_active(t.assigned_to) or t.version is distinct from expected_version then raise exception 'Ticket already claimed or changed' using errcode='40001';end if;
  update private.support_tickets set assigned_to=auth.uid(),version=version+1,updated_at=clock_timestamp() where id=t.id;
  perform private.write_audit('support.ticket_claimed',t.owner_id,'استلام تذكرة دعم',jsonb_build_object('ticket_id',t.id));
end;$$;
create function private.support_reply(target_ticket uuid,request_id uuid,body text,staff_view boolean) returns void language plpgsql volatile security definer set search_path='' as $$
declare t private.support_tickets%rowtype;old private.support_messages%rowtype;
begin
  perform private.support_lock();
  select * into t from private.support_tickets where id=target_ticket for update;
  if not found or staff_view is null or (case when staff_view then not private.has_staff_role('support') or t.assigned_to is distinct from auth.uid() else t.owner_id<>auth.uid() end) then raise exception 'Ticket access denied' using errcode='42501';end if;
  select * into old from private.support_messages where id=request_id;
  if found then
    if old.actor_id<>auth.uid() or old.ticket_id<>target_ticket or old.staff_reply<>staff_view or old.body is distinct from btrim(body) then raise exception 'Request conflict' using errcode='40001';end if;
    return;
  end if;
  if t.status='closed' then raise exception 'Ticket closed' using errcode='23514';end if;
  if (select count(*) from private.support_messages where ticket_id=t.id)>=200 or (select count(*) from private.support_messages where actor_id=auth.uid() and created_at>clock_timestamp()-interval '1 minute')>=10 then raise exception 'Message limit' using errcode='54000';end if;
  insert into private.support_messages(id,ticket_id,actor_id,staff_reply,body) values(request_id,t.id,auth.uid(),staff_view,btrim(body));
  update private.support_tickets set status=case when staff_view then 'waiting' else 'open' end,version=version+1,updated_at=clock_timestamp() where id=t.id;
  perform private.write_audit('support.ticket_replied',t.owner_id,'إضافة رد إلى تذكرة الدعم',jsonb_build_object('ticket_id',t.id,'message_id',request_id,'staff_reply',staff_view));
end;$$;
create function private.support_transition(target_ticket uuid,expected_version integer,operation text,reason text) returns void language plpgsql volatile security definer set search_path='' as $$
declare t private.support_tickets%rowtype;clean_reason text;
begin
  perform private.support_lock();
  if not private.has_staff_role('support') then raise exception 'Support staff required' using errcode='42501';end if;
  select * into t from private.support_tickets where id=target_ticket for update;
  if not found or t.assigned_to is distinct from auth.uid() then raise exception 'Ticket access denied' using errcode='42501';end if;
  if t.version is distinct from expected_version then raise exception 'Ticket changed' using errcode='40001';end if;
  if operation is null or operation not in ('close','reopen','release') then raise exception 'Invalid transition' using errcode='22023';end if;
  clean_reason:=private.require_reason(reason);
  if operation='release' and t.status='closed' then raise exception 'Reopen before release' using errcode='23514';end if;
  update private.support_tickets set status=case operation when 'close' then 'closed' when 'reopen' then 'open' else status end,
    assigned_to=case when operation='release' then null else assigned_to end,version=version+1,updated_at=clock_timestamp() where id=t.id;
  perform private.write_audit('support.ticket_transition',t.owner_id,clean_reason,jsonb_build_object('ticket_id',t.id,'operation',operation,'before_status',t.status));
end;$$;

create function private.learning_report(target_offering uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.learning_editor(target_offering) then raise exception 'Reporting access denied' using errcode='42501';end if;
  return jsonb_build_object('offering_id',target_offering,'generated_at',statement_timestamp(),
    'rows',coalesce((select jsonb_agg(jsonb_build_object('enrollment_id',e.id,'full_name',p.full_name,'status',e.status,
      'attendance_threshold_bps',(v.terms->>'attendance_threshold_bps')::integer,'session_count',s.n,'recorded_sessions',s.recorded,'stale_sessions',s.stale,
      'scheduled_seconds',s.scheduled,'attended_seconds',s.attended,'submitted_attempts',q.submitted,'passed_attempts',q.passed) order by e.id)
      from public.enrollments e join public.profiles p on p.id=e.learner_id join private.offering_terms_versions v on v.id=e.accepted_terms_version_id
      cross join lateral(select count(*)::integer n,count(a.session_id)::integer recorded,count(*) filter(where a.session_version<>x.version)::integer stale,
        coalesce(sum(greatest(0,floor(extract(epoch from x.ends_at))-ceil(extract(epoch from x.starts_at))))::bigint,0) scheduled,
        coalesce(sum(case when a.session_version=x.version then a.attended_seconds else 0 end),0)::bigint attended
        from private.training_sessions x left join private.learning_attendance a on a.session_id=x.id and a.enrollment_id=e.id where x.offering_id=e.offering_id and x.active) s
      cross join lateral(select count(*) filter(where status='submitted')::integer submitted,count(*) filter(where status='submitted' and passed)::integer passed from private.learning_attempts where enrollment_id=e.id) q
      where e.offering_id=target_offering and e.status in ('active','completed')),'[]'));
end;$$;
create function public.support_create(request_id uuid,subject text,body text) returns uuid language sql volatile set search_path='' as $$select private.support_create(request_id,subject,body);$$;
create function public.support_list(staff_view boolean,before_id uuid default null) returns jsonb language sql stable set search_path='' as $$select private.support_list(staff_view,before_id);$$;
create function public.support_read(target_ticket uuid,staff_view boolean) returns jsonb language sql stable set search_path='' as $$select private.support_read(target_ticket,staff_view);$$;
create function public.support_claim(target_ticket uuid,expected_version integer) returns void language sql volatile set search_path='' as $$select private.support_claim(target_ticket,expected_version);$$;
create function public.support_reply(target_ticket uuid,request_id uuid,body text,staff_view boolean) returns void language sql volatile set search_path='' as $$select private.support_reply(target_ticket,request_id,body,staff_view);$$;
create function public.support_transition(target_ticket uuid,expected_version integer,operation text,reason text) returns void language sql volatile set search_path='' as $$select private.support_transition(target_ticket,expected_version,operation,reason);$$;
create function public.learning_report(target_offering uuid) returns jsonb language sql stable set search_path='' as $$select private.learning_report(target_offering);$$;
revoke all on function private.support_lock(),private.support_assignment_active(uuid) from public,anon,authenticated,service_role;
revoke all on function private.support_create(uuid,text,text),private.support_list(boolean,uuid),private.support_read(uuid,boolean),private.support_claim(uuid,integer),private.support_reply(uuid,uuid,text,boolean),private.support_transition(uuid,integer,text,text),private.learning_report(uuid),public.support_create(uuid,text,text),public.support_list(boolean,uuid),public.support_read(uuid,boolean),public.support_claim(uuid,integer),public.support_reply(uuid,uuid,text,boolean),public.support_transition(uuid,integer,text,text),public.learning_report(uuid) from public,anon,authenticated,service_role;
grant execute on function private.support_create(uuid,text,text),private.support_list(boolean,uuid),private.support_read(uuid,boolean),private.support_claim(uuid,integer),private.support_reply(uuid,uuid,text,boolean),private.support_transition(uuid,integer,text,text),private.learning_report(uuid),public.support_create(uuid,text,text),public.support_list(boolean,uuid),public.support_read(uuid,boolean),public.support_claim(uuid,integer),public.support_reply(uuid,uuid,text,boolean),public.support_transition(uuid,integer,text,text),public.learning_report(uuid) to authenticated;
commit;

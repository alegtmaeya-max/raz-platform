-- Package 13: closing items before launch. Forward-only; no stored row is rewritten.

-- 1) Default completion terms in Western digits (owner's decision, package 11هـ). Only the generator changes:
--    every existing offering_terms_versions row keeps the text it was published with.
--    The replaced body has md5 11e86c794f15a6e9fd1eb9ef97bd01f3 (package 10أ-2, read from dev on 2026-12-21).
create or replace function private.completion_terms_text(attendance_bps integer) returns text
language sql immutable set search_path='' as $$
  select 'حضور '||trim(trailing '.' from trim(trailing '0' from to_char(attendance_bps/100.0,'FM990.00')))||'% من مدة الجلسات على الأقل';
$$;
revoke all on function private.completion_terms_text(integer) from public,anon,authenticated,service_role;

-- 2) Retire the unbounded legacy catalog RPC (stage A). The application reads only training_catalog_page and
--    training_public_course since the bounded catalog (20260909153514); nothing in src calls training_catalog().
drop function public.training_catalog();
drop function private.training_catalog();

-- 3) Rate limit the two per-offering CSV downloads that were audited but not limited (security review, package 13).
--    Same shape as the other exports (PT429), with a higher ceiling because a trainer downloads several activity
--    tables of one batch in a row: 30 per 10 minutes per person and per kind of file. Bodies otherwise identical to
--    20261209151000_package_10a2_learning.sql and 20261209170000_package_10b.sql.
create index if not exists audit_events_actor_action_created_idx on private.audit_events(actor_id, action, created_at desc);

create or replace function private.learning_export_log(kind text,target_id uuid,row_count integer) returns void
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
  if (select count(*) from private.audit_events a where a.actor_id=auth.uid() and a.action='learning.results_exported' and a.created_at>now()-interval '10 minutes')>=30 then
    raise exception 'Export temporarily limited' using errcode='PT429'; end if;
  perform private.write_audit('learning.results_exported',null,'تصدير جدول نتائج المتدربين CSV',jsonb_build_object('kind',kind,'target_id',target_id,'offering_id',offering,'rows',row_count));
end;$$;

create or replace function private.roster_export_log(target_offering uuid,row_count integer) returns void
language plpgsql volatile security definer set search_path='' as $$
begin
  if row_count is null or row_count<0 then raise exception 'Invalid export' using errcode='22023'; end if;
  if not private.is_offering_trainer_strict(target_offering) then raise exception 'Trainer roster denied' using errcode='42501'; end if;
  if (select count(*) from private.audit_events a where a.actor_id=auth.uid() and a.action='learning.roster_exported' and a.created_at>now()-interval '10 minutes')>=30 then
    raise exception 'Export temporarily limited' using errcode='PT429'; end if;
  perform private.write_audit('learning.roster_exported',null,'تنزيل كشف المتدربين CSV',jsonb_build_object('offering_id',target_offering,'rows',row_count));
end;$$;
-- create or replace keeps the existing grants (execute to authenticated, which the invoker wrappers need).

-- 4) Hygiene: a trigger function needs no EXECUTE grant to fire; take it away from the API roles.
revoke execute on function private.offering_terms_delete_guard() from public,anon,authenticated;

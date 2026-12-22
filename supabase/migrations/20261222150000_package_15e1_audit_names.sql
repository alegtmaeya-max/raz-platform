-- Package 15e-1: the audit log shows people by name instead of raw ids.
-- The audit function itself (rate limit, committed-request check, «audit.read» entry) is NOT touched. The page asks this separate read-only
-- function for the names of the ids it is about to show. It needs the same permission as the log (audit.view), returns only the display
-- name (never contact details), accepts at most 200 ids, and writes nothing. Unknown ids simply come back without a name.
begin;

create function private.audit_people(ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not private.subject_active() or not private.has_permission('audit.view') then
    raise exception 'Administrative access denied' using errcode='42501';
  end if;
  if ids is null or cardinality(ids) > 200 then raise exception 'Too many people requested' using errcode='22023'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'full_name',nullif(btrim(p.full_name),'')) order by p.id)
    from public.profiles p where p.id = any(ids)),'[]'::jsonb);
end;$$;

create function public.audit_people(ids uuid[]) returns jsonb language sql stable set search_path='' as $$select private.audit_people(ids);$$;

revoke all on function private.audit_people(uuid[]),public.audit_people(uuid[]) from public,anon,authenticated,service_role;
grant execute on function private.audit_people(uuid[]),public.audit_people(uuid[]) to authenticated;

commit;

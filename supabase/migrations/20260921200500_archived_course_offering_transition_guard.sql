-- Keep the course/offering archive hierarchy consistent. A course may be
-- archived only after all child offerings, and a child cannot be restored
-- while its parent course remains archived.
begin;

create or replace function private.training_transition(entity text,entity_id uuid,expected_version integer,new_status text,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; previous_status text; old_version integer; saved jsonb;
begin
  perform private.lock_training_mutation(); clean_reason:=private.require_reason(reason);
  if entity='course' then select c.status,c.version into previous_status,old_version from public.courses c where c.id=entity_id;
  elsif entity='offering' then select o.status,o.version into previous_status,old_version from public.offerings o where o.id=entity_id;
  else raise exception 'Unsupported transition entity' using errcode='22023'; end if;
  if old_version is null then raise exception 'Training record unavailable' using errcode='22023'; end if;
  if expected_version is distinct from old_version then raise exception 'Training record changed; reload' using errcode='40001'; end if;
  if not coalesce((previous_status='draft' and new_status in ('published','archived'))
    or (previous_status='published' and (new_status='archived' or (entity='offering' and new_status='closed')))
    or (entity='offering' and previous_status='closed' and new_status in ('published','archived'))
    or (previous_status='archived' and new_status='draft'),false) then
    raise exception 'Invalid status transition' using errcode='22023'; end if;
  if entity='course' then
    if new_status='archived' and exists(
      select 1 from public.offerings offered where offered.course_id=entity_id and offered.status<>'archived'
    ) then
      raise exception 'Archive course offerings before archiving course' using errcode='23514';
    end if;
    if new_status='published' then perform private.training_assert_course(entity_id); end if;
    update public.courses c set status=new_status,version=version+1 where c.id=entity_id returning to_jsonb(c) into saved;
  else
    if previous_status='archived' and new_status='draft' and exists(
      select 1 from public.offerings offered
      join public.courses parent on parent.id=offered.course_id
      where offered.id=entity_id and parent.status='archived'
    ) then
      raise exception 'Archived parent course must be restored before restoring offering' using errcode='23514';
    end if;
    if previous_status='archived' and private.training_occupied(entity_id)>0 then
      raise exception 'Occupied archived offering cannot be reopened as draft' using errcode='23514'; end if;
    if new_status='published' then perform private.training_assert_offering(entity_id,true); end if;
    update public.offerings o set status=new_status,version=version+1 where o.id=entity_id;
    saved:=private.training_offering_row(entity_id);
  end if;
  perform private.write_audit('training.'||entity||'.transition',null,clean_reason,
    jsonb_build_object('entity_id',entity_id,'previous_status',previous_status,'status',new_status,'previous_version',expected_version,'version',saved->'version'));
  return saved;
end;
$$;

commit;

-- Package 15e-4: bulk actions on offerings (assign one trainer to several offerings, close registration on several offerings).
-- Review only: this file is not applied anywhere until the owner approves it.
-- Design: the function adds no rules of its own. For every offering it calls the existing single-offering functions
-- (private.training_assign_trainer, private.training_transition), so their permission checks, version checks, schedule checks,
-- locks and per-offering audit entries all apply unchanged. On top of that it adds: at most 25 offerings per call, all-or-nothing
-- (one failing offering rolls the whole call back), a required reason, and one summary audit entry.
begin;

create function private.training_bulk_offerings(bulk_action text,target_offerings uuid[],target_trainer uuid,bulk_reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; ids uuid[]; one uuid; o public.offerings%rowtype; done integer:=0;
begin
  if bulk_action is null or bulk_action not in ('assign_trainer','close_registration') then
    raise exception 'Unsupported bulk action' using errcode='22023'; end if;
  if target_offerings is null or cardinality(target_offerings)<1 or cardinality(target_offerings)>25 then
    raise exception 'Between 1 and 25 offerings are required' using errcode='22023'; end if;
  if bulk_action='assign_trainer' and target_trainer is null then
    raise exception 'A trainer is required' using errcode='22023'; end if;
  -- The permission is the one the single-offering action needs; the inner functions check it again for every offering.
  perform private.lock_training_mutation(case bulk_action when 'assign_trainer' then 'trainers.assign' else 'training.manage' end);
  clean_reason:=private.require_reason(bulk_reason);
  select coalesce(array_agg(x order by x),'{}') into ids from (select distinct unnest(target_offerings) as x) d;
  foreach one in array ids loop
    select * into o from public.offerings where id=one for update;
    if o.id is null then raise exception 'Offering unavailable' using errcode='22023'; end if;
    if bulk_action='assign_trainer' then
      perform private.training_assign_trainer(o.id,target_trainer,true,o.version,clean_reason);
    else
      if o.status<>'published' then raise exception 'Only published offerings can close registration' using errcode='22023'; end if;
      perform private.training_transition('offering',o.id,o.version,'closed',clean_reason);
    end if;
    done:=done+1;
  end loop;
  perform private.write_audit('training.offerings.bulk',null,clean_reason,
    jsonb_build_object('action',bulk_action,'count',done,'offering_ids',to_jsonb(ids),'trainer_id',target_trainer));
  return jsonb_build_object('action',bulk_action,'count',done);
end;$$;

create function public.training_bulk_offerings(bulk_action text,target_offerings uuid[],target_trainer uuid default null,bulk_reason text default null) returns jsonb
language sql volatile security invoker set search_path='' as $$
  select private.training_bulk_offerings(bulk_action,target_offerings,target_trainer,
    coalesce(nullif(btrim(bulk_reason),''),case bulk_action when 'assign_trainer' then 'سجل تلقائي: إسناد مدرب إلى عدة دفعات' else 'سجل تلقائي: إغلاق التسجيل في عدة دفعات' end));
$$;

revoke all on function private.training_bulk_offerings(text,uuid[],uuid,text),public.training_bulk_offerings(text,uuid[],uuid,text) from public,anon,authenticated,service_role;
grant execute on function private.training_bulk_offerings(text,uuid[],uuid,text),public.training_bulk_offerings(text,uuid[],uuid,text) to authenticated;

commit;

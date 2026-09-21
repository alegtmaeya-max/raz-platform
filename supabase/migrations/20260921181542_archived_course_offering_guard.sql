-- An archived course is a read-only parent for authenticated platform
-- mutations. Trusted restore/import work can still rebuild historical rows.
begin;

create or replace function private.training_reject_archived_course_offering_insert() returns trigger
language plpgsql set search_path='' as $$
begin
  if current_setting('raz.training_save', true)='on'
    and exists(select 1 from public.courses c where c.id=new.course_id and c.status='archived') then
    raise exception 'Archived course cannot receive new offerings' using errcode='23514';
  end if;
  return new;
end;
$$;

drop trigger if exists training_archived_course_offering_insert on public.offerings;
create trigger training_archived_course_offering_insert
before insert on public.offerings
for each row execute function private.training_reject_archived_course_offering_insert();

-- Mark only the supported public save entry point. The transaction-local marker
-- lets trusted restore/import inserts preserve historical archived relationships.
create or replace function public.training_save(
  entity text,
  payload jsonb,
  expected_version integer,
  reason text default null
) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
begin
  perform set_config('raz.training_save','on',true);
  return private.training_save(
    entity,
    payload,
    expected_version,
    coalesce(
      nullif(btrim(reason),''),
      'سجل تلقائي: ' || case when expected_version=0 then 'إنشاء ' else 'تحديث ' end ||
      case entity
        when 'category' then 'تصنيف تدريبي'
        when 'trainer' then 'ملف مدرب'
        when 'course' then 'دورة تدريبية'
        when 'offering' then 'دفعة تدريبية'
        when 'session' then 'جلسة تدريبية'
        else 'بيانات التدريب'
      end
    )
  );
end;
$$;

-- Application callers must use the marked public wrapper.
revoke execute on function private.training_save(text,jsonb,integer,text) from authenticated;
revoke all on function private.training_reject_archived_course_offering_insert()
  from public, anon, authenticated, service_role;
grant execute on function public.training_save(text,jsonb,integer,text) to authenticated;

commit;

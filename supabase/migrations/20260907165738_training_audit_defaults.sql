-- Training operations are recorded automatically; staff do not need to invent
-- a justification for each routine save. Explicit reasons from older clients
-- remain compatible. Existing private authorization and audit functions stay intact.
begin;

create or replace function public.training_save(entity text,payload jsonb,expected_version integer,reason text default null) returns jsonb
language sql volatile security invoker set search_path='' as $$
  select private.training_save(entity,payload,expected_version,
    coalesce(nullif(btrim(reason),''),
      'سجل تلقائي: ' || case when expected_version=0 then 'إنشاء ' else 'تحديث ' end ||
      case entity when 'category' then 'تصنيف تدريبي' when 'trainer' then 'ملف مدرب'
        when 'course' then 'دورة تدريبية' when 'offering' then 'دفعة تدريبية'
        when 'session' then 'جلسة تدريبية' else 'بيانات التدريب' end));
$$;

create or replace function public.training_transition(entity text,entity_id uuid,expected_version integer,new_status text,reason text default null) returns jsonb
language sql volatile security invoker set search_path='' as $$
  select private.training_transition(entity,entity_id,expected_version,new_status,
    coalesce(nullif(btrim(reason),''),
      'سجل تلقائي: ' || case new_status when 'published' then 'نشر ' when 'archived' then 'أرشفة '
        when 'closed' then 'إغلاق التسجيل في ' when 'draft' then 'إعادة إلى المسودة: ' else 'تغيير حالة ' end ||
      case entity when 'course' then 'الدورة التدريبية' when 'offering' then 'الدفعة التدريبية' else 'بيانات التدريب' end));
$$;

create or replace function public.training_assign_trainer(offering_id uuid,trainer_id uuid,enabled boolean,expected_version integer,reason text default null) returns jsonb
language sql volatile security invoker set search_path='' as $$
  select private.training_assign_trainer(offering_id,trainer_id,enabled,expected_version,
    coalesce(nullif(btrim(reason),''),
      case when enabled then 'سجل تلقائي: إسناد مدرب إلى الدفعة التدريبية'
        else 'سجل تلقائي: إلغاء إسناد مدرب إلى الدفعة التدريبية' end));
$$;

-- Publishing is one explicit user action. The parent course and selected
-- offering publish atomically; validation failure rolls back both and their logs.
create function private.training_publish_offering(offering_id uuid,expected_version integer,expected_course_version integer) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare offered public.offerings%rowtype; course public.courses%rowtype;
begin
  perform private.lock_training_mutation();
  select * into offered from public.offerings o where o.id=offering_id;
  if offered.id is null then
    raise exception 'Training record unavailable' using errcode='22023';
  end if;
  select * into course from public.courses c where c.id=offered.course_id;
  if expected_version is distinct from offered.version or expected_course_version is distinct from course.version then
    raise exception 'Training record changed; reload' using errcode='40001';
  end if;
  if course.status='archived' then
    raise exception 'Archived course cannot be published through an offering' using errcode='23514';
  end if;
  if course.status='draft' then
    perform private.training_transition('course',course.id,course.version,'published',
      'سجل تلقائي: نشر الدورة مع الدفعة التدريبية');
  end if;
  return private.training_transition('offering',offered.id,offered.version,'published',
    'سجل تلقائي: نشر الدفعة التدريبية');
end;
$$;

create function public.training_publish_offering(offering_id uuid,expected_version integer,expected_course_version integer) returns jsonb
language sql volatile security invoker set search_path='' as $$
  select private.training_publish_offering(offering_id,expected_version,expected_course_version);
$$;

-- CREATE OR REPLACE preserves the existing wrappers' grants. Scope the new
-- entry points explicitly; they delegate to the same protected mutation path.
revoke all on function private.training_publish_offering(uuid,integer,integer),public.training_publish_offering(uuid,integer,integer)
  from public,anon,authenticated,service_role;
grant execute on function private.training_publish_offering(uuid,integer,integer),public.training_publish_offering(uuid,integer,integer)
  to authenticated;

commit;

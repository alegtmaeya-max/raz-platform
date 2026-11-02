begin;

create function private.training_course_create_context() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_staff_role('training_admin') then
    raise exception 'Training administration access denied' using errcode='42501';
  end if;
  return jsonb_build_object(
    'categories',coalesce((
      select jsonb_agg(to_jsonb(k) order by k.name,k.id)
      from private.training_categories k
    ),'[]'::jsonb)
  );
end;
$$;

create function public.training_course_create_context() returns jsonb
language sql stable security invoker set search_path='' as $$
  select private.training_course_create_context();
$$;

revoke all on function private.training_course_create_context(),public.training_course_create_context()
  from public,anon,authenticated,service_role;
grant execute on function private.training_course_create_context(),public.training_course_create_context()
  to authenticated;

commit;

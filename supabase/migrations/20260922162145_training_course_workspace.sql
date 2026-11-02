begin;

create function private.training_course_workspace(target_course_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_staff_role('training_admin') then
    raise exception 'Training administration access denied' using errcode='42501';
  end if;
  return jsonb_build_object(
    'course',(select to_jsonb(c) from public.courses c where c.id=target_course_id),
    'offerings',coalesce((select jsonb_agg(private.training_offering_row(o.id) order by o.starts_at,o.id)
      from public.offerings o where o.course_id=target_course_id),'[]'::jsonb),
    'categories',coalesce((select jsonb_agg(to_jsonb(k) order by k.name,k.id)
      from private.training_categories k),'[]'::jsonb),
    'sessions',coalesce((select jsonb_agg(to_jsonb(s) order by s.starts_at,s.id)
      from private.training_sessions s join public.offerings o on o.id=s.offering_id
      where o.course_id=target_course_id),'[]'::jsonb),
    'assignments',coalesce((select jsonb_agg(to_jsonb(a) order by a.offering_id,a.trainer_id)
      from private.training_assignments a join public.offerings o on o.id=a.offering_id
      where o.course_id=target_course_id),'[]'::jsonb)
  );
end;
$$;

create function public.training_course_workspace(target_course_id uuid) returns jsonb
language sql stable set search_path='' as $$
  select private.training_course_workspace(target_course_id);
$$;

revoke all on function private.training_course_workspace(uuid),public.training_course_workspace(uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.training_course_workspace(uuid),public.training_course_workspace(uuid)
  to authenticated;

commit;

begin;

create or replace function private.training_my_enrollments() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.subject_active() then
    raise exception 'Learner access denied' using errcode='42501';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',e.id,
      'status',e.status,
      'offering_id',o.id,
      'course_title',coalesce(nullif(accepted.terms->>'course_title',''),c.title),
      'starts_at',o.starts_at,
      'ends_at',o.ends_at
    ) order by o.starts_at desc,e.id)
    from public.enrollments e
    join public.offerings o on o.id=e.offering_id
    join public.courses c on c.id=o.course_id
    left join private.offering_terms_versions accepted on accepted.id=e.accepted_terms_version_id
    where e.learner_id=auth.uid()
  ),'[]'::jsonb);
end;
$$;

revoke all on function private.training_my_enrollments() from public,anon,authenticated,service_role;
grant execute on function private.training_my_enrollments() to authenticated;

commit;

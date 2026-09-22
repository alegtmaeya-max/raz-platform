begin;

create function private.training_overview()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_staff_role('training_admin') then
    raise exception 'Training administration access denied' using errcode='42501';
  end if;
  return (
    with recent_courses as materialized (
      select c.*,count(o.id)::integer as offering_count
      from public.courses c left join public.offerings o on o.course_id=c.id
      group by c.id
      order by case when c.status='draft' then 0 else 1 end,c.created_at desc,c.id
      limit 4
    ), next_offerings as materialized (
      select o.*,c.title as course_title,private.training_occupied(o.id) as occupied_seats
      from public.offerings o join public.courses c on c.id=o.course_id
      where o.ends_at>=now() and o.status<>'archived'
      order by o.starts_at,o.id
      limit 5
    )
    select jsonb_build_object(
      'course_count',(select count(*) from public.courses),
      'draft_count',(select count(*) from public.courses where status='draft'),
      'offering_count',(select count(*) from public.offerings),
      'published_offering_count',(select count(*) from public.offerings where status='published'),
      'recent_courses',coalesce((select jsonb_agg(to_jsonb(c) order by case when c.status='draft' then 0 else 1 end,c.created_at desc,c.id) from recent_courses c),'[]'::jsonb),
      'next_offerings',coalesce((select jsonb_agg(to_jsonb(o) order by o.starts_at,o.id) from next_offerings o),'[]'::jsonb)
    )
  );
end;
$$;

create function public.training_overview()
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.training_overview();
$$;

revoke all on function private.training_overview(),public.training_overview()
  from public,anon,authenticated,service_role;
grant execute on function private.training_overview(),public.training_overview() to authenticated;

commit;

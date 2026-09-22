create function private.training_offering_workspace(target_offering_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  target public.offerings%rowtype;
begin
  if not private.has_staff_role('training_admin') then
    raise exception 'Training administration access denied' using errcode='42501';
  end if;

  select * into target from public.offerings where id=target_offering_id;
  if target.id is null then
    return jsonb_build_object(
      'courses','[]'::jsonb,
      'offerings','[]'::jsonb,
      'categories','[]'::jsonb,
      'trainers','[]'::jsonb,
      'sessions','[]'::jsonb,
      'assignments','[]'::jsonb,
      'trainer_accounts','[]'::jsonb
    );
  end if;

  return (
    with target_assignment_rows as materialized (
      select a.*
      from private.training_assignments a
      where a.offering_id=target.id
    ),
    assigned_trainer_ids as materialized (
      select distinct a.trainer_id
      from target_assignment_rows a
      where a.active
    ),
    related_assignment_rows as materialized (
      select a.*
      from private.training_assignments a
      where a.offering_id=target.id
        or (
          a.active
          and a.trainer_id in(select trainer_id from assigned_trainer_ids)
          and exists(
            select 1 from public.offerings o
            where o.id=a.offering_id and o.status in('published','closed')
          )
        )
    ),
    related_offering_ids as materialized (
      select target.id as id
      union
      select distinct a.offering_id
      from related_assignment_rows a
      where a.offering_id<>target.id
    )
    select jsonb_build_object(
      'courses',coalesce((
        select jsonb_agg(to_jsonb(c) order by c.created_at desc,c.id)
        from public.courses c
        where c.id=target.course_id
      ),'[]'::jsonb),
      'offerings',coalesce((
        select jsonb_agg(private.training_offering_row(o.id) order by o.starts_at,o.id)
        from public.offerings o
        where o.id in(select id from related_offering_ids)
      ),'[]'::jsonb),
      'categories',coalesce((
        select jsonb_agg(to_jsonb(k) order by k.name,k.id)
        from private.training_categories k
        where k.id=(select c.category_id from public.courses c where c.id=target.course_id)
      ),'[]'::jsonb),
      'trainers',coalesce((
        select jsonb_agg(to_jsonb(t) order by t.display_name,t.id)
        from private.training_trainers t
      ),'[]'::jsonb),
      'sessions',coalesce((
        select jsonb_agg(to_jsonb(s) order by s.starts_at,s.id)
        from private.training_sessions s
        where s.offering_id=target.id
          or (
            s.active
            and s.offering_id in(select id from related_offering_ids where id<>target.id)
          )
      ),'[]'::jsonb),
      'assignments',coalesce((
        select jsonb_agg(to_jsonb(a) order by a.offering_id,a.trainer_id)
        from related_assignment_rows a
      ),'[]'::jsonb),
      'trainer_accounts',coalesce((
        select jsonb_agg(
          jsonb_build_object('user_id',u.id,'full_name',p.full_name,'email',u.email)
          order by u.id
        )
        from auth.users u
        join public.profiles p on p.id=u.id
        join private.access_subjects access on access.user_id=u.id and access.status='active'
        join private.staff_role_grants grant_row on grant_row.user_id=u.id
          and grant_row.role_name='trainer' and grant_row.revoked_at is null
        where u.email_confirmed_at is not null
          and u.deleted_at is null
          and not coalesce(u.is_anonymous,false)
          and (u.banned_until is null or u.banned_until<=clock_timestamp())
      ),'[]'::jsonb)
    )
  );
end;
$$;

create function public.training_offering_workspace(target_offering_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select private.training_offering_workspace(target_offering_id);
$$;

revoke all on function private.training_offering_workspace(uuid) from public,anon,authenticated,service_role;
revoke all on function public.training_offering_workspace(uuid) from public,anon,authenticated,service_role;
grant execute on function private.training_offering_workspace(uuid) to authenticated;
grant execute on function public.training_offering_workspace(uuid) to authenticated;

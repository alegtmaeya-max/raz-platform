-- Additive rollout: move every catalog consumer to these bounded readers before
-- executing the separately gated retirement draft in docs/catalog-retirement.sql.
begin;

create index courses_public_page_idx on public.courses(created_at desc,id desc) where status='published';
create index courses_public_category_page_idx on public.courses(category_id,created_at desc,id desc) where status='published';
create index offerings_public_page_idx on public.offerings(course_id,starts_at,id) where status='published';
create index training_sessions_public_page_idx on private.training_sessions(offering_id,starts_at,id) where active;

-- Same literal-word normalization as the Arabic catalog search. No dynamic SQL,
-- LIKE patterns or regular expressions come from request values.
create function private.training_catalog_search_text(value text) returns text
language sql immutable strict set search_path='' as $$
  select btrim(regexp_replace(translate(regexp_replace(lower(normalize(value,NFKC)),
    U&'[\064b-\065f\0670\0640]','','g'), 'أإآٱ','اااا'), '[[:space:]]+',' ','g'));
$$;

create function private.training_catalog_page(search_text text default '',category_slug text default '',
  after_created_at timestamptz default null,after_id uuid default null,category_after_slug text default '',page_size integer default 12)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare normalized_query text; search_terms text[];
begin
  if search_text is null or char_length(search_text)>160 or category_slug is null or char_length(category_slug)>120
    or (category_slug<>'' and category_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$')
    or category_after_slug is null or char_length(category_after_slug)>120
    or (category_after_slug<>'' and category_after_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$')
    or page_size is null or page_size<1 or page_size>24
    or ((after_created_at is null)<>(after_id is null))
    or (after_created_at is not null and not isfinite(after_created_at)) then
    raise exception 'Invalid catalog page parameters' using errcode='22023';
  end if;
  normalized_query:=private.training_catalog_search_text(search_text);
  search_terms:=case when normalized_query='' then '{}'::text[] else string_to_array(normalized_query,' ') end;
  return (
    with candidates as materialized (
      select c.id,c.slug,c.title,c.summary,c.outcomes,c.audience,c.prerequisites,c.created_at,
        case when k.id is null then null else jsonb_build_object('id',k.id,'slug',k.slug,'name',k.name) end as category
      from public.courses c left join private.training_categories k on k.id=c.category_id and k.active
      where c.status='published' and (category_slug='' or k.slug=category_slug)
        and (after_created_at is null or (c.created_at,c.id)<(after_created_at,after_id))
        and not exists(select 1 from unnest(search_terms) term where strpos(
          private.training_catalog_search_text(concat_ws(' ',c.title,c.summary,c.audience,k.name,array_to_string(c.outcomes,' '))),term)=0)
      order by c.created_at desc,c.id desc limit page_size+1
    ), course_page as materialized (select * from candidates order by created_at desc,id desc limit page_size),
    category_candidates as materialized (
      select k.id,k.slug,k.name from private.training_categories k
      where k.active and k.slug>category_after_slug and exists(select 1 from public.courses c where c.category_id=k.id and c.status='published')
      order by k.slug limit 51
    ), category_page as materialized (select * from category_candidates order by slug limit 50)
    select jsonb_build_object(
      'courses',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'slug',c.slug,'title',c.title,'summary',c.summary,
        'outcomes',c.outcomes,'audience',c.audience,'prerequisites',c.prerequisites,'category',c.category) order by c.created_at desc,c.id desc) from course_page c),'[]'::jsonb),
      'categories',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'slug',k.slug,'name',k.name) order by k.slug) from category_page k),'[]'::jsonb),
      'selected_category',(select jsonb_build_object('id',k.id,'slug',k.slug,'name',k.name) from private.training_categories k
        where k.slug=category_slug and k.active and exists(select 1 from public.courses c where c.category_id=k.id and c.status='published')),
      'has_more',(select count(*)>page_size from candidates),
      'next_cursor',case when (select count(*)>page_size from candidates) then
        (select jsonb_build_object('at',created_at,'id',id) from course_page order by created_at,id limit 1) else null end,
      'categories_has_more',(select count(*)>50 from category_candidates),
      'categories_next_cursor',case when (select count(*)>50 from category_candidates) then
        (select slug from category_page order by slug desc limit 1) else null end)
  );
end;
$$;

create function private.training_public_course(course_slug text,
  offering_after_starts_at timestamptz default null,offering_after_id uuid default null,selected_offering_id uuid default null,
  session_after_starts_at timestamptz default null,session_after_id uuid default null,trainer_after_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if course_slug is null or char_length(course_slug) not between 1 and 120 or course_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    or ((offering_after_starts_at is null)<>(offering_after_id is null))
    or (offering_after_starts_at is not null and not isfinite(offering_after_starts_at))
    or ((session_after_starts_at is null)<>(session_after_id is null))
    or (session_after_starts_at is not null and not isfinite(session_after_starts_at)) then
    raise exception 'Invalid public course parameters' using errcode='22023';
  end if;
  return (
    with visible_course as materialized (
      select c.id,jsonb_build_object('id',c.id,'slug',c.slug,'title',c.title,'summary',c.summary,'outcomes',c.outcomes,
        'audience',c.audience,'prerequisites',c.prerequisites,
        'category',case when k.id is null then null else jsonb_build_object('id',k.id,'slug',k.slug,'name',k.name) end) as value
      from public.courses c left join private.training_categories k on k.id=c.category_id and k.active
      where c.slug=course_slug and c.status='published'
    ), offering_candidates as materialized (
      select o.* from public.offerings o join visible_course c on c.id=o.course_id
      where o.status='published' and o.ends_at>=now()
        and (offering_after_starts_at is null or (o.starts_at,o.id)>(offering_after_starts_at,offering_after_id))
      order by o.starts_at,o.id limit 11
    ), offering_page as materialized (select * from offering_candidates order by starts_at,id limit 10),
    chosen_offering as materialized (
      select o.* from public.offerings o join visible_course c on c.id=o.course_id
      where o.status='published' and o.ends_at>=now() and o.id=selected_offering_id
      union all
      (select * from offering_page where selected_offering_id is null order by starts_at,id limit 1)
    ), offering_values as materialized (
      select o.id,o.starts_at,jsonb_build_object('id',o.id,'starts_at',o.starts_at,'ends_at',o.ends_at,
        'price_halalas',o.price_halalas,'delivery_mode',o.delivery_mode,'capacity',o.capacity,
        'registration_opens_at',o.registration_opens_at,'registration_closes_at',o.registration_closes_at,
        'attendance_threshold_bps',o.attendance_threshold_bps,'completion_requirements',o.completion_requirements,'location',o.location) as value
      from (select * from offering_page union select * from chosen_offering) o
    ), session_candidates as materialized (
      select s.id,s.title,s.starts_at,s.ends_at from private.training_sessions s join chosen_offering o on o.id=s.offering_id
      where s.active and (session_after_starts_at is null or (s.starts_at,s.id)>(session_after_starts_at,session_after_id))
      order by s.starts_at,s.id limit 51
    ), session_page as materialized (select * from session_candidates order by starts_at,id limit 50),
    trainer_candidates as materialized (
      select t.id,t.display_name,t.bio,t.specialty from private.training_trainers t
      join private.training_assignments a on a.trainer_id=t.id and a.active join chosen_offering o on o.id=a.offering_id
      where t.active and (trainer_after_id is null or t.id>trainer_after_id) order by t.id limit 21
    ), trainer_page as materialized (select * from trainer_candidates order by id limit 20)
    select jsonb_build_object(
      'course',(select value from visible_course),
      'offerings',coalesce((select jsonb_agg(v.value order by v.starts_at,v.id) from offering_values v join offering_page o on o.id=v.id),'[]'::jsonb),
      'offerings_has_more',(select count(*)>10 from offering_candidates),
      'offerings_next_cursor',case when (select count(*)>10 from offering_candidates) then
        (select jsonb_build_object('at',starts_at,'id',id) from offering_page order by starts_at desc,id desc limit 1) else null end,
      'selected_offering',(select v.value from offering_values v join chosen_offering o on o.id=v.id),
      'selection_unavailable',exists(select 1 from visible_course) and selected_offering_id is not null and not exists(select 1 from chosen_offering),
      'sessions',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'starts_at',s.starts_at,'ends_at',s.ends_at) order by s.starts_at,s.id) from session_page s),'[]'::jsonb),
      'sessions_has_more',(select count(*)>50 from session_candidates),
      'sessions_next_cursor',case when (select count(*)>50 from session_candidates) then
        (select jsonb_build_object('at',starts_at,'id',id) from session_page order by starts_at desc,id desc limit 1) else null end,
      'trainers',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'display_name',t.display_name,'bio',t.bio,'specialty',t.specialty) order by t.id) from trainer_page t),'[]'::jsonb),
      'trainers_has_more',(select count(*)>20 from trainer_candidates),
      'trainers_next_cursor',case when (select count(*)>20 from trainer_candidates) then
        (select id from trainer_page order by id desc limit 1) else null end)
  );
end;
$$;

create function public.training_catalog_page(search_text text default '',category_slug text default '',
  after_created_at timestamptz default null,after_id uuid default null,category_after_slug text default '',page_size integer default 12)
returns jsonb language sql stable set search_path='' as $$
  select private.training_catalog_page(search_text,category_slug,after_created_at,after_id,category_after_slug,page_size);
$$;
create function public.training_public_course(course_slug text,
  offering_after_starts_at timestamptz default null,offering_after_id uuid default null,selected_offering_id uuid default null,
  session_after_starts_at timestamptz default null,session_after_id uuid default null,trainer_after_id uuid default null)
returns jsonb language sql stable set search_path='' as $$
  select private.training_public_course(course_slug,offering_after_starts_at,offering_after_id,selected_offering_id,
    session_after_starts_at,session_after_id,trainer_after_id);
$$;

-- Explicit revocation also covers projects with inherited/default role grants.
revoke all on function private.training_catalog_search_text(text),
  private.training_catalog_page(text,text,timestamptz,uuid,text,integer),public.training_catalog_page(text,text,timestamptz,uuid,text,integer),
  private.training_public_course(text,timestamptz,uuid,uuid,timestamptz,uuid,uuid),public.training_public_course(text,timestamptz,uuid,uuid,timestamptz,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.training_catalog_page(text,text,timestamptz,uuid,text,integer),public.training_catalog_page(text,text,timestamptz,uuid,text,integer),
  private.training_public_course(text,timestamptz,uuid,uuid,timestamptz,uuid,uuid),public.training_public_course(text,timestamptz,uuid,uuid,timestamptz,uuid,uuid)
  to anon,authenticated;

commit;

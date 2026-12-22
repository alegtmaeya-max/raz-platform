-- Package 12b-2: catalog filters and sorting, the «coming soon» section and «notify me when a date opens».
-- Forward-only. Nothing that exists is replaced: training_catalog_page keeps serving the home page; the catalog page moves to the new
-- training_catalog_browse (offset paging, so a sort by nearest date can page). Interest is a private table reached only through definer functions.
begin;

-- 1) Interest: one row per learner and course. A learner is limited to 30 open interests so the table cannot be filled by one account.
create table private.course_interests (
  course_id uuid not null references public.courses(id) on delete cascade,
  learner_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  primary key (course_id,learner_id)
);
create index course_interests_learner_idx on private.course_interests(learner_id);
alter table private.course_interests enable row level security;
alter table private.course_interests force row level security;
revoke all on private.course_interests from public,anon,authenticated;

create function private.course_interest_set(target_course uuid,wanted boolean) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
begin
  if auth.uid() is null or not private.subject_active() or wanted is null then raise exception 'Learning access denied' using errcode='42501'; end if;
  if not wanted then
    delete from private.course_interests where course_id=target_course and learner_id=auth.uid();
    return jsonb_build_object('interested',false);
  end if;
  if not exists(select 1 from public.courses c where c.id=target_course and c.status='published') then
    raise exception 'Course unavailable' using errcode='22023'; end if;
  if not exists(select 1 from private.course_interests i where i.course_id=target_course and i.learner_id=auth.uid())
    and (select count(*) from private.course_interests i where i.learner_id=auth.uid())>=30 then
    raise exception 'Too many interests' using errcode='23514'; end if;
  insert into private.course_interests(course_id,learner_id) values(target_course,auth.uid()) on conflict do nothing;
  return jsonb_build_object('interested',true);
end;$$;
create function public.course_interest_set(target_course uuid,wanted boolean) returns jsonb
language sql volatile set search_path='' as $$ select private.course_interest_set(target_course,wanted); $$;

-- The caller's own interests in courses that are still published. open_offering_id is a batch whose registration is open with a free seat,
-- so «waiting for a date» can say that the wait is over.
create function private.my_course_interests() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not private.subject_active() then raise exception 'Learning access denied' using errcode='42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('course_id',c.id,'slug',c.slug,'title',c.title,'created_at',i.created_at,'open_offering_id',n.id)
      order by i.created_at desc,c.id)
    from private.course_interests i join public.courses c on c.id=i.course_id and c.status='published'
    left join lateral (
      select o.id from public.offerings o
      where o.course_id=c.id and o.status='published' and o.ends_at>=clock_timestamp()
        and clock_timestamp()>=o.registration_opens_at and clock_timestamp()<least(o.registration_closes_at,o.starts_at)
        and private.training_occupied(o.id)<o.capacity
      order by o.starts_at,o.id limit 1) n on true
    where i.learner_id=auth.uid()),'[]'::jsonb);
end;$$;
create function public.my_course_interests() returns jsonb language sql stable set search_path='' as $$ select private.my_course_interests(); $$;

-- Demand indicator for staff: counts only, never who.
create function private.training_course_interest_counts(course_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not (private.has_permission('training.manage') or private.has_permission('registrations.manage')) then
    raise exception 'Administrative access denied' using errcode='42501'; end if;
  if course_ids is null or cardinality(course_ids)>200 then raise exception 'Invalid course list' using errcode='22023'; end if;
  return coalesce((select jsonb_object_agg(i.course_id::text,i.n) from (
    select course_id,count(*)::int as n from private.course_interests where course_id=any(course_ids) group by course_id) i),'{}'::jsonb);
end;$$;
create function public.training_course_interest_counts(course_ids uuid[]) returns jsonb
language sql stable set search_path='' as $$ select private.training_course_interest_counts(course_ids); $$;

-- 2) The catalog page with filters. Offering filters (mode, month in Makkah time, free or paid) pick the nearest upcoming published batch that
--    satisfies all of them, and that batch is the one the card shows. Courses without any upcoming batch go to «soon» and only when no
--    offering filter is active (they cannot satisfy one).
create function private.training_catalog_browse(search_text text default '',category_slug text default '',delivery text default '',
  month_filter text default '',price_filter text default '',sort_by text default 'soonest',page_offset integer default 0,
  page_size integer default 12,category_after_slug text default '') returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare normalized_query text; search_terms text[]; month_from timestamptz; month_to timestamptz; filtered boolean;
begin
  if search_text is null or char_length(search_text)>160 or category_slug is null or char_length(category_slug)>120
    or (category_slug<>'' and category_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$')
    or category_after_slug is null or char_length(category_after_slug)>120
    or (category_after_slug<>'' and category_after_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$')
    or delivery is null or delivery not in ('','online','in_person')
    or month_filter is null or (month_filter<>'' and month_filter !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$')
    or price_filter is null or price_filter not in ('','free','paid')
    or sort_by is null or sort_by not in ('soonest','newest')
    or page_offset is null or page_offset<0 or page_offset>480
    or page_size is null or page_size<1 or page_size>24 then
    raise exception 'Invalid catalog parameters' using errcode='22023';
  end if;
  if month_filter<>'' then
    month_from:=((month_filter||'-01')::timestamp) at time zone 'Asia/Riyadh';
    month_to:=(((month_filter||'-01')::timestamp)+interval '1 month') at time zone 'Asia/Riyadh';
  end if;
  filtered:=delivery<>'' or month_filter<>'' or price_filter<>'';
  normalized_query:=private.training_catalog_search_text(search_text);
  search_terms:=case when normalized_query='' then '{}'::text[] else string_to_array(normalized_query,' ') end;
  return (
    with matched as materialized (
      select c.id,c.slug,c.title,c.summary,c.outcomes,c.audience,c.prerequisites,c.created_at,
        case when k.id is null then null else jsonb_build_object('id',k.id,'slug',k.slug,'name',k.name) end as category,
        n.id as offering_id,n.starts_at,n.price_halalas,n.delivery_mode
      from public.courses c
      left join private.training_categories k on k.id=c.category_id and k.active
      left join lateral (
        select o.id,o.starts_at,o.price_halalas,o.delivery_mode from public.offerings o
        where o.course_id=c.id and o.status='published' and o.ends_at>=now()
          and (delivery='' or o.delivery_mode=delivery)
          and (month_filter='' or (o.starts_at>=month_from and o.starts_at<month_to))
          and (price_filter='' or (price_filter='free' and o.price_halalas=0) or (price_filter='paid' and o.price_halalas>0))
        order by o.starts_at,o.id limit 1) n on true
      where c.status='published' and (category_slug='' or k.slug=category_slug)
        and not exists(select 1 from unnest(search_terms) term where strpos(
          private.training_catalog_search_text(concat_ws(' ',c.title,c.summary,c.audience,k.name,array_to_string(c.outcomes,' '))),term)=0)
    ), dated as materialized (select * from matched where offering_id is not null),
    page_candidates as materialized (
      select * from dated
      order by case when sort_by='soonest' then starts_at end asc nulls last,created_at desc,id desc
      offset page_offset limit page_size+1
    ), course_page as materialized (
      select * from page_candidates
      order by case when sort_by='soonest' then starts_at end asc nulls last,created_at desc,id desc limit page_size
    ), soon as materialized (
      select * from matched where offering_id is null and not filtered order by created_at desc,id desc limit 24
    ), category_candidates as materialized (
      select k.id,k.slug,k.name from private.training_categories k
      where k.active and k.slug>category_after_slug and exists(select 1 from public.courses c where c.category_id=k.id and c.status='published')
      order by k.slug limit 51
    ), category_page as materialized (select * from category_candidates order by slug limit 50)
    select jsonb_build_object(
      'courses',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'slug',c.slug,'title',c.title,'summary',c.summary,
        'outcomes',c.outcomes,'audience',c.audience,'prerequisites',c.prerequisites,'category',c.category,
        'next_offering',jsonb_build_object('id',c.offering_id,'starts_at',c.starts_at,'price_halalas',c.price_halalas,'delivery_mode',c.delivery_mode))
        order by case when sort_by='soonest' then c.starts_at end asc nulls last,c.created_at desc,c.id desc) from course_page c),'[]'::jsonb),
      'soon',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'slug',c.slug,'title',c.title,'summary',c.summary,
        'outcomes',c.outcomes,'audience',c.audience,'prerequisites',c.prerequisites,'category',c.category,'next_offering',null)
        order by c.created_at desc,c.id desc) from soon c),'[]'::jsonb),
      'total',(select count(*) from dated),
      'has_more',(select count(*)>page_size from page_candidates),
      'categories',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'slug',k.slug,'name',k.name) order by k.slug) from category_page k),'[]'::jsonb),
      'selected_category',(select jsonb_build_object('id',k.id,'slug',k.slug,'name',k.name) from private.training_categories k
        where k.slug=category_slug and k.active and exists(select 1 from public.courses c where c.category_id=k.id and c.status='published')),
      'categories_has_more',(select count(*)>50 from category_candidates),
      'categories_next_cursor',case when (select count(*)>50 from category_candidates) then
        (select slug from category_page order by slug desc limit 1) else null end)
  );
end;$$;
create function public.training_catalog_browse(search_text text default '',category_slug text default '',delivery text default '',
  month_filter text default '',price_filter text default '',sort_by text default 'soonest',page_offset integer default 0,
  page_size integer default 12,category_after_slug text default '') returns jsonb
language sql stable set search_path='' as $$
  select private.training_catalog_browse(search_text,category_slug,delivery,month_filter,price_filter,sort_by,page_offset,page_size,category_after_slug); $$;

revoke all on function
  private.course_interest_set(uuid,boolean),public.course_interest_set(uuid,boolean),
  private.my_course_interests(),public.my_course_interests(),
  private.training_course_interest_counts(uuid[]),public.training_course_interest_counts(uuid[]),
  private.training_catalog_browse(text,text,text,text,text,text,integer,integer,text),
  public.training_catalog_browse(text,text,text,text,text,text,integer,integer,text)
  from public,anon,authenticated,service_role;
grant execute on function private.course_interest_set(uuid,boolean),public.course_interest_set(uuid,boolean),
  private.my_course_interests(),public.my_course_interests(),
  private.training_course_interest_counts(uuid[]),public.training_course_interest_counts(uuid[]) to authenticated;
grant execute on function private.training_catalog_browse(text,text,text,text,text,text,integer,integer,text),
  public.training_catalog_browse(text,text,text,text,text,text,integer,integer,text) to anon,authenticated;
commit;

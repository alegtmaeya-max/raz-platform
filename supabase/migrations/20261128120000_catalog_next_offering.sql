-- Catalog cards show the nearest upcoming published offering and its price (28 Nov 2026).
-- Forward migration: replaces training_catalog_page with the same signature and the same rules,
-- adding `next_offering` per course (null when nothing is upcoming). Visibility matches the public course page:
-- published offering that has not ended. The old function body is otherwise unchanged.
begin;
create or replace function private.training_catalog_page(search_text text default '',category_slug text default '',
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
        'outcomes',c.outcomes,'audience',c.audience,'prerequisites',c.prerequisites,'category',c.category,
        'next_offering',(select jsonb_build_object('id',o.id,'starts_at',o.starts_at,'price_halalas',o.price_halalas,'delivery_mode',o.delivery_mode)
          from public.offerings o where o.course_id=c.id and o.status='published' and o.ends_at>=now() order by o.starts_at,o.id limit 1)) order by c.created_at desc,c.id desc) from course_page c),'[]'::jsonb),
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
commit;

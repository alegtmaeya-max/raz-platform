begin;

create index courses_admin_page_idx on public.courses(created_at desc,id);

create function private.training_course_page(search_text text default '',filter_status text default '',
  filter_category_id uuid default null,page_number integer default 1,page_size integer default 25)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare clean_search text; search_pattern text;
begin
  if not private.has_staff_role('training_admin') then
    raise exception 'Training administration access denied' using errcode='42501';
  end if;
  if search_text is null or char_length(search_text)>160 or filter_status is null
    or filter_status not in ('','draft','published','archived')
    or page_number is null or page_number<1 or page_number>100000
    or page_size is null or page_size<1 or page_size>100 then
    raise exception 'Invalid course search or page' using errcode='22023';
  end if;
  clean_search:=btrim(search_text);
  search_pattern:='%'||replace(replace(replace(clean_search,E'\\',E'\\\\'), '%',E'\\%'),'_',E'\\_')||'%';
  return (
    with matching_courses as materialized (
      select c.*,count(o.id)::integer as offering_count,
        count(o.id) filter(where o.status='published')::integer as published_offering_count
      from public.courses c left join public.offerings o on o.course_id=c.id
      where (clean_search='' or c.title ilike search_pattern escape E'\\' or c.summary ilike search_pattern escape E'\\')
        and (filter_status='' or c.status::text=filter_status)
        and (filter_category_id is null or c.category_id=filter_category_id)
      group by c.id
    ), course_page as (
      select * from matching_courses order by created_at desc,id
      limit page_size offset ((page_number::bigint-1)*page_size::bigint)
    )
    select jsonb_build_object(
      'courses',coalesce((select jsonb_agg(to_jsonb(c) order by c.created_at desc,c.id) from course_page c),'[]'::jsonb),
      'categories',coalesce((select jsonb_agg(to_jsonb(k) order by k.name,k.id) from private.training_categories k),'[]'::jsonb),
      'total',(select count(*) from matching_courses),'page',page_number,'page_size',page_size)
  );
end;
$$;

create function public.training_course_page(search_text text default '',filter_status text default '',
  filter_category_id uuid default null,page_number integer default 1,page_size integer default 25)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.training_course_page(search_text,filter_status,filter_category_id,page_number,page_size);
$$;

revoke all on function private.training_course_page(text,text,uuid,integer,integer),
  public.training_course_page(text,text,uuid,integer,integer)
  from public,anon,authenticated,service_role;
grant execute on function private.training_course_page(text,text,uuid,integer,integer),
  public.training_course_page(text,text,uuid,integer,integer) to authenticated;

commit;

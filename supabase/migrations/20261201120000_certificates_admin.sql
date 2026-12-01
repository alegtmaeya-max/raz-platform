-- Package 6a (1 Dec 2026): the /admin/certificates section.
-- Read functions for the certificate list, detail, offering overview and CSV, plus a bulk issue that reuses certificate_issue
-- (so every certificate keeps its own snapshot, number, audit entry and eligibility check). All require the certificates.issue permission.
-- Nothing here changes who is eligible or what a certificate shows: eligibility and the issue snapshot are untouched.
begin;

create function private.certificate_search(search_text text default '',course_filter uuid default null,offering_filter uuid default null,
  status_filter text default 'all',from_date date default null,to_date date default null,page_number integer default 1,page_size integer default 25)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare clean_search text; search_pattern text; code text; result jsonb;
begin
  if not private.has_permission('certificates.issue') then raise exception 'Certificate administration denied' using errcode='42501'; end if;
  if search_text is null or char_length(search_text)>160 or status_filter is null or status_filter not in ('all','issued','revoked')
    or page_number is null or page_number<1 or page_size is null or page_size<1 or page_size>100
    or (from_date is not null and to_date is not null and from_date>to_date) then
    raise exception 'Invalid certificate search' using errcode='22023';
  end if;
  clean_search:=btrim(search_text);
  search_pattern:='%'||replace(replace(replace(clean_search,E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_')||'%';
  code:=case when clean_search='' then null else private.certificate_normalize_code(clean_search) end;
  with matching as materialized (
    select c.id,c.status,c.certificate_number,c.verification_code,c.issued_at,c.revoked_at,
      c.snapshot->>'learner_name' as learner_name,u.email::text as email,c.snapshot->>'course_title' as course_title,
      o.id as offering_id,o.course_id,o.starts_at,o.ends_at
    from private.certificates c join public.enrollments e on e.id=c.enrollment_id join public.offerings o on o.id=e.offering_id
      join auth.users u on u.id=e.learner_id
    where (course_filter is null or o.course_id=course_filter) and (offering_filter is null or o.id=offering_filter)
      and (from_date is null or (c.issued_at at time zone 'Asia/Riyadh')::date>=from_date)
      and (to_date is null or (c.issued_at at time zone 'Asia/Riyadh')::date<=to_date)
      and (clean_search='' or c.snapshot->>'learner_name' ilike search_pattern escape E'\\' or u.email::text ilike search_pattern escape E'\\'
        or c.certificate_number ilike search_pattern escape E'\\' or (code is not null and c.verification_code=code))
  ), filtered as (select * from matching where status_filter='all' or status=status_filter),
  page as (select f.* from filtered f order by f.issued_at desc,f.id limit page_size offset ((page_number::bigint-1)*page_size::bigint))
  select jsonb_build_object(
    'rows',coalesce((select jsonb_agg(to_jsonb(p) order by p.issued_at desc,p.id) from page p),'[]'::jsonb),
    'total',(select count(*) from filtered),'issued',(select count(*) from matching where status='issued'),
    'revoked',(select count(*) from matching where status='revoked'),'page',page_number,'page_size',page_size) into result;
  return result;
end;
$$;

-- One certificate with everything staff may see, including who issued or revoked it and the audit trail of that certificate.
create function private.certificate_detail(target uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not private.has_permission('certificates.issue') then raise exception 'Certificate administration denied' using errcode='42501'; end if;
  select jsonb_build_object(
    'certificate',jsonb_build_object('id',c.id,'status',c.status,'certificate_number',c.certificate_number,'verification_code',c.verification_code,
      'issued_at',c.issued_at,'revoked_at',c.revoked_at,'issue_reason',c.issue_reason,'revoke_reason',c.revoke_reason,'snapshot',c.snapshot-'eligibility',
      'eligibility',c.snapshot->'eligibility','issued_by_name',(select ip.full_name from public.profiles ip where ip.id=c.issued_by),
      'revoked_by_name',(select rp.full_name from public.profiles rp where rp.id=c.revoked_by)),
    'learner',jsonb_build_object('user_id',e.learner_id,'full_name',lp.full_name,'email',u.email::text),
    'offering',jsonb_build_object('id',o.id,'course_id',o.course_id,'course_title',co.title,'starts_at',o.starts_at,'ends_at',o.ends_at),
    'history',coalesce((select jsonb_agg(jsonb_build_object('action',a.action,'created_at',a.created_at,'reason',a.reason,
        'actor_name',(select ap.full_name from public.profiles ap where ap.id=a.actor_id)) order by a.created_at,a.id)
      from private.audit_events a where a.action like 'certificate.%' and a.details->>'certificate_id'=c.id::text),'[]'::jsonb)) into result
  from private.certificates c join public.enrollments e on e.id=c.enrollment_id join public.offerings o on o.id=e.offering_id
    join public.courses co on co.id=o.course_id join public.profiles lp on lp.id=e.learner_id join auth.users u on u.id=e.learner_id
  where c.id=target;
  if result is null then raise exception 'Certificate unavailable' using errcode='22023'; end if;
  return result;
end;
$$;

-- Courses and offerings for the list filters (newest first, bounded).
create function private.certificate_filters() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_permission('certificates.issue') then raise exception 'Certificate administration denied' using errcode='42501'; end if;
  return jsonb_build_object(
    'courses',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'title',x.title) order by x.title,x.id)
      from (select co.id,co.title from public.courses co order by co.created_at desc limit 300) x),'[]'::jsonb),
    'offerings',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'course_id',x.course_id,'starts_at',x.starts_at,'ends_at',x.ends_at) order by x.starts_at desc,x.id)
      from (select o.id,o.course_id,o.starts_at,o.ends_at from public.offerings o order by o.starts_at desc limit 500) x),'[]'::jsonb));
end;
$$;

-- Offerings that have confirmed learners, with how many are enrolled, certified and ready (eligible, not yet certified).
create function private.certificate_offerings(page_number integer default 1,page_size integer default 20) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not private.has_permission('certificates.issue') then raise exception 'Certificate administration denied' using errcode='42501'; end if;
  if page_number is null or page_number<1 or page_size is null or page_size<1 or page_size>50 then
    raise exception 'Invalid page' using errcode='22023';
  end if;
  with scoped as (
    select o.id,o.course_id,o.starts_at,o.ends_at from public.offerings o
    where exists(select 1 from public.enrollments e where e.offering_id=o.id and e.status in ('active','completed'))
  ), page as (
    select s.*,co.title,(s.ends_at<=statement_timestamp()) as ended from scoped s join public.courses co on co.id=s.course_id
    order by s.ends_at desc,s.id limit page_size offset ((page_number::bigint-1)*page_size::bigint)
  )
  select jsonb_build_object(
    'rows',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'course_title',p.title,'starts_at',p.starts_at,'ends_at',p.ends_at,'ended',p.ended,
        'enrolled',(select count(*) from public.enrollments e where e.offering_id=p.id and e.status in ('active','completed')),
        'issued',(select count(*) from private.certificates c join public.enrollments e on e.id=c.enrollment_id where e.offering_id=p.id and c.status='issued'),
        'ready',case when not p.ended then 0 else (select count(*) from public.enrollments e where e.offering_id=p.id and e.status in ('active','completed')
          and not exists(select 1 from private.certificates c where c.enrollment_id=e.id and c.status='issued')
          and coalesce((private.certificate_eligibility(e.id)->>'eligible')::boolean,false)) end)
      order by p.ends_at desc,p.id) from page p),'[]'::jsonb),
    'total',(select count(*) from scoped),'page',page_number,'page_size',page_size) into result;
  return result;
end;
$$;

-- Heading data for one offering's eligibility table.
create function private.certificate_offering_info(target uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not private.has_permission('certificates.issue') then raise exception 'Certificate administration denied' using errcode='42501'; end if;
  select jsonb_build_object('id',o.id,'course_title',c.title,'starts_at',o.starts_at,'ends_at',o.ends_at,'ended',o.ends_at<=statement_timestamp(),'status',o.status)
    into result from public.offerings o join public.courses c on c.id=o.course_id where o.id=target;
  if result is null then raise exception 'Offering unavailable' using errcode='22023'; end if;
  return result;
end;
$$;

-- Issues a certificate to every eligible learner of an offering who has none yet. Each one goes through certificate_issue, so it has its own
-- eligibility check, snapshot, number and audit entry; learners who are not eligible, or the actor's own enrollment, are skipped and counted.
create function private.certificate_issue_all(target_offering uuid,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare r record; issued integer:=0; skipped_self integer:=0; failed integer:=0; clean_reason text; limit_per_run constant integer:=500; seen integer:=0;
begin
  perform private.lock_training_mutation('certificates.issue');
  clean_reason:=private.require_reason(reason);
  if not exists(select 1 from public.offerings where id=target_offering) then raise exception 'Offering unavailable' using errcode='22023'; end if;
  for r in select e.id,e.learner_id from public.enrollments e
      where e.offering_id=target_offering and e.status in ('active','completed')
        and not exists(select 1 from private.certificates c where c.enrollment_id=e.id and c.status='issued')
      order by e.created_at,e.id
  loop
    if not coalesce((private.certificate_eligibility(r.id)->>'eligible')::boolean,false) then continue; end if;
    seen:=seen+1;
    if seen>limit_per_run then exit; end if;
    if r.learner_id=auth.uid() then skipped_self:=skipped_self+1; continue; end if;
    begin
      perform private.certificate_issue(r.id,clean_reason);
      issued:=issued+1;
    exception when others then
      failed:=failed+1;
    end;
  end loop;
  perform private.write_audit('certificate.bulk_issued',null,clean_reason,
    jsonb_build_object('offering_id',target_offering,'issued',issued,'skipped_self',skipped_self,'failed',failed));
  return jsonb_build_object('issued',issued,'skipped_self',skipped_self,'failed',failed,'more',seen>limit_per_run);
end;
$$;

-- CSV source: certificates of an optional offering/status, newest first, at most 5000 rows, audited and rate limited.
create function private.certificate_export(offering_filter uuid default null,status_filter text default 'all') returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare rows jsonb; n integer;
begin
  if not private.has_permission('certificates.issue') then raise exception 'Certificate administration denied' using errcode='42501'; end if;
  if status_filter is null or status_filter not in ('all','issued','revoked') then raise exception 'Invalid export request' using errcode='22023'; end if;
  if (select count(*) from private.audit_events a where a.actor_id=auth.uid() and a.action='certificate.export' and a.created_at>now()-interval '10 minutes')>=5 then
    raise exception 'Export temporarily limited' using errcode='PT429';
  end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.issued_at desc,x.id),'[]'::jsonb) into rows from (
    select c.id,c.certificate_number,c.verification_code,c.status,c.issued_at,c.revoked_at,c.snapshot->>'learner_name' as learner_name,u.email::text as email,
      c.snapshot->>'course_title' as course_title,o.starts_at,o.ends_at
    from private.certificates c join public.enrollments e on e.id=c.enrollment_id join public.offerings o on o.id=e.offering_id join auth.users u on u.id=e.learner_id
    where (offering_filter is null or o.id=offering_filter) and (status_filter='all' or c.status=status_filter)
    order by c.issued_at desc,c.id limit 5000) x;
  n:=jsonb_array_length(rows);
  perform private.write_audit('certificate.export',null,'تصدير سجل الشهادات',jsonb_build_object('rows',n,'offering_id',offering_filter,'status',status_filter));
  return rows;
end;
$$;

create function public.certificate_search(search_text text default '',course_filter uuid default null,offering_filter uuid default null,status_filter text default 'all',
  from_date date default null,to_date date default null,page_number integer default 1,page_size integer default 25) returns jsonb
  language sql stable set search_path='' as $$ select private.certificate_search(search_text,course_filter,offering_filter,status_filter,from_date,to_date,page_number,page_size); $$;
create function public.certificate_detail(target uuid) returns jsonb language sql stable set search_path='' as $$ select private.certificate_detail(target); $$;
create function public.certificate_filters() returns jsonb language sql stable set search_path='' as $$ select private.certificate_filters(); $$;
create function public.certificate_offerings(page_number integer default 1,page_size integer default 20) returns jsonb
  language sql stable set search_path='' as $$ select private.certificate_offerings(page_number,page_size); $$;
create function public.certificate_offering_info(target uuid) returns jsonb language sql stable set search_path='' as $$ select private.certificate_offering_info(target); $$;
create function public.certificate_issue_all(target_offering uuid,reason text) returns jsonb
  language sql volatile set search_path='' as $$ select private.certificate_issue_all(target_offering,reason); $$;
create function public.certificate_export(offering_filter uuid default null,status_filter text default 'all') returns jsonb
  language sql volatile set search_path='' as $$ select private.certificate_export(offering_filter,status_filter); $$;

revoke all on function
  private.certificate_search(text,uuid,uuid,text,date,date,integer,integer),private.certificate_detail(uuid),private.certificate_filters(),
  private.certificate_offerings(integer,integer),private.certificate_offering_info(uuid),private.certificate_issue_all(uuid,text),private.certificate_export(uuid,text),
  public.certificate_search(text,uuid,uuid,text,date,date,integer,integer),public.certificate_detail(uuid),public.certificate_filters(),
  public.certificate_offerings(integer,integer),public.certificate_offering_info(uuid),public.certificate_issue_all(uuid,text),public.certificate_export(uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function
  private.certificate_search(text,uuid,uuid,text,date,date,integer,integer),private.certificate_detail(uuid),private.certificate_filters(),
  private.certificate_offerings(integer,integer),private.certificate_offering_info(uuid),private.certificate_issue_all(uuid,text),private.certificate_export(uuid,text),
  public.certificate_search(text,uuid,uuid,text,date,date,integer,integer),public.certificate_detail(uuid),public.certificate_filters(),
  public.certificate_offerings(integer,integer),public.certificate_offering_info(uuid),public.certificate_issue_all(uuid,text),public.certificate_export(uuid,text)
  to authenticated;
commit;

-- Package 6b (1 Dec 2026): certificate templates and their images.
--  * private.certificate_assets: logo and signature images, already shrunk to WebP by the server before they arrive. Immutable, so a
--    certificate that points at an image keeps showing exactly that image. Stored in the database (<= 256 KB each) instead of Storage so the
--    image a certificate used can never be replaced or removed, and only the people allowed to see the certificate can read it.
--  * private.certificate_template_versions: a default template and an optional template per course. Every save is a new immutable version,
--    saved as a draft or approved. Only approved versions are used to issue; the latest approved one for the course wins, else the default's.
--  * certificate_issue now also stores the template that applied and the course hours in the certificate's own snapshot.
-- Eligibility rules are untouched here.
begin;

create table private.certificate_assets (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('logo','signature')),
  label text not null check (char_length(btrim(label)) between 1 and 80),
  content_type text not null default 'image/webp' check (content_type='image/webp'),
  width integer not null check (width between 1 and 2000),
  height integer not null check (height between 1 and 2000),
  data bytea not null check (octet_length(data) between 30 and 262144 and substring(data from 1 for 4)='\x52494646' and substring(data from 9 for 4)='\x57454250'),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default clock_timestamp(),
  unique (kind,sha256)
);
create table private.certificate_template_versions (
  id uuid primary key default gen_random_uuid(),
  course_id uuid references public.courses(id),
  version integer not null check (version>=1),
  status text not null check (status in ('draft','approved')),
  content jsonb not null check (jsonb_typeof(content)='object'),
  note text not null check (char_length(btrim(note)) between 3 and 500),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default clock_timestamp()
);
-- One version counter per scope; the default template has no course.
create unique index certificate_template_default_idx on private.certificate_template_versions(version) where course_id is null;
create unique index certificate_template_course_idx on private.certificate_template_versions(course_id,version) where course_id is not null;
create index certificate_template_scope_idx on private.certificate_template_versions(course_id,created_at desc);
create index certificate_assets_created_by_idx on private.certificate_assets(created_by);
create index certificate_template_created_by_idx on private.certificate_template_versions(created_by);
alter table private.certificate_assets enable row level security;
alter table private.certificate_assets force row level security;
alter table private.certificate_template_versions enable row level security;
alter table private.certificate_template_versions force row level security;
revoke all on private.certificate_assets,private.certificate_template_versions from public,anon,authenticated,service_role;

create function private.certificate_template_immutable() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'Certificate templates and images are immutable' using errcode='42501'; end;$$;
create trigger certificate_assets_guard before update or delete on private.certificate_assets for each row execute function private.certificate_template_immutable();
create trigger certificate_assets_no_truncate before truncate on private.certificate_assets for each statement execute function private.certificate_template_immutable();
create trigger certificate_template_guard before update or delete on private.certificate_template_versions for each row execute function private.certificate_template_immutable();
create trigger certificate_template_no_truncate before truncate on private.certificate_template_versions for each statement execute function private.certificate_template_immutable();

-- Validates and normalizes template content; unknown keys, unknown {variables}, wrong image kinds and oversize text are refused.
create function private.certificate_template_check(content jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare
  allowed constant text[]:=array['{اسم_المتدرب}','{اسم_الدورة}','{عدد_الساعات}','{تاريخ_البداية}','{تاريخ_النهاية}','{رقم_الشهادة}'];
  title text; body text; institution text; license text; orientation text; logo uuid; signatories jsonb:='[]'::jsonb; item jsonb; token text; leftover text;
  name text; role text; asset uuid; k text;
begin
  if content is null or jsonb_typeof(content)<>'object' then raise exception 'Invalid template' using errcode='22023'; end if;
  for k in select jsonb_object_keys(content) loop
    if k not in ('title','body','institution_name','license_number','orientation','logo_asset_id','signatories') then raise exception 'Invalid template' using errcode='22023'; end if;
  end loop;
  title:=btrim(coalesce(content->>'title','')); body:=btrim(coalesce(content->>'body','')); institution:=btrim(coalesce(content->>'institution_name',''));
  license:=nullif(btrim(coalesce(content->>'license_number','')),''); orientation:=coalesce(content->>'orientation','landscape');
  if char_length(title) not between 3 and 80 or char_length(body) not between 10 and 1000 or char_length(institution) not between 2 and 100
    or (license is not null and char_length(license)>60) or orientation not in ('landscape','portrait') then
    raise exception 'Invalid template' using errcode='22023';
  end if;
  leftover:=body;
  for token in select m[1] from regexp_matches(body,'(\{[^{}]*\})','g') m loop
    if not (token=any(allowed)) then raise exception 'Unknown template variable' using errcode='22023'; end if;
    leftover:=replace(leftover,token,'');
  end loop;
  if position('{' in leftover)>0 or position('}' in leftover)>0 then raise exception 'Unknown template variable' using errcode='22023'; end if;
  if nullif(content->>'logo_asset_id','') is not null then
    begin logo:=(content->>'logo_asset_id')::uuid; exception when others then raise exception 'Invalid template' using errcode='22023'; end;
    if not exists(select 1 from private.certificate_assets a where a.id=logo and a.kind='logo') then raise exception 'Template image unavailable' using errcode='22023'; end if;
  end if;
  if content->'signatories' is not null then
    if jsonb_typeof(content->'signatories')<>'array' or jsonb_array_length(content->'signatories')>3 then raise exception 'Invalid template' using errcode='22023'; end if;
    for item in select * from jsonb_array_elements(content->'signatories') loop
      if jsonb_typeof(item)<>'object' then raise exception 'Invalid template' using errcode='22023'; end if;
      for k in select jsonb_object_keys(item) loop
        if k not in ('name','title','asset_id') then raise exception 'Invalid template' using errcode='22023'; end if;
      end loop;
      name:=btrim(coalesce(item->>'name','')); role:=btrim(coalesce(item->>'title',''));
      if char_length(name) not between 2 and 80 or char_length(role) not between 2 and 80 then raise exception 'Invalid template' using errcode='22023'; end if;
      asset:=null;
      if nullif(item->>'asset_id','') is not null then
        begin asset:=(item->>'asset_id')::uuid; exception when others then raise exception 'Invalid template' using errcode='22023'; end;
        if not exists(select 1 from private.certificate_assets a where a.id=asset and a.kind='signature') then raise exception 'Template image unavailable' using errcode='22023'; end if;
      end if;
      signatories:=signatories||jsonb_build_array(jsonb_build_object('name',name,'title',role,'asset_id',asset));
    end loop;
  end if;
  return jsonb_build_object('title',title,'body',body,'institution_name',institution,'license_number',license,'orientation',orientation,
    'logo_asset_id',logo,'signatories',signatories);
end;$$;

-- The template a new certificate for this course uses: its latest approved version, else the latest approved default, else none (built-in sheet).
create function private.certificate_effective_template(target_course uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('version_id',v.id,'course_id',v.course_id,'version',v.version,'content',v.content)
  from private.certificate_template_versions v
  where v.status='approved' and (v.course_id=target_course or v.course_id is null)
  order by (v.course_id is not null) desc,v.version desc limit 1;
$$;

create function private.certificate_asset_save(kind text,label text,data_base64 text,width integer,height integer) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare bytes bytea; digest text; existing uuid; created uuid; clean_label text;
begin
  perform private.lock_training_mutation('certificates.issue');
  if kind is null or kind not in ('logo','signature') or width is null or height is null or data_base64 is null or char_length(data_base64)>400000 then
    raise exception 'Invalid image' using errcode='22023';
  end if;
  clean_label:=btrim(coalesce(label,''));
  if char_length(clean_label) not between 1 and 80 then raise exception 'Invalid image' using errcode='22023'; end if;
  if (select count(*) from private.audit_events a where a.actor_id=auth.uid() and a.action='certificate.asset_saved' and a.created_at>now()-interval '10 minutes')>=30 then
    raise exception 'Image uploads temporarily limited' using errcode='PT429';
  end if;
  begin bytes:=decode(data_base64,'base64'); exception when others then raise exception 'Invalid image' using errcode='22023'; end;
  if octet_length(bytes) not between 30 and 262144 or substring(bytes from 1 for 4)<>'\x52494646' or substring(bytes from 9 for 4)<>'\x57454250' then
    raise exception 'Invalid image' using errcode='22023';
  end if;
  digest:=encode(sha256(bytes),'hex');
  select a.id into existing from private.certificate_assets a where a.kind=certificate_asset_save.kind and a.sha256=digest;
  if existing is not null then return jsonb_build_object('id',existing,'replayed',true); end if;
  insert into private.certificate_assets(kind,label,width,height,data,sha256,created_by)
    values(certificate_asset_save.kind,clean_label,width,height,bytes,digest,auth.uid()) returning id into created;
  perform private.write_audit('certificate.asset_saved',null,'رفع صورة للشهادات',jsonb_build_object('asset_id',created,'kind',kind,'bytes',octet_length(bytes)));
  return jsonb_build_object('id',created,'replayed',false);
end;$$;

create function private.certificate_assets_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_permission('certificates.issue') then raise exception 'Certificate administration denied' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'label',x.label,'width',x.width,'height',x.height,'created_at',x.created_at) order by x.created_at desc,x.id)
    from (select a.id,a.kind,a.label,a.width,a.height,a.created_at from private.certificate_assets a order by a.created_at desc,a.id limit 200) x),'[]'::jsonb);
end;$$;

-- Staff with certificates.issue read any image; a learner reads only images used by their own certificates' stored templates.
create function private.certificate_asset_read(target uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare allowed boolean; asset_row private.certificate_assets%rowtype;
begin
  if auth.uid() is null then raise exception 'Image unavailable' using errcode='42501'; end if;
  allowed:=private.has_permission('certificates.issue');
  if not allowed then
    allowed:=private.subject_active() and exists(select 1 from private.certificates c join public.enrollments e on e.id=c.enrollment_id
      where e.learner_id=auth.uid() and (c.snapshot->'template'->'content'->>'logo_asset_id'=target::text
        or exists(select 1 from jsonb_array_elements(coalesce(c.snapshot->'template'->'content'->'signatories','[]'::jsonb)) s where s->>'asset_id'=target::text)));
  end if;
  if not allowed then raise exception 'Image unavailable' using errcode='42501'; end if;
  select * into asset_row from private.certificate_assets where id=target;
  if not found then raise exception 'Image unavailable' using errcode='22023'; end if;
  return jsonb_build_object('content_type',asset_row.content_type,'data_base64',replace(encode(asset_row.data,'base64'),E'\n',''));
end;$$;

create function private.certificate_template_save(target_course uuid,content jsonb,approve boolean,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean jsonb; clean_reason text; next_version integer; created uuid; new_status text;
begin
  perform private.lock_training_mutation('certificates.issue');
  clean_reason:=private.require_reason(reason);
  if approve is null then raise exception 'Invalid template' using errcode='22023'; end if;
  if target_course is not null and not exists(select 1 from public.courses where id=target_course) then raise exception 'Course unavailable' using errcode='22023'; end if;
  clean:=private.certificate_template_check(content);
  select coalesce(max(v.version),0)+1 into next_version from private.certificate_template_versions v where v.course_id is not distinct from target_course;
  new_status:=case when approve then 'approved' else 'draft' end;
  insert into private.certificate_template_versions(course_id,version,status,content,note,created_by) values(target_course,next_version,new_status,clean,clean_reason,auth.uid()) returning id into created;
  perform private.write_audit('certificate.template_saved',null,clean_reason,jsonb_build_object('template_id',created,'course_id',target_course,'version',next_version,'status',new_status));
  return jsonb_build_object('id',created,'version',next_version,'status',new_status);
end;$$;

-- What the editor needs for one scope (default when target_course is null): the latest version of any status, the version in force, and history.
create function private.certificate_template_read(target_course uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare latest jsonb; in_force jsonb; fallback jsonb; history jsonb;
begin
  if not private.has_permission('certificates.issue') then raise exception 'Certificate administration denied' using errcode='42501'; end if;
  if target_course is not null and not exists(select 1 from public.courses where id=target_course) then raise exception 'Course unavailable' using errcode='22023'; end if;
  select to_jsonb(x) into latest from (select v.id,v.version,v.status,v.content,v.note,v.created_at from private.certificate_template_versions v
    where v.course_id is not distinct from target_course order by v.version desc limit 1) x;
  select to_jsonb(x) into in_force from (select v.id,v.version,v.status,v.created_at from private.certificate_template_versions v
    where v.course_id is not distinct from target_course and v.status='approved' order by v.version desc limit 1) x;
  if target_course is not null then
    select to_jsonb(x) into fallback from (select v.id,v.version,v.status,v.content from private.certificate_template_versions v
      where v.course_id is null and v.status='approved' order by v.version desc limit 1) x;
  end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.version desc),'[]'::jsonb) into history from (select v.id,v.version,v.status,v.note,v.created_at,
      (select p.full_name from public.profiles p where p.id=v.created_by) as created_by_name
    from private.certificate_template_versions v where v.course_id is not distinct from target_course order by v.version desc limit 20) x;
  return jsonb_build_object('latest',latest,'in_force',in_force,'default_in_force',fallback,'history',history);
end;$$;

-- Default template state and the courses that have their own template.
create function private.certificate_templates_overview() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_permission('certificates.issue') then raise exception 'Certificate administration denied' using errcode='42501'; end if;
  return jsonb_build_object(
    'default',(select to_jsonb(x) from (select v.version,v.status,v.created_at from private.certificate_template_versions v where v.course_id is null order by v.version desc limit 1) x),
    'default_approved',exists(select 1 from private.certificate_template_versions v where v.course_id is null and v.status='approved'),
    'courses',coalesce((select jsonb_agg(to_jsonb(x) order by x.title,x.course_id) from (
      select v.course_id,c.title,v.version,v.status,v.created_at,
        exists(select 1 from private.certificate_template_versions a where a.course_id=v.course_id and a.status='approved') as approved
      from private.certificate_template_versions v join public.courses c on c.id=v.course_id
      where v.version=(select max(m.version) from private.certificate_template_versions m where m.course_id=v.course_id) limit 200) x),'[]'::jsonb));
end;$$;

-- Issue: same logic as before (20261129120000), plus the template in force and the course hours inside the certificate's own snapshot.
create or replace function private.certificate_issue(target_enrollment uuid,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare e public.enrollments%rowtype;eligibility jsonb;clean_reason text;result private.certificates%rowtype;snap jsonb;tpl jsonb;course uuid;
  new_code text;display_year integer;sequence_value integer;display_number text;attempt integer:=0;
begin
  perform private.lock_training_mutation('certificates.issue');
  if not private.mfa_recent() then raise exception 'Recent verification required' using errcode='42501'; end if;
  clean_reason:=private.require_reason(reason);
  select * into e from public.enrollments where id=target_enrollment for update;
  if not found then raise exception 'Enrollment unavailable' using errcode='22023'; end if;
  if e.learner_id=auth.uid() then raise exception 'Self certification denied' using errcode='42501'; end if;
  select * into result from private.certificates where enrollment_id=e.id and status='issued';
  if found then return jsonb_build_object('id',result.id,'verification_code',result.verification_code,'certificate_number',result.certificate_number,'replayed',true); end if;
  eligibility:=private.certificate_eligibility(e.id);
  if not coalesce((eligibility->>'eligible')::boolean,false) then raise exception 'Completion requirements not met' using errcode='23514'; end if;
  select jsonb_build_object('learner_name',p.full_name,'course_title',c.title,'course_slug',c.slug,
      'offering_starts_at',o.starts_at,'offering_ends_at',o.ends_at,'delivery_mode',o.delivery_mode,
      'completion_requirements',t.terms->>'completion_requirements','eligibility',eligibility,
      'hours',round((coalesce((eligibility->>'scheduled_seconds')::numeric,0)/3600)::numeric,1)),c.id
    into snap,course
    from public.profiles p,public.offerings o join public.courses c on c.id=o.course_id,private.offering_terms_versions t
    where p.id=e.learner_id and o.id=e.offering_id and t.id=e.accepted_terms_version_id;
  if snap->>'learner_name' is null or char_length(btrim(snap->>'learner_name'))<2 then raise exception 'Learner name required' using errcode='23514'; end if;
  tpl:=private.certificate_effective_template(course);
  if tpl is not null then snap:=snap||jsonb_build_object('template',tpl); end if;
  display_year:=extract(year from clock_timestamp() at time zone 'Asia/Riyadh')::integer;
  insert into private.certificate_counters(year,last_value) values(display_year,1)
    on conflict(year) do update set last_value=private.certificate_counters.last_value+1 returning last_value into sequence_value;
  display_number:='RAZ-'||display_year||'-'||lpad(sequence_value::text,5,'0');
  loop
    attempt:=attempt+1; new_code:=private.certificate_new_code();
    begin
      insert into private.certificates(enrollment_id,verification_code,certificate_number,snapshot,issue_reason,issued_by)
        values(e.id,new_code,display_number,snap,clean_reason,auth.uid()) returning * into result;
      exit;
    exception when unique_violation then
      if attempt>=5 or exists(select 1 from private.certificates where certificate_number=display_number) then raise; end if;
    end;
  end loop;
  perform private.write_audit('certificate.issued',e.learner_id,clean_reason,
    jsonb_build_object('certificate_id',result.id,'enrollment_id',e.id,'certificate_number',display_number));
  return jsonb_build_object('id',result.id,'verification_code',result.verification_code,'certificate_number',result.certificate_number,'replayed',false);
end;$$;

create function public.certificate_asset_save(kind text,label text,data_base64 text,width integer,height integer) returns jsonb
  language sql volatile set search_path='' as $$ select private.certificate_asset_save(kind,label,data_base64,width,height); $$;
create function public.certificate_assets_list() returns jsonb language sql stable set search_path='' as $$ select private.certificate_assets_list(); $$;
create function public.certificate_asset_read(target uuid) returns jsonb language sql stable set search_path='' as $$ select private.certificate_asset_read(target); $$;
create function public.certificate_template_save(target_course uuid,content jsonb,approve boolean,reason text) returns jsonb
  language sql volatile set search_path='' as $$ select private.certificate_template_save(target_course,content,approve,reason); $$;
create function public.certificate_template_read(target_course uuid default null) returns jsonb
  language sql stable set search_path='' as $$ select private.certificate_template_read(target_course); $$;
create function public.certificate_templates_overview() returns jsonb language sql stable set search_path='' as $$ select private.certificate_templates_overview(); $$;

revoke all on function
  private.certificate_template_immutable(),private.certificate_template_check(jsonb),private.certificate_effective_template(uuid),
  private.certificate_asset_save(text,text,text,integer,integer),private.certificate_assets_list(),private.certificate_asset_read(uuid),
  private.certificate_template_save(uuid,jsonb,boolean,text),private.certificate_template_read(uuid),private.certificate_templates_overview(),
  public.certificate_asset_save(text,text,text,integer,integer),public.certificate_assets_list(),public.certificate_asset_read(uuid),
  public.certificate_template_save(uuid,jsonb,boolean,text),public.certificate_template_read(uuid),public.certificate_templates_overview()
  from public,anon,authenticated,service_role;
grant execute on function
  private.certificate_template_check(jsonb),private.certificate_effective_template(uuid),
  private.certificate_asset_save(text,text,text,integer,integer),private.certificate_assets_list(),private.certificate_asset_read(uuid),
  private.certificate_template_save(uuid,jsonb,boolean,text),private.certificate_template_read(uuid),private.certificate_templates_overview(),
  public.certificate_asset_save(text,text,text,integer,integer),public.certificate_assets_list(),public.certificate_asset_read(uuid),
  public.certificate_template_save(uuid,jsonb,boolean,text),public.certificate_template_read(uuid),public.certificate_templates_overview()
  to authenticated;
commit;

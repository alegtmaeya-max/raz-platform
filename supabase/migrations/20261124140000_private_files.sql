-- Private file storage for learning materials and assignment submissions (24 Nov 2026).
-- No service role anywhere in the web app: browsers upload with a signed upload URL and
-- download with a signed URL created under the user's own session. storage.objects RLS
-- policies defer to the private functions below. Objects are named by UUID (no user text
-- in the path), uploads never overwrite, and there are no update/delete policies.
begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('raz-files','raz-files',false,10485760,array[
  'application/pdf','image/png','image/jpeg','text/plain',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation'])
on conflict(id) do nothing;

create table private.learning_files (
  id uuid primary key default gen_random_uuid(),
  purpose text not null check(purpose in ('material','submission')),
  offering_id uuid not null references public.offerings(id),
  material_id uuid references private.learning_materials(id),
  assignment_id uuid references private.learning_assignments(id),
  enrollment_id uuid references public.enrollments(id),
  submission_id uuid,
  uploader uuid not null references public.profiles(id),
  display_name text not null check(char_length(display_name) between 1 and 120),
  mime_type text not null,
  size_bytes bigint not null check(size_bytes between 1 and 10485760),
  status text not null default 'pending' check(status in ('pending','ready','removed')),
  attached boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  confirmed_at timestamptz,
  check((purpose='material' and material_id is not null and assignment_id is null and enrollment_id is null and submission_id is null)
     or (purpose='submission' and material_id is null and assignment_id is not null and enrollment_id is not null and submission_id is not null))
);
create index learning_files_material_idx on private.learning_files(material_id) where material_id is not null;
create index learning_files_submission_idx on private.learning_files(submission_id) where submission_id is not null;
alter table private.learning_files enable row level security; alter table private.learning_files force row level security;
revoke all on private.learning_files from public,anon,authenticated,service_role;

-- Attached submission files are evidence: never changed or removed once the attempt exists.
create function private.learning_files_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='DELETE' then raise exception 'Files are retained' using errcode='42501'; end if;
  if old.attached and new is distinct from old then raise exception 'Attached files are immutable' using errcode='42501'; end if;
  if new.id<>old.id or new.purpose<>old.purpose or new.offering_id<>old.offering_id or new.uploader<>old.uploader
    or new.size_bytes<>old.size_bytes or new.mime_type<>old.mime_type or new.display_name<>old.display_name then raise exception 'File identity is fixed' using errcode='42501'; end if;
  return new;
end;$$;
create trigger learning_files_guard before update or delete on private.learning_files for each row execute function private.learning_files_guard();

-- Extension must match the declared type; this also keeps HTML, SVG and scripts out.
create function private.file_type_for(file_name text) returns text language sql immutable set search_path='' as $$
  select case lower(substring(file_name from '\.([A-Za-z0-9]{1,5})$'))
    when 'pdf' then 'application/pdf' when 'png' then 'image/png' when 'jpg' then 'image/jpeg' when 'jpeg' then 'image/jpeg'
    when 'txt' then 'text/plain'
    when 'docx' then 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    when 'xlsx' then 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    when 'pptx' then 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  end;
$$;

create function private.file_upload_prepare(purpose text,parent uuid,file_name text,mime text,size bigint,submission_request uuid default null) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean text; m private.learning_materials%rowtype; a private.learning_assignments%rowtype; e uuid; row private.learning_files%rowtype; stamp timestamptz:=clock_timestamp();
begin
  if purpose not in ('material','submission') or parent is null or file_name is null or mime is null or size is null then raise exception 'Invalid file' using errcode='22023'; end if;
  clean:=btrim(regexp_replace(regexp_replace(file_name,'[\x00-\x1f\x7f/\\<>:"|?*]+','_','g'),'\s+',' ','g'));
  clean:=right(clean,120);
  if char_length(clean)<1 or private.file_type_for(clean) is distinct from mime then raise exception 'File type not allowed' using errcode='22023'; end if;
  if size<1 or size>10485760 then raise exception 'File size not allowed' using errcode='22023'; end if;
  if purpose='material' then
    select * into m from private.learning_materials where id=parent;
    if not found then raise exception 'Material unavailable' using errcode='22023'; end if;
    perform private.learning_lock(m.offering_id);
    if (select count(*) from private.learning_files f where f.material_id=m.id and f.status<>'removed')>=10 then raise exception 'File limit reached' using errcode='23514'; end if;
    insert into private.learning_files(purpose,offering_id,material_id,uploader,display_name,mime_type,size_bytes)
      values('material',m.offering_id,m.id,auth.uid(),clean,mime,size) returning * into row;
  else
    if submission_request is null then raise exception 'Submission id required' using errcode='22023'; end if;
    select * into a from private.learning_assignments where id=parent;
    if not found then raise exception 'Assignment unavailable' using errcode='22023'; end if;
    e:=private.activity_learner_lock(a.offering_id);
    if not a.is_open or stamp<a.available_from or stamp>=a.due_at then raise exception 'Assignment window closed' using errcode='23514'; end if;
    if exists(select 1 from private.learning_submissions s where s.id=submission_request) then raise exception 'Submission already exists' using errcode='23505'; end if;
    if (select count(*) from private.learning_files f where f.submission_id=submission_request and f.status<>'removed')>=5 then raise exception 'File limit reached' using errcode='23514'; end if;
    insert into private.learning_files(purpose,offering_id,assignment_id,enrollment_id,submission_id,uploader,display_name,mime_type,size_bytes)
      values('submission',a.offering_id,a.id,e,submission_request,auth.uid(),clean,mime,size) returning * into row;
  end if;
  return jsonb_build_object('id',row.id,'bucket','raz-files','path',row.id::text,'name',row.display_name);
end;$$;

-- storage.objects INSERT check: only the preparer, only the prepared object, only while pending.
create function private.file_upload_allowed(bucket text,object_name text) returns boolean language sql stable security definer set search_path='' as $$
  select bucket='raz-files' and object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists(select 1 from private.learning_files f where f.id=object_name::uuid and f.uploader=auth.uid() and f.status='pending' and private.subject_active());
$$;

create function private.file_read_allowed(bucket text,object_name text) returns boolean language sql stable security definer set search_path='' as $$
  select bucket='raz-files' and object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and private.subject_active() and exists(
    select 1 from private.learning_files f where f.id=object_name::uuid and f.status='ready' and (
      (f.purpose='material' and (private.learning_editor(f.offering_id) or exists(
        select 1 from private.learning_materials m join public.enrollments en on en.offering_id=m.offering_id
        where m.id=f.material_id and m.published and m.available_from<=statement_timestamp() and (m.available_until is null or m.available_until>statement_timestamp())
          and en.learner_id=auth.uid() and en.status in ('active','completed'))))
      or (f.purpose='submission' and (
        exists(select 1 from public.enrollments en where en.id=f.enrollment_id and en.learner_id=auth.uid())
        or (f.attached and private.learning_editor(f.offering_id))))));
$$;

-- Confirms that the object really arrived with the declared size before the file becomes visible.
create function private.file_upload_confirm(target uuid) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare f private.learning_files%rowtype; o record;
begin
  select * into f from private.learning_files where id=target and uploader=auth.uid() for update;
  if not found then raise exception 'File unavailable' using errcode='42501'; end if;
  if f.status='ready' then return jsonb_build_object('id',f.id,'status','ready'); end if;
  if f.status<>'pending' then raise exception 'File unavailable' using errcode='22023'; end if;
  select name,bucket_id,(metadata->>'size')::bigint as size,metadata->>'mimetype' as mime into o from storage.objects where bucket_id='raz-files' and name=f.id::text;
  if not found or o.size is distinct from f.size_bytes or o.mime is distinct from f.mime_type then raise exception 'Upload does not match' using errcode='22023'; end if;
  update private.learning_files set status='ready',confirmed_at=clock_timestamp() where id=f.id;
  perform private.write_audit('learning.file_added',null,'إضافة ملف',jsonb_build_object('file_id',f.id,'purpose',f.purpose,'offering_id',f.offering_id));
  return jsonb_build_object('id',f.id,'status','ready');
end;$$;

create function private.file_remove(target uuid) returns void language plpgsql volatile security definer set search_path='' as $$
declare f private.learning_files%rowtype;
begin
  select * into f from private.learning_files where id=target for update;
  if not found or f.purpose<>'material' then raise exception 'File unavailable' using errcode='22023'; end if;
  perform private.learning_lock(f.offering_id);
  update private.learning_files set status='removed' where id=f.id;
  perform private.write_audit('learning.file_removed',null,'إزالة ملف',jsonb_build_object('file_id',f.id,'offering_id',f.offering_id));
end;$$;

-- Files visible to the caller for a material or a submission; names are display-only.
create function private.file_list(purpose text,parent uuid) returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'name',f.display_name,'mime',f.mime_type,'size',f.size_bytes) order by f.created_at,f.id),'[]')
  from private.learning_files f
  where f.status='ready' and ((purpose='material' and f.material_id=parent) or (purpose='submission' and f.submission_id=parent))
    and private.file_read_allowed('raz-files',f.id::text);
$$;

-- Binds ready files to the attempt created with the same id; unfinished uploads are dropped.
create function private.attach_submission_files() returns trigger language plpgsql security definer set search_path='' as $$
begin
  update private.learning_files set attached=true where submission_id=new.id and enrollment_id=new.enrollment_id and status='ready';
  update private.learning_files set status='removed' where submission_id=new.id and status='pending';
  return null;
end;$$;
create trigger attach_submission_files after insert on private.learning_submissions for each row execute function private.attach_submission_files();

create function public.file_upload_prepare(purpose text,parent uuid,file_name text,mime text,size bigint,submission_request uuid default null) returns jsonb language sql volatile set search_path='' as $$select private.file_upload_prepare(purpose,parent,file_name,mime,size,submission_request);$$;
create function public.file_upload_confirm(target uuid) returns jsonb language sql volatile set search_path='' as $$select private.file_upload_confirm(target);$$;
create function public.file_remove(target uuid) returns void language sql volatile set search_path='' as $$select private.file_remove(target);$$;
create function public.file_list(purpose text,parent uuid) returns jsonb language sql stable set search_path='' as $$select private.file_list(purpose,parent);$$;

revoke all on function private.learning_files_guard(),private.file_type_for(text),private.file_upload_prepare(text,uuid,text,text,bigint,uuid),private.file_upload_allowed(text,text),private.file_read_allowed(text,text),
  private.file_upload_confirm(uuid),private.file_remove(uuid),private.file_list(text,uuid),private.attach_submission_files(),
  public.file_upload_prepare(text,uuid,text,text,bigint,uuid),public.file_upload_confirm(uuid),public.file_remove(uuid),public.file_list(text,uuid) from public,anon,authenticated,service_role;
grant execute on function private.file_upload_prepare(text,uuid,text,text,bigint,uuid),private.file_upload_allowed(text,text),private.file_read_allowed(text,text),
  private.file_upload_confirm(uuid),private.file_remove(uuid),private.file_list(text,uuid),
  public.file_upload_prepare(text,uuid,text,text,bigint,uuid),public.file_upload_confirm(uuid),public.file_remove(uuid),public.file_list(text,uuid) to authenticated;

create policy raz_files_upload on storage.objects for insert to authenticated with check (bucket_id='raz-files' and private.file_upload_allowed(bucket_id,name));
create policy raz_files_read on storage.objects for select to authenticated using (bucket_id='raz-files' and private.file_read_allowed(bucket_id,name));
commit;

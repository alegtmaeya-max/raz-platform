-- About-RAZ documents (23 Dec 2026): PDF files (company profile, guides, policies) that visitors read on /about.
-- Forward migration; nothing is published here and no existing object is changed.
-- * The bucket is PRIVATE. Visitors read a file only through a short signed URL that the server creates with the anonymous key;
--   the storage read policy below lets anon/authenticated read an object only while its document is PUBLISHED. Drafts and archived
--   documents are unreachable by link, and archiving never deletes the file.
-- * Staff upload with a signed upload URL after about_doc_prepare, exactly like private files: one object per document
--   (<document id>.pdf), never overwritten, no update/delete policy. The permission is legal.manage (the same people who publish legal texts).
-- * Documents are never deleted: draft -> published -> draft/archived -> draft (restore). The file identity is fixed after upload.
begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('raz-about-docs','raz-about-docs',false,10485760,array['application/pdf'])
on conflict(id) do nothing;

create table private.about_documents (
  id uuid primary key default gen_random_uuid(),
  kind text not null check(kind in ('profile','guide','policy')),
  title text not null check(char_length(btrim(title)) between 3 and 120),
  description text not null default '' check(char_length(description)<=300),
  file_name text not null check(char_length(file_name) between 5 and 120),
  size_bytes bigint not null check(size_bytes between 1 and 10485760),
  page_count integer not null check(page_count between 1 and 500),
  allow_download boolean not null default false,
  featured boolean not null default false,
  status text not null default 'draft' check(status in ('draft','published','archived')),
  file_status text not null default 'pending' check(file_status in ('pending','ready')),
  revision integer not null default 1 check(revision>0),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null references public.profiles(id),
  updated_at timestamptz not null default clock_timestamp(),
  published_at timestamptz,
  check(not featured or status<>'archived')
);
create unique index about_documents_one_featured_idx on private.about_documents((true)) where featured;
create index about_documents_status_idx on private.about_documents(status,published_at desc);
create index about_documents_created_by_idx on private.about_documents(created_by);
create index about_documents_updated_by_idx on private.about_documents(updated_by);
alter table private.about_documents enable row level security; alter table private.about_documents force row level security;
revoke all on private.about_documents from public,anon,authenticated,service_role;

create function private.about_documents_guard() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='DELETE' then raise exception 'About documents are retained' using errcode='42501'; end if;
  if new.id<>old.id or new.file_name<>old.file_name or new.size_bytes<>old.size_bytes or new.page_count<>old.page_count or new.created_by<>old.created_by then
    raise exception 'File identity is fixed' using errcode='42501'; end if;
  if old.file_status='ready' and new.file_status<>'ready' then raise exception 'File identity is fixed' using errcode='42501'; end if;
  return new;
end;$$;
create trigger about_documents_guard before update or delete on private.about_documents for each row execute function private.about_documents_guard();
create trigger about_documents_no_truncate before truncate on private.about_documents for each statement execute function private.reject_audit_mutation();

create function private.about_admin_check() returns void language plpgsql stable security definer set search_path='' as $$
begin
  if not private.subject_active() or not private.has_permission('legal.manage') then
    raise exception 'Administrator access required' using errcode='42501'; end if;
end;$$;

-- One document as the pages need it. The storage object name is always <id>.pdf.
create function private.about_doc_json(d private.about_documents) returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object('id',d.id,'kind',d.kind,'title',d.title,'description',d.description,'file_name',d.file_name,
    'size_bytes',d.size_bytes,'page_count',d.page_count,'allow_download',d.allow_download,'featured',d.featured,
    'status',d.status,'file_status',d.file_status,'revision',d.revision,'published_at',d.published_at,'updated_at',d.updated_at);
$$;

-- Public reads: published documents whose file arrived, featured first, then newest.
create function private.about_docs_public() returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(private.about_doc_json(d) order by d.featured desc,d.published_at desc,d.id),'[]'::jsonb)
  from private.about_documents d where d.status='published' and d.file_status='ready';
$$;
create function private.about_doc_public_one(doc uuid) returns jsonb language sql stable security definer set search_path='' as $$
  select private.about_doc_json(d) from private.about_documents d where d.id=doc and d.status='published' and d.file_status='ready';
$$;
create function private.about_docs_admin() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform private.about_admin_check();
  return (select coalesce(jsonb_agg(private.about_doc_json(d) order by d.updated_at desc,d.id),'[]'::jsonb) from private.about_documents d);
end;$$;

create function private.about_doc_prepare(doc_kind text,doc_title text,doc_description text,name text,mime text,size bigint,pages integer,download boolean,make_featured boolean)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare clean text; t text:=btrim(coalesce(doc_title,'')); d text:=btrim(coalesce(doc_description,'')); row private.about_documents%rowtype;
begin
  perform private.about_admin_check();
  if name is null or mime is null or size is null or pages is null then raise exception 'Invalid document' using errcode='22023'; end if;
  clean:=btrim(regexp_replace(regexp_replace(name,'[\x00-\x1f\x7f/\\<>:"|?*]+','_','g'),'\s+',' ','g'));
  clean:=right(clean,120);
  if doc_kind not in ('profile','guide','policy') or char_length(t) not between 3 and 120 or char_length(d)>300 then raise exception 'Invalid document' using errcode='22023'; end if;
  if char_length(clean)<5 or mime<>'application/pdf' or private.file_type_for(clean) is distinct from 'application/pdf' then raise exception 'File type not allowed' using errcode='22023'; end if;
  if size<1 or size>10485760 or pages<1 or pages>500 then raise exception 'File size not allowed' using errcode='22023'; end if;
  if (select count(*) from private.about_documents x where x.status<>'archived')>=40 then raise exception 'Document limit reached' using errcode='23514'; end if;
  if coalesce(make_featured,false) then update private.about_documents set featured=false where featured; end if;
  insert into private.about_documents(kind,title,description,file_name,size_bytes,page_count,allow_download,featured,created_by,updated_by)
    values(doc_kind,t,d,clean,size,pages,coalesce(download,false),coalesce(make_featured,false),auth.uid(),auth.uid()) returning * into row;
  return jsonb_build_object('id',row.id,'bucket','raz-about-docs','path',row.id::text||'.pdf');
end;$$;

-- storage.objects INSERT check: only the preparer, only the prepared object, only while pending.
create function private.about_upload_allowed(bucket text,object_name text) returns boolean language sql stable security definer set search_path='' as $$
  select bucket='raz-about-docs' and object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$'
    and private.subject_active() and private.has_permission('legal.manage')
    and exists(select 1 from private.about_documents d where d.id=left(object_name,36)::uuid and d.created_by=auth.uid() and d.file_status='pending');
$$;

-- storage.objects SELECT check: anyone may read a PUBLISHED document's file; staff with the permission may read any (previews).
create function private.about_doc_readable(bucket text,object_name text) returns boolean language sql stable security definer set search_path='' as $$
  select bucket='raz-about-docs' and object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$'
    and exists(select 1 from private.about_documents d where d.id=left(object_name,36)::uuid and d.file_status='ready' and (d.status='published'
      or (auth.uid() is not null and private.subject_active() and private.has_permission('legal.manage'))));
$$;

-- Confirms the object really arrived with the declared size before the document can be published.
create function private.about_doc_confirm(target uuid) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare d private.about_documents%rowtype; o record;
begin
  perform private.about_admin_check();
  select * into d from private.about_documents where id=target and created_by=auth.uid() for update;
  if not found then raise exception 'Document unavailable' using errcode='42501'; end if;
  if d.file_status='ready' then return jsonb_build_object('id',d.id,'status',d.status); end if;
  select (metadata->>'size')::bigint as size,metadata->>'mimetype' as mime into o from storage.objects where bucket_id='raz-about-docs' and name=d.id::text||'.pdf';
  if not found or o.size is distinct from d.size_bytes or o.mime is distinct from 'application/pdf' then raise exception 'Upload does not match' using errcode='22023'; end if;
  update private.about_documents set file_status='ready',updated_at=clock_timestamp() where id=d.id;
  perform private.write_audit('about.document_added',null,'إضافة مستند تعريفي',jsonb_build_object('document_id',d.id,'kind',d.kind));
  return jsonb_build_object('id',d.id,'status',d.status);
end;$$;

create function private.about_doc_update(target uuid,doc_kind text,doc_title text,doc_description text,download boolean,make_featured boolean,expected_revision integer) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare d private.about_documents%rowtype; t text:=btrim(coalesce(doc_title,'')); x text:=btrim(coalesce(doc_description,''));
begin
  perform private.about_admin_check();
  if doc_kind not in ('profile','guide','policy') or char_length(t) not between 3 and 120 or char_length(x)>300 or expected_revision is null then raise exception 'Invalid document' using errcode='22023'; end if;
  select * into d from private.about_documents where id=target for update;
  if not found then raise exception 'Document unavailable' using errcode='22023'; end if;
  if d.revision<>expected_revision then raise exception 'Stale document' using errcode='40001'; end if;
  if d.status='archived' and coalesce(make_featured,false) then raise exception 'Archived documents cannot be featured' using errcode='23514'; end if;
  if coalesce(make_featured,false) then update private.about_documents set featured=false where featured and id<>d.id; end if;
  update private.about_documents set kind=doc_kind,title=t,description=x,allow_download=coalesce(download,false),featured=coalesce(make_featured,false),
    revision=revision+1,updated_by=auth.uid(),updated_at=clock_timestamp() where id=d.id returning * into d;
  perform private.write_audit('about.document_updated',null,'تعديل مستند تعريفي',jsonb_build_object('document_id',d.id,'download',d.allow_download));
  return private.about_doc_json(d);
end;$$;

-- draft->published, draft->archived, published->draft, published->archived, archived->draft.
create function private.about_doc_set_status(target uuid,new_status text,expected_revision integer) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare d private.about_documents%rowtype; act text;
begin
  perform private.about_admin_check();
  if new_status not in ('draft','published','archived') or expected_revision is null then raise exception 'Invalid document' using errcode='22023'; end if;
  select * into d from private.about_documents where id=target for update;
  if not found then raise exception 'Document unavailable' using errcode='22023'; end if;
  if d.revision<>expected_revision then raise exception 'Stale document' using errcode='40001'; end if;
  if d.status=new_status or (d.status='archived' and new_status<>'draft') then raise exception 'Transition not allowed' using errcode='23514'; end if;
  if new_status='published' and d.file_status<>'ready' then raise exception 'File not ready' using errcode='23514'; end if;
  update private.about_documents set status=new_status,featured=case when new_status='published' then featured else false end,
    published_at=case when new_status='published' then clock_timestamp() else published_at end,
    revision=revision+1,updated_by=auth.uid(),updated_at=clock_timestamp() where id=d.id returning * into d;
  act:=case new_status when 'published' then 'about.document_published' when 'archived' then 'about.document_archived'
    else case when exists(select 1 from private.audit_events a where a.action='about.document_archived' and a.details->>'document_id'=d.id::text) then 'about.document_restored' else 'about.document_unpublished' end end;
  perform private.write_audit(act,null,case new_status when 'published' then 'نشر مستند تعريفي' when 'archived' then 'أرشفة مستند تعريفي' else 'إعادة مستند تعريفي إلى مسودة' end,jsonb_build_object('document_id',d.id));
  return private.about_doc_json(d);
end;$$;

create function public.about_docs_public() returns jsonb language sql stable set search_path='' as $$select private.about_docs_public();$$;
create function public.about_doc_public_one(doc uuid) returns jsonb language sql stable set search_path='' as $$select private.about_doc_public_one(doc);$$;
create function public.about_docs_admin() returns jsonb language sql stable set search_path='' as $$select private.about_docs_admin();$$;
create function public.about_doc_prepare(doc_kind text,doc_title text,doc_description text,name text,mime text,size bigint,pages integer,download boolean,make_featured boolean) returns jsonb language sql volatile set search_path='' as $$select private.about_doc_prepare(doc_kind,doc_title,doc_description,name,mime,size,pages,download,make_featured);$$;
create function public.about_doc_confirm(target uuid) returns jsonb language sql volatile set search_path='' as $$select private.about_doc_confirm(target);$$;
create function public.about_doc_update(target uuid,doc_kind text,doc_title text,doc_description text,download boolean,make_featured boolean,expected_revision integer) returns jsonb language sql volatile set search_path='' as $$select private.about_doc_update(target,doc_kind,doc_title,doc_description,download,make_featured,expected_revision);$$;
create function public.about_doc_set_status(target uuid,new_status text,expected_revision integer) returns jsonb language sql volatile set search_path='' as $$select private.about_doc_set_status(target,new_status,expected_revision);$$;

revoke all on function private.about_documents_guard(),private.about_admin_check(),private.about_doc_json(private.about_documents),private.about_docs_public(),private.about_doc_public_one(uuid),private.about_docs_admin(),
  private.about_doc_prepare(text,text,text,text,text,bigint,integer,boolean,boolean),private.about_upload_allowed(text,text),private.about_doc_readable(text,text),private.about_doc_confirm(uuid),
  private.about_doc_update(uuid,text,text,text,boolean,boolean,integer),private.about_doc_set_status(uuid,text,integer),
  public.about_docs_public(),public.about_doc_public_one(uuid),public.about_docs_admin(),public.about_doc_prepare(text,text,text,text,text,bigint,integer,boolean,boolean),
  public.about_doc_confirm(uuid),public.about_doc_update(uuid,text,text,text,boolean,boolean,integer),public.about_doc_set_status(uuid,text,integer) from public,anon,authenticated,service_role;
grant execute on function private.about_docs_public(),private.about_doc_public_one(uuid),private.about_doc_readable(text,text),
  public.about_docs_public(),public.about_doc_public_one(uuid) to anon,authenticated;
grant execute on function private.about_docs_admin(),private.about_doc_prepare(text,text,text,text,text,bigint,integer,boolean,boolean),private.about_upload_allowed(text,text),private.about_doc_confirm(uuid),
  private.about_doc_update(uuid,text,text,text,boolean,boolean,integer),private.about_doc_set_status(uuid,text,integer),
  public.about_docs_admin(),public.about_doc_prepare(text,text,text,text,text,bigint,integer,boolean,boolean),public.about_doc_confirm(uuid),
  public.about_doc_update(uuid,text,text,text,boolean,boolean,integer),public.about_doc_set_status(uuid,text,integer) to authenticated;

create policy about_docs_upload on storage.objects for insert to authenticated with check (bucket_id='raz-about-docs' and private.about_upload_allowed(bucket_id,name));
create policy about_docs_read on storage.objects for select to anon,authenticated using (bucket_id='raz-about-docs' and private.about_doc_readable(bucket_id,name));
commit;

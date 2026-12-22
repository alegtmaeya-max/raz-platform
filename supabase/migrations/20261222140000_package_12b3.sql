-- Package 12b-3: the public course page. Per-course FAQ, a short description per session, and one public read of what the page needs
-- (FAQ, session descriptions, the certificate conditions that really apply). Forward-only; nothing that exists is replaced.
-- Session descriptions live in their own table on purpose: training_sessions.version is what attendance records are checked against,
-- so editing a description must never change it.
begin;

-- 1) FAQ: up to 8 question/answer pairs per course, validated by the database.
create function private.course_faq_valid(items jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare item jsonb;
begin
  if items is null or jsonb_typeof(items)<>'array' or jsonb_array_length(items)>8 then return false; end if;
  for item in select * from jsonb_array_elements(items) loop
    if jsonb_typeof(item)<>'object' or (select count(*) from jsonb_object_keys(item))<>2
      or coalesce(jsonb_typeof(item->'q'),'')<>'string' or coalesce(jsonb_typeof(item->'a'),'')<>'string'
      or char_length(btrim(item->>'q')) not between 3 and 160 or char_length(btrim(item->>'a')) not between 3 and 1000 then
      return false; end if;
  end loop;
  return true;
end;$$;
alter table public.courses add column faq jsonb not null default '[]'::jsonb check (private.course_faq_valid(faq));

create function private.course_set_faq(target_course uuid,new_faq jsonb,expected_version integer) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare old_version integer;
begin
  perform private.lock_training_mutation('training.manage');
  if not private.course_faq_valid(new_faq) then raise exception 'Invalid FAQ' using errcode='22023'; end if;
  select c.version into old_version from public.courses c where c.id=target_course for update;
  if old_version is null then raise exception 'Training record unavailable' using errcode='22023'; end if;
  if expected_version is distinct from old_version then raise exception 'Training record changed; reload' using errcode='40001'; end if;
  update public.courses c set faq=new_faq,version=c.version+1 where c.id=target_course;
  perform private.write_audit('course.faq_changed',null,null,jsonb_build_object('course_id',target_course,'items',jsonb_array_length(new_faq)));
  return jsonb_build_object('version',old_version+1);
end;$$;
create function public.course_set_faq(target_course uuid,new_faq jsonb,expected_version integer) returns jsonb
language sql volatile set search_path='' as $$ select private.course_set_faq(target_course,new_faq,expected_version); $$;

-- 2) Session descriptions (public, short). A blank text removes the description.
create table private.session_descriptions (
  session_id uuid primary key references private.training_sessions(id) on delete cascade,
  description text not null check (char_length(btrim(description)) between 3 and 300),
  updated_at timestamptz not null default clock_timestamp()
);
alter table private.session_descriptions enable row level security;
alter table private.session_descriptions force row level security;
revoke all on private.session_descriptions from public,anon,authenticated;

create function private.session_set_description(target_session uuid,new_description text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean text:=nullif(btrim(coalesce(new_description,'')),'');
begin
  perform private.lock_training_mutation('training.manage');
  if not exists(select 1 from private.training_sessions s where s.id=target_session) then raise exception 'Training record unavailable' using errcode='22023'; end if;
  if clean is not null and char_length(clean) not between 3 and 300 then raise exception 'Invalid description' using errcode='22023'; end if;
  if clean is null then delete from private.session_descriptions where session_id=target_session;
  else insert into private.session_descriptions(session_id,description) values(target_session,clean)
    on conflict (session_id) do update set description=excluded.description,updated_at=clock_timestamp(); end if;
  perform private.write_audit('session.description_changed',null,null,jsonb_build_object('session_id',target_session,'removed',clean is null));
  return jsonb_build_object('description',clean);
end;$$;
create function public.session_set_description(target_session uuid,new_description text) returns jsonb
language sql volatile set search_path='' as $$ select private.session_set_description(target_session,new_description); $$;

-- The descriptions of one batch, for the staff editing it.
create function private.training_session_descriptions(target_offering uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_permission('training.manage') then raise exception 'Administrative access denied' using errcode='42501'; end if;
  return coalesce((select jsonb_object_agg(d.session_id::text,d.description) from private.session_descriptions d
    join private.training_sessions s on s.id=d.session_id where s.offering_id=target_offering),'{}'::jsonb);
end;$$;
create function public.training_session_descriptions(target_offering uuid) returns jsonb
language sql stable set search_path='' as $$ select private.training_session_descriptions(target_offering); $$;

-- 3) What the public course page needs beyond training_public_course, in one read. Null for a course that is not published.
--    The certificate block is the rule that really applies: the stricter of the batch's attendance threshold and the effective rule's minimum.
create function private.training_course_page_extras(course_slug text,selected_offering uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare c public.courses%rowtype; o public.offerings%rowtype; rule jsonb; descriptions jsonb:='{}'::jsonb; certificate jsonb:=null;
begin
  if course_slug is null or char_length(course_slug)>120 or course_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then raise exception 'Invalid course' using errcode='22023'; end if;
  select * into c from public.courses x where x.slug=course_slug and x.status='published';
  if not found then return null; end if;
  if selected_offering is not null then
    select * into o from public.offerings x where x.id=selected_offering and x.course_id=c.id and x.status='published' and x.ends_at>=now();
    if found then
      rule:=private.certificate_rule_for(o.id);
      certificate:=jsonb_build_object('attendance_bps',greatest(o.attendance_threshold_bps,(rule->>'min_attendance_bps')::integer),
        'assessments',(rule->>'require_assessments')::boolean,'assignments',(rule->>'require_assignments')::boolean);
      descriptions:=coalesce((select jsonb_object_agg(d.session_id::text,d.description) from private.session_descriptions d
        join private.training_sessions s on s.id=d.session_id where s.offering_id=o.id and s.active),'{}'::jsonb);
    end if;
  end if;
  return jsonb_build_object('faq',c.faq,'descriptions',descriptions,'certificate',certificate);
end;$$;
create function public.training_course_page_extras(course_slug text,selected_offering uuid default null) returns jsonb
language sql stable set search_path='' as $$ select private.training_course_page_extras(course_slug,selected_offering); $$;

revoke all on function private.course_faq_valid(jsonb),
  private.course_set_faq(uuid,jsonb,integer),public.course_set_faq(uuid,jsonb,integer),
  private.session_set_description(uuid,text),public.session_set_description(uuid,text),
  private.training_session_descriptions(uuid),public.training_session_descriptions(uuid),
  private.training_course_page_extras(text,uuid),public.training_course_page_extras(text,uuid) from public,anon,authenticated,service_role;
grant execute on function private.course_set_faq(uuid,jsonb,integer),public.course_set_faq(uuid,jsonb,integer),
  private.session_set_description(uuid,text),public.session_set_description(uuid,text),
  private.training_session_descriptions(uuid),public.training_session_descriptions(uuid) to authenticated;
grant execute on function private.training_course_page_extras(text,uuid),public.training_course_page_extras(text,uuid) to anon,authenticated;
commit;

-- Online meeting links per training session (28 Nov 2026).
-- The link lives in its own table, never in training_sessions, because the session rows are
-- serialised with to_jsonb for every viewer of a learning workspace. Learners receive the link
-- only through private.session_meeting_links, and only from 30 minutes before the session starts
-- until it ends. Staff who can edit the offering (training admin, assigned trainer) always see it.
begin;
create table private.session_meeting_links (
  session_id uuid primary key references private.training_sessions(id),
  url text not null check(char_length(url) between 12 and 500),
  updated_by uuid not null references public.profiles(id),
  updated_at timestamptz not null default clock_timestamp()
);
create index session_meeting_links_updated_by_idx on private.session_meeting_links(updated_by);
alter table private.session_meeting_links enable row level security; alter table private.session_meeting_links force row level security;
revoke all on private.session_meeting_links from public,anon,authenticated,service_role;

-- https only, no credentials, no whitespace, and only the approved meeting providers.
-- Adding a provider later is a one-line change in a new migration.
create function private.meeting_url_allowed(link text) returns boolean language sql immutable set search_path='' as $$
  select link is not null and char_length(link) between 12 and 500
    and link ~* '^https://([a-z0-9-]+\.)*(zoom\.us|teams\.microsoft\.com|teams\.live\.com|meet\.google\.com)/[^\s<>"''\\]+$';
$$;
alter table private.session_meeting_links add constraint session_meeting_links_url_allowed check(private.meeting_url_allowed(url));

-- Empty link removes the link. Only offering editors may change it.
create function private.session_meeting_save(target_session uuid,link text) returns void
language plpgsql volatile security definer set search_path='' as $$
declare s private.training_sessions%rowtype; clean text:=btrim(coalesce(link,''));
begin
  select * into s from private.training_sessions where id=target_session;
  if not found then raise exception 'Session unavailable' using errcode='22023'; end if;
  perform private.learning_lock(s.offering_id);
  if clean='' then
    delete from private.session_meeting_links where session_id=s.id;
    perform private.write_audit('learning.meeting_link_removed',null,'إزالة رابط اللقاء',jsonb_build_object('session_id',s.id,'offering_id',s.offering_id));
    return;
  end if;
  if not private.meeting_url_allowed(clean) then raise exception 'Meeting link not allowed' using errcode='22023'; end if;
  insert into private.session_meeting_links(session_id,url,updated_by) values(s.id,clean,auth.uid())
    on conflict(session_id) do update set url=excluded.url,updated_by=excluded.updated_by,updated_at=clock_timestamp();
  perform private.write_audit('learning.meeting_link_saved',null,'حفظ رابط اللقاء',jsonb_build_object('session_id',s.id,'offering_id',s.offering_id));
end;$$;

-- One row per active session of the offering. url is null for learners outside the join window.
create function private.session_meeting_links(target_offering uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare editor boolean;enrolled boolean;
begin
  if not private.subject_active() then raise exception 'Active session required' using errcode='42501'; end if;
  editor:=private.learning_editor(target_offering);
  enrolled:=exists(select 1 from public.enrollments where offering_id=target_offering and learner_id=auth.uid() and status in ('active','completed'));
  if not editor and not enrolled then raise exception 'Learning access denied' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('session_id',s.id,'has_link',l.session_id is not null,
      'opens_at',s.starts_at-interval '30 minutes',
      'url',case when l.session_id is null then null
                 when editor or (statement_timestamp()>=s.starts_at-interval '30 minutes' and statement_timestamp()<s.ends_at) then l.url end) order by s.starts_at,s.id)
    from private.training_sessions s left join private.session_meeting_links l on l.session_id=s.id
    where s.offering_id=target_offering and s.active),'[]');
end;$$;

create function public.session_meeting_save(target_session uuid,link text) returns void language sql volatile set search_path='' as $$select private.session_meeting_save(target_session,link);$$;
create function public.session_meeting_links(target_offering uuid) returns jsonb language sql stable set search_path='' as $$select private.session_meeting_links(target_offering);$$;

revoke all on function private.meeting_url_allowed(text),private.session_meeting_save(uuid,text),private.session_meeting_links(uuid),
  public.session_meeting_save(uuid,text),public.session_meeting_links(uuid) from public,anon,authenticated,service_role;
grant execute on function private.session_meeting_save(uuid,text),private.session_meeting_links(uuid),
  public.session_meeting_save(uuid,text),public.session_meeting_links(uuid) to authenticated;
commit;

-- Phase 1 only. Apply once to a NEW Supabase development project.
-- Production: promote the reviewed migration with the same file via the Supabase CLI.
begin;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '' check (char_length(full_name) <= 160),
  created_at timestamptz not null default now()
);

create table public.courses (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title text not null check (char_length(title) between 3 and 180),
  summary text not null check (char_length(summary) between 10 and 2000),
  outcomes text[] not null default '{}',
  status text not null default 'draft' check (status in ('draft','published','archived')),
  created_at timestamptz not null default now()
);

create table public.offerings (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete restrict,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  delivery_mode text not null check (delivery_mode in ('online','in_person')),
  price_halalas integer not null check (price_halalas >= 0),
  currency text not null default 'SAR' check (currency = 'SAR'),
  capacity integer not null check (capacity > 0),
  attendance_threshold_bps integer not null default 8000 check (attendance_threshold_bps between 0 and 10000),
  status text not null default 'draft' check (status in ('draft','published','closed','archived')),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);

create table public.enrollments (
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references public.profiles(id) on delete restrict,
  offering_id uuid not null references public.offerings(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending','active','cancelled','completed')),
  created_at timestamptz not null default now(),
  unique (learner_id, offering_id)
);
create index offerings_course_idx on public.offerings(course_id);
create index enrollments_offering_idx on public.enrollments(offering_id);

alter table public.profiles enable row level security;
alter table public.courses enable row level security;
alter table public.offerings enable row level security;
alter table public.enrollments enable row level security;

-- Explicit grants: clients cannot activate enrollment, publish courses, or modify price.
revoke all on public.profiles, public.courses, public.offerings, public.enrollments from anon, authenticated;
grant select on public.courses, public.offerings to anon, authenticated;
grant select on public.profiles, public.enrollments to authenticated;
grant update (full_name) on public.profiles to authenticated;

create policy profiles_read_self on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy profiles_update_self on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy enrollments_read_self on public.enrollments for select to authenticated using (learner_id = (select auth.uid()));

-- A private helper prevents courses -> offerings -> courses recursive RLS evaluation.
-- It always uses the verified JWT user, never a user ID supplied by the client.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;
create function private.is_enrolled_in_course(target_course uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.offerings o join public.enrollments e on e.offering_id = o.id
    where o.course_id = target_course and e.learner_id = (select auth.uid()) and e.status in ('active','completed'));
$$;
revoke all on function private.is_enrolled_in_course(uuid) from public, anon;
grant execute on function private.is_enrolled_in_course(uuid) to authenticated;

-- Read published catalog as a visitor; keep enrolled course details available after closing.
create policy courses_public on public.courses for select to anon, authenticated using (status = 'published');
create policy offerings_public on public.offerings for select to anon, authenticated using (
  status = 'published' and exists (select 1 from public.courses c where c.id = course_id and c.status = 'published')
);
create policy courses_enrolled on public.courses for select to authenticated using (
  (select private.is_enrolled_in_course(courses.id))
);
create policy offerings_enrolled on public.offerings for select to authenticated using (
  exists (select 1 from public.enrollments e where e.offering_id = offerings.id
          and e.learner_id = (select auth.uid()) and e.status in ('active','completed'))
);

-- Profiles are provisioned only by the Auth insert trigger, never with client-defined roles.
create function public.handle_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end;
$$;
revoke all on function public.handle_new_user() from public, anon, authenticated;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- Future attendance processing and certificate RPC must use this exact predicate.
create function public.meets_attendance(attended_seconds bigint, required_seconds bigint, threshold_bps integer default 8000)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(attended_seconds >= 0 and required_seconds > 0 and threshold_bps between 0 and 10000
    and attended_seconds::numeric * 10000 >= required_seconds::numeric * threshold_bps, false);
$$;
revoke all on function public.meets_attendance(bigint,bigint,integer) from public;
grant execute on function public.meets_attendance(bigint,bigint,integer) to authenticated, service_role;
grant all on public.profiles, public.courses, public.offerings, public.enrollments to service_role;

commit;

-- Match the existing authoring form's supported links and Makkah calendar years.
-- A read-only preflight found no existing rows outside these bounds. CHECK
-- validation is transactional: incompatible rows abort this migration unchanged.
begin;

alter table public.courses
  add constraint courses_slug_length check (char_length(slug) <= 120);

-- Local 2000-01-01 00:00 through the end of 2200, at UTC+03:00.
-- Use an exclusive next-year boundary so stored seconds and microseconds remain
-- valid throughout the final minute; no timestamp is truncated or rewritten.
alter table public.offerings
  add constraint offerings_supported_dates check (
    starts_at >= timestamptz '1999-12-31 21:00:00+00' and starts_at < timestamptz '2200-12-31 21:00:00+00'
    and ends_at >= timestamptz '1999-12-31 21:00:00+00' and ends_at < timestamptz '2200-12-31 21:00:00+00'
    and registration_opens_at >= timestamptz '1999-12-31 21:00:00+00' and registration_opens_at < timestamptz '2200-12-31 21:00:00+00'
    and registration_closes_at >= timestamptz '1999-12-31 21:00:00+00' and registration_closes_at < timestamptz '2200-12-31 21:00:00+00'
  );

alter table private.training_sessions
  add constraint training_sessions_supported_dates check (
    starts_at >= timestamptz '1999-12-31 21:00:00+00' and starts_at < timestamptz '2200-12-31 21:00:00+00'
    and ends_at >= timestamptz '1999-12-31 21:00:00+00' and ends_at < timestamptz '2200-12-31 21:00:00+00'
  );

commit;

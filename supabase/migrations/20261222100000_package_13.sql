-- Package 13: closing items before launch. Forward-only; no stored row is rewritten.

-- 1) Default completion terms in Western digits (owner's decision, package 11هـ). Only the generator changes:
--    every existing offering_terms_versions row keeps the text it was published with.
--    The replaced body has md5 11e86c794f15a6e9fd1eb9ef97bd01f3 (package 10أ-2, read from dev on 2026-12-21).
create or replace function private.completion_terms_text(attendance_bps integer) returns text
language sql immutable set search_path='' as $$
  select 'حضور '||trim(trailing '.' from trim(trailing '0' from to_char(attendance_bps/100.0,'FM990.00')))||'% من مدة الجلسات على الأقل';
$$;
revoke all on function private.completion_terms_text(integer) from public,anon,authenticated,service_role;

-- 2) Retire the unbounded legacy catalog RPC (stage A). The application reads only training_catalog_page and
--    training_public_course since the bounded catalog (20260909153514); nothing in src calls training_catalog().
drop function public.training_catalog();
drop function private.training_catalog();

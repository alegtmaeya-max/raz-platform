-- Package 7c (launch readiness review, item 13): two functions were executable by visitors who are not signed in without any need.
-- public.meets_attendance is pure arithmetic used by signed-in code and by definer functions (which run as their owner); the Supabase default
-- privileges had granted it to anon explicitly, which «revoke … from public» never removed. private.offering_terms_delete_guard is a trigger
-- function: triggers do not check EXECUTE when they fire, so nobody needs the privilege. Forward-only; no data, tables or behaviour change.
revoke execute on function public.meets_attendance(bigint, bigint, integer) from anon;
revoke execute on function private.offering_terms_delete_guard() from public, anon, authenticated;

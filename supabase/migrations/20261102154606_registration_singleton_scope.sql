-- Keep the singleton mutation scoped under the PostgREST safeupdate guard.
-- Preserve every existing authorization, MFA, version and audit check.
begin;
create or replace function private.registration_configure(title text,body text,enabled boolean,expected_version integer,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare settings private.registration_settings%rowtype; policy uuid; clean_reason text;
begin
  perform private.lock_training_mutation();
  if not private.mfa_recent() then raise exception 'Recent verification required' using errcode='42501'; end if;
  clean_reason:=private.require_reason(reason);
  select * into settings from private.registration_settings where singleton for update;
  if expected_version is distinct from settings.version then raise exception 'Settings changed' using errcode='40001'; end if;
  if title is null or body is null or enabled is null or char_length(btrim(title)) not between 3 and 180
    or char_length(btrim(body)) not between 20 and 20000 then raise exception 'Invalid registration policy' using errcode='22023'; end if;
  select p.id into policy from private.registration_policies p where p.id=settings.policy_id and p.title=btrim(registration_configure.title) and p.body=btrim(registration_configure.body);
  if policy is null then
    insert into private.registration_policies(title,body,created_by) values(btrim(title),btrim(body),auth.uid()) returning id into policy;
  end if;
  update private.registration_settings s set policy_id=policy,enabled=registration_configure.enabled,version=s.version+1 where s.singleton;
  perform private.write_audit('registration.configure',null,clean_reason,jsonb_build_object('policy_id',policy,'enabled',enabled));
  return private.registration_settings_read();
end;
$$;

commit;

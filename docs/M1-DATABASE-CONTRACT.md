# M1 database authorization contract

Reviewed implementation: `supabase/migrations/20260907123138_m1_access_control.sql`. This migration adds authorization only. The two earlier migrations remain unchanged. It creates no real user, invitation, employee grant or bootstrap administrator. The SQL file was created with the Supabase CLI `migration new` command.

## Trust and scope

The browser uses an ordinary authenticated Supabase session. Fresh private database rows determine roles; neither user metadata nor app metadata authorizes a role. Published catalog rows remain visible to visitors, disabled accounts and users with invalidated sessions. All existing private profile, enrollment and enrolled catalog reads require an active access subject and a valid session belonging to `auth.uid()`.

Private tables have RLS enabled and forced, no application policies, and no table grants to `anon`, `authenticated` or `service_role`. Public RPCs are security invoker wrappers around narrowly granted private security definer implementations with an empty `search_path`. Only authenticated users can execute the public wrappers. Their implementations verify authority independently. Internal audit/authorization/mutation helpers are not executable by application roles. The only additional private helpers callable by authenticated clients return their own active-subject, enrollment or trainer-assignment boolean.

`service_role` remains a privileged Supabase server credential, but receives no M1 administrative RPC or private schema/table access from this migration. Bootstrap is explicitly restricted to the trusted `postgres` operator. Database owners remain capable of altering functions or triggers; append-only auditing does not claim protection against the database owner.

## Session and MFA predicates

A valid session requires a well-formed JWT `session_id`, matching `auth.sessions.id` and `user_id`, unexpired `not_after`, and no matching entry in `private.revoked_sessions`. The Auth user must exist, not be deleted, not be anonymous, and not be currently banned. Supabase verifies the JWT signature, issuer, audience and expiry before exposing claims to SQL; tests do not substitute for that verification. An absent `access_subjects` row fails closed for private data.

Staff authentication additionally requires all of:

- Active access subject and valid session.
- JWT `aal2` and the current `auth.sessions.aal = 'aal2'`.
- Nonempty confirmed email on `auth.users`.
- The current session's `factor_id` references a verified TOTP factor owned by the same user. Another factor cannot rescue a retained JWT after the session's factor is removed.

Role, account-status and administrator session-revocation changes also require a trusted JWT AMR event with `method = 'totp'` and a numeric timestamp within the preceding 900 seconds. Missing, malformed, future or stale timestamps fail closed. A token-refresh AMR does not count as a new MFA verification. Security time comparisons use actual clock time, including after waiting for the mutation lock. Read-only administration requires full staff authentication but does not require a new TOTP challenge every 15 minutes.

The app revocation ledger blocks old access tokens and refreshed tokens that reuse the same session ID. `revoke_current_session()` should run before Supabase `signOut()` so application revocation commits before the client discards its token. Supabase sign-out should then terminate the Auth session/refresh lifecycle. Administrator revocation records existing session IDs; it does not delete Auth rows or call the Auth Admin API, and future sign-ins receive eligible new session IDs. Disabling an account also records its current sessions; re-enabling does not revive those sessions. Revoking a staff role alone preserves the user's learner rights.

## Public RPCs

Arguments use the exact names shown for Supabase named RPC calls. All return data is scoped by the verified caller; no `actor_id` argument is accepted.

| RPC | Result | Authorization and behavior |
|---|---|---|
| `access_context()` | JSON object below | Authenticated caller's context only. Active users with a valid session can see their own role names at `aal1` to enter MFA enrollment. Disabled/invalid-session users receive no roles. |
| `admin_list_accounts()` | Rows `{user_id, full_name, email, status, roles, created_at}` | `system_admin` plus full staff authentication. Latest 200 accounts, sorted by creation and user ID. No phone, Auth tokens, factor IDs or secrets. Pagination is deferred. |
| `admin_set_role(target_user_id uuid, role_name text, enabled boolean, reason text)` | `void` | System administrator with recent MFA. Role must be one of `system_admin`, `training_admin`, `trainer`, `finance`, `support`. Grant target must be active with a confirmed employee email. Repeated state is a no-op. |
| `admin_set_account_status(target_user_id uuid, enabled boolean, reason text)` | `void` | System administrator with recent MFA. `true` enables, `false` disables and revokes existing application sessions. Repeated state is a no-op. |
| `admin_revoke_sessions(target_user_id uuid, reason text)` | `void` | System administrator with recent MFA. Adds currently existing target session IDs to the ledger without blocking future sessions. Audits the number newly revoked. |
| `revoke_current_session()` | `void` | Any authenticated caller with its own well-formed session claim, including disabled accounts and already revoked sessions. Idempotent. Never accepts another user or session ID as an argument. Already absent session is a no-op. |
| `admin_list_audit()` | Rows `{id, actor_id, action, target_user_id, reason, created_at, details}` | `system_admin` plus full staff authentication. Appends an `audit.read` event and returns latest 100 events. |

```ts
type AccessContext = {
  user_id: string | null;
  status: 'active' | 'disabled'; // missing subject is reported disabled
  session_valid: boolean;     // session validity, separately from account status
  roles: Array<'system_admin' | 'training_admin' | 'trainer' | 'finance' | 'support'>;
  aal: 'aal1' | 'aal2';
  staff_verified: boolean;    // complete email + TOTP + session + active-subject predicate
  mfa_recent: boolean;        // staff_verified and recent trusted TOTP AMR
};
```

Reasons must contain 3–500 characters after trimming. Null/unsupported role or status inputs fail. Typical SQLSTATEs are `42501` for denied authority/recent MFA, `22023` for invalid inputs, `23514` for the last-administrator/bootstrap invariant, and `25000` for unsupported transaction isolation. Clients should show appropriate Arabic messages without rendering raw SQL diagnostics.

## Mutation ordering and audit

Every M1 grant/revoke/status/admin-session mutation acquires advisory transaction lock `(741923, 1)` before rechecking administrator authority and recent MFA. Bootstrap and current-session revocation share that lock. The global lock is an intentional small-center M1 serialization strategy. It avoids conflicting grant/revoke updates, reciprocal administrator disable races and two concurrent attempts to remove the final active administrator. Administrative mutations and bootstrap reject non-READ-COMMITTED transactions so a waiting caller cannot reuse a pre-revocation snapshot. Future administrative writers must reuse this ordering and recheck the relevant permission after acquiring the lock.

The last active administrator cannot lose its active `system_admin` grant or be disabled through these RPCs. Auth user deletion is restricted by the private foreign keys; it cannot silently remove the administrator or audit attribution. Losing the final working Auth factor is an operator recovery case, not an application bypass.

Role/status changes increment `authz_version`. Revocation checks read current state directly; version is audit/extension support and is not compared with stale JWT metadata. Successful mutations and their audit events share one database transaction: audit failure rolls back the mutation. User event actors come only from `auth.uid()` and the verified session ID. Events include permitted before/after values, role, reason or revocation count, without tokens, TOTP secrets or provider payloads. Denied attempts roll back and are not claimed as durable security logs.

`audit_events` rejects update, delete and truncate with a trigger. Application roles cannot insert into, modify or directly read it. Audit-read calls produce their own event. Successful repeated no-op role/status requests do not create duplicate mutation events; idempotent current-session logout records one event.

## First administrator and M2 boundary

The only bootstrap function is `private.bootstrap_first_admin(target_user_id uuid, reason text)`. It has no public wrapper and is executable only by the trusted `postgres` operator, with a `session_user` check. An operator must first obtain the center's explicit approval, resolve the approved person's exact existing Auth UUID, verify the confirmed email, and supply the approval reference in the reason. The function checks a one-time singleton/history plus the absence of previous system-administrator grants under the same advisory lock. It creates an operator-attributed audit event with null human `actor_id`; it does not impersonate the target user. The approved user may complete TOTP afterward, but cannot use staff administration until that verification succeeds.

No bootstrap invocation is included in migration/application code. No role is granted based on an email address/domain or metadata. Real bootstrap, invitations and provider activation still require the user-approved identity and operational setup.

`private.offering_trainers` and `private.is_assigned_trainer(offering_id)` provide a restricted M2 foundation. A current trainer role, full staff authentication and a nonrevoked exact-offering assignment are all required. This helper does not grant access to draft catalog, roster or learning data in M1. Assignment authoring RPCs and the associated assignment audit are deferred to M2 together with course/roster workflows; the application cannot write this table directly. Refund capabilities, payment functions, enrollment creation, learning content and certificates are outside this migration.

## Verification and limits

`node --import tsx --test tests/access-control.test.ts tests/database.test.ts` passes nine test suites with every migration applied to isolated PGlite. Assertions cover role isolation, metadata tampering, private table grants/RLS, trusted bootstrap, last-administrator prevention, incomplete/stale MFA, removal of the session's TOTP factor, fresh role revocation with retained claims, missing/foreign/deleted/expired/banned sessions, private learner data after disable, idempotent logout, future-session recovery, audit attribution/append-only enforcement/transaction rollback, bounded audit reads and exact trainer assignment scope. The original catalog/enrollment/attendance assertions still pass.

Auth fixture types/columns were checked with a read-only schema query against the linked Supabase project on 2026-09-07; no live users or session data were queried or created for these tests. Fixtures model only the Auth tables used by authorization. PGlite does not prove JWT signatures, PostgREST grants, actual TOTP enrollment/challenge behavior, email/SMS delivery, refresh-token lifecycle, browser cookie handling or multi-connection races. These require isolated real Supabase/Auth and PostgreSQL integration gates. Read-only schema inspection and SQL lock review are not reported as those integration tests.

References checked during implementation: [Supabase session lifecycle](https://supabase.com/docs/guides/auth/sessions), [Supabase MFA](https://supabase.com/docs/guides/auth/auth-mfa), [JWT AMR and claims reference](https://supabase.com/docs/guides/auth/jwt-fields), [Supabase changelog](https://supabase.com/changelog), [PostgreSQL clock semantics](https://www.postgresql.org/docs/current/functions-datetime.html#FUNCTIONS-DATETIME-CURRENT).

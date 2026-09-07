# M2 — Training data contract

All RPC argument names below are exact. Timestamps are ISO 8601 instants (UTC transport, Asia/Riyadh display). UUIDs identify records. Every mutable entity has integer `version` starting at 1. Create with `expected_version = 0` and no `payload.id`; update supplies `payload.id` and the exact current version. Saves replace all editable fields; `status` changes only through `training_transition`. All mutations require a fresh, active, verified `training_admin` session; `system_admin` alone has no training authority. Every successful mutation appends an audit event transactionally and requires a reason of 3–500 characters (UI minimum 8).

## Rows and editable fields

- category: `id,name,slug,description,active,version`.
- trainer: `id,display_name,bio,specialty,user_id` (nullable linked active trainer-role account), `active,version`.
- course: `id,slug,title,summary,outcomes` (string array), `audience,prerequisites,category_id` (nullable in draft), `status,version`.
- offering: `id,course_id,starts_at,ends_at,registration_opens_at,registration_closes_at,delivery_mode` (`online|in_person`), `location` (public description, never meeting credentials), `price_halalas,capacity,attendance_threshold_bps,completion_requirements` (text), `status,version`. Additional readonly fields: `currency` (`SAR`), `occupied_seats`, `terms_version_id`.
- session: `id,offering_id,title,starts_at,ends_at,version,active`. `active` defaults true on create; false cancels a session, preserving history. No meeting URL, password or attendee list is stored here.
- assignment: `offering_id,trainer_id,active` (`trainer_id` is the trainer profile UUID, not an Auth UUID). Assignments are toggled through the assignment RPC and increment the offering version.
- trainer_account: `user_id,full_name,email` for active, confirmed, nondeleted accounts with a currently active `trainer` role. Available only to training administrators in the workspace.

Entity selector values are singular: `category|trainer|course|offering|session`.

## RPCs

`training_workspace()` → `{courses,offerings,categories,trainers,sessions,assignments,trainer_accounts}` with arrays of the above rows. Training administrators only. Full single-center dataset; no silent truncation. Pagination is required before adopting this endpoint for a large center.

`training_save(entity text,payload jsonb,expected_version integer,reason text)` → saved entity row containing `id,version`. Complete replacement of the listed editable fields. Course/offering status is preserved; new records start in draft. Unknown fields are rejected. Updates to occupied offerings' prices, dates and completion requirements are blocked until M3 provides explicit accepted-term change handling. Course identity and a session's parent cannot change after creation.

`training_transition(entity text,entity_id uuid,expected_version integer,new_status text,reason text)` → saved course/offering row. Course: draft→published/archived, published→archived, archived→draft. Offering: draft→published/archived, published→closed/archived, closed→published/archived, archived→draft (only without occupied enrollment). No deletion. Categories/trainers use the `active` save field; sessions use `active`.

`training_assign_trainer(offering_id uuid,trainer_id uuid,enabled boolean,expected_version integer,reason text)` → updated offering row. Expected version belongs to offering. Multiple trainers supported. Enabling an assignment revalidates the linked account's active, confirmed trainer role. Publication also revalidates linked trainers. Linked trainer account assignments synchronize the existing M1 scope table; deactivation or unassignment removes scoped authority immediately.

`training_offering_context(offering_id uuid)` → `{course,offering,sessions,trainers,enrollment,terms}` for a training administrator, its currently assigned verified trainer, or the offering's own active/completed learner. `enrollment` is either that caller's enrollment or null, never another learner's record. `terms` is that enrollment's immutable accepted version (otherwise current version). Archived offerings remain readable to enrolled learners. No direct enrollment mutation endpoint is introduced.

`training_catalog()` → `{courses,offerings,categories,trainers,sessions,assignments}`. Callable by anon and authenticated. Only published courses, their published offerings, active sessions, active assigned trainer public profiles and active relevant categories. Trainer rows omit `user_id`; assignment rows contain profile/offering UUIDs only. Course/offering rows contain only the listed public-safe metadata; no account email, attendance, enrollment, payment or meeting secret. It returns published offerings regardless of registration window so UI can distinguish upcoming/open/closed. UI must determine registration availability using opens/closes and start time. Server-side enrollment enforcement belongs to M3.

## Publishing and data integrity

Course publication requires active category, at least one nonblank outcome and audience. Offering publication requires published course, at least one active trainer profile, at least one active session fully within its dates, registration open < close <= start, future registration close, nonempty completion requirements and a location for in-person delivery. Active sessions cannot overlap within an offering. Assigned trainers cannot overlap sessions across published/closed offerings; draft-versus-draft conflicts become blocking at publish; a draft change conflicting with an already published/closed offering is rejected immediately. Changing sessions/assignments of an already published/closed offering validates the resulting schedule atomically. Cancel sessions with `active=false`; a published offering must retain at least one active session.

Positive integer capacity cannot fall below pending/active/completed enrollments. Prices are nonnegative integer halalas; attendance threshold is integer 0–10000. Dates must be finite. Every offering create or editable save creates an immutable terms snapshot; enrollment insertion binds a version through a database trigger. Existing enrollments are backfilled to the pre-migration snapshot. Accepted terms never change on later offering edits. M3 must implement reservation/checkout under the same offering serialization contract before concurrent seat sales are enabled.

## Error handling and security

Validation errors use SQLSTATE `22023` or constraint codes (`23514`,`23505`,`23503`). Stale versions use `40001`; unavailable/unauthorized records fail closed with `42501` or `22023`. Shared advisory lock `(741923,1)` is taken before authority is re-read at READ COMMITTED. This single-center lock serializes M1 access mutations and M2 training changes; it is not evidence of tested multi-connection behavior. Private tables have forced RLS and no client table grants; definer helpers use empty search_path and explicit guards, with narrowly granted invoker public wrappers. Existing migrations remain unchanged.

`training_my_offerings()` → array `{id,course_title,starts_at,ends_at,status}` for currently assigned verified trainers only. No center-wide access or learner data.

`training_my_enrollments()` → array `{id,status,offering_id,course_title,starts_at,ends_at}` for the current active session's own enrollments (all statuses). Offering detail remains restricted to active/completed enrollments.

Session writes also increment their parent offering's version; callers should refresh the workspace after every mutation. Draft schedule conflicts are rejected during editing whenever they overlap an already published/closed assigned offering, and always at publication. Archived-course hiding takes effect immediately in the public catalog without deleting related offerings or enrollment history.

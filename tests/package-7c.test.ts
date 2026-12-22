import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from './helpers/database';

const can = (role: string, signature: string) => `has_function_privilege('${role}', '${signature}'::regprocedure, 'execute')`;

test('7c: a visitor can run neither the attendance arithmetic nor the trigger function; signed-in code is unaffected', async () => {
  const db = await createDatabase();
  try {
    const { rows: [row] } = await db.query<Record<string, boolean>>(`select
      ${can('anon', 'public.meets_attendance(bigint,bigint,integer)')} as anon_meets,
      ${can('authenticated', 'public.meets_attendance(bigint,bigint,integer)')} as auth_meets,
      ${can('service_role', 'public.meets_attendance(bigint,bigint,integer)')} as service_meets,
      ${can('anon', 'private.offering_terms_delete_guard()')} as anon_guard,
      ${can('authenticated', 'private.offering_terms_delete_guard()')} as auth_guard`);
    assert.deepEqual(row, { anon_meets: false, auth_meets: true, service_meets: true, anon_guard: false, auth_guard: false });
    // The trigger still protects the table for its owner (the purge migration's own rule keeps working).
    const { rows: [trigger] } = await db.query<{ n: number }>(`select count(*)::int n from pg_trigger where tgname='offering_terms_delete_guard' and not tgisinternal`);
    assert.equal(trigger.n, 1);
    // The arithmetic still works for a signed-in role.
    await db.exec('set role authenticated');
    const { rows: [sum] } = await db.query<{ ok: boolean }>('select public.meets_attendance(17220, 21600) as ok');
    assert.equal(typeof sum.ok, 'boolean');
  } finally { await db.close(); }
});

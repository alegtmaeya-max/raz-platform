import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { BULK_MAX, bulkEligible, parseBulkInput } from '../src/lib/enrollments/bulk';

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('bulk input: action, ids, trainer and reason are checked before the database', () => {
  assert.deepEqual(parseBulkInput({ action: 'close_registration', ids: [ID(1), ID(1), ID(2)], trainerUserId: null, reason: '  سبب  ' }), { value: { action: 'close_registration', ids: [ID(1), ID(2)], trainerUserId: null, reason: 'سبب' } });
  assert.ok('error' in parseBulkInput({ action: 'delete', ids: [ID(1)], trainerUserId: null, reason: '' }));
  assert.ok('error' in parseBulkInput({ action: 'close_registration', ids: [], trainerUserId: null, reason: '' }));
  assert.ok('error' in parseBulkInput({ action: 'close_registration', ids: ['x'], trainerUserId: null, reason: '' }));
  assert.ok('error' in parseBulkInput({ action: 'assign_trainer', ids: [ID(1)], trainerUserId: null, reason: '' }));
  const many = Array.from({ length: BULK_MAX + 1 }, (_, i) => ID(i + 1));
  assert.ok('error' in parseBulkInput({ action: 'close_registration', ids: many, trainerUserId: null, reason: '' }));
  const long = parseBulkInput({ action: 'close_registration', ids: [ID(1)], trainerUserId: null, reason: 'ا'.repeat(500) });
  assert.ok('value' in long && long.value.reason.length === 300);
});

test('bulk eligibility mirrors the database rules', () => {
  assert.equal(bulkEligible('close_registration', { status: 'published' }), true);
  assert.equal(bulkEligible('close_registration', { status: 'draft' }), false);
  assert.equal(bulkEligible('assign_trainer', { status: 'draft' }), true);
  assert.equal(bulkEligible('assign_trainer', { status: 'archived' }), false);
});

test('the server action checks the session and the permission of each action, and only calls the bulk function', () => {
  const source = read('src/lib/enrollments/bulk-actions.ts');
  assert.match(source, /'use server'/);
  assert.match(source, /readAccess\(\)/);
  assert.match(source, /'trainers\.assign' : 'training\.manage'/);
  assert.match(source, /rpc\('training_bulk_offerings'/);
  assert.doesNotMatch(source, /service_role|SUPABASE_SERVICE/);
});

test('the dashboard shows the bulk bar only to staff who can use an action, and ticks stay in the form of the bar', () => {
  const page = read('src/app/admin/enrollments/page.tsx');
  assert.match(page, /hasPermission\(context, 'trainers\.assign'\)/);
  assert.match(page, /hasPermission\(context, 'training\.manage'\)/);
  assert.match(page, /selectable=\{canAssign \|\| canClose\}/);
  const table = read('src/components/enrollments/offerings-table.tsx');
  assert.match(table, /form="bulk-offerings"/);
  const bar = read('src/components/enrollments/bulk-bar.tsx');
  assert.match(bar, /BULK_FORM_ID = 'bulk-offerings'/);
  assert.doesNotMatch(`${bar}${table}`, /·/);
});

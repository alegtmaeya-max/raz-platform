import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (path: string) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the withdraw button asks first and only offers itself while the batch is running and has no certificate', () => {
  const page = read('src/app/my-courses/page.tsx');
  assert.match(page, /!card\.ended && !card\.certificate\.certificate_id && <ConfirmButton/);
  assert.match(page, /action=\{withdrawFromOffering\.bind\(null, card\.enrollment_id\)\}/);
  assert.match(page, /confirmLabel="تأكيد الانسحاب"/);
});
test('the action is a server action that checks the id and the learner, and leaves the decision to the database', () => {
  const action = read('src/lib/learner/actions.ts');
  assert.match(action, /^'use server';/);
  assert.match(action, /UUID_PATTERN\.test\(enrollmentId\)/);
  assert.match(action, /requireLearner\(\)/);
  assert.match(action, /rpc\('learner_withdraw', \{ target_enrollment: enrollmentId \}\)/);
  assert.doesNotMatch(action, /\.from\('enrollments'\)/, 'never writes the table directly');
});
test('the confirmation dialog is a native modal that cannot be dismissed mid-action and shows failures inside', () => {
  const dialog = read('src/components/ui/confirm-dialog.tsx');
  assert.match(dialog, /showModal\(\)/);
  assert.match(dialog, /role="alertdialog"/);
  assert.match(dialog, /onCancel=\{\(event\) => \{ if \(pending\) event\.preventDefault\(\); \}\}/);
  assert.match(dialog, /role="alert"/);
});

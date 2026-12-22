import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = new URL('../', import.meta.url).pathname;
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
function walk(dir: string): string[] {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const relative = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(relative) : /\.(tsx?|jsx?)$/.test(entry.name) ? [relative] : [];
  });
}

test('the browser confirm box is not used for sensitive actions; only the leave-page guard keeps it', () => {
  const offenders = walk('src').filter((file) => /window\.confirm\(|\bconfirm\(/.test(read(file)));
  assert.deepEqual(offenders, ['src/components/training/frame.tsx'], 'leaving a page with unsaved edits is a synchronous browser event and cannot wait for a pop-up');
});

const GUARDED: Array<[string, RegExp]> = [
  ['src/components/account-controls.tsx', /guard\(event, confirmation \?/],
  ['src/components/users/user-controls.tsx', /passConfirm\.guard\(/],
  ['src/components/users/user-controls.tsx', /statusConfirm\.guard\(/],
  ['src/components/users/user-controls.tsx', /emailConfirm\.guard\(/],
  ['src/components/change-password.tsx', /guard\(event, \{ title: 'تغيير كلمة المرور؟'/],
  ['src/components/role-editor.tsx', /if \(role\) guard\(event/],
  ['src/app/admin/training/trainers/review-controls.tsx', /submitter\.value === 'approve'\) guard\(event/],
  ['src/components/training/form.tsx', /if \(confirmation\) guard\(event/],
  ['src/components/product/action-form.tsx', /confirmation\.guard\(event, confirm \?\? null\)/],
];
for (const [file, pattern] of GUARDED) {
  test(`${file} asks in a pop-up before ${pattern.source.slice(0, 40)}`, () => assert.match(read(file), pattern));
}

test('certificate issue and revoke, and the final feedback answer, ask first; revoking no longer relies on a loose checkbox', () => {
  const certificates = read('src/components/product/certificates-admin.tsx');
  assert.match(certificates, /label="إلغاء الشهادة" confirm=\{\{/);
  assert.match(certificates, /label="إصدار الشهادة" confirm=\{\{/);
  assert.match(certificates, /name="confirm" value="on"/);
  assert.match(read('src/components/product/activities.tsx'), /label="إرسال التقييم نهائيًا" confirm=\{\{/);
});

test('the temporary-password server action still demands its confirmation field, now sent by the pop-up flow', () => {
  assert.match(read('src/app/admin/users/actions.ts'), /form\.get\('confirmed'\) !== 'on'/);
  assert.match(read('src/components/users/user-controls.tsx'), /name="confirmed" value="on"/);
});

test('the shared pop-up submits the same form again with the same button, and cannot leave the pass-through armed', () => {
  const dialog = read('src/components/ui/confirm-dialog.tsx');
  assert.match(dialog, /requestSubmit\(pending\.submitter/);
  assert.match(dialog, /queueMicrotask\(\(\) => \{ passThrough\.current = false; \}\)/);
  assert.match(dialog, /event\.preventDefault\(\);\n    const submitter/);
  assert.match(dialog, /role="alertdialog"/);
});

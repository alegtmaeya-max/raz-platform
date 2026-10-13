import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const controls = readFileSync(new URL('../src/components/training/form-controls.tsx', import.meta.url), 'utf8');
const form = readFileSync(new URL('../src/components/training/form.tsx', import.meta.url), 'utf8');
const entities = readFileSync(new URL('../src/components/training/entity-forms.tsx', import.meta.url), 'utf8');

test('trainer account linkage and activation have separate access-impact confirmations', () => {
  assert.match(controls, /submitted\.userId !== \(current\.userId \?\? ''\)/);
  assert.match(controls, /ربط حساب الدخول/);
  assert.match(controls, /وصوله إلى الدفعات المسندة/);
  assert.match(controls, /\(submitted\.active === 'true'\) !== current\.active/);
  assert.match(controls, /أهليته للإسناد والنشر/);
});

test('trainer form compares submitted access fields with the saved trainer', () => {
  assert.match(entities, /confirmationMessage=\{item \? \(form\) => trainerAccessChangeConfirmation/);
  assert.match(entities, /\{ userId: item\.user_id, active: item\.active \}/);
  assert.match(entities, /form\.get\('user_id'\)/);
  assert.match(entities, /form\.get\('active'\)/);
});

test('dynamic confirmation is resolved only after validation passes', () => {
  const validation = form.indexOf("if (first) {");
  const resolution = form.indexOf("typeof confirmationMessage === 'function'");
  const prompt = form.indexOf('window.confirm(confirmation)');
  assert.ok(validation >= 0 && resolution > validation && prompt > resolution);
  assert.match(form, /confirmationMessage\?: string \| \(\(form: FormData\) => string \| undefined\)/);
});

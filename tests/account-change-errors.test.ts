import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { accountChangeFailure } from '../src/lib/access/account-change-errors';

test('assigned trainer guards return actionable Arabic without exposing database text', () => {
  const role = accountChangeFailure({ code: '23514', hint: 'RAZ_TRAINER_ROLE_ASSIGNED' });
  assert.match(role.error ?? '', /فك الإسناد قبل سحب الدور/);
  assert.equal(role.mfa, undefined);

  const account = accountChangeFailure({ code: '23514', hint: 'RAZ_TRAINER_ACCOUNT_ASSIGNED' });
  assert.match(account.error ?? '', /فك الإسناد قبل إيقاف الحساب/);
  assert.equal(account.mfa, undefined);

  const unknown = accountChangeFailure({ code: '23514', hint: 'do not display this internal detail' });
  assert.doesNotMatch(unknown.error ?? '', /internal detail/);
  assert.match(unknown.error ?? '', /لم يُحفظ التغيير/);
});

test('only authorization failures expose the MFA recovery link', () => {
  const mfa = accountChangeFailure({ code: '42501' });
  assert.equal(mfa.mfa, true);
  assert.match(mfa.error ?? '', /سجّل الدخول مجددًا/);
  assert.equal(accountChangeFailure({ code: 'PGRST000' }).mfa, undefined);

  const actions = readFileSync(new URL('../src/app/admin/accounts/actions.ts', import.meta.url), 'utf8');
  const controls = readFileSync(new URL('../src/components/account-controls.tsx', import.meta.url), 'utf8');
  assert.match(actions, /accountChangeFailure\(result\.error\)/);
  assert.match(actions, /mfa: true/);
  assert.match(controls, /state\.mfa && <Link href="\/staff\/access">/);
  assert.doesNotMatch(controls, /<\/p><Link href="\/staff\/access">/);
});

test('database guard publishes stable machine hints for the client mapper', () => {
  const migration = readFileSync(new URL('../supabase/migrations/20260927065940_trainer_account_assignment_guard.sql', import.meta.url), 'utf8');
  assert.match(migration, /hint = 'RAZ_TRAINER_ROLE_ASSIGNED'/);
  assert.match(migration, /hint = 'RAZ_TRAINER_ACCOUNT_ASSIGNED'/);
});

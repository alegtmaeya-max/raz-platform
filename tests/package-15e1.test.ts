import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../supabase/migrations/20261222150000_package_15e1_audit_names.sql', import.meta.url), 'utf8');
const page = readFileSync(new URL('../src/app/admin/audit/page.tsx', import.meta.url), 'utf8');

test('audit_people is read-only, needs audit.view, returns names only and is capped', () => {
  assert.match(sql, /create function private\.audit_people\(ids uuid\[\]\) returns jsonb\s+language plpgsql stable security definer set search_path=''/);
  assert.match(sql, /private\.has_permission\('audit\.view'\)/);
  assert.match(sql, /cardinality\(ids\) > 200/);
  assert.doesNotMatch(sql, /\b(insert|update|delete)\b\s+(into|from)?\s*(private|public)\./i);
  assert.doesNotMatch(sql, /email|phone/i);
  assert.match(sql, /revoke all on function private\.audit_people\(uuid\[\]\),public\.audit_people\(uuid\[\]\) from public,anon,authenticated,service_role;/);
  assert.match(sql, /grant execute on function private\.audit_people\(uuid\[\]\),public\.audit_people\(uuid\[\]\) to authenticated;/);
  assert.doesNotMatch(sql, /admin_list_audit/, 'the audit function and its rate limit stay untouched');
});

test('the audit page never prints an id: an unknown account is said in words', () => {
  assert.match(page, /db\.rpc\('audit_people', \{ ids \}\)/);
  assert.match(page, /Array\.isArray\(people\)/);
  assert.match(page, /names\.get\(id\) \?\? 'حساب غير متاح'/);
  assert.doesNotMatch(page, /<bdi>\{id\}<\/bdi>/);
});

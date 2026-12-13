import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeCursor, encodeCursor, learnerHref, learnersCsv, parseLearnerSearch } from '../src/lib/learners/input';

const id = '11111111-2222-4333-8444-555555555555';
test('the cursor round-trips and anything else decodes to "first page"', () => {
  const cursor = { name: 'سارة', id };
  assert.deepEqual(decodeCursor(encodeCursor(cursor)), cursor);
  for (const bad of ['', 'not-base64!!', Buffer.from('{"n":1,"i":"x"}').toString('base64url'), Buffer.from('{"n":"a","i":"nope"}').toString('base64url'), 'a'.repeat(700)]) assert.equal(decodeCursor(bad), null);
});
test('search parameters are validated and the link keeps only what is set', () => {
  const search = parseLearnerSearch({ q: '  أحمد ', course: id, offering: 'bad', status: 'weird', c: encodeCursor({ name: 'ا', id }) });
  assert.equal(search.q, 'أحمد');
  assert.equal(search.course, id);
  assert.equal(search.offering, '');
  assert.equal(search.status, '');
  assert.deepEqual(search.cursor, { name: 'ا', id });
  assert.equal(learnerHref({}), '/admin/learners');
  assert.equal(learnerHref({ offering: id, status: 'active' }, '/admin/learners/export'), `/admin/learners/export?offering=${id}&status=active`);
});
test('the CSV has a BOM, quoted cells and neutralised formulas', () => {
  const csv = learnersCsv([{ full_name: '=cmd|x', email: 'a@b.sa', phone: null, status: 'active', created_at: '2026-12-01T10:00:00Z', last_sign_in_at: null, enrollments: 2, certificates: 1 }]);
  assert.ok(csv.startsWith('﻿'));
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /^"متدرب","'=cmd\|x","a@b.sa","","نشط","2026-12-01","","2","1"$/);
  const staff = learnersCsv([{ staff_roles: ['trainer'], full_name: 'م', email: null, phone: null, status: 'active', created_at: '2026-12-01T10:00:00Z', last_sign_in_at: null, enrollments: 1, certificates: 0 }]);
  assert.match(staff.split('\r\n')[1], /^"فريق العمل: مدرب","م"/);
  const capped = learnersCsv([{ full_name: 'م', email: null, phone: null, status: 'active', created_at: '2026-12-01T10:00:00Z', last_sign_in_at: null, enrollments: 0, certificates: 0 }], 9000).trim().split('\r\n');
  assert.match(capped[capped.length - 1], /مقتطع عند 1 صف من أصل 9000/);
});

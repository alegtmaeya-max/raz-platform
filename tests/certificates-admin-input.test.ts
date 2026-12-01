import { test } from 'node:test';
import assert from 'node:assert/strict';
import { certificateSearchHref, certificatesCsv, parseCertificateSearch } from '../src/lib/product/certificate-admin';

const ID = '00000000-0000-4000-8000-000000000001';

test('search parameters fall back to no filter when malformed', () => {
  assert.deepEqual(parseCertificateSearch({}), { q: '', course: '', offering: '', status: 'all', from: '', to: '', page: 1 });
  const parsed = parseCertificateSearch({ q: '  سارة  ', course: ID, offering: 'not-a-uuid', status: 'revoked', from: '2026-02-30', to: '2026-03-01', page: '3' });
  assert.equal(parsed.q, 'سارة'); assert.equal(parsed.course, ID); assert.equal(parsed.offering, '');
  assert.equal(parsed.status, 'revoked'); assert.equal(parsed.from, ''); assert.equal(parsed.to, '2026-03-01'); assert.equal(parsed.page, 3);
  assert.equal(parseCertificateSearch({ status: 'x', page: '-4' }).status, 'all');
  assert.equal(parseCertificateSearch({ page: '0' }).page, 1);
  assert.equal(parseCertificateSearch({ q: 'x'.repeat(500) }).q.length, 160);
  assert.equal(parseCertificateSearch({ q: ['a', 'b'] }).q, 'a');
});

test('a reversed date range is dropped instead of failing the page', () => {
  const parsed = parseCertificateSearch({ from: '2026-05-02', to: '2026-05-01' });
  assert.equal(parsed.from, ''); assert.equal(parsed.to, '');
});

test('links round-trip the filters and leave defaults out', () => {
  assert.equal(certificateSearchHref({}), '/admin/certificates');
  const search = { q: 'علي', course: ID, offering: '', status: 'issued' as const, from: '2026-01-01', to: '', page: 2 };
  assert.deepEqual(parseCertificateSearch(Object.fromEntries(new URL(certificateSearchHref(search), 'http://x').searchParams)), { ...search });
  assert.equal(certificateSearchHref({ status: 'all', page: 1 }, '/admin/certificates/export'), '/admin/certificates/export');
});

test('the CSV opens in Excel, quotes cells and defuses formulas', () => {
  const csv = certificatesCsv([{ certificate_number: 'RAZ-2026-00001', verification_code: 'ABCD', learner_name: '=HYPERLINK("x")', email: 'a@b.test', course_title: 'دورة, "أ"', starts_at: 's', ends_at: 'e', status: 'revoked', issued_at: 'i', revoked_at: 'r' }]);
  assert.ok(csv.startsWith('﻿'));
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[1].includes("'=HYPERLINK"));
  assert.ok(lines[1].includes('"دورة, ""أ"""'));
  assert.ok(lines[1].includes('ملغاة'));
});

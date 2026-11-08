import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attendancePercent, formatCertificateCode, isCandidateList, normalizeCertificateCode } from '../src/lib/product/certificates';

const code = '0123456789ABCDEF0123456789ABCDEF';

test('verification codes normalize typed, grouped and lower-case input and reject everything else', () => {
  assert.equal(normalizeCertificateCode(code.toLowerCase()), code);
  assert.equal(normalizeCertificateCode(formatCertificateCode(code)), code);
  assert.equal(normalizeCertificateCode(` ${code} `), code);
  for (const bad of ['', 'G'.repeat(32), code.slice(1), `${code}0`, 'x'.repeat(81), null, 42, undefined]) {
    assert.equal(normalizeCertificateCode(bad), null);
  }
});

test('codes print as eight groups of four', () => {
  assert.equal(formatCertificateCode(code), '0123-4567-89AB-CDEF-0123-4567-89AB-CDEF');
});

test('display percentage never rounds a learner up across the threshold', () => {
  assert.equal(attendancePercent(2879, 3600), '79.9٪');
  assert.equal(attendancePercent(2880, 3600), '80٪');
  assert.equal(attendancePercent(0, 0), '—');
});

test('candidate payload validation rejects malformed rows', () => {
  assert.equal(isCandidateList([{ enrollment_id: 'x', eligibility: {}, certificates: [] }]), true);
  assert.equal(isCandidateList([{ enrollment_id: 'x', eligibility: {} }]), false);
  assert.equal(isCandidateList({}), false);
});

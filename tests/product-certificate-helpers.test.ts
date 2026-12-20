import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attendancePercent, formatCertificateCode, isCandidateList, normalizeCertificateCode } from '../src/lib/product/certificates';

const legacy = '0123456789ABCDEF0123456789ABCDEF';
const short = '7M3KQ9T2V8ZA';

test('legacy 32-character codes still normalize from typed, grouped and lower-case input', () => {
  assert.equal(normalizeCertificateCode(legacy.toLowerCase()), legacy);
  assert.equal(normalizeCertificateCode(formatCertificateCode(legacy)), legacy);
  assert.equal(normalizeCertificateCode(` ${legacy} `), legacy);
});

test('short codes normalize case, spaces and dashes, and read O as 0 and I or L as 1', () => {
  assert.equal(normalizeCertificateCode(short), short);
  assert.equal(normalizeCertificateCode('7m3k-q9t2-v8za'), short);
  assert.equal(normalizeCertificateCode(' 7M3K Q9T2 V8ZA '), short);
  assert.equal(normalizeCertificateCode('O0O0-IlI1-L1l1'), '000011111111');
  assert.equal(normalizeCertificateCode('oi1l-0O0I-lLiI'), '011100011111');
});

test('malformed codes are rejected', () => {
  for (const bad of ['', 'U'.repeat(12), '7M3KQ9T2V8Z', '7M3KQ9T2V8ZAB', 'G'.repeat(32), legacy.slice(1), `${legacy}0`, '7M3K_Q9T2_V8ZA', 'x'.repeat(81), null, 42, undefined]) {
    assert.equal(normalizeCertificateCode(bad), null, String(bad));
  }
});

test('codes print in groups of four', () => {
  assert.equal(formatCertificateCode(short), '7M3K-Q9T2-V8ZA');
  assert.equal(formatCertificateCode(legacy), '0123-4567-89AB-CDEF-0123-4567-89AB-CDEF');
});

test('display percentage never rounds a learner up across the threshold', () => {
  assert.equal(attendancePercent(2879, 3600), '79.9%');
  assert.equal(attendancePercent(2880, 3600), '80%');
  assert.equal(attendancePercent(0, 0), '—');
});

test('candidate payload validation rejects malformed rows', () => {
  assert.equal(isCandidateList([{ enrollment_id: 'x', eligibility: {}, certificates: [] }]), true);
  assert.equal(isCandidateList([{ enrollment_id: 'x', eligibility: {} }]), false);
  assert.equal(isCandidateList({}), false);
});

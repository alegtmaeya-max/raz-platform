import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { actionNames } from '../src/lib/access/action-labels';
import { auditGroup, cleanDay, filterAudit, makkahDay } from '../src/lib/access/audit-filter';

const event = (action: string, created_at: string) => ({ action, created_at });
const label = (e: { action: string }) => actionNames[e.action] ?? e.action;

test('every named audit action lands in a real group and exports are grouped first', () => {
  assert.equal(auditGroup('users.export'), 'exports');
  assert.equal(auditGroup('learning.roster_exported'), 'exports');
  assert.equal(auditGroup('enrollments.report_printed'), 'exports');
  assert.equal(auditGroup('certificate.issued'), 'certificates');
  assert.equal(auditGroup('training.course.deleted'), 'training');
  assert.equal(auditGroup('trainer_profile.approved'), 'training');
  assert.equal(auditGroup('session.delivery_started'), 'learning');
  assert.equal(auditGroup('roles.grant'), 'accounts');
  assert.equal(auditGroup('audit.read'), 'accounts');
  assert.equal(auditGroup('something.new'), 'other');
  for (const action of Object.keys(actionNames)) if (action !== 'legal.published' && !action.startsWith('about.')) assert.notEqual(auditGroup(action), 'other', action);
  assert.equal(auditGroup('legal.published'), 'other');
  assert.equal(auditGroup('about.document_published'), 'other');
});

test('the day is counted in Makkah time and bad dates are ignored', () => {
  assert.equal(makkahDay('2026-12-22T21:30:00Z'), '2026-12-23');
  assert.equal(makkahDay('2026-12-22T20:59:00Z'), '2026-12-22');
  assert.equal(cleanDay('2026-12-22'), '2026-12-22');
  for (const bad of ['', undefined, '22/12/2026', '2026-13-40', '2026-12-22; drop']) assert.equal(cleanDay(bad), '');
});

test('filtering combines text, group and an inclusive date range', () => {
  const rows = [event('roles.grant', '2026-12-20T10:00:00Z'), event('training.course.update', '2026-12-21T10:00:00Z'), event('training.offering.create', '2026-12-22T10:00:00Z'), event('users.export', '2026-12-22T11:00:00Z')];
  const run = (extra: Partial<Parameters<typeof filterAudit>[1]>) => filterAudit(rows, { text: '', group: '', from: '', to: '', label, ...extra }).map(e => e.action);
  assert.equal(run({}).length, 4);
  assert.deepEqual(run({ group: 'training' }), ['training.course.update', 'training.offering.create']);
  assert.deepEqual(run({ from: '2026-12-21', to: '2026-12-21' }), ['training.course.update']);
  assert.deepEqual(run({ to: '2026-12-20' }), ['roles.grant']);
  assert.deepEqual(run({ group: 'training', text: 'دفعة' }), ['training.offering.create']);
  assert.deepEqual(run({ group: 'exports', from: '2026-12-23' }), []);
});

test('the audit page filters in the page and never changes the database function', () => {
  const page = readFileSync('src/app/admin/audit/page.tsx', 'utf8');
  assert.match(page, /filterAudit\(/);
  assert.match(page, /db\.rpc\('admin_list_audit'\)/);
  assert.match(page, /requireStaff\('audit\.view'\)/);
});

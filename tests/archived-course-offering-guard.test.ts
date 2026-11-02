import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, createDatabase, createUser, userId } from './helpers/database';

const reason = 'Archived course offering guard fixture';

async function save(db: PGlite, entity: string, payload: Record<string, unknown>, version = 0) {
  return (await db.query<{ row: { id: string; version: number; status?: string } }>(
    'select public.training_save($1,$2,$3,$4) as row',
    [entity, JSON.stringify(payload), version, reason],
  )).rows[0].row;
}

async function transition(db: PGlite, entity: 'course' | 'offering', id: string, version: number, status: string) {
  return (await db.query<{ row: { id: string; version: number; status: string } }>(
    'select public.training_transition($1,$2,$3,$4,$5) as row',
    [entity, id, version, status, reason],
  )).rows[0].row;
}

test('course and offering archive transitions preserve the parent-child invariant', async () => {
  const db = await createDatabase();
  try {
    await createUser(db, 1, { mfa: true });
    await createUser(db, 2, { mfa: true });
    await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), reason]);
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.admin_set_role($1,$2,true,$3)', [userId(2), 'training_admin', reason]);
    await asUser(db, 2, { aal: 'aal2' });

    const course = await save(db, 'course', {
      slug: 'archived-parent',
      title: 'دورة مؤرشفة',
      summary: 'دورة لا تقبل دفعات جديدة أثناء الأرشفة',
      outcomes: [],
      audience: '',
      prerequisites: '',
      category_id: null,
    });
    const offeringPayload = {
      course_id: course.id,
      starts_at: '2027-03-10T09:00:00Z',
      ends_at: '2027-03-10T12:00:00Z',
      registration_opens_at: '2027-02-01T09:00:00Z',
      registration_closes_at: '2027-03-09T09:00:00Z',
      delivery_mode: 'online',
      location: '',
      price_halalas: 0,
      capacity: 20,
      attendance_threshold_bps: 8000,
      completion_requirements: '',
    };
    const offering = await save(db, 'offering', offeringPayload);

    await assert.rejects(
      transition(db, 'course', course.id, course.version, 'archived'),
      /Archive course offerings before archiving course/,
    );

    const archivedOffering = await transition(db, 'offering', offering.id, offering.version, 'archived');
    const archivedCourse = await transition(db, 'course', course.id, course.version, 'archived');

    await assert.rejects(save(db, 'offering', {
      ...offeringPayload,
      starts_at: '2027-04-10T09:00:00Z',
      ends_at: '2027-04-10T12:00:00Z',
      registration_closes_at: '2027-04-09T09:00:00Z',
    }), /Archived course cannot receive new offerings/);
    await assert.rejects(
      transition(db, 'offering', archivedOffering.id, archivedOffering.version, 'draft'),
      /Archived parent course must be restored before restoring offering/,
    );

    const workspace = (await db.query<{ value: { offerings: Array<{ id: string; status: string; version: number }> } }>(
      'select public.training_workspace() as value',
    )).rows[0].value;
    const unchanged = workspace.offerings.find((row) => row.id === offering.id);
    assert.deepEqual(
      unchanged && { status: unchanged.status, version: unchanged.version },
      { status: 'archived', version: archivedOffering.version },
    );

    const restoredCourse = await transition(db, 'course', archivedCourse.id, archivedCourse.version, 'draft');
    const restoredOffering = await transition(db, 'offering', archivedOffering.id, archivedOffering.version, 'draft');
    assert.equal(restoredCourse.status, 'draft');
    assert.equal(restoredOffering.status, 'draft');

    const createdAfterRestore = await save(db, 'offering', {
      ...offeringPayload,
      starts_at: '2027-04-10T09:00:00Z',
      ends_at: '2027-04-10T12:00:00Z',
      registration_closes_at: '2027-04-09T09:00:00Z',
    });
    assert.ok(createdAfterRestore.id);
  } finally {
    await db.close();
  }
});

test('management pages hide invalid archive hierarchy actions and explain the required order', () => {
  const coursePage = readFileSync(new URL('../src/app/admin/training/courses/[id]/page.tsx', import.meta.url), 'utf8');
  const offeringPage = readFileSync(new URL('../src/app/admin/training/offerings/[id]/page.tsx', import.meta.url), 'utf8');
  const actions = readFileSync(new URL('../src/lib/training/actions.ts', import.meta.url), 'utf8');

  assert.match(coursePage, /hasEditableOfferings = offerings\.some\(\(offering\) => offering\.status !== 'archived'\)/);
  assert.match(coursePage, /course\.status !== 'archived' && hasEditableOfferings/);
  assert.match(coursePage, /أرشف جميع دفعات الدورة أولًا قبل أرشفة الدورة/);
  assert.match(offeringPage, /archived && course\.status === 'archived'/);
  assert.match(offeringPage, /استعد الدورة كمسودة أولًا قبل استعادة هذه الدفعة/);
  assert.match(actions, /Archive course offerings before archiving course/);
  assert.match(actions, /Archived parent course must be restored before restoring offering/);
  assert.match(actions, /Occupied archived offering cannot be reopened as draft/);
  assert.match(offeringPage, /archived && offering\.occupied_seats > 0/);
  assert.match(offeringPage, /لهذه الدفعة تسجيلات محفوظة؛ لا يمكن استعادتها كمسودة/);
});

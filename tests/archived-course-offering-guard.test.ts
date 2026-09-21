import test from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, createDatabase, createUser, userId } from './helpers/database';

const reason = 'Archived course offering guard fixture';

async function save(db: PGlite, entity: string, payload: Record<string, unknown>, version = 0) {
  return (await db.query<{ row: { id: string; version: number } }>(
    'select public.training_save($1,$2,$3,$4) as row',
    [entity, JSON.stringify(payload), version, reason],
  )).rows[0].row;
}

test('an archived course rejects new offerings until it is restored', async () => {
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
    const archived = (await db.query<{ row: { id: string; version: number } }>(
      'select public.training_transition($1,$2,$3,$4,$5) as row',
      ['course', course.id, course.version, 'archived', reason],
    )).rows[0].row;

    const offering = {
      course_id: archived.id,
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
    await assert.rejects(save(db, 'offering', offering), /Archived course cannot receive new offerings/);

    await db.exec('reset role;');
    assert.equal((await db.query('select id from public.offerings where course_id=$1', [course.id])).rows.length, 0);
  } finally {
    await db.close();
  }
});

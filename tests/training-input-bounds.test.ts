import test from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, createDatabase, createUser, makeTrainer, userId } from './helpers/database';

type Row = { id: string; version: number; [key: string]: unknown };
const lower = '1999-12-31T21:00:00.000000Z';
const below = '1999-12-31T20:59:59.999999Z';
const last = '2200-12-31T20:59:59.999999Z';
const upper = '2200-12-31T21:00:00.000000Z';
const dateKeys = ['starts_at', 'ends_at', 'registration_opens_at', 'registration_closes_at'] as const;
const courseFields = { slug: 'a'.repeat(120), title: '🎓'.repeat(180), summary: 'Isolated character and date boundary fixture',
  outcomes: [], audience: '', prerequisites: '', category_id: null };
const offeringFields = { starts_at: '2099-10-01T06:00:45.123456Z', ends_at: '2099-10-01T10:00:40.654321Z',
  registration_opens_at: lower, registration_closes_at: '2099-10-01T06:00:45.123456Z',
  delivery_mode: 'online', location: '', price_halalas: 0, capacity: 20, attendance_threshold_bps: 8000,
  completion_requirements: 'Isolated boundary fixture' };

async function save(db: PGlite, entity: string, payload: Record<string, unknown>, version = 0) {
  return (await db.query<{ value: Row }>('select public.training_save($1,$2,$3) as value',
    [entity, JSON.stringify(payload), version])).rows[0].value;
}

async function snapshot(db: PGlite) {
  return (await db.query<{ value: unknown }>(`select jsonb_build_object(
    'courses',(select jsonb_agg((to_jsonb(c) - 'cover_path' - 'faq') order by id) from public.courses c),
    'offerings',(select jsonb_agg(to_jsonb(o) order by id) from public.offerings o),
    'sessions',(select jsonb_agg(to_jsonb(s) order by id) from private.training_sessions s),
    'terms',(select jsonb_agg(to_jsonb(t) order by id) from private.offering_terms_versions t)
  ) as value`)).rows[0].value;
}

test('input-bound migration preserves existing records, URLs, terms and all timestamp microseconds', async () => {
  let before: unknown;
  const db = await createDatabase({ beforeMigration: async (database, filename) => {
    if (!filename.endsWith('_training_input_bounds.sql')) return;
    await database.query(`insert into public.courses(id,slug,title,summary)
      values($1,$2,$3,$4)`, [userId(90), courseFields.slug, courseFields.title, courseFields.summary]);
    await database.query(`insert into public.offerings(id,course_id,starts_at,ends_at,registration_opens_at,
      registration_closes_at,delivery_mode,price_halalas,capacity)
      values($1,$2,$3,$4,$5,$6,'online',0,20)`,
    [userId(91), userId(90), offeringFields.starts_at, last, lower, offeringFields.registration_closes_at]);
    // Cancelled imported sessions may sit outside their parent's active schedule,
    // but must still retain supported instants and precise dates.
    await database.query(`insert into private.training_sessions(id,offering_id,title,starts_at,ends_at,active)
      values($1,$2,'Preserved session',$3,$4,false)`, [userId(92), userId(91), lower, last]);
    before = await snapshot(database);
  } });
  try {
    assert.ok(before, 'the fixture must exist before the new CHECK constraints are applied');
    assert.deepEqual(await snapshot(db), before);
    const checked = (await db.query<{ convalidated: boolean }>(`select convalidated from pg_constraint
      where conname in ('courses_slug_length','offerings_supported_dates','training_sessions_supported_dates')`)).rows;
    assert.equal(checked.length, 3);
    assert.ok(checked.every((item) => item.convalidated));
    const exact = (await db.query<{ first: string; last: string }>(`select
      to_char(starts_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US') as first,
      to_char(ends_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US') as last
      from private.training_sessions where id=$1`, [userId(92)])).rows[0];
    assert.deepEqual(exact, { first: '1999-12-31T21:00:00.000000', last: '2200-12-31T20:59:59.999999' });
  } finally { await db.close(); }
});

test('direct authorized RPC enforces the same supported links, specialties and six date fields', async (t) => {
  const db = await createDatabase();
  try {
    await db.exec("set timezone='UTC';");
    await createUser(db, 1, { mfa: true });
    await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), 'Isolated boundary administrator']);
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.admin_set_role($1,$2,true,$3)', [userId(1), 'training_admin', 'Isolated boundary training access']);
    const course = await save(db, 'course', courseFields);

    await t.test('a 120-character slug and 180 Unicode SQL characters are retained; an oversized URL is rejected atomically', async () => {
      assert.equal(course.slug, courseFields.slug);
      assert.equal(course.title, courseFields.title);
      await assert.rejects(save(db, 'course', { ...courseFields, id: course.id, slug: `${courseFields.slug}a` }, course.version),
        { code: '23514', constraint: 'courses_slug_length' });
      const workspace = (await db.query<{ value: { courses: Row[] } }>('select public.training_workspace() as value')).rows[0].value;
      assert.equal(workspace.courses[0]?.slug, courseFields.slug);
      assert.equal(workspace.courses[0]?.version, course.version);
    });

    await t.test('a 300-character specialty saves through RPC while 301 is rejected without changing the profile', async () => {
      const profile = await makeTrainer(db, 11, { display_name: 'Fixture trainer' });
      const fields = { display_name: 'Fixture trainer', specialty: 'ت'.repeat(300), bio: '', active: true, user_id: profile.user_id };
      const trainer = await save(db, 'trainer', { ...fields, id: profile.id }, profile.version);
      assert.equal(trainer.specialty, fields.specialty);
      await assert.rejects(save(db, 'trainer', { ...fields, id: trainer.id, specialty: `${fields.specialty}ت` }, trainer.version), { code: '23514' });
      const workspace = (await db.query<{ value: { trainers: Row[] } }>('select public.training_workspace() as value')).rows[0].value;
      assert.equal(workspace.trainers[0]?.specialty, fields.specialty);
      assert.equal(workspace.trainers[0]?.version, trainer.version);
    });

    const fields = { ...offeringFields, course_id: course.id };
    let offering = await save(db, 'offering', fields);
    const sessionFields = { offering_id: offering.id, title: 'Boundary session', starts_at: lower, ends_at: last, active: false };
    const session = await save(db, 'session', sessionFields);
    // Session changes intentionally advance the parent offering version.
    const current = (await db.query<{ value: { offerings: Row[] } }>('select public.training_workspace() as value')).rows[0].value;
    offering = current.offerings.find((row) => row.id === offering.id)!;

    await t.test('offering date limits reject otherwise coherent out-of-range windows at the exact Makkah boundaries', async () => {
      await assert.rejects(save(db, 'offering', { ...fields, registration_opens_at: below }),
        { code: '23514', constraint: 'offerings_supported_dates' });
      await assert.rejects(save(db, 'offering', { ...fields, ends_at: upper }),
        { code: '23514', constraint: 'offerings_supported_dates' });
      const accepted = await save(db, 'offering', { ...fields, ends_at: last });
      assert.match(String(accepted.ends_at), /^2200-12-31T20:59:59\.999999/);
      assert.match(String(accepted.registration_opens_at), /^1999-12-31T21:00:00/);
    });

    for (const key of dateKeys) {
      await t.test(`offering ${key} cannot be moved outside the supported range through direct RPC`, async () => {
        for (const invalid of [below, upper]) {
          // The existing ordering/window constraints also remain authoritative.
          await assert.rejects(save(db, 'offering', { ...fields, id: offering.id, [key]: invalid }, offering.version), { code: '23514' });
        }
      });
    }
    for (const key of ['starts_at', 'ends_at'] as const) {
      await t.test(`session ${key} cannot be moved outside the supported range through direct RPC`, async () => {
        for (const invalid of [below, upper]) {
          await assert.rejects(save(db, 'session', { ...sessionFields, id: session.id, [key]: invalid }, session.version), { code: '23514' });
        }
      });
    }
    await t.test('cancelled-session dates remain bounded even without active schedule containment checks', async () => {
      await assert.rejects(save(db, 'session', { ...sessionFields, starts_at: below }),
        { code: '23514', constraint: 'training_sessions_supported_dates' });
      await assert.rejects(save(db, 'session', { ...sessionFields, ends_at: upper }),
        { code: '23514', constraint: 'training_sessions_supported_dates' });
    });

    await db.exec('reset role;');
    const unchanged = (await db.query<{ value: { offering: Row; session: Row } }>(`select jsonb_build_object(
      'offering',(select to_jsonb(o) from public.offerings o where id=$1),
      'session',(select to_jsonb(s) from private.training_sessions s where id=$2)) as value`, [offering.id, session.id])).rows[0].value;
    for (const key of dateKeys) assert.equal(unchanged.offering[key], offering[key], `rejected ${key} edits must preserve all microseconds`);
    assert.equal(unchanged.offering.version, offering.version);
    assert.equal(unchanged.session.starts_at, session.starts_at);
    assert.equal(unchanged.session.ends_at, session.ends_at);
    assert.equal(unchanged.session.version, session.version);
  } finally { await db.close(); }
});

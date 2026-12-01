import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase, createUser, userId } from './helpers/database';

const PURGE = '20261128140000_purge_demo_course_one.sql';
const COURSE = '6a43ddd5-f876-4ee7-a482-a7182f5b751f', OFFERING = '634aa46e-a0eb-4d43-b5af-af0e86f6a103';
const CATEGORY = '3362c4ad-12fd-4e22-acce-ef70963a8949', SESSION = 'f990e306-a1d8-496a-bdc8-9cf546cc08b8';
const KEEP_COURSE = '11111111-1111-4111-8111-111111111111', KEEP_OFFERING = '22222222-2222-4222-8222-222222222222';

const seed = (options: { extraDemoOffering?: boolean } = {}) => async (db: any, filename: string) => {
  if (filename !== PURGE) return;
  await createUser(db, 50);
  await db.exec(`
    insert into private.training_categories(id,name,slug,description,active) values('${CATEGORY}','تصنيف 1','c1','',true);
    insert into public.courses(id,slug,title,summary,outcomes,audience,prerequisites,status,category_id)
      values('${COURSE}','co1','دورة 1','وصف تجريبي',array['1- التعلم'],'الطلاب','','published','${CATEGORY}'),
            ('${KEEP_COURSE}','keep','دورة حقيقية','تبقى بعد الحذف',array['x'],'','','published','${CATEGORY}');
    insert into public.offerings(id,course_id,status,starts_at,ends_at,registration_opens_at,registration_closes_at,delivery_mode,location,price_halalas,capacity,attendance_threshold_bps,completion_requirements)
      values('${OFFERING}','${COURSE}','published','2026-09-08T16:26:00Z','2026-09-12T16:26:00Z','2026-09-05T16:26:00Z','2026-09-08T16:26:00Z','online','مكة المكرمة',10000,2,5000,'1- متطلب 1'),
            ('${KEEP_OFFERING}','${KEEP_COURSE}','published','2099-01-10T09:00:00Z','2099-01-10T13:00:00Z','2020-01-01T00:00:00Z','2099-01-09T23:00:00Z','online','',0,10,7500,'');
    insert into private.training_sessions(id,offering_id,title,starts_at,ends_at,active) values('${SESSION}','${OFFERING}','الجلسة 1','2026-09-08T16:35:00Z','2026-09-10T19:35:00Z',true);
    insert into private.offering_terms_versions(offering_id,terms) select '${OFFERING}','{"course_title":"دورة 1"}'::jsonb from generate_series(1,4);
    insert into private.offering_terms_versions(offering_id,terms) values('${KEEP_OFFERING}','{"course_title":"دورة حقيقية"}');
    update public.offerings o set terms_version_id=(select id from private.offering_terms_versions t where t.offering_id=o.id order by id limit 1) where o.id in ('${OFFERING}','${KEEP_OFFERING}');
    insert into private.training_trainers(display_name,user_id) values('مدرب تجريبي','${userId(50)}');
    insert into private.training_assignments(offering_id,trainer_id) select '${OFFERING}',id from private.training_trainers limit 1;
    ${options.extraDemoOffering ? `insert into public.offerings(course_id,status,starts_at,ends_at,registration_opens_at,registration_closes_at,delivery_mode,location,price_halalas,capacity,attendance_threshold_bps,completion_requirements)
      values('${COURSE}','draft','2099-02-10T09:00:00Z','2099-02-10T13:00:00Z','2020-01-01T00:00:00Z','2099-02-09T23:00:00Z','online','',0,10,7500,'');` : ''}
  `);
};
const count = async (db: any, sql: string) => Number((await db.query(sql)).rows[0].n);

test('the purge removes exactly the demo course data and nothing else', async () => {
  const db = await createDatabase({ beforeMigration: seed() });
  try {
    assert.equal(await count(db, `select count(*) n from public.courses where id='${COURSE}'`), 0);
    assert.equal(await count(db, `select count(*) n from public.offerings where id='${OFFERING}'`), 0);
    assert.equal(await count(db, `select count(*) n from private.training_sessions where id='${SESSION}'`), 0);
    assert.equal(await count(db, `select count(*) n from private.training_assignments where offering_id='${OFFERING}'`), 0);
    assert.equal(await count(db, `select count(*) n from private.offering_terms_versions where offering_id='${OFFERING}'`), 0);
    // The category is still used by the surviving course, so it stays.
    assert.equal(await count(db, `select count(*) n from private.training_categories where id='${CATEGORY}'`), 1);
    assert.equal(await count(db, `select count(*) n from public.courses where id='${KEEP_COURSE}'`), 1);
    assert.equal(await count(db, `select count(*) n from public.offerings where id='${KEEP_OFFERING}'`), 1);
    assert.equal(await count(db, `select count(*) n from private.offering_terms_versions where offering_id='${KEEP_OFFERING}'`), 1);
    assert.equal(await count(db, `select count(*) n from private.terms_purge_allowlist`), 4);
    assert.equal(await count(db, `select count(*) n from private.training_trainers`), 1, 'trainer records are not part of the purge');
  } finally { await db.close(); }
});

test('the append-only barrier on terms versions stays in force after the purge', async () => {
  const db = await createDatabase({ beforeMigration: seed() });
  try {
    await assert.rejects(db.exec(`delete from private.offering_terms_versions where offering_id='${KEEP_OFFERING}'`), /append-only/);
    await assert.rejects(db.exec(`update private.offering_terms_versions set terms='{}'::jsonb`), /append-only/);
    await assert.rejects(db.exec(`truncate private.offering_terms_versions cascade`), /append-only/);
    // An id outside the allowlist cannot be deleted even by the owner role.
    await assert.rejects(db.exec(`delete from private.offering_terms_versions`), /append-only/);
    assert.equal(await count(db, `select count(*) n from private.offering_terms_versions`), 1);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await assert.rejects(db.exec(`set role ${role}; insert into private.terms_purge_allowlist(terms_version_id,reason) values(gen_random_uuid(),'attempted bypass');`), /permission denied|42501/);
      await db.exec('reset role');
    }
  } finally { await db.close(); }
});

test('the purge aborts when other offerings or learner records hang off the demo course', async () => {
  await assert.rejects(createDatabase({ beforeMigration: seed({ extraDemoOffering: true }) }), /purge aborted/);
});

test('on a database without the demo rows the migration changes no data', async () => {
  const db = await createDatabase();
  try {
    assert.equal(await count(db, `select count(*) n from private.terms_purge_allowlist`), 0);
    assert.equal(await count(db, `select count(*) n from public.courses`), 0);
  } finally { await db.close(); }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asAnon, asUser, createDatabase, createUser } from './helpers/database';

test('migration enforces catalog visibility, enrollment isolation and exact attendance in PostgreSQL', async () => {
  const db = await createDatabase();
  try {
    await createUser(db, 1);
    await createUser(db, 2);
    await db.exec(`
      insert into public.courses(id,slug,title,summary,status) values
        ('10000000-0000-4000-8000-000000000001','published','دورة منشورة','وصف الدورة المنشورة للاختبار','published'),
        ('10000000-0000-4000-8000-000000000002','draft','دورة مسودة','وصف الدورة المسودة للاختبار','draft'),
        ('10000000-0000-4000-8000-000000000003','archived','دورة مؤرشفة','وصف الدورة المؤرشفة للاختبار','archived');
      insert into public.offerings(id,course_id,starts_at,ends_at,delivery_mode,price_halalas,capacity,status) values
        ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','2027-01-01','2027-01-02','online',15000,20,'published'),
        ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','2027-01-01','2027-01-02','online',15000,20,'published'),
        ('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000003','2027-01-01','2027-01-02','online',15000,20,'archived');
      insert into public.enrollments(learner_id,offering_id,status) values
        ('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','pending'),
        ('00000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000003','active');
    `);
    await asAnon(db);
    assert.equal((await db.query('select * from public.courses')).rows.length, 1);
    assert.equal((await db.query('select * from public.offerings')).rows.length, 1);
    await assert.rejects(db.query('select * from public.enrollments'), /permission denied/);
    await asUser(db, 1);
    assert.equal((await db.query('select * from public.profiles')).rows.length, 1);
    const enrolled = await db.query<{ learner_id: string }>('select * from public.enrollments');
    assert.equal(enrolled.rows.length, 1);
    assert.equal(enrolled.rows[0].learner_id, '00000000-0000-4000-8000-000000000001');
    assert.equal((await db.query('select * from public.courses')).rows.length, 1);
    assert.equal((await db.query('select * from public.offerings')).rows.length, 1);
    await assert.rejects(db.query("update public.enrollments set status = 'active'"), /permission denied/);
    await assert.rejects(db.query("insert into public.enrollments(learner_id,offering_id) values ('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000003')"), /permission denied/);
    await assert.rejects(db.query("update public.courses set status = 'published'"), /permission denied/);
    // Since Package 9 the name is edited only through profile_update (validated and audited); no direct column write remains.
    await assert.rejects(db.query("update public.profiles set full_name = 'المتدرب الأول'"), /permission denied/);
    await assert.rejects(db.query("update public.profiles set full_name = 'محاولة' where id = '00000000-0000-4000-8000-000000000002' returning id"), /permission denied/);
    await assert.rejects(db.query("update public.profiles set id = '00000000-0000-4000-8000-000000000003'"), /permission denied/);
    await asUser(db, 2);
    assert.equal((await db.query('select * from public.courses')).rows.length, 2);
    assert.equal((await db.query('select * from public.offerings')).rows.length, 2);
    assert.equal((await db.query('select * from public.enrollments')).rows.length, 1);
    const result = await db.query<{ below: boolean; exact: boolean; missing: boolean }>('select public.meets_attendance(17220,21600) as below, public.meets_attendance(17280,21600) as exact, public.meets_attendance(null,21600) as missing');
    assert.deepEqual(result.rows[0], { below: false, exact: true, missing: false });
    await db.exec('reset role;');
    await assert.rejects(db.query("insert into public.enrollments(learner_id,offering_id) values ('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001')"), /duplicate key/);
  } finally { await db.close(); }
});

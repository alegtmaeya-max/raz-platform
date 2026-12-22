import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase, createUser, makeTrainer, asUser, asAnon, userId } from './helpers/database';
import { parseTrainingChange } from '../src/lib/training/validation';
import { loadPublicCourse } from '../src/lib/catalog-pages';

test('M2 form contract reaches published anonymous catalog with exact Riyadh dates and halalas', async () => {
  const db = await createDatabase();
  try {
    await createUser(db, 1, { mfa: true });
    await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), 'Isolated form integration administrator']);
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.admin_set_role($1,$2,true,$3)', [userId(1), 'training_admin', 'Isolated training form integration']);
    async function submit(entity: string, fields: Record<string, string>) {
      const form = new FormData();
      Object.entries({ entity, expected_version: '0', ...fields }).forEach(([k,v]) => form.set(k,v));
      const parsed = parseTrainingChange(form, 'save');
      assert.ok(parsed.params && 'payload' in parsed.params, parsed.error ?? 'Form parsing failed');
      const p = parsed.params;
      return (await db.query<{ result: { id: string; version: number } }>('select public.training_save($1,$2,$3) as result', [p.entity, JSON.stringify(p.payload), p.expected_version])).rows[0].result;
    }
    const category = await submit('category', { name: 'التطوير المهني', slug: 'career', description: '', active: 'true' });
    const course = await submit('course', { title: 'مهارات القيادة', slug: 'leadership', summary: 'برنامج عملي لبناء مهارات القيادة والتواصل', outcomes: 'إدارة الاجتماعات\nتطوير مهارات التواصل', audience: 'قادة الفرق', prerequisites: '', category_id: category.id });
    await db.query('select public.training_transition($1,$2,$3,$4,$5)', ['course',course.id,course.version,'published','نشر دورة الاختبار المعزولة']);
    const trainer = await makeTrainer(db, 2, { display_name: 'مدرب الاختبار', specialty: 'القيادة' });
    const offering = await submit('offering', { course_id: course.id, starts_at: '2060-10-01T09:00', ends_at: '2060-10-01T13:00', registration_opens_at: '2060-09-01T09:00', registration_closes_at: '2060-09-30T23:00', delivery_mode: 'online', location: '', meeting_url: 'https://zoom.us/j/123456789', price_sar: '١٩٩٫٩٩', capacity: '٢٠', attendance_percent: '٨٠', completion_requirements: 'حضور ثمانين بالمئة من ساعات التدريب' });
    await submit('session', { offering_id: offering.id, title: 'جلسة القيادة', starts_at: '2060-10-01T09:00', ends_at: '2060-10-01T13:00', active: 'true' });
    const workspace = (await db.query<{ result: { offerings: Array<{ id: string; version: number }> } }>('select public.training_workspace() as result')).rows[0].result;
    const current = workspace.offerings.find(o => o.id === offering.id)!;
    const assigned = (await db.query<{ result: { version: number } }>('select public.training_assign_trainer($1,$2,true,$3,$4) as result', [offering.id,trainer.id,current.version,'إسناد مدرب لاختبار التكامل'])).rows[0].result;
    await db.query('select public.training_transition($1,$2,$3,$4,$5)', ['offering',offering.id,assigned.version,'published','نشر دفعة الاختبار المعزولة']);
    await asAnon(db);
    // Package 13: through the bounded public RPC the course page reads (the legacy training_catalog() is gone).
    const reader = async (_name: string, args: Record<string, unknown>) => ({ data: (await db.query<{ result: unknown }>(
      'select public.training_public_course($1,null,null,$2) as result', [args.course_slug, args.selected_offering_id])).rows[0].result, error: null });
    const result = await loadPublicCourse(reader, 'leadership', { offeringCursor: null, offeringId: offering.id, sessionCursor: null, trainerCursor: null });
    assert.equal(result.state, 'ready');
    assert.equal(result.course?.category?.name, 'التطوير المهني');
    assert.equal(result.offerings.length, 1);
    assert.equal(result.offerings[0].price_halalas, 19999);
    assert.equal(Date.parse(result.offerings[0].starts_at), Date.parse('2060-10-01T06:00:00Z'));
    assert.equal(result.sessions[0]?.title, 'جلسة القيادة');
    assert.equal(result.trainers[0]?.display_name, 'مدرب الاختبار');
  } finally { await db.close(); }
});

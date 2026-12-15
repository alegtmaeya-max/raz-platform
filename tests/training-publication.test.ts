import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { coursePublicationChecks, offeringPublicationChecks, publicationSummary } from '../src/lib/training/publication';
import type { TrainingWorkspace } from '../src/lib/training/types';

const now = new Date('2026-09-08T09:00:00Z');
function fixture(): TrainingWorkspace {
  return {
    courses: [{ id: 'course', version: 2, slug: 'training', title: 'مهارات التدريب', summary: 'برنامج مهارات التدريب والتواصل', outcomes: ['تطبيق مهارات التدريب'], audience: 'المدربون', prerequisites: '', category_id: 'category', status: 'draft' }],
    offerings: [{ id: 'offering', version: 4, course_id: 'course', starts_at: '2026-09-10T09:00:00Z', ends_at: '2026-09-10T15:00:00Z', registration_opens_at: '2026-09-01T09:00:00Z', registration_closes_at: '2026-09-10T08:00:00Z', delivery_mode: 'online', location: '', price_halalas: 10000, capacity: 20, attendance_threshold_bps: 8000, completion_requirements: 'حضور الجلسات وتنفيذ التكليف', currency: 'SAR', status: 'draft', occupied_seats: 0, terms_version_id: 'terms' }],
    categories: [{ id: 'category', version: 1, name: 'التطوير المهني', slug: 'professional', description: '', active: true }],
    trainers: [{ id: 'trainer', version: 1, display_name: 'مدرب أول', bio: '', specialty: '', user_id: '00000000-0000-4000-8000-000000000003', active: true }],
    sessions: [{ id: 'session', version: 1, offering_id: 'offering', title: 'جلسة أولى', starts_at: '2026-09-10T09:00:00Z', ends_at: '2026-09-10T11:00:00Z', active: true }],
    assignments: [{ offering_id: 'offering', trainer_id: 'trainer', active: true }],
    trainer_accounts: [{ user_id: '00000000-0000-4000-8000-000000000003', full_name: 'مدرب أول', email: 'first@example.test' }],
  };
}
function checks(data: TrainingWorkspace) { return offeringPublicationChecks(data.offerings[0], data.courses[0], data, now); }

test('complete draft course and draft offering are ready for the atomic publish action without changing data', () => {
  const data = fixture();
  const before = structuredClone(data);
  const result = publicationSummary(checks(data));
  assert.equal(result.total, 5);
  assert.equal(result.ready, true);
  assert.equal(result.next, null);
  assert.match(checks(data)[0].detail, /ستُنشر مع الدفعة/);
  assert.deepEqual(data, before);
});

test('missing requirements each have a concrete next action and no blank course outcome passes readiness', () => {
  const data = fixture();
  data.categories[0].active = false;
  data.courses[0].audience = ' ';
  data.courses[0].outcomes.push(' ');
  data.sessions = [];
  data.assignments = [];
  data.offerings[0].completion_requirements = ''; // optional: an empty text never blocks publishing
  data.offerings[0].delivery_mode = 'in_person';
  const courseChecks = coursePublicationChecks(data.courses[0], data.categories);
  assert.deepEqual(publicationSummary(courseChecks).missing.map((item) => item.id), ['category', 'outcomes', 'audience']);
  const result = publicationSummary(checks(data));
  assert.equal(result.ready, false);
  assert.deepEqual(result.missing.map((item) => item.id), ['course', 'trainer', 'schedule', 'delivery']);
  for (const item of result.missing) {
    assert.ok(item.detail.trim());
    assert.ok(item.actionLabel.trim());
    assert.match(item.href, /^\/admin\/training\//);
  }
});

test('readiness links name the specific requirement for assistive navigation', () => {
  const displaySource = readFileSync(new URL('../src/components/training/display.tsx', import.meta.url), 'utf8');
  assert.match(displaySource, /aria-label=\{`استكمال \$\{check\.text\}`\}/);
  assert.match(displaySource, />استكمال<\/Link>/);
});

test('published and archived offerings do not present current publication readiness as unfinished work', () => {
  const source = readFileSync(new URL('../src/app/admin/training/offerings/[id]/page.tsx', import.meta.url), 'utf8');
  assert.match(source, /\{canPublish\s+\? <ReadinessList/);
  assert.match(source, /متطلبات النشر محفوظة عند النشر/);
  assert.match(source, /الدفعة محفوظة للقراءة/);
});

test('repeated training actions include the course or offering in their accessible names', () => {
  const overviewSource = readFileSync(new URL('../src/app/admin/training/page.tsx', import.meta.url), 'utf8');
  const courseSource = readFileSync(new URL('../src/app/admin/training/courses/[id]/page.tsx', import.meta.url), 'utf8');
  assert.match(overviewSource, /aria-label=\{\`متابعة تجهيز الدورة: \${course\.title}\`\}/);
  assert.match(overviewSource, /aria-label=\{\`إدارة دفعة \${courseTitle} بتاريخ \${startsAt}\`\}/);
  assert.match(overviewSource, /aria-label=\{\`فتح جدول دفعة \${courseTitle} بتاريخ \${startsAt}\`\}/);
  assert.match(courseSource, /aria-label=\{\`إدارة الدفعة بتاريخ \${makkahDate\(offering\.starts_at\)}\`\}/);
  assert.match(courseSource, /aria-label=\{\`\${offering\.status === 'closed' \? 'إعادة فتح التسجيل' : 'نشر الدفعة'} بتاريخ \${makkahDate\(offering\.starts_at\)}\`\}/);
});

test('protected course and offering routes expose distinct dynamic titles without duplicate workspace reads', () => {
  const courseSource = readFileSync(new URL('../src/app/admin/training/courses/[id]/page.tsx', import.meta.url), 'utf8');
  const offeringSource = readFileSync(new URL('../src/app/admin/training/offerings/[id]/page.tsx', import.meta.url), 'utf8');
  assert.match(courseSource, /export async function generateMetadata/);
  assert.match(courseSource, /title: course \? `إدارة \${course\.title}` : 'إدارة الدورة'/);
  assert.match(courseSource, /const readTrainingCourseRoute = cache/);
  assert.equal(courseSource.match(/await readTrainingCourseRoute\(/g)?.length, 2);
  assert.match(offeringSource, /export async function generateMetadata/);
  assert.match(offeringSource, /title: course \? `دفعة \${course\.title}` : 'إدارة الدفعة'/);
  assert.match(offeringSource, /const readTrainingOfferingRoute = cache/);
  assert.equal(offeringSource.match(/await readTrainingOfferingRoute\(/g)?.length, 2);
});

test('archived parent never appears publishable even when all content is complete', () => {
  const data = fixture();
  data.courses[0].status = 'archived';
  const item = checks(data).find((check) => check.id === 'course')!;
  assert.equal(item.ready, false);
  assert.match(item.detail, /مؤرشفة/);
  assert.equal(item.href, '/admin/training/courses/course?tab=publish');
});

test('registration deadline at the current instant is expired and explains past training dates in Makkah time', () => {
  const data = fixture();
  data.offerings[0].registration_closes_at = now.toISOString();
  let item = checks(data).find((check) => check.id === 'registration')!;
  assert.equal(item.ready, false);
  assert.match(item.detail, /انتهى موعد التسجيل/);
  assert.match(item.detail, /٢٠٢٦/);
  assert.match(item.detail, /١٢:٠٠/);
  assert.match(item.detail, /بتوقيت مكة/);
  assert.doesNotMatch(item.detail, /بداية التدريب مضى/);
  assert.equal(item.href, '/admin/training/offerings/offering?tab=overview&focus=registration_closes_at');
  data.offerings[0].starts_at = '2026-09-07T09:00:00Z';
  data.offerings[0].registration_closes_at = '2026-09-07T09:00:00Z';
  item = checks(data).find((check) => check.id === 'registration')!;
  assert.equal(item.ready, false);
  assert.match(item.detail, /بداية التدريب مضى أيضًا/);
  assert.match(item.detail, /راجع الجلسات أولًا/);
  assert.match(item.detail, /مدّد نهاية الدفعة قبل نقل الجلسات/);
  assert.equal(item.href, '/admin/training/offerings/offering?tab=sessions');
  data.sessions = [];
  item = checks(data).find((check) => check.id === 'registration')!;
  assert.equal(item.href, '/admin/training/offerings/offering?tab=overview&focus=starts_at');
  assert.match(item.detail, /ثم أضف الجلسات داخل الفترة الجديدة/);
});

test('a future registration deadline still requires a consistent window; a future opening is allowed', () => {
  const data = fixture();
  data.offerings[0].registration_opens_at = '2026-09-09T09:00:00Z';
  assert.equal(checks(data).find((check) => check.id === 'registration')?.ready, true);
  data.offerings[0].registration_closes_at = '2026-09-10T12:00:00Z';
  assert.equal(checks(data).find((check) => check.id === 'registration')?.ready, false);
  data.offerings[0].registration_closes_at = 'invalid';
  assert.equal(checks(data).find((check) => check.id === 'registration')?.ready, false);
});

test('any invalid linked account blocks publication even if another assigned trainer is active', () => {
  const data = fixture();
  data.trainers.push({ ...data.trainers[0], id: 'inactive-trainer', display_name: 'مدرب ثان', active: false, user_id: 'revoked-account' });
  data.assignments.push({ offering_id: 'offering', trainer_id: 'inactive-trainer', active: true });
  let item = checks(data).find((check) => check.id === 'trainer')!;
  assert.equal(item.ready, false);
  assert.match(item.detail, /مدرب ثان/);
  assert.match(item.href, /\/trainers\?q=/);
  data.trainer_accounts.push({ user_id: 'revoked-account', full_name: 'مدرب ثان', email: 'fixture@example.test' });
  assert.equal(checks(data).find((check) => check.id === 'trainer')?.ready, true);
  data.assignments[1].active = false;
  data.trainer_accounts = data.trainer_accounts.filter((account) => account.user_id !== 'revoked-account');
  assert.equal(checks(data).find((check) => check.id === 'trainer')?.ready, true);
});

test('sessions outside the offering and overlapping sessions are incomplete; adjoining or cancelled sessions are permitted', () => {
  const data = fixture();
  data.sessions[0].starts_at = '2026-09-10T08:59:00Z';
  assert.match(checks(data).find((check) => check.id === 'schedule')!.detail, /خارج فترة الدفعة/);
  data.sessions[0].starts_at = '2026-09-10T09:00:00Z';
  data.sessions.push({ ...data.sessions[0], id: 'session-two', title: 'جلسة ثانية', starts_at: '2026-09-10T10:00:00Z', ends_at: '2026-09-10T12:00:00Z' });
  assert.match(checks(data).find((check) => check.id === 'schedule')!.detail, /يتداخل/);
  data.sessions[1].starts_at = '2026-09-10T11:00:00Z';
  assert.equal(checks(data).find((check) => check.id === 'schedule')?.ready, true);
  data.sessions[1].starts_at = '2026-09-10T10:00:00Z';
  data.sessions[1].active = false;
  assert.equal(checks(data).find((check) => check.id === 'schedule')?.ready, true);
});

test('shared trainer conflict with a published or closed offering blocks readiness, while a draft does not', () => {
  const data = fixture();
  data.offerings.push({ ...data.offerings[0], id: 'other-offering', status: 'published' });
  data.sessions.push({ ...data.sessions[0], id: 'other-session', offering_id: 'other-offering' });
  data.assignments.push({ offering_id: 'other-offering', trainer_id: 'trainer', active: true });
  for (const status of ['published', 'closed'] as const) {
    data.offerings[1].status = status;
    const item = checks(data).find((check) => check.id === 'schedule')!;
    assert.equal(item.ready, false);
    assert.match(item.detail, /مدرب أول/);
    assert.equal(item.actionLabel, 'حل تعارض المدرب');
  }
  data.offerings[1].status = 'draft';
  assert.equal(checks(data).find((check) => check.id === 'schedule')?.ready, true);
  data.offerings[1].status = 'published';
  data.assignments[1].active = false;
  assert.equal(checks(data).find((check) => check.id === 'schedule')?.ready, true);
});

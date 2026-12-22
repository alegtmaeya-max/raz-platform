// Uses the guarded runner's actual Auth sessions, TLS trust and local traffic
// confinement. Creates only synthetic fixtures in its disposable Supabase stack.
import assert from 'node:assert/strict';
import { setWhen } from './browser-fields.mjs';

export async function checkProductBrowser({ appOrigin, pageFor, rpc, caseOf, eventually, course, trainer }) {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.RAZ_PRODUCT_MODULES_ENABLED, 'true');
  assert.equal(appOrigin, 'http://127.0.0.1:3000');
  const reason = 'Disposable learning browser fixture';
  const save = (entity, payload) => rpc('training_save', { entity, payload, expected_version: 0, reason });
  let offering;
  await caseOf('product-authorized-registration-fixture', async () => {
    offering = await save('offering', { course_id: course.id,
      starts_at: '2099-05-10T09:00:00Z', ends_at: '2099-05-10T13:00:00Z',
      registration_opens_at: '2020-01-01T00:00:00Z', registration_closes_at: '2099-05-09T23:00:00Z',
      delivery_mode: 'online', location: '', price_halalas: 0, capacity: 10,
      attendance_threshold_bps: 8000, completion_requirements: 'متطلبات اختبار اصطناعية فقط' });
    await save('session', { offering_id: offering.id, title: 'جلسة التعلم التجريبية',
      starts_at: '2099-05-10T09:00:00Z', ends_at: '2099-05-10T11:00:00Z', active: true });
    const workspace = await rpc('training_offering_workspace', { target_offering_id: offering.id });
    offering = workspace.offerings.find(row => row.id === offering.id);
    offering = await rpc('training_assign_trainer', { offering_id: offering.id, trainer_id: trainer.id,
      expected_version: offering.version, enabled: true, reason });
    offering = await rpc('training_transition', { entity: 'offering', entity_id: offering.id,
      expected_version: offering.version, new_status: 'published', reason });
    await rpc('registration_configure', { title: 'سياسة اختبار اصطناعية',
      body: 'هذه سياسة اختبار محلي معزول وليست سياسة تشغيل معتمدة.', enabled: true, expected_version: 1, reason });
    // Enrollment needs published privacy and terms (the learner accepts their exact versions).
    for (const [kind, title] of [['privacy', 'سياسة خصوصية اختبارية'], ['terms', 'شروط اختبارية']]) {
      const draft = await rpc('legal_save_draft', { kind, new_title: title,
        new_body: 'نص اختبار محلي معزول وليس نصًا معتمدًا لأي جهة.', expected_revision: 0, reason });
      await rpc('legal_publish', { kind, expected_revision: draft.draft.revision, reason });
    }
  });
  const learner = await pageFor('lifecycle', 360);
  const staff = await pageFor('training');
  const reviewer = await pageFor('trainer');
  // Package 10a: a trainer of a published offering cannot enrol in it; the page says so and offers no enrolment button.
  await caseOf('product-trainer-cannot-enroll-in-own-offering', async () => {
    await reviewer.goto(`${appOrigin}/enroll/${offering.id}`);
    await reviewer.getByText('أنت مدرب هذه الدفعة ولا يمكنك التسجيل فيها كمتدرب.', { exact: false }).first().waitFor();
    assert.equal(await reviewer.getByRole('button', { name: 'تأكيد التسجيل المجاني', exact: true }).count(), 0);
  });
  const learn = `/my-courses/${offering.id}?tab=activities`;
  const operations = `/admin/operations/${offering.id}`;
  const answer = 'إجابة تجريبية محفوظة ثم مقدمة للمراجعة.';
  let assignment;
  await caseOf('product-free-enrollment-through-browser', async () => {
    await learner.goto(`${appOrigin}/enroll/${offering.id}`);
    await learner.getByLabel('اسم المتدرب').fill('متدرب اختبار التعلم');
    await learner.getByRole('checkbox').check();
    await learner.getByRole('button', { name: 'تأكيد التسجيل المجاني', exact: true }).click();
    await eventually(async () => (await learner.locator('body').innerText()).includes('يوجد تسجيل سابق لهذه الدفعة.')
      || new URL(learner.url()).pathname !== `/enroll/${offering.id}`);
    await learner.goto(appOrigin + learn);
    await learner.getByRole('heading', { name: 'الواجبات', exact: true }).waitFor();
  });
  await caseOf('product-publish-text-assignment-through-browser', async () => {
    await staff.goto(appOrigin + operations);
    await staff.getByText('إضافة واجب نصي', { exact: true }).click();
    const form = staff.locator('#assignments form');
    await form.getByLabel('عنوان الواجب').fill('واجب تطبيقي تجريبي');
    await form.getByLabel('التعليمات ومعايير التصحيح').fill('اكتب إجابة تجريبية واضحة، ثم عدلها وفق تعليق المدرب.');
    await setWhen(form, 'بداية الإتاحة', '2020-01-01', '03:00');
    await setWhen(form, 'آخر موعد للتسليم', '2099-05-11', '03:00');
    await form.getByLabel('الدرجة الكاملة', { exact: true }).fill('100');
    await form.getByLabel('درجة الاجتياز', { exact: true }).fill('70');
    await form.getByLabel('عدد نسخ التسليم المسموح').selectOption('2');
    await form.getByRole('checkbox').check();
    await form.getByRole('button', { name: 'نشر الواجب', exact: true }).click();
    await staff.getByRole('heading', { name: 'واجب تطبيقي تجريبي', exact: true }).waitFor();
    const workspace = await rpc('activity_workspace', { target_offering: offering.id, learner_only: false });
    assignment = workspace.assignments[0].id;
  });
  const learnerAssignment = () => `${appOrigin}/my-courses/${offering.id}/assignments/${assignment}`;
  const trainerAssignment = () => `${appOrigin}/trainer/learning/${offering.id}/assignments/${assignment}`;
  await caseOf('product-mobile-draft-resume-and-immutable-submit', async () => {
    await learner.goto(learnerAssignment());
    await learner.getByLabel('نص الإجابة').fill(answer);
    await learner.getByRole('button', { name: 'حفظ المسودة', exact: true }).click();
    await learner.getByText(/^آخر حفظ للمسودة:/).waitFor();
    console.log('INFO product-draft-saved-before-reload');
    await learner.reload();
    assert.equal(await learner.getByLabel('نص الإجابة').inputValue(), answer);
    console.log('INFO product-draft-restored-after-reload');
    assert.equal(await learner.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await learner.getByRole('button', { name: 'تسليم الواجب', exact: true }).click();
    await learner.getByRole('heading', { name: 'التسليم 1', exact: true }).waitFor();
    assert.equal(await learner.getByLabel('نص الإجابة').count(), 0);
    const queue = await rpc('assignment_queue', { target_assignment: assignment });
    assert.equal(queue.length, 1);
  });
  await caseOf('product-trainer-review-and-learner-resubmit', async () => {
    await reviewer.goto(trainerAssignment());
    await reviewer.getByRole('link', { name: 'عرض تسليم متدرب اختبار التعلم', exact: true }).click();
    await reviewer.getByLabel('قرار المراجعة').selectOption('revise');
    await reviewer.getByLabel('تعليق يظهر للمتدرب').fill('أضف مثالًا واضحًا إلى إجابتك.');
    await reviewer.getByRole('button', { name: 'حفظ المراجعة', exact: true }).click();
    await reviewer.getByText('مطلوب تعديل وإعادة تقديم', { exact: true }).waitFor();
    await learner.goto(learnerAssignment());
    await learner.getByRole('heading', { name: 'إعادة تقديم الواجب', exact: true }).waitFor();
    await learner.getByLabel('نص الإجابة').fill(answer + ' أضفت المثال المطلوب.');
    await learner.getByRole('button', { name: 'تسليم الواجب', exact: true }).click();
    await learner.getByRole('heading', { name: 'التسليم 2', exact: true }).waitFor();
    const queue = await rpc('assignment_queue', { target_assignment: assignment });
    assert.equal(queue.length, 1);
    assert.equal(queue[0].attempt_number, 2);
  });
  await caseOf('product-final-grade-and-preserved-earlier-submission', async () => {
    await reviewer.goto(trainerAssignment());
    await reviewer.getByRole('link', { name: 'عرض تسليم متدرب اختبار التعلم', exact: true }).click();
    await reviewer.getByLabel('الدرجة عند اختيار التقييم').fill('80');
    await reviewer.getByLabel('تعليق يظهر للمتدرب').fill('إجابة مكتملة بعد التعديل.');
    await reviewer.getByRole('button', { name: 'حفظ المراجعة', exact: true }).click();
    await reviewer.getByText('80 من 100 — اجتاز الواجب', { exact: true }).waitFor();
    await reviewer.getByRole('navigation', { name: 'نسخ تسليم المتدرب' }).getByRole('link', { name: /^النسخة 1/ }).click();
    await reviewer.getByText('توجد نسخة تسليم أحدث؛ هذه النسخة محفوظة للقراءة فقط.', { exact: true }).waitFor();
    assert.equal(await reviewer.getByRole('button', { name: 'حفظ المراجعة', exact: true }).count(), 0);
    await learner.goto(learnerAssignment());
    await learner.getByText('80 من 100 — اجتاز الواجب', { exact: true }).waitFor();
    assert.equal(await learner.getByRole('button', { name: 'تسليم الواجب', exact: true }).count(), 0);
  });
  await caseOf('product-optional-feedback-and-aggregate-only-results', async () => {
    await staff.goto(appOrigin + operations);
    await staff.getByText('نشر سؤال تقييم اختياري', { exact: true }).click();
    const form = staff.locator('#feedback form');
    await form.getByLabel('عنوان التقييم').fill('تقييم تجربة الواجب التجريبي');
    await form.getByLabel('سؤال التقييم').fill('ما درجة وضوح تعليمات الواجب؟');
    await setWhen(form, 'بداية الإتاحة', '2020-01-01', '03:00');
    await setWhen(form, 'نهاية الإتاحة', '2099-05-11', '03:00');
    await form.getByRole('checkbox').check();
    await form.getByRole('button', { name: 'نشر تقييم التجربة', exact: true }).click();
    await staff.getByRole('heading', { name: 'تقييم تجربة الواجب التجريبي', exact: true }).waitFor();
    await learner.goto(appOrigin + learn);
    await learner.getByLabel('تقييمك').selectOption('4');
    await learner.getByRole('button', { name: 'إرسال التقييم نهائيًا', exact: true }).click();
    await learner.getByRole('alertdialog', { name: 'إرسال التقييم نهائيًا؟' }).getByRole('button', { name: 'إرسال التقييم', exact: true }).click();
    await learner.getByText('تقييمك المحفوظ: 4 من 5.', { exact: true }).waitFor();
    await learner.reload();
    await learner.getByText('تقييمك المحفوظ: 4 من 5.', { exact: true }).waitFor();
    assert.equal(await learner.getByRole('button', { name: 'إرسال التقييم نهائيًا', exact: true }).count(), 0);
    await staff.reload();
    assert.match(await staff.locator('#feedback').innerText(), /عدد الاستجابات: 1/);
    assert.equal((await staff.locator('#feedback').innerText()).includes('متدرب اختبار التعلم'), false);
  });
  // Package 10a-2, items 3 and 4: results as tables with a logged CSV, editing after a submission (limited), deleting refused, and the learning report.
  await caseOf('product-results-table-csv-and-limited-edit-after-submission', async () => {
    await reviewer.goto(trainerAssignment());
    const results = reviewer.getByRole('region', { name: /^نتائج / });
    await results.getByRole('heading', { name: 'النتائج', exact: true }).waitFor();
    const row = results.locator('tbody tr').filter({ hasText: 'متدرب اختبار التعلم' });
    await row.waitFor();
    const rowText = (await row.innerText()).replace(/\s+/g, ' ');
    assert.match(rowText, /معتمد/);
    assert.match(rowText, /80 من 100/);
    assert.match(rowText, /ناجح/);
    // The facts grid shows the full score and the pass mark as two separate cells, never «70 / 100».
    const fact = label => reviewer.locator('.product-facts > div').filter({ has: reviewer.getByText(label, { exact: true }) });
    assert.match((await fact('الدرجة الكاملة').innerText()).replace(/\s+/g, ' '), /100/);
    assert.match((await fact('درجة الاجتياز').innerText()).replace(/\s+/g, ' '), /70/);
    assert.equal((await fact('الدرجة الكاملة').innerText()).includes('70'), false, 'the pass mark has its own cell');
    // The CSV is the same table, and a download is written to the audit log.
    const csv = await reviewer.request.get(`${appOrigin}/trainer/learning/${offering.id}/export/assignment/${assignment}`);
    assert.equal(csv.status(), 200);
    assert.match(csv.headers()['content-type'] ?? '', /text\/csv/);
    assert.match(await csv.text(), /متدرب اختبار التعلم/);
    // After a submission: title/instructions/extended dates are editable; scores are locked with the reason beside them; delete is refused.
    await reviewer.locator('summary', { hasText: 'تعديل الواجب' }).click();
    const edit = reviewer.locator('details.product-edit').filter({ hasText: 'تعديل الواجب' });
    assert.equal(await edit.getByLabel('الدرجة الكاملة', { exact: true }).isDisabled(), true);
    assert.equal(await edit.getByLabel('درجة الاجتياز', { exact: true }).isDisabled(), true);
    await edit.getByText('مقفل بعد بدء المتدربين', { exact: false }).first().waitFor();
    await edit.getByLabel('التعليمات ومعايير التصحيح').fill('اكتب إجابة تجريبية واضحة، ثم عدلها وفق تعليق المدرب. أضفنا توضيحًا للمعيار الثاني.');
    await edit.getByRole('button', { name: 'حفظ التعديل', exact: true }).click();
    await reviewer.getByText('حُفظ التعديل كنسخة جديدة', { exact: false }).waitFor();
    // Package 11ج-2: one dialog asks the database. With learner work it offers closing (no permanent delete button) and keeps their work.
    await reviewer.getByRole('button', { name: 'حذف أو إغلاق', exact: true }).click();
    const removal = reviewer.locator('dialog.ui-dialog[open]');
    await removal.getByText('عليه عمل متدربين، فلا يُحذف', { exact: false }).waitFor();
    assert.equal(await removal.getByRole('button', { name: 'حذف نهائي' }).count(), 0, 'no permanent delete once learners have worked on it');
    assert.equal(await removal.getByRole('button', { name: 'إغلاق', exact: true }).count() >= 1, true);
    await removal.getByRole('button', { name: 'إلغاء', exact: true }).click();
    // The learner sees that the instructions changed, and when.
    await learner.goto(learnerAssignment());
    await learner.getByText('عُدّلت التعليمات في', { exact: false }).waitFor();
    // The audit log names both the edit (with its reason) and the download.
    const audit = await pageFor('admin');
    try {
      await audit.goto(`${appOrigin}/admin/audit`);
      await audit.getByText('تعديل واجب', { exact: false }).first().waitFor();
      await audit.getByText('تنزيل نتائج المتدربين', { exact: false }).first().waitFor();
    } finally { await audit.close(); }
  });
  await caseOf('product-feedback-results-without-names-and-learning-report', async () => {
    const workspace = await rpc('activity_workspace', { target_offering: offering.id, learner_only: false });
    const form = workspace.feedback[0].id;
    await staff.goto(`${appOrigin}/admin/operations/${offering.id}/results/feedback/${form}`);
    await staff.getByRole('heading', { name: 'النتائج', exact: true }).waitFor();
    const page = (await staff.locator('body').innerText()).replace(/\s+/g, ' ');
    assert.match(page, /التقييم مجهول/);
    assert.equal(page.includes('متدرب اختبار التعلم'), false);
    await staff.goto(`${appOrigin}/admin/training/offerings/${offering.id}?tab=certificates`);
    const report = staff.getByRole('region', { name: 'تقرير التعلم' });
    await report.getByRole('heading', { name: 'تقرير التعلم', exact: true }).waitFor();
    await report.locator('tbody tr').filter({ hasText: 'متدرب اختبار التعلم' }).waitFor();
    // A trainer who is not assigned to the offering reads no results and downloads nothing.
    const denied = await pageFor('unassigned');
    try {
      const blocked = await denied.request.get(`${appOrigin}/trainer/learning/${offering.id}/export/assignment/${assignment}`);
      assert.ok([403, 404].includes(blocked.status()), `status ${blocked.status()}`);
      await denied.goto(`${appOrigin}/trainer/learning/${offering.id}/results/feedback/${form}`);
      await denied.getByText('الصفحة غير موجودة', { exact: true }).waitFor();
    } finally { await denied.close(); }
  });
  // Package 10b: delivery status, the start window, the trainer's roster (search, CSV, audit) and who may not read it.
  await caseOf('product-trainer-deliveries-roster-and-denied-access', async () => {
    await reviewer.goto(`${appOrigin}/trainer/offerings/${offering.id}`);
    const deliveries = reviewer.getByRole('region', { name: 'تنفيذ الجلسات' });
    await deliveries.getByRole('heading', { name: 'تنفيذ الجلسات', exact: true }).waitFor();
    const card = deliveries.locator('li').filter({ hasText: 'جلسة التعلم التجريبية' });
    await card.getByText('لم تبدأ', { exact: true }).waitFor();
    // The session is in 2099: the 15-minute window is far away, so there is no start button (and the database would refuse it anyway).
    assert.equal(await card.getByRole('button', { name: 'بدء الجلسة', exact: true }).count(), 0);
    const roster = reviewer.getByRole('region', { name: 'المتدربون المسجلون' });
    await roster.getByRole('heading', { name: 'المتدربون المسجلون', exact: true }).waitFor();
    const row = roster.locator('tbody tr').filter({ hasText: 'متدرب اختبار التعلم' });
    await row.waitFor();
    assert.match((await row.innerText()).replace(/\s+/g, ' '), /نشط|أتمّ الدورة/);
    await roster.getByText('تُستخدم لأغراض التدريب وحدها', { exact: false }).waitFor();
    // Search narrows the table; a name that matches nobody says so.
    await roster.getByLabel('بحث بالاسم أو البريد أو الجوال').fill('لا يوجد أحد بهذا الاسم');
    await roster.getByRole('button', { name: 'بحث', exact: true }).click();
    await reviewer.getByText('لا يوجد متدرب يطابق البحث.', { exact: true }).waitFor();
    await reviewer.goto(`${appOrigin}/trainer/offerings/${offering.id}?q=${encodeURIComponent('اختبار التعلم')}`);
    await reviewer.getByRole('region', { name: 'المتدربون المسجلون' }).locator('tbody tr').filter({ hasText: 'متدرب اختبار التعلم' }).waitFor();
    // The CSV lists the offering's learners and its download is audited.
    const csv = await reviewer.request.get(`${appOrigin}/trainer/offerings/${offering.id}/roster/export`);
    assert.equal(csv.status(), 200);
    assert.match(csv.headers()['content-type'] ?? '', /text\/csv/);
    assert.match(await csv.text(), /متدرب اختبار التعلم/);
    const audit = await pageFor('admin');
    try {
      await audit.goto(`${appOrigin}/admin/audit`);
      await audit.getByText('تنزيل كشف المتدربين', { exact: false }).first().waitFor();
    } finally { await audit.close(); }
    // Administration sees the same session table with the correction control; a trainer of another offering reads neither page nor file.
    await staff.goto(`${appOrigin}/admin/training/offerings/${offering.id}?tab=learners`);
    const adminDeliveries = staff.getByRole('region', { name: 'تنفيذ الجلسات' });
    await adminDeliveries.getByText('لم تبدأ', { exact: true }).waitFor();
    await adminDeliveries.locator('summary', { hasText: 'تصحيح السجل' }).waitFor();
    const denied = await pageFor('unassigned');
    try {
      const blocked = await denied.request.get(`${appOrigin}/trainer/offerings/${offering.id}/roster/export`);
      assert.ok([403, 404].includes(blocked.status()), `status ${blocked.status()}`);
      await denied.goto(`${appOrigin}/trainer/offerings/${offering.id}`);
      await denied.getByText('الصفحة غير موجودة', { exact: true }).waitFor();
      assert.equal((await denied.locator('body').innerText()).includes('متدرب اختبار التعلم'), false);
    } finally { await denied.close(); }
  });
  // Package 12a: the learner dashboard: next-session card with calendar link (no meeting link yet), progress rows per card, deadlines, certificate checklist; the .ics is for enrolled learners only.
  await caseOf('product-learner-dashboard-and-calendar', async () => {
    await learner.goto(`${appOrigin}/my-courses`);
    await learner.getByRole('heading', { level: 1, name: 'دوراتي', exact: true }).waitFor();
    await learner.getByText('جلستك القادمة', { exact: true }).waitFor();
    await learner.getByRole('link', { name: 'أضف الجلسة إلى التقويم' }).waitFor();
    await learner.getByRole('list', { name: 'تقدمك في هذه الدورة' }).first().waitFor();
    await learner.getByRole('heading', { level: 3, name: /ما تبقّى لشهادتك/ }).first().waitFor();
    assert.equal(await learner.getByRole('link', { name: /^انضم/ }).count(), 0, 'no join link while the session is days away');
    assert.equal(await learner.locator('a[href^="https://"][target="_blank"]').count(), 0, 'no meeting link on the page');
    // Package 11هـ: «دوراتي» with a real enrollment shows 0–9 only (percentages, times, the certificate checklist).
    const { digitProblems } = await import('./capture-ui-screenshots.mjs');
    assert.deepEqual(await digitProblems(learner), [], 'Arabic-Indic digits on /my-courses');
    const ics = await learner.request.get(`${appOrigin}/my-courses/${offering.id}/calendar`);
    assert.equal(ics.status(), 200);
    assert.match(ics.headers()['content-type'] ?? '', /text\/calendar/);
    const body = await ics.text();
    assert.match(body, /BEGIN:VEVENT/); assert.equal(/zoom\.us|meet\.google|teams\./i.test(body), false);
    const denied = await pageFor('unassigned');
    try { assert.ok([401, 403, 404].includes((await denied.request.get(`${appOrigin}/my-courses/${offering.id}/calendar`)).status())); } finally { await denied.close(); }
    // Package 7هـ: leaving a batch asks first. The pop-up opens, says what will happen, and «تراجع» changes nothing (the withdrawal itself is covered by the database tests, so the shared fixture enrollment stays).
    await learner.getByRole('button', { name: 'الانسحاب من الدفعة' }).first().click();
    const confirmation = learner.getByRole('alertdialog', { name: 'الانسحاب من الدفعة؟' });
    await confirmation.waitFor();
    await confirmation.getByText('يتحرر مقعدك فورًا', { exact: false }).waitFor();
    await confirmation.getByRole('button', { name: 'تراجع' }).click();
    await confirmation.waitFor({ state: 'hidden' });
    assert.ok(await learner.getByRole('button', { name: 'الانسحاب من الدفعة' }).count() >= 1, 'enrollment untouched after cancelling');
  });
  // Package 12a-2: the course page is one page with four sections; the old «مساحة التعلم» address lands on the content section.
  await caseOf('product-learner-course-page-tabs', async () => {
    await learner.goto(`${appOrigin}/my-courses/${offering.id}`);
    const tabs = learner.getByRole('navigation', { name: 'أقسام الدورة' });
    await tabs.waitFor();
    assert.deepEqual(await tabs.getByRole('link').allInnerTexts(), ['الجلسات', 'المحتوى', 'الأنشطة', 'الشهادة']);
    assert.equal(await tabs.getByRole('link', { name: 'الجلسات', exact: true }).getAttribute('aria-current'), 'page');
    await tabs.getByRole('link', { name: 'الشهادة', exact: true }).click();
    await learner.getByRole('heading', { level: 3, name: /ما تبقّى لشهادتك/ }).waitFor();
    assert.equal(await learner.getByRole('navigation', { name: 'أقسام الدورة' }).getByRole('link', { name: 'الشهادة', exact: true }).getAttribute('aria-current'), 'page');
    await learner.getByRole('navigation', { name: 'أقسام الدورة' }).getByRole('link', { name: 'الأنشطة', exact: true }).click();
    await learner.getByRole('heading', { name: 'الواجبات', exact: true }).waitFor();
    await learner.goto(`${appOrigin}/my-courses/${offering.id}/learn`);
    await learner.waitForURL(`**/my-courses/${offering.id}?tab=content`);
    await learner.goto(`${appOrigin}/my-courses/${offering.id}?tab=nonsense`);
    assert.equal(await learner.getByRole('navigation', { name: 'أقسام الدورة' }).getByRole('link', { name: 'الجلسات', exact: true }).getAttribute('aria-current'), 'page', 'unknown tab falls back to sessions');
  });
  // Package 11د: the staff home reads one workspace_metrics() call: nine number cards, a 12-week chart with a table behind it,
  // attention grouped by type, one schedule section; the two old stat cards and the recent-actions list are gone.
  await caseOf('product-admin-home-metrics', async () => {
    await staff.goto(`${appOrigin}/admin`);
    await staff.getByRole('heading', { level: 2, name: 'يحتاج انتباهك', exact: true }).waitFor();
    for (const label of ['المتدربون النشطون', 'التسجيلات هذا الأسبوع', 'دفعات مفتوحة للتسجيل', 'الإشغال المرجّح', 'جلسات اليوم', 'نسبة الإتمام']) {
      await staff.locator('.home-stat-label', { hasText: label }).first().waitFor();
    }
    assert.equal(await staff.locator('.home-chart tbody tr').count(), 12, 'twelve weekly windows in the chart table');
    await staff.getByRole('heading', { level: 2, name: 'الجدول القادم', exact: true }).waitFor();
    const text = await staff.locator('main').innerText();
    for (const gone of ['مواعيد متاحة للتسجيل', 'آخر 6 إجراءات']) assert.equal(text.includes(gone), false, gone);
  });
  // Package 10c-1: the administrator's «المتدربون» section: list, search, filters, learner page, offering link, audited CSV, denied to others.
  await caseOf('product-admin-learners-list-detail-and-export', async () => {
    await staff.goto(`${appOrigin}/admin/learners`);
    await staff.getByRole('heading', { level: 1, name: 'المتدربون', exact: true }).waitFor();
    const card = staff.locator('tbody tr').filter({ hasText: 'متدرب اختبار التعلم' });
    await card.waitFor();
    await staff.getByRole('columnheader', { name: 'التسجيلات', exact: true }).waitFor();
    await staff.getByLabel('الاسم أو البريد أو الجوال').fill('لا أحد بهذا الاسم');
    await staff.getByRole('button', { name: 'بحث', exact: true }).click();
    await staff.getByText('لا يوجد متدربون يطابقون التصفية.', { exact: true }).waitFor();
    await staff.goto(`${appOrigin}/admin/learners?offering=${offering.id}&status=active&q=${encodeURIComponent('اختبار التعلم')}`);
    await staff.locator('tbody tr').filter({ hasText: 'متدرب اختبار التعلم' }).waitFor();
    const csv = await staff.request.get(`${appOrigin}/admin/learners/export?offering=${offering.id}&q=${encodeURIComponent('اختبار التعلم')}`);
    assert.equal(csv.status(), 200);
    assert.match(csv.headers()['content-type'] ?? '', /text\/csv/);
    assert.match(await csv.text(), /متدرب اختبار التعلم/);
    assert.equal(csv.headers()['x-export-truncated'], 'false');
    await staff.goto(`${appOrigin}/admin/learners?q=${encodeURIComponent('اختبار التعلم')}`);
    await staff.locator('tbody tr').filter({ hasText: 'متدرب اختبار التعلم' }).getByRole('link', { name: 'متدرب اختبار التعلم' }).click();
    await staff.getByRole('heading', { level: 2, name: 'التسجيلات', exact: true }).waitFor();
    await staff.getByRole('heading', { level: 2, name: 'تذاكر الدعم', exact: true }).waitFor();
    await staff.getByRole('heading', { level: 4, name: 'الحضور' }).first().waitFor();
    await staff.goto(`${appOrigin}/admin/training/offerings/${offering.id}`);
    await staff.getByRole('link', { name: 'عرض المتدربين', exact: true }).click();
    await staff.waitForURL(`**/admin/learners?offering=${offering.id}`);
    const audit = await pageFor('admin');
    try { await audit.goto(`${appOrigin}/admin/audit`); await audit.getByText('تصدير قائمة المتدربين', { exact: false }).first().waitFor(); } finally { await audit.close(); }
    const denied = await pageFor('unassigned');
    try {
      const blocked = await denied.request.get(`${appOrigin}/admin/learners/export`);
      assert.ok([401, 403].includes(blocked.status()), `status ${blocked.status()}`);
    } finally { await denied.close(); }
  });
  // Package 10c-3: the two reports under «التقارير»: trainers (period, per-trainer and per-offering tables, audited CSV) and learners (same list, progress columns, audited CSV); denied to others.
  await caseOf('product-admin-reports-trainers-and-learners', async () => {
    await staff.goto(`${appOrigin}/admin/reports/trainers?from=2099-01-01&to=2099-12-31`);
    await staff.getByRole('heading', { level: 1, name: 'تقرير المدربين', exact: true }).waitFor();
    await staff.getByRole('columnheader', { name: 'حضور متدربي دفعاته حتى نهاية الفترة', exact: true }).waitFor();
    const trainersCsv = await staff.request.get(`${appOrigin}/admin/reports/trainers/export?from=2099-01-01&to=2099-12-31&idle=1`);
    assert.equal(trainersCsv.status(), 200);
    assert.match(trainersCsv.headers()['content-type'] ?? '', /text\/csv/);
    await staff.goto(`${appOrigin}/admin/reports/learners?q=${encodeURIComponent('اختبار التعلم')}`);
    await staff.getByRole('heading', { level: 1, name: 'تقرير المتدربين', exact: true }).waitFor();
    await staff.locator('tbody tr').filter({ hasText: 'متدرب اختبار التعلم' }).waitFor();
    await staff.getByRole('columnheader', { name: 'الأهلية للشهادة', exact: true }).waitFor();
    const learnersCsv = await staff.request.get(`${appOrigin}/admin/reports/learners/export?q=${encodeURIComponent('اختبار التعلم')}`);
    assert.equal(learnersCsv.status(), 200);
    assert.match(await learnersCsv.text(), /متدرب اختبار التعلم/);
    const audit = await pageFor('admin');
    try { await audit.goto(`${appOrigin}/admin/audit`); await audit.getByText('تصدير تقرير المدربين', { exact: false }).first().waitFor(); } finally { await audit.close(); }
    const denied = await pageFor('unassigned');
    try {
      for (const path of ['trainers', 'learners']) {
        const blocked = await denied.request.get(`${appOrigin}/admin/reports/${path}/export`);
        assert.ok([401, 403].includes(blocked.status()), `${path} status ${blocked.status()}`);
      }
    } finally { await denied.close(); }
  });
  // Package 10c-2: «التسجيل والدفعات»: dashboard cards and table, filtered CSV, batch report with roster, print page, course report, denied to others.
  await caseOf('product-admin-enrollments-dashboard-and-reports', async () => {
    await staff.goto(`${appOrigin}/admin/enrollments`);
    await staff.getByRole('heading', { level: 1, name: 'التسجيل والدفعات', exact: true }).waitFor();
    await staff.getByLabel('ملخص التسجيل').getByText('مفتوحة للتسجيل الآن', { exact: false }).waitFor();
    const reportLink = staff.locator(`a[href="/admin/enrollments/${offering.id}"]`).first();
    await reportLink.waitFor();
    await staff.getByLabel('اسم الدورة').fill('لا دورة بهذا الاسم');
    await staff.getByRole('button', { name: 'تصفية', exact: true }).click();
    await staff.locator(`a[href="/admin/enrollments/${offering.id}"]`).first().waitFor({ state: 'detached' });
    await staff.goto(`${appOrigin}/admin/enrollments?course=${course.id}&from=2020-01-01`);
    await staff.locator(`a[href="/admin/enrollments/${offering.id}"]`).first().waitFor();
    const csv = await staff.request.get(`${appOrigin}/admin/enrollments/export?course=${course.id}&from=2020-01-01`);
    assert.equal(csv.status(), 200);
    assert.match(csv.headers()['content-type'] ?? '', /text\/csv/);
    assert.equal(csv.headers()['x-export-truncated'], 'false');
    await staff.goto(`${appOrigin}/admin/enrollments/${offering.id}`);
    await staff.getByRole('heading', { level: 1, name: /^تقرير الدفعة/ }).waitFor();
    await staff.getByRole('heading', { level: 2, name: 'كشف المسجلين', exact: true }).waitFor();
    await staff.getByRole('heading', { level: 2, name: 'الملخص', exact: true }).waitFor();
    const rosterCsv = await staff.request.get(`${appOrigin}/admin/enrollments/${offering.id}/export`);
    assert.equal(rosterCsv.status(), 200);
    assert.match(await rosterCsv.text(), /متدرب اختبار التعلم/);
    await staff.goto(`${appOrigin}/admin/enrollments/${offering.id}/print`);
    await staff.getByRole('heading', { level: 1, name: 'تقرير الدفعة', exact: true }).waitFor();
    await staff.goto(`${appOrigin}/admin/enrollments/courses/${course.id}`);
    await staff.getByRole('heading', { level: 1, name: /^تقرير الدورة/ }).waitFor();
    await staff.getByRole('heading', { level: 2, name: 'دفعات الدورة', exact: true }).waitFor();
    await staff.goto(`${appOrigin}/admin/training/offerings/${offering.id}?tab=certificates`);
    await staff.getByRole('link', { name: /تقرير الدفعة/ }).first().waitFor();
    const audit = await pageFor('admin');
    try {
      await audit.goto(`${appOrigin}/admin/audit`);
      await audit.getByText('تصدير جدول الدفعات', { exact: false }).first().waitFor();
      await audit.getByText('تصدير تقرير الدفعة', { exact: false }).first().waitFor();
    } finally { await audit.close(); }
    const denied = await pageFor('unassigned');
    try {
      for (const path of ['/admin/enrollments/export', `/admin/enrollments/${offering.id}/export`]) {
        const blocked = await denied.request.get(`${appOrigin}${path}`);
        assert.ok([401, 403, 404].includes(blocked.status()), `${path} status ${blocked.status()}`);
      }
      // Any account without staff access is sent to the access-denied page for every admin path.
      await denied.goto(`${appOrigin}/admin/enrollments`);
      await denied.waitForURL(url => url.pathname === '/access-denied');
      const deniedText = await denied.locator('body').innerText();
      assert.equal(deniedText.includes('متدرب اختبار التعلم'), false);
      if (course?.title) assert.equal(deniedText.includes(course.title), false);
    } finally { await denied.close(); }
  });
  await caseOf('product-unassigned-trainer-and-unenrolled-account-denied', async () => {
    const denied = await pageFor('unassigned');
    await denied.goto(trainerAssignment());
    try { await denied.getByText('الصفحة غير موجودة', { exact: true }).waitFor(); }
    catch (error) {
      // Diagnostic only: page headings are fixed site copy or synthetic fixture titles.
      console.log(`INFO denied-headings ${JSON.stringify(await denied.locator('h1,h2').allInnerTexts())} path=${new URL(denied.url()).pathname.split('/').slice(0, 3).join('/')}`);
      throw error;
    }
    assert.equal((await denied.locator('body').innerText()).includes(answer), false);
    const unenrolled = await pageFor('admin');
    await unenrolled.goto(learnerAssignment());
    await unenrolled.getByText('الصفحة غير موجودة', { exact: true }).waitFor();
    assert.equal((await unenrolled.locator('body').innerText()).includes(answer), false);
  });
  await caseOf('product-certificate-admin-and-template-editor', async () => {
    let stage = 'start';
    try {
    stage = 158;
    const sharp = (await import('sharp')).default;
    stage = 159;
    const png = await sharp({ create: { width: 900, height: 360, channels: 4, background: { r: 20, g: 60, b: 90, alpha: 0.6 } } }).png().toBuffer();
    stage = 160;
    await staff.goto(`${appOrigin}/admin/certificates`);
    stage = 161;
    await staff.getByRole('heading', { name: 'الشهادات', exact: true }).waitFor();
    stage = 162;
    await staff.getByRole('link', { name: 'الدفعات والمؤهلون', exact: true }).click();
    stage = 163;
    await staff.getByRole('heading', { name: 'الدفعات والمؤهلون', exact: true }).waitFor();
    stage = 164;
    await staff.goto(`${appOrigin}/admin/certificates/offerings/${offering.id}`);
    stage = 165;
    await staff.locator('h1').first().waitFor();
    stage = 166;
    await staff.goto(`${appOrigin}/admin/certificates/templates`);
    stage = 167;
    await staff.getByRole('heading', { name: 'قوالب الشهادات', exact: true }).waitFor();
    // Live preview follows the form.
    stage = 169;
    await staff.getByLabel('عنوان الشهادة').fill('شهادة اجتياز اختبارية');
    stage = 170;
    assert.equal((await staff.locator('.template-preview .certificate-title').innerText()).trim(), 'شهادة اجتياز اختبارية');
    // Upload shrinks an oversized PNG to WebP on the server; the preview then loads it through the authorised route.
    stage = 172;
    await staff.locator('input[type="file"]').setInputFiles({ name: 'sign.png', mimeType: 'image/png', buffer: png });
    stage = 173;
    await staff.getByPlaceholder('مثال: توقيع مدير التدريب').fill('توقيع اختباري');
    stage = 174;
    await staff.getByRole('button', { name: 'رفع الصورة', exact: true }).click();
    stage = 175;
    await staff.getByText('رُفعت الصورة وصُغّرت', { exact: false }).waitFor();
    stage = 176;
    await staff.locator('input[name="signatory_name_0"]').fill('مدير الاختبار');
    stage = 177;
    await staff.locator('input[name="signatory_title_0"]').fill('مدير التدريب');
    stage = 178;
    const imageLoaded = staff.waitForResponse(response => response.url().includes('/certificate-assets/'));
    stage = 179;
    await staff.locator('select[name="signatory_asset_0"]').selectOption({ label: 'توقيع اختباري' });
    stage = 180;
    const image = await imageLoaded;
    stage = 181;
    assert.equal(image.status(), 200);
    stage = 182;
    assert.equal(image.headers()['content-type'], 'image/webp');
    stage = 183;
    assert.equal((await sharp(await image.body()).metadata()).format, 'webp');
    stage = 184;
    assert.equal(await staff.locator('.template-preview .certificate-signatories img').count(), 1);
    stage = 185;
    await staff.getByRole('button', { name: 'اعتماد القالب', exact: true }).click();
    stage = 186;
    await staff.getByText('اعتُمدت النسخة', { exact: false }).waitFor();
    stage = 187;
    await staff.goto(`${appOrigin}/admin/certificates/templates`);
    stage = 188;
    await staff.getByText('النسخة المعتمدة الآن', { exact: false }).waitFor();
    stage = 189;
    assert.equal(await staff.getByLabel('عنوان الشهادة').inputValue(), 'شهادة اجتياز اختبارية');
    // Wrong input and wrong people are refused by the server.
    stage = 191;
    const request = staff.context().request;
    stage = 192;
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>');
    stage = 193;
    const bad = await request.post(`${appOrigin}/admin/certificates/assets`, { headers: { origin: appOrigin }, multipart: { kind: 'logo', file: { name: 'x.png', mimeType: 'image/png', buffer: svg } } });
    stage = 194;
    assert.equal(bad.status(), 422);
    stage = 195;
    const foreign = await request.post(`${appOrigin}/admin/certificates/assets`, { headers: { origin: 'https://evil.example' }, multipart: { kind: 'logo', file: { name: 'x.png', mimeType: 'image/png', buffer: png } } });
    stage = 196;
    assert.equal(foreign.status(), 403);
    stage = 197;
    const trainerRequest = reviewer.context().request;
    stage = 198;
    const denied = await trainerRequest.post(`${appOrigin}/admin/certificates/assets`, { headers: { origin: appOrigin }, multipart: { kind: 'logo', file: { name: 'x.png', mimeType: 'image/png', buffer: png } } });
    stage = 199;
    assert.equal(denied.status(), 403);
    stage = 200;
    await reviewer.goto(`${appOrigin}/admin/certificates/templates`);
    stage = 201;
    await reviewer.waitForURL(url => url.pathname !== '/admin/certificates/templates', { timeout: 15000 });
    stage = 202;
    assert.equal((await reviewer.locator('body').innerText()).includes('قوالب الشهادات'), false);
    // Eligibility rules: saved as a new version for this run's own offering only, shown on its page, and closed to trainers.
    stage = 203;
    await staff.goto(`${appOrigin}/admin/certificates/rules?target=offering:${offering.id}`);
    stage = 204;
    await staff.getByRole('heading', { name: 'قواعد أهلية الشهادات', exact: true }).waitFor();
    stage = 205;
    await staff.getByLabel('أقل نسبة حضور').fill('80');
    stage = 206;
    await staff.getByLabel('يجب اعتماد كل تكاليف الدفعة').check();
    stage = 207;
    stage = 208;
    await staff.getByRole('button', { name: 'حفظ كنسخة جديدة', exact: true }).click();
    stage = 209;
    await staff.getByText('حُفظت النسخة', { exact: false }).waitFor();
    stage = 210;
    await staff.goto(`${appOrigin}/admin/certificates/rules?target=offering:${offering.id}`);
    stage = 211;
    await staff.getByText('النسخة الحالية', { exact: false }).waitFor();
    stage = 212;
    assert.equal(await staff.getByLabel('أقل نسبة حضور').inputValue(), '80');
    stage = 213;
    assert.equal(await staff.getByLabel('يجب اعتماد كل تكاليف الدفعة').isChecked(), true);
    stage = 214;
    assert.equal(await staff.getByLabel('يجب اجتياز كل اختبارات الدفعة').isChecked(), false);
    stage = 215;
    await staff.goto(`${appOrigin}/admin/certificates/offerings/${offering.id}`);
    stage = 216;
    await staff.getByText('قاعدة هذه الدفعة', { exact: false }).waitFor();
    stage = 217;
    await reviewer.goto(`${appOrigin}/admin/certificates/rules`);
    stage = 218;
    await reviewer.waitForURL(url => url.pathname !== '/admin/certificates/rules', { timeout: 15000 });
    stage = 219;
    assert.equal((await reviewer.locator('body').innerText()).includes('قواعد أهلية الشهادات'), false);
    // PDF downloads: nothing issued yet, so there is nothing to print; people without the permission are refused; nobody reads another's certificate.
    stage = 230;
    const printUrl = `${appOrigin}/admin/certificates/pdf?offering=${offering.id}&part=1`;
    const nothing = await staff.context().request.get(printUrl);
    assert.equal(nothing.status(), 404);
    assert.match(nothing.headers()['content-type'] ?? '', /text\/plain/);
    stage = 231;
    assert.equal((await reviewer.context().request.get(printUrl)).status(), 403);
    stage = 232;
    assert.equal((await staff.context().request.get(`${appOrigin}/my-courses/certificates/${offering.id}/pdf`)).status(), 404);
    stage = 233;
    await staff.goto(`${appOrigin}/admin/certificates/offerings/${offering.id}`);
    assert.equal(await staff.getByText('ملف طباعة للشهادات الصادرة', { exact: true }).count(), 0);
    } catch (error) {
      const notes = await staff.locator('[role="alert"],[role="status"]').allInnerTexts().catch(() => []);
      console.log(`INFO certificate-case-stage ${stage} url=${new URL(staff.url()).pathname} ${String(error.message).split('\n')[0].slice(0, 300)} notes=${JSON.stringify(notes).slice(0, 600)}`);
      throw error;
    }
  });
  const { captureScreenshots } = await import('./capture-ui-screenshots.mjs');
  await captureScreenshots({ appOrigin, pageFor, course, offering, assignment });
}

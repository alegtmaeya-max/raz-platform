// Package 13 (د): one connected journey per role in the disposable browser QA stack (synthetic fixtures only), each visited
// page checked at 360 and 1280 px with strict axe (WCAG 2.0/2.1 A and AA, colour contrast included), the digits guard and the
// layout guard; then every role is sent to pages that are not theirs and must be refused.
//
// Roles of this platform: visitor, learner, trainer, training administrator (courses, registrations and certificates are its
// permissions), support, system administrator. Course and offering creation through the editor is covered by
// check-training-browser.mjs (offering-create-page-*, publish-visible-to-anonymous-catalog); this file does the rest of the chain.
//
// Problems found by the guards are collected and reported together at the end, so one CI run shows all of them.
import assert from 'node:assert/strict';
import AxeBuilder from '@axe-core/playwright';
import { layoutProblems } from './ui-layout-guard.mjs';
import { digitProblems } from './capture-ui-screenshots.mjs';

const WIDTHS = [360, 1280];
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const MAILPIT = 'http://127.0.0.1:54324';

export async function checkRoleJourneys({ appOrigin, pageFor, rpc, caseOf, eventually, sql, course, trainer }) {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(appOrigin, 'http://127.0.0.1:3000');
  assert.equal(typeof sql, 'function');
  const problems = [];
  const visited = new Set();

  /** Checks the page as it stands at 360 and 1280, then restores the viewport the journey runs at. */
  async function guard(page, label) {
    const original = page.viewportSize();
    // Measure the settled page: a button still fading between two colours (a tab just chosen) is not what the user reads.
    await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' }).catch(() => {});
    // After a client-side navigation (sign-in → enrolment) the page title streams in a moment after the content; let it arrive.
    await page.waitForFunction(() => document.title.trim().length > 0, null, { timeout: 5000 }).catch(() => {});
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForLoadState('networkidle').catch(() => {});
      const where = `${width}-${label}`;
      visited.add(where);
      const { errors, warnings } = await layoutProblems(page);
      for (const error of errors) problems.push(`layout ${where}: ${error}`);
      for (const warning of warnings) if (width === 360 && warning.startsWith('small-target:')) problems.push(`layout ${where}: ${warning}`);
      for (const digit of await digitProblems(page)) problems.push(`digits ${where}: ${digit}`);
      try {
        const { violations, passes } = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
        if (!passes.length) problems.push(`axe ${where}: evaluated nothing (blind run)`);
        for (const violation of violations) for (const node of violation.nodes.slice(0, 3)) {
          const target = (Array.isArray(node.target) ? node.target.join(' ') : String(node.target)).replace(/\s+/g, ' ').slice(0, 90);
          problems.push(`axe ${where}: ${violation.id} (${violation.impact}) ${target}`);
        }
      } catch (error) { problems.push(`axe ${where}: failed ${String(error?.message ?? '').split('\n')[0].slice(0, 100)}`); }
    }
    if (original) await page.setViewportSize(original);
  }
  async function visit(page, path, label) {
    const response = await page.goto(appOrigin + path, { waitUntil: 'networkidle' });
    assert.ok(response && response.status() < 400, `${label}: HTTP ${response?.status()}`);
    await guard(page, label);
  }
  /** Waits up to 30 s for a session card to reach a delivery state, reloading every few seconds; reports what the card shows if not. */
  async function untilState(page, card, state, step) {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      if (await card.getByRole('alert').count()) throw new Error(`${step} refused: ${(await card.getByRole('alert').first().innerText()).slice(0, 120)}`);
      if (await card.getAttribute('data-delivery-status') === state) return;
      await page.waitForTimeout(3000);
      if (await card.getAttribute('data-delivery-status') === state) return;
      await page.reload({ waitUntil: 'networkidle' });
    }
    const shown = (await card.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
    throw new Error(`${step}: session state ${await card.getAttribute('data-delivery-status').catch(() => '?')}, not ${state}; card: ${shown}`);
  }
  const stamp = Date.now().toString(36);
  const reason = 'Disposable role journey fixture';
  const save = (entity, payload) => rpc('training_save', { entity, payload, expected_version: 0, reason });

  // Fixtures through the same RPCs the editor uses: a journey offering J (learner chain and certificates) and a live offering L
  // (the trainer starts and ends a session). Dates start in 2099 and are moved by SQL only where the journey needs real time.
  let journey, live, sessionJ, sessionL;
  await caseOf('journey-fixtures', async () => {
    for (const [key, start] of [['journey', '2099-07-10'], ['live', '2099-07-20']]) {
      let offering = await save('offering', { course_id: course.id, starts_at: `${start}T09:00:00Z`, ends_at: `${start}T13:00:00Z`,
        registration_opens_at: '2020-01-01T00:00:00Z', registration_closes_at: `${start}T08:00:00Z`, delivery_mode: 'online', location: '',
        price_halalas: 0, capacity: 10, attendance_threshold_bps: 8000, completion_requirements: 'متطلبات رحلة اختبار اصطناعية' });
      const session = await save('session', { offering_id: offering.id, title: key === 'journey' ? 'جلسة الرحلة' : 'جلسة مباشرة',
        starts_at: `${start}T09:00:00Z`, ends_at: `${start}T11:00:00Z`, active: true });
      offering = (await rpc('training_offering_workspace', { target_offering_id: offering.id })).offerings.find(row => row.id === offering.id);
      offering = await rpc('training_assign_trainer', { offering_id: offering.id, trainer_id: trainer.id, expected_version: offering.version, enabled: true, reason });
      offering = await rpc('training_transition', { entity: 'offering', entity_id: offering.id, expected_version: offering.version, new_status: 'published', reason });
      if (key === 'journey') { journey = offering; sessionJ = session; } else { live = offering; sessionL = session; }
    }
    await rpc('assessment_publish', { target_offering: journey.id, title: 'اختبار الرحلة القصير', instructions: 'سؤال واحد اصطناعي.',
      questions: [{ text: 'كم يساوي 2 + 2؟', choices: ['3', '4'], correct: 1 }], duration_minutes: 10, max_attempts: 2, pass_bps: 5000,
      available_from: '2020-01-01T00:00:00Z', available_until: '2099-07-10T08:00:00Z' });
    await rpc('assignment_publish', { request_id: crypto.randomUUID(), target_offering: journey.id, title: 'واجب الرحلة', instructions: 'اكتب سطرًا واحدًا.',
      available_from: '2020-01-01T00:00:00Z', due_at: '2099-07-10T08:00:00Z', max_submissions: 1, max_score: 100, pass_score: 60 });
    await rpc('feedback_publish', { request_id: crypto.randomUUID(), target_offering: journey.id, title: 'تقييم الرحلة', question: 'ما مدى وضوح الدورة؟',
      available_from: '2020-01-01T00:00:00Z', available_until: '2099-07-10T08:00:00Z' });
  });

  // Visitor: home → catalog → course page → certificate verification.
  await caseOf('journey-visitor', async () => {
    const page = await pageFor(null, 360);
    await visit(page, '/', 'visitor-home');
    await visit(page, '/courses', 'visitor-catalog');
    // The catalog pages 12 courses at a time and the load seed adds 100, so the visitor searches by title.
    const title = await sql(`select title from public.courses where slug='${course.slug}'`);
    await visit(page, `/courses?q=${encodeURIComponent(title)}`, 'visitor-catalog-search');
    await page.locator(`a[href="/courses/${course.slug}"]`).first().click();
    await page.waitForURL(url => url.pathname === `/courses/${course.slug}`);
    await page.getByRole('heading', { level: 1 }).waitFor();
    await guard(page, 'visitor-course');
    await visit(page, '/verify', 'visitor-verify');
    await page.getByLabel('رمز التحقق').fill('AAAA-AAAA-AAAA');
    await page.getByRole('button', { name: 'تحقق', exact: true }).click();
    await page.getByRole('heading', { name: 'لم نجد شهادة بهذا الرمز', exact: true }).waitFor();
    await guard(page, 'visitor-verify-result');
    await page.context().close();
  });

  // Learner: sign up in the browser, confirm the e-mail, sign in, enrol, then assessment, assignment and feedback.
  const learnerName = 'متدرب رحلة الإطلاق';
  const email = `journey-${stamp}@example.test`;
  const password = `Journey-${stamp}-Pass-2026!`; // always a letter and a digit, whatever the stamp holds
  let learner;
  await caseOf('journey-learner-signup-and-enrol', async () => {
    learner = await pageFor(null, 360);
    await visit(learner, `/access?next=${encodeURIComponent(`/enroll/${journey.id}`)}`, 'learner-access');
    await learner.getByRole('tab', { name: 'حساب جديد', exact: true }).click();
    await learner.locator('#learner-name').fill(learnerName);
    await learner.locator('#learner-email').fill(email);
    await learner.locator('#learner-password').fill(password);
    await learner.locator('#learner-confirm').fill(password);
    await learner.locator('#learner-agree').check();
    await guard(learner, 'learner-signup-form');
    await learner.getByRole('button', { name: 'إنشاء الحساب', exact: true }).click();
    const sent = learner.getByText('أرسلنا رسالة تأكيد إلى بريدك', { exact: false });
    // Sign-up waits for Auth to send the confirmation e-mail; allow it time, and say what the form shows if it never answers.
    try { await sent.or(learner.locator('.staff-auth-feedback .form-error')).first().waitFor({ timeout: 45000 }); }
    catch (error) {
      const fields = (await learner.locator('.field-validation-error').allInnerTexts()).filter(Boolean).join(' | ');
      const button = (await learner.locator('form.staff-auth-form button[type="submit"]').innerText()).trim();
      throw new Error(`signup gave no answer in 45 s; button «${button}»; field errors «${fields}»`);
    }
    if (!(await sent.count())) throw new Error(`signup refused: ${(await learner.locator('.staff-auth-feedback').innerText()).slice(0, 160)}`);
    // The confirmation link from the local mail catcher; if the catcher's API is unreachable, confirm in the disposable database.
    let confirmed = false;
    try {
      let link;
      await eventually(async () => {
        const list = await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`, { signal: AbortSignal.timeout(3000) })).json();
        const id = list?.messages?.[0]?.ID;
        if (!id) return false;
        const message = await (await fetch(`${MAILPIT}/api/v1/message/${id}`, { signal: AbortSignal.timeout(3000) })).json();
        link = String(message?.Text ?? '').match(/https?:\/\/[^\s)"'<>]+\/auth\/v1\/verify\?[^\s)"'<>]+/)?.[0];
        return Boolean(link);
      });
      const verified = await fetch(link, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
      confirmed = verified.status >= 300 && verified.status < 400;
      console.log(`INFO journey-learner-confirmation mail-link status=${verified.status}`);
    } catch (error) { console.log(`INFO journey-learner-confirmation mail-catcher unavailable (${String(error?.message ?? '').slice(0, 80)})`); }
    if (!confirmed) {
      assert.match(email, /^journey-[a-z0-9]+@example\.test$/);
      await sql(`update auth.users set email_confirmed_at=now() where email='${email}' and email_confirmed_at is null`);
      console.log('INFO journey-learner-confirmation via disposable database');
    }
    await learner.getByRole('tab', { name: 'تسجيل الدخول', exact: true }).click();
    await learner.locator('#learner-email').fill(email);
    await learner.locator('#learner-password').fill(password);
    await learner.getByRole('button', { name: 'دخول', exact: true }).click();
    await learner.waitForURL(url => url.pathname === `/enroll/${journey.id}`, { timeout: 20000 });
    await guard(learner, 'learner-enroll');
    await learner.getByLabel('اسم المتدرب').fill(learnerName);
    await learner.getByRole('checkbox').check();
    await learner.getByRole('button', { name: 'تأكيد التسجيل المجاني', exact: true }).click();
    await eventually(async () => new URL(learner.url()).pathname !== `/enroll/${journey.id}`);
    await visit(learner, '/my-courses', 'learner-my-courses');
    // The course title may have been edited by earlier editor cases; the enrolment card links to this offering.
    await learner.locator(`a[href="/my-courses/${journey.id}"]`).first().waitFor();
  });
  // Package 12a-2: one course page with tabs. /learn redirects to «المحتوى»; tests and feedback live under «الأنشطة».
  const learn = () => `/my-courses/${journey.id}/learn`;
  const activities = () => `/my-courses/${journey.id}?tab=activities`;
  let assignment;
  await caseOf('journey-learner-assessment-assignment-feedback', async () => {
    await visit(learner, activities(), 'learner-activities');
    const quiz = learner.locator('#assessments');
    await quiz.getByRole('button', { name: 'بدء الاختبار', exact: true }).click();
    await quiz.getByRole('radio', { name: '4', exact: true }).waitFor();
    await guard(learner, 'learner-assessment-attempt');
    await quiz.getByRole('radio', { name: '4', exact: true }).check();
    await quiz.getByRole('button', { name: 'تسليم الإجابات نهائيًا', exact: true }).click();
    await learner.getByText('المحاولة 1: 1 من 1 — اجتاز', { exact: true }).waitFor();
    assignment = (await rpc('activity_workspace', { target_offering: journey.id, learner_only: false })).assignments[0].id;
    await visit(learner, `/my-courses/${journey.id}/assignments/${assignment}`, 'learner-assignment');
    await learner.getByLabel('نص الإجابة').fill('إجابة اصطناعية لرحلة الإطلاق.');
    await learner.getByRole('button', { name: 'تسليم الواجب', exact: true }).click();
    await learner.getByRole('heading', { name: 'التسليم 1', exact: true }).waitFor();
    await learner.goto(appOrigin + activities(), { waitUntil: 'networkidle' });
    await learner.getByLabel('تقييمك').selectOption('5');
    await learner.getByRole('button', { name: 'إرسال التقييم نهائيًا', exact: true }).click();
    await learner.getByRole('alertdialog', { name: 'إرسال التقييم نهائيًا؟' }).getByRole('button', { name: 'إرسال التقييم', exact: true }).click();
    await learner.getByText('تقييمك المحفوظ: 5 من 5.', { exact: true }).waitFor();
    await guard(learner, 'learner-learn-after');
  });

  // Trainer: grade the assignment, then (after the journey offering is moved into the past) record attendance and read the roster.
  const reviewer = await pageFor('trainer', 1280);
  await caseOf('journey-trainer-grade-attendance-roster', async () => {
    await visit(reviewer, `/trainer/learning/${journey.id}/assignments/${assignment}`, 'trainer-assignment');
    await reviewer.getByRole('link', { name: `عرض تسليم ${learnerName}`, exact: true }).click();
    await reviewer.getByLabel('الدرجة عند اختيار التقييم').fill('90');
    await reviewer.getByLabel('تعليق يظهر للمتدرب').fill('عمل جيد.');
    await guard(reviewer, 'trainer-review');
    await reviewer.getByRole('button', { name: 'حفظ المراجعة', exact: true }).click();
    await reviewer.getByText('90 من 100 — اجتاز الواجب', { exact: true }).waitFor();
    // The offering ended a minute ago; its one session ran three to two hours ago.
    await sql(`update public.offerings set registration_opens_at=now()-interval '10 days', registration_closes_at=now()-interval '4 hours',
      starts_at=now()-interval '3 hours', ends_at=now()-interval '1 minute' where id='${journey.id}'`);
    await sql(`update private.training_sessions set starts_at=now()-interval '3 hours', ends_at=now()-interval '2 hours' where id='${sessionJ.id}'`);
    await visit(reviewer, `/trainer/learning/${journey.id}`, 'trainer-learning');
    await reviewer.getByRole('button', { name: `حضر كاملًا: ${learnerName}`, exact: true }).click();
    await eventually(async () => await reviewer.getByRole('button', { name: `حضر كاملًا: ${learnerName}`, exact: true }).getAttribute('aria-pressed') === 'true');
    await visit(reviewer, `/trainer/offerings/${journey.id}`, 'trainer-offering-roster');
    await reviewer.getByText(learnerName, { exact: false }).first().waitFor();
    await visit(learner, learn(), 'learner-attendance');
    await learner.getByText('استوفى حد الحضور', { exact: true }).waitFor();
  });
  await caseOf('journey-trainer-start-and-end-session', async () => {
    await sql(`update public.offerings set registration_opens_at=now()-interval '10 days', registration_closes_at=now()-interval '1 hour',
      starts_at=now()-interval '30 minutes', ends_at=now()+interval '3 hours' where id='${live.id}'`);
    await sql(`update private.training_sessions set starts_at=now()-interval '5 minutes', ends_at=now()+interval '55 minutes' where id='${sessionL.id}'`);
    await visit(reviewer, `/trainer/offerings/${live.id}`, 'trainer-live-session');
    const card = reviewer.locator('li.product-card').filter({ hasText: 'جلسة مباشرة' });
    await card.getByRole('button', { name: 'بدء الجلسة', exact: true }).click();
    // The start form leaves the card once the session runs (its message goes with it), so wait for the state itself.
    await untilState(reviewer, card, 'running', 'start');
    await card.getByLabel('أؤكد إنهاء الجلسة قبل موعدها').check();
    await guard(reviewer, 'trainer-end-session-form');
    await card.getByRole('button', { name: 'إنهاء الجلسة قبل موعدها', exact: true }).click();
    await untilState(reviewer, card, 'ended_early', 'end');
  });

  // Training administration: reports, registrations (roster and export) and certificates (issue, learner PDF, verify, revoke).
  const staff = await pageFor('training', 1280);
  let code;
  await caseOf('journey-training-admin-reports-registrations-export', async () => {
    await visit(staff, '/admin', 'training-home');
    await visit(staff, '/admin/reports/trainers', 'training-report-trainers');
    await visit(staff, '/admin/reports/learners', 'training-report-learners');
    await visit(staff, '/admin/enrollments', 'registrations-dashboard');
    await visit(staff, `/admin/enrollments/${journey.id}`, 'registrations-offering');
    await staff.getByText(learnerName, { exact: false }).first().waitFor();
    const csv = await staff.context().request.get(`${appOrigin}/admin/enrollments/${journey.id}/export`);
    assert.equal(csv.status(), 200);
    assert.match(csv.headers()['content-type'] ?? '', /text\/csv/);
    assert.ok((await csv.text()).includes(learnerName));
  });
  await caseOf('journey-certificates-issue-pdf-verify-revoke', async () => {
    await visit(staff, `/admin/certificates/offerings/${journey.id}`, 'certificates-offering');
    const row = staff.locator('tbody tr').filter({ hasText: learnerName });
    await row.getByRole('button', { name: 'إصدار الشهادة', exact: true }).click();
    await staff.getByRole('alertdialog', { name: 'إصدار الشهادة؟' }).getByRole('button', { name: 'إصدار الشهادة', exact: true }).click();
    // The issue form is replaced by the issued certificate, so wait for its code rather than the form's message.
    await eventually(async () => {
      if (await row.getByRole('alert').count()) throw new Error(`issue refused: ${(await row.getByRole('alert').first().innerText()).slice(0, 120)}`);
      return await row.locator('code[dir="ltr"]').count() > 0;
    });
    code = (await row.locator('code[dir="ltr"]').last().innerText()).trim();
    assert.match(code, /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    await guard(staff, 'certificates-issued');
    await visit(learner, '/my-courses/certificates', 'learner-certificates');
    const pdfHref = await learner.getByRole('link', { name: 'تنزيل PDF', exact: true }).first().getAttribute('href');
    const pdf = await learner.context().request.get(appOrigin + pdfHref);
    assert.equal(pdf.status(), 200);
    assert.match(pdf.headers()['content-type'] ?? '', /application\/pdf/);
    assert.equal((await pdf.body()).subarray(0, 5).toString(), '%PDF-');
    const visitor = await pageFor(null, 360);
    await visit(visitor, `/verify?code=${code}`, 'verify-issued');
    await visitor.getByRole('heading', { name: 'شهادة صحيحة وسارية', exact: true }).waitFor();
    await row.locator('summary').filter({ hasText: 'إلغاء الشهادة' }).click();
    // The acknowledgement checkbox became a confirmation pop-up (confirmation pop-ups for sensitive operations).
    await row.locator('form').getByRole('button', { name: 'إلغاء الشهادة', exact: true }).click();
    await staff.getByRole('alertdialog', { name: 'إلغاء الشهادة؟' }).getByRole('button', { name: 'إلغاء الشهادة', exact: true }).click();
    // The confirmation box itself says «ملغاة»; wait for the record line that only a revoked certificate shows.
    await row.getByText(/^يوجد في السجل .* ملغاة\.$/).waitFor();
    await eventually(async () => {
      await visitor.reload({ waitUntil: 'networkidle' });
      return await visitor.getByRole('heading', { name: 'هذه الشهادة ملغاة', exact: true }).count() > 0;
    });
    await guard(visitor, 'verify-revoked');
    await visitor.context().close();
  });

  // Support: a learner's ticket is claimed and answered, and the learner reads the answer.
  const subject = `استفسار رحلة الإطلاق ${stamp}`;
  await caseOf('journey-support-ticket', async () => {
    await visit(learner, '/help', 'learner-help');
    await learner.getByLabel('موضوع الطلب').fill(subject);
    await learner.getByLabel('تفاصيل الطلب').fill('سؤال اصطناعي عن موعد الجلسة.');
    await learner.getByRole('button', { name: 'إرسال التذكرة', exact: true }).click();
    await learner.getByRole('heading', { name: subject, exact: true }).waitFor();
    const support = await pageFor('support', 1280);
    await visit(support, '/admin/support', 'support-inbox');
    const item = support.locator('li').filter({ hasText: subject });
    await item.getByRole('button', { name: 'استلام التذكرة', exact: true }).click();
    await support.getByRole('link', { name: new RegExp(subject) }).waitFor();
    await support.getByRole('link', { name: new RegExp(subject) }).click();
    await support.getByLabel('نص الرد').fill('رد اصطناعي من فريق الدعم.');
    await guard(support, 'support-thread');
    await support.getByRole('button', { name: 'حفظ الرد', exact: true }).click();
    await support.getByText('رد اصطناعي من فريق الدعم.', { exact: true }).waitFor();
    await learner.goto(`${appOrigin}/help`, { waitUntil: 'networkidle' });
    await learner.locator('article').filter({ hasText: subject }).getByRole('link', { name: 'عرض التذكرة', exact: true }).click();
    await learner.getByText('رد اصطناعي من فريق الدعم.', { exact: true }).waitFor();
    await guard(learner, 'learner-ticket');
  });

  // System administrator: create an account with a role, then open it.
  await caseOf('journey-system-admin-account-and-role', async () => {
    const admin = await pageFor('admin', 1280);
    await visit(admin, '/admin/users/new', 'admin-users-new');
    // If the form is not there, say where the browser landed (path and heading only) instead of a bare locator timeout.
    if (!await admin.locator('#new-name').count()) {
      const heading = (await admin.getByRole('heading', { level: 1 }).first().innerText().catch(() => '—')).slice(0, 80);
      throw new Error(`create-account form missing: landed on ${new URL(admin.url()).pathname}, heading «${heading}»`);
    }
    await admin.getByLabel('الاسم الكامل').fill('موظف دعم الرحلة');
    await admin.getByLabel('البريد الإلكتروني').fill(`journey-staff-${stamp}@example.test`);
    await admin.getByRole('checkbox', { name: /يرد على المتدربين/ }).check();
    await admin.getByRole('button', { name: 'إنشاء الحساب', exact: true }).click();
    await admin.getByRole('heading', { name: 'تم إنشاء الحساب', exact: true }).waitFor({ timeout: 30000 });
    await admin.getByRole('link', { name: 'فتح صفحة المستخدم', exact: true }).click();
    await admin.getByText('يرد على المتدربين', { exact: false }).first().waitFor();
    await guard(admin, 'admin-user-page');
    await visit(admin, '/admin/roles', 'admin-roles');
  });

  // Every role is refused on pages that are not its own: redirected away, or shown «الصفحة غير موجودة», never the page itself.
  await caseOf('journey-denial-matrix', async () => {
    const matrix = [
      [null, ['/my-courses', '/help', '/admin', '/trainer', '/admin/users']],
      ['learner-journey', ['/admin', '/admin/users', '/trainer', '/admin/support', '/admin/certificates']],
      ['trainer', ['/admin/users', '/admin/enrollments', '/admin/certificates', '/admin/reports/trainers', '/admin/support', '/admin/roles']],
      ['support', ['/admin/users', '/admin/enrollments', '/admin/certificates', '/admin/reports/trainers', '/trainer', '/admin/roles']],
      ['training', ['/admin/users', '/admin/roles', '/admin/audit', '/admin/support']],
    ];
    const refused = [];
    for (const [role, paths] of matrix) {
      const page = role === 'learner-journey' ? await learner.context().newPage() : await pageFor(role, 1280);
      for (const path of paths) {
        const response = await page.goto(appOrigin + path, { waitUntil: 'networkidle' });
        const landed = new URL(page.url()).pathname;
        const missing = await page.getByText('الصفحة غير موجودة', { exact: true }).count();
        const ok = landed !== path || missing > 0 || (response && [401, 403, 404].includes(response.status()));
        if (!ok) refused.push(`${role ?? 'visitor'} reached ${path}`);
      }
      if (role === null) await page.context().close(); else await page.close();
    }
    assert.deepEqual(refused, [], 'pages reached by a role that does not own them');
  });

  console.log(`ROLE_JOURNEYS ${JSON.stringify({ widths: WIDTHS, axe: AXE_TAGS, pages_checked: visited.size, problems: problems.length })}`);
  for (const problem of problems) console.log(`FAIL journey-guard ${problem}`);
  if (problems.length) throw new Error(`role journey guards: ${problems.length} problem(s); first: ${problems[0]}`);
}

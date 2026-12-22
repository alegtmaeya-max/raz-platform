// Runs only inside the disposable Auth job. Real Auth-issued sessions are
// serialized by the SSR SDK; no forged JWT, SQL session or authorization mock.
// No traces, storage-state files or provider payloads are written to artifacts.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServerClient } from '@supabase/ssr';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, access } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

import { setWhen } from './browser-fields.mjs';
const run = promisify(execFile);
async function eventually(check) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await pause(100);
  }
  throw new Error('Browser expectation timed out');
}

export async function checkTrainingBrowser({ appOrigin, apiOrigin, publicKey, sessions, operatorSession, certificate, sql }) {
  if (process.env.GITHUB_ACTIONS !== 'true' || appOrigin !== 'http://127.0.0.1:3000'
    || !['http://127.0.0.1:54321', 'http://localhost:54321'].includes(apiOrigin)) {
    throw new Error('Disposable HTTP browser guard rejected');
  }
  let active = 'certificate-trust';
  let passed = 0;
  const contexts = [];
  const roleContexts = new Map();
  // The page must work under the real Content-Security-Policy; Chrome reports every blocked load as a console error.
  const cspViolations = [];
  let browser;
  // Trust only the one-day fixture CA in this disposable runner. Never disable
  // TLS validation, use ignoreHTTPSErrors, or change application URL guards.
  const nss = join(homedir(), '.pki', 'nssdb');
  const nickname = 'RAZ disposable browser QA';
  await mkdir(nss, { recursive: true });
  try { await access(join(nss, 'cert9.db')); }
  catch { await run('certutil', ['-N', '-d', `sql:${nss}`, '--empty-password']); }
  await run('certutil', ['-A', '-d', `sql:${nss}`, '-n', nickname, '-t', 'C,,', '-i', certificate]);
  try {
    browser = await chromium.launch();
    async function caseOf(name, execute) {
      active = name;
      await execute();
      passed++;
      console.log(`PASS browser-${name}`);
    }
    const jar = new Map();
    active = 'provider-session-and-training-fixtures';
    const operator = createServerClient(apiOrigin, publicKey, {
      cookies: {
        getAll: () => Array.from(jar, ([name, value]) => ({ name, value })),
        setAll: values => values.forEach(item => jar.set(item.name, item.value)),
      },
      global: { fetch: (url, init) => {
        assert.equal(new URL(String(url)).origin, apiOrigin);
        return fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(10000) });
      } },
    });
    assert.equal((await operator.auth.setSession(operatorSession)).error, null);
    async function rpc(name, values) {
      const result = await operator.rpc(name, values);
      if (result.error) {
        // Fixed in-repository RPC names and codes only; never provider payloads.
        const code = /^[A-Za-z0-9_]+$/.test(result.error.code ?? '') ? result.error.code : 'unknown';
        console.error(`FAIL browser-fixture-rpc-${name}:${code}`);
      }
      assert.equal(result.error, null);
      return result.data;
    }
    const reason = 'Disposable browser acceptance fixture';
    const save = (entity, payload) => {
      active = `fixture-${entity}`;
      return rpc('training_save', { entity, payload, expected_version: 0, reason });
    };
    const category = await save('category', { name: 'Browser QA category', slug: 'browser-qa', active: true });
    const course = await save('course', { title: 'دورة اختبار المتصفح', slug: 'browser-qa-course',
      summary: 'وصف اصطناعي لاختبار إدارة الدورة في المتصفح.', audience: 'حسابات اختبار معزولة',
      outcomes: ['اختبار الحفظ والنشر'], prerequisites: '', category_id: category.id });
    // The trainer profile is created by the role grant itself (trainers are users).
    active = 'fixture-trainer';
    const trainer = (await rpc('training_workspace')).trainers.find((item) => item.user_id === sessions.trainer.user.id);
    assert.ok(trainer?.active, 'trainer profile exists after the role grant');
    const offering = await save('offering', { course_id: course.id, starts_at: '2099-03-10T09:00:00Z',
      ends_at: '2099-03-10T11:00:00Z', registration_opens_at: '2099-03-01T00:00:00Z',
      registration_closes_at: '2099-03-09T00:00:00Z', delivery_mode: 'online', location: '',
      price_halalas: 0, capacity: 20, attendance_threshold_bps: 8000, completion_requirements: 'حضور جلسة الاختبار' });
    await save('session', { offering_id: offering.id, title: 'جلسة اختبار المتصفح',
      starts_at: '2099-03-10T09:00:00Z', ends_at: '2099-03-10T10:00:00Z', active: true });
    // A session write increments its parent offering version. Read that current
    // version through the bounded workspace before assigning its trainer.
    active = 'fixture-current-offering-version';
    const current = await rpc('training_offering_workspace', { target_offering_id: offering.id });
    const currentOffering = current.offerings.find(item => item.id === offering.id);
    assert.ok(currentOffering);
    active = 'fixture-trainer-assignment';
    await rpc('training_assign_trainer', { offering_id: offering.id, trainer_id: trainer.id,
      expected_version: currentOffering.version, enabled: true, reason });
    async function pageFor(role, width = 1280) {
      let context = role ? roleContexts.get(role) : undefined;
      if (!context) {
        context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'ar-SA' });
        contexts.push(context);
        context.on('console', message => {
          if (message.type() === 'error' && /Content[- ]Security[- ]Policy|Refused to (load|connect|frame|apply|execute)/i.test(message.text())) {
            // Directive name and blocked origin only: no page content.
            cspViolations.push(`${message.text().match(/directive "([a-z-]+)/i)?.[1] ?? 'unknown'} ${new URL(message.location().url || appOrigin).pathname}`);
          }
        });
        // All browser traffic is confined to the application and local TLS gateway.
        await context.route('**/*', route => {
          const url = new URL(route.request().url());
          return [appOrigin, 'https://127.0.0.1:54421'].includes(url.origin) ? route.continue() : route.abort();
        });
        if (role) {
          const cookies = new Map();
          const client = createServerClient(apiOrigin, publicKey, { cookies: {
            getAll: () => Array.from(cookies, ([name, value]) => ({ name, value })),
            setAll: values => values.forEach(item => cookies.set(item.name, item.value)),
          } });
          assert.equal((await client.auth.setSession(sessions[role])).error, null);
          await context.addCookies(Array.from(cookies, ([name, value]) => ({ name, value, url: appOrigin, sameSite: 'Lax' })));
          roleContexts.set(role, context);
        }
      }
      // Reuse this identity's current browser cookie jar, not its original
      // already-rotated refresh token. Roles still have separate contexts.
      const page = await context.newPage();
      await page.setViewportSize({ width, height: 900 });
      page.setDefaultTimeout(15000);
      return page;
    }
    const coursePath = `/admin/training/courses/${course.id}?tab=info`;
    const page = await pageFor('training');
    // Required fields include the visible word "مطلوب" in their accessible
    // label. Match the field name while retaining that assistive information.
    const title = page.getByLabel('اسم الدورة');
    const courseForm = page.locator('form').filter({ has: title });
    const saved = async form => eventually(async () => await form.getAttribute('data-training-dirty') !== 'true');
    const discard = async form => {
      await form.getByRole('button', { name: 'التراجع عن التعديلات', exact: true }).click();
      await page.getByRole('alertdialog', { name: 'التراجع عن التعديلات؟' }).getByRole('button', { name: 'تراجع عن التعديلات', exact: true }).click();
      await saved(form);
    };
    await caseOf('save-edit-discard-baseline', async () => {
      await page.goto(appOrigin + coursePath);
      await title.fill('دورة محفوظة من المتصفح');
      await courseForm.getByRole('button', { name: 'حفظ بيانات الدورة', exact: true }).click();
      await saved(courseForm);
      await title.fill('تعديل يجب التراجع عنه');
      await discard(courseForm);
      await eventually(async () => await title.inputValue() === 'دورة محفوظة من المتصفح');
      await page.reload();
      assert.equal(await title.inputValue(), 'دورة محفوظة من المتصفح');
    });
    await caseOf('publish-blocked-by-dirty-form', async () => {
      const publish = page.getByRole('button', { name: 'نشر صفحة الدورة الآن', exact: true });
      assert.equal(await publish.isEnabled(), true);
      await title.fill('مسودة تمنع النشر');
      await eventually(async () => !await publish.isEnabled());
      await discard(courseForm);
      await eventually(() => publish.isEnabled());
    });
    // Package 10a: every field is open (no collapsed advanced section), dates have a time step and an Arabic readout, and the defaults follow the start.
    await caseOf('offering-create-page-open-fields-and-date-defaults', async () => {
      const create = await pageFor('training');
      try {
      await create.goto(`${appOrigin}/admin/training/courses/${course.id}/offerings/new`);
      await create.getByRole('button', { name: 'حفظ الموعد والمتابعة للجلسات والمدربين', exact: true }).waitFor();
      assert.equal(await create.locator('.training-advanced').count(), 0);
      await create.getByText('الحقول المعلّمة بـ * إلزامية.', { exact: false }).waitFor();
      await setWhen(create, 'بداية الدفعة', '2099-06-10', '09:00');
      await create.locator('.training-datetime-readout').filter({ hasText: /10\s+يونيو\s+2099،?\s*9:00\s*ص/ }).first().waitFor();
      await eventually(async () => await create.locator('input[name="ends_at"]').inputValue() === '2099-06-10T10:00');
      // Closing is derived from the start (default «إغلاق التسجيل عند بداية الدفعة»): it is shown, never typed, and names the start itself.
      await create.locator('.training-derived').filter({ hasText: /10\s+يونيو\s+2099/ }).filter({ hasText: /9:00\s*ص/ }).first().waitFor();
      assert.equal(await create.locator('input[name="registration_closes_at"]').count(), 0);
      } finally { await create.close(); }
    });
    // Package 10a-2, item 1: whatever order the start is changed in (date, then time, then date again), the closing shown is the final start,
    // dates read unambiguously (weekday, month name, year), the Makkah clock is on the page, and a time that has passed is flagged at once.
    await caseOf('offering-closing-follows-start-date-then-time', async () => {
      const create = await pageFor('training');
      try {
        await create.goto(`${appOrigin}/admin/training/courses/${course.id}/offerings/new`);
        await create.getByRole('button', { name: 'حفظ الموعد والمتابعة للجلسات والمدربين', exact: true }).waitFor();
        const closing = create.locator('.training-derived');
        const shows = async (day, month, year, hour, period) => {
          const text = (await closing.first().innerText()).replace(/\s+/g, ' ');
          return new RegExp(`${day} ${month} ${year}`).test(text) && new RegExp(`${hour}:00 ${period}`).test(text);
        };
        await setWhen(create, 'بداية الدفعة', '2099-12-10', '09:00');
        await eventually(() => shows(10, 'ديسمبر', 2099, 9, 'ص'));
        // Date first, then the time: the closing must follow both changes.
        await create.getByLabel('بداية الدفعة — التاريخ', { exact: true }).fill('2099-12-12');
        await create.getByLabel('بداية الدفعة — الوقت', { exact: true }).selectOption('13:00');
        await eventually(() => shows(12, 'ديسمبر', 2099, 1, 'م'));
        assert.equal(await create.locator('input[name="starts_at"]').inputValue(), '2099-12-12T13:00');
        // The readout names the weekday and the year, and the Makkah clock line is on the page.
        await create.locator('.training-datetime-readout').filter({ hasText: /2099/ }).first().waitFor();
        await create.getByText('الوقت الآن بتوقيت مكة', { exact: false }).first().waitFor();
        // A custom closing: its own field appears; a time that has passed is flagged immediately, with how long ago.
        await create.getByLabel('إغلاق التسجيل عند بداية الدفعة', { exact: true }).uncheck();
        await create.locator('input[name="registration_closes_at"]').waitFor({ state: 'attached' });
        await setWhen(create, 'إغلاق التسجيل', '2020-01-02', '09:00');
        await create.getByText('هذا الوقت مضى', { exact: false }).first().waitFor();
        // Checking the box again returns to the start-driven closing, which shows the latest start.
        await create.getByLabel('إغلاق التسجيل عند بداية الدفعة', { exact: true }).check();
        await eventually(() => shows(12, 'ديسمبر', 2099, 1, 'م'));
      } finally { await create.close(); }
    });
    // Package 10a-2 probe (information only, never fails): how do the start and the registration close move while a date is typed digit by digit,
    // picked all at once, or changed twice in one task? Printed as PROBE lines so the cause of «closing already passed» is read from evidence.
    await caseOf('probe-offering-dates-typing', async () => {
      const probe = await pageFor('training');
      const read = () => probe.evaluate(() => Object.fromEntries(['starts_at', 'ends_at', 'registration_opens_at', 'registration_closes_at']
        .map(name => [name.replace('registration_', 'reg_').replace('_at', ''), document.querySelector(`input[name="${name}"]`)?.value ?? ''])));
      const line = async (label) => console.log(`PROBE ${label} ${JSON.stringify(await read())}`);
      try {
        await probe.goto(`${appOrigin}/admin/training/courses/${course.id}/offerings/new`);
        await probe.getByRole('button', { name: 'حفظ الموعد والمتابعة للجلسات والمدربين', exact: true }).waitFor();
        await probe.waitForTimeout(1500);
        console.log(`PROBE locale ${await probe.evaluate(() => `${navigator.language} ${new Intl.DateTimeFormat(navigator.language).resolvedOptions().locale}`)}`);
        await line('initial');
        const date = probe.getByLabel('بداية الدفعة — التاريخ', { exact: true });
        await date.focus();
        for (const key of '10122099') { await probe.keyboard.press(key); await line(`typed-${key}`); }
        await probe.getByLabel('بداية الدفعة — الوقت', { exact: true }).selectOption('13:00', { timeout: 3000 });
        await line('after-time-13:00');
        await date.focus();
        for (const key of '11') { await probe.keyboard.press(key); await line(`retype-day-${key}`); }
        await date.evaluate(element => {
          const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          for (const value of ['2099-12-20', '2099-12-21']) { set.call(element, value); element.dispatchEvent(new Event('input', { bubbles: true })); }
        });
        await line('two-changes-in-one-task');
      } catch (error) { console.log(`PROBE error ${error?.name}`); await line('at-error').catch(() => {}); }
      finally { await probe.close(); }
    });
    await caseOf('leave-draft-cancel-and-confirm', async () => {
      await title.fill('مسودة قبل المغادرة');
      const courses = page.getByRole('group', { name: 'الدورات', exact: true }).getByRole('link', { name: 'قائمة الدورات', exact: true }).first();
      page.once('dialog', dialog => dialog.dismiss());
      await courses.click();
      assert.equal(await title.inputValue(), 'مسودة قبل المغادرة');
      assert.equal(new URL(page.url()).pathname, `/admin/training/courses/${course.id}`);
      page.once('dialog', dialog => dialog.accept());
      await courses.click();
      await page.waitForURL(appOrigin + '/admin/training/courses');
      await page.goto(appOrigin + coursePath);
      assert.equal(await title.inputValue(), 'دورة محفوظة من المتصفح');
    });
    await caseOf('stale-editor-rejects-write', async () => {
      const second = await page.context().newPage();
      try {
        await second.goto(appOrigin + coursePath);
        await second.getByLabel('اسم الدورة').fill('نسخة محرر قديمة');
        await title.fill('النسخة الأحدث المحفوظة');
        await courseForm.getByRole('button', { name: 'حفظ بيانات الدورة', exact: true }).click();
        await saved(courseForm);
        await second.getByRole('button', { name: 'حفظ بيانات الدورة', exact: true }).click();
        await second.getByText('تغيّر السجل بعد فتح هذه الصفحة.', { exact: false }).waitFor();
        await page.reload();
        assert.equal(await title.inputValue(), 'النسخة الأحدث المحفوظة');
      } finally { await second.close(); }
    });
    await caseOf('sibling-save-preserves-draft-and-version', async () => {
      // Saving a sibling form on the same page (a new category) must keep the unsaved draft and its concurrency token.
      await page.goto(appOrigin + coursePath);
      await title.fill('مسودة قبل إضافة تصنيف');
      const version = await courseForm.locator('[name="expected_version"]').inputValue();
      await page.getByText('إضافة تصنيف من هنا', { exact: true }).click();
      const inline = page.locator('.training-inline-create');
      await inline.getByLabel('اسم التصنيف').fill('تصنيف إضافي من المتصفح');
      await inline.getByRole('button', { name: 'إضافة التصنيف', exact: true }).click();
      await eventually(async () => await inline.getAttribute('open') === null);
      assert.equal(await title.inputValue(), 'مسودة قبل إضافة تصنيف');
      assert.equal(await courseForm.getAttribute('data-training-dirty'), 'true');
      assert.equal(await courseForm.locator('[name="expected_version"]').inputValue(), version);
      await discard(courseForm);
    });
    for (const width of [320, 360]) {
      await caseOf(`mobile-${width}-and-keyboard-tabs`, async () => {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(appOrigin + coursePath);
        await title.waitFor();
        assert.equal(await page.evaluate(() => innerWidth), width);
        assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true);
        const tab = page.getByRole('tab', { name: 'معلومات الدورة', exact: true });
        await tab.focus();
        await page.keyboard.press('ArrowLeft');
        await eventually(async () => await page.getByRole('tab', { name: /الدفعات/ }).getAttribute('aria-selected') === 'true');
        await page.keyboard.press('Home');
        await eventually(async () => await tab.getAttribute('aria-selected') === 'true');
        await page.keyboard.press('Tab');
        assert.equal(await page.getByRole('tabpanel', { name: 'معلومات الدورة' }).evaluate(element => element === document.activeElement), true);
      });
    }
    await caseOf('publish-visible-to-anonymous-catalog', async () => {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(appOrigin + coursePath);
      await page.getByRole('button', { name: 'نشر صفحة الدورة الآن', exact: true }).click();
      await page.getByRole('alertdialog', { name: 'نشر صفحة الدورة الآن؟' }).getByRole('button', { name: 'نشر صفحة الدورة الآن', exact: true }).click();
      await page.locator('.training-feedback').getByText('تم نشر صفحة الدورة بنجاح.', { exact: true }).waitFor();
      const visitor = await pageFor(null);
      await visitor.goto(appOrigin + '/courses/browser-qa-course');
      await visitor.getByRole('heading', { name: 'النسخة الأحدث المحفوظة', exact: true }).waitFor();
    });
    // A system administrator sees everything since package 8 (part 1), so only non-administrators are denied.
    for (const role of ['trainer', 'unassigned', 'lifecycle']) {
      await caseOf(`${role}-cannot-administer-training`, async () => {
        const denied = await pageFor(role);
        await denied.goto(appOrigin + '/admin/training');
        await denied.waitForURL(url => url.pathname === '/access-denied');
        assert.equal(await denied.getByRole('button', { name: 'حفظ بيانات الدورة', exact: true }).count(), 0);
      });
    }
    await caseOf('trainer-assignment-separates-workspaces', async () => {
      const assigned = await pageFor('trainer');
      await assigned.goto(`${appOrigin}/trainer/offerings/${offering.id}`);
      // Since 10b the session title is on the page twice: in «جدول الجلسات» (the overview) and as a card title in «تنفيذ الجلسات».
      // Playwright rejects a locator that matches two elements, so the check is scoped to the overview section.
      const schedule = assigned.locator('section').filter({ has: assigned.getByRole('heading', { name: 'جدول الجلسات', exact: true }) }).first();
      await schedule.getByText('جلسة اختبار المتصفح', { exact: true }).waitFor();
      const productRegions = process.env.RAZ_PRODUCT_MODULES_ENABLED === 'true' ? 1 : 0;
      // The assigned trainer sees the deliveries table and the roster (with product modules on); the unassigned one sees neither.
      assert.equal(await assigned.getByRole('region', { name: 'تنفيذ الجلسات' }).count(), productRegions);
      assert.equal(await assigned.getByRole('region', { name: 'المتدربون المسجلون' }).count(), productRegions);
      if (productRegions) {
        await assigned.getByRole('region', { name: 'تنفيذ الجلسات' }).getByRole('heading', { name: 'جلسة اختبار المتصفح', exact: true }).waitFor();
        await assigned.getByRole('region', { name: 'المتدربون المسجلون' }).getByRole('heading', { name: 'المتدربون المسجلون', exact: true }).waitFor();
      }
      const other = await pageFor('unassigned');
      await other.goto(`${appOrigin}/trainer/offerings/${offering.id}`);
      await other.getByText('الصفحة غير موجودة', { exact: true }).waitFor();
      assert.equal(await other.getByRole('region', { name: 'تنفيذ الجلسات' }).count(), 0);
      assert.equal(await other.getByRole('region', { name: 'المتدربون المسجلون' }).count(), 0);
      assert.equal(await other.getByText('جلسة اختبار المتصفح', { exact: false }).count(), 0);
    });
    // Package 9: «ملفي الشخصي» shows each account only its own sections; the page list matches the sidebar; edits are saved by the database functions.
    const sidebarLabels = async role => {
      const workspace = await pageFor(role);
      await workspace.goto(appOrigin + '/admin');
      await workspace.locator('.workspace-navigation-desktop nav a').first().waitFor();
      const labels = (await workspace.locator('.workspace-navigation-desktop nav a').allTextContents()).map(text => text.trim());
      await workspace.close();
      return labels.filter(label => label !== 'ملفي الشخصي' && label !== 'عرض الموقع');
    };
    const profileSections = async (role, email) => {
      const page = await pageFor(role);
      await page.goto(appOrigin + '/account');
      await page.getByRole('heading', { name: 'ملفي الشخصي', exact: true }).waitFor();
      assert.equal(await page.locator('#profile-email').inputValue(), email);
      assert.equal(await page.locator('#profile-email').getAttribute('readonly') !== null, true);
      await page.getByRole('heading', { name: 'أدواري وصلاحياتي', exact: true }).waitFor();
      const pagesList = (await page.getByRole('navigation', { name: 'الصفحات المتاحة لي' }).getByRole('link').allTextContents()).map(text => text.trim());
      return { page, pagesList, has: async name => await page.getByRole('heading', { name, exact: true }).count() > 0 };
    };
    await caseOf('profile-learner-sees-only-own-sections', async () => {
      const { page, pagesList, has } = await profileSections('learner', 'learner@example.test');
      assert.equal(await page.getByText('حساب متدرب', { exact: true }).count() > 0, true);
      assert.equal(await has('ملفي كمدرب'), false);
      assert.equal(await has('عملي في المنصة'), false);
      assert.equal(pagesList.includes('دوراتي'), true);
      assert.equal(pagesList.some(label => /لوحة|المستخدمون|سجل الإجراءات/.test(label)), false);
      // Invalid phone: the page explains in Arabic and keeps the save button off.
      await page.getByLabel('رقم الجوال (اختياري)').fill('12345');
      await page.getByLabel('رقم الجوال (اختياري)').blur();
      await page.getByText('رقم الجوال غير صحيح', { exact: false }).first().waitFor();
      assert.equal(await page.getByRole('button', { name: 'حفظ بياناتي', exact: true }).isDisabled(), true);
      // Valid edit: both formats are accepted and the saved phone comes back normalised.
      await page.getByLabel('الاسم الكامل').fill('  متدرب   الاختبار ');
      await page.getByLabel('رقم الجوال (اختياري)').fill('0555000111');
      await page.getByRole('button', { name: 'حفظ بياناتي', exact: true }).click();
      await page.getByText('حُفظت بياناتك', { exact: false }).waitFor();
      await page.reload();
      assert.equal(await page.getByLabel('الاسم الكامل').inputValue(), 'متدرب الاختبار');
      assert.equal(await page.getByLabel('رقم الجوال (اختياري)').inputValue(), '+966555000111');
      await page.close();
    });
    await caseOf('profile-support-sees-staff-sections-only', async () => {
      const { page, pagesList, has } = await profileSections('support', 'support@example.test');
      assert.equal(await has('ملفي كمدرب'), false);
      assert.equal(await has('عملي في المنصة'), true);
      assert.deepEqual(pagesList, await sidebarLabels('support'));
      await page.close();
    });
    await caseOf('profile-system-admin-page-list-matches-sidebar', async () => {
      const { page, pagesList, has } = await profileSections('admin', 'admin@example.test');
      assert.equal(await has('ملفي كمدرب'), false);
      assert.equal(await has('عملي في المنصة'), true);
      assert.deepEqual(pagesList, await sidebarLabels('admin'));
      await page.close();
    });
    await caseOf('profile-trainer-revision-needs-approval', async () => {
      let stage = 'open';
      let current = null;
      const notes = [];
      try {
        const { page, pagesList, has } = await profileSections('trainer', 'trainer@example.test');
        current = page;
        stage = 'sections';
        assert.equal(await has('ملفي كمدرب'), true);
        stage = 'sidebar-match';
        const sidebar = await sidebarLabels('trainer');
        notes.push(pagesList.join('|'), sidebar.join('|'));
        assert.deepEqual(pagesList, sidebar);
        stage = 'fill';
        await page.getByLabel('الاسم المعروض في صفحات الدورات').fill('مدرب الاختبار المعتمد');
        await page.getByLabel('التخصص').fill('اختبار الجودة');
        stage = 'submit';
        await page.getByRole('button', { name: 'إرسال للاعتماد', exact: true }).click();
        // The page refreshes after saving, so wait for the pending notice that the server renders.
        stage = 'pending-notice';
        await page.getByText('تعديل ينتظر الاعتماد', { exact: true }).waitFor();
        await page.reload();
        await page.getByText('تعديل ينتظر الاعتماد', { exact: true }).waitFor();
        // What learners see has not changed yet.
        assert.equal(await page.locator('.account-trainer-view').getByText('مدرب الاختبار المعتمد').count(), 0);
        await page.close();
        current = null;
        const reviewer = await pageFor('training');
        current = reviewer;
        stage = 'review-list';
        await reviewer.goto(appOrigin + '/admin/training/trainers');
        await reviewer.getByRole('heading', { name: /طلبات تعديل ملفات المدربين/ }).waitFor();
        await reviewer.getByText('مدرب الاختبار المعتمد').first().waitFor();
        stage = 'approve';
        await reviewer.getByRole('button', { name: 'اعتماد', exact: true }).first().click();
        await reviewer.getByRole('alertdialog', { name: 'اعتماد تعديل الملف؟' }).getByRole('button', { name: 'اعتماد التعديل', exact: true }).click();
        // Approving removes the request from the list, so the empty state is the visible result.
        await reviewer.getByText('لا توجد طلبات بانتظار الاعتماد', { exact: false }).waitFor();
        await reviewer.close();
        current = null;
        stage = 'approved-view';
        const again = await pageFor('trainer');
        current = again;
        await again.goto(appOrigin + '/account');
        await again.locator('.account-trainer-view').getByText('مدرب الاختبار المعتمد').waitFor();
        await again.getByText('معتمد', { exact: true }).first().waitFor();
        await again.close();
        current = null;
      } catch (error) {
        let visible = '';
        try { visible = current ? (await current.locator('[role=status],[role=alert],.form-error').allInnerTexts()).join(' / ').slice(0, 300) : ''; } catch { /* page already closed */ }
        console.log(`INFO profile-trainer-stage ${stage} url=${current ? new URL(current.url()).pathname : '-'} ${String(error.message).split('\n')[0].slice(0, 240)} notes=${JSON.stringify(notes).slice(0, 500)} visible=${JSON.stringify(visible)}`);
        throw error;
      }
    });
    if (process.env.RAZ_PRODUCT_MODULES_ENABLED === 'true') {
      active = 'product-learning-journeys';
      const { checkProductBrowser } = await import('./check-product-browser.mjs');
      await checkProductBrowser({ appOrigin, pageFor, rpc, caseOf, eventually, course, trainer });
      // Package 13 (د): one connected journey per role at 360 and 1280 with strict axe, digits and layout guards, and the denial matrix.
      active = 'role-journeys';
      const { checkRoleJourneys } = await import('./check-role-journeys.mjs');
      await checkRoleJourneys({ appOrigin, pageFor, rpc, caseOf, eventually, sql, course, trainer });
    }
    assert.deepEqual(cspViolations, [], `Content-Security-Policy violations: ${[...new Set(cspViolations)].slice(0, 5).join(', ')}`);
    console.log(`BROWSER_QA ${JSON.stringify({ scope: 'disposable local Auth; not hosted QA or Arabic screen-reader acceptance',
      cases: passed, viewport_widths: [320, 360], failures: 0 })}`);
  } catch (error) {
    // Fixed case labels only: Playwright errors may contain sensitive state.
    const kind = error instanceof Error && /^[a-zA-Z]+$/.test(error.name) ? error.name : 'Error';
    // The first 300 characters of the message make a failure diagnosable from the log; whitespace is collapsed and anything that looks like a
    // token (JWT, long key-like run) is masked first, because the log is public.
    const detail = error instanceof Error ? error.message.replace(/\s+/g, ' ').replace(/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, '[jwt]').replace(/[A-Za-z0-9_-]{32,}/g, '[masked]').slice(0, 300) : '';
    throw new Error(`Disposable HTTP browser failed: ${active}:${kind}${detail ? ` — ${detail}` : ''}`);
  } finally {
    for (const context of contexts) await context.close().catch(() => {});
    await browser?.close();
    await run('certutil', ['-D', '-d', `sql:${nss}`, '-n', nickname]);
  }
}

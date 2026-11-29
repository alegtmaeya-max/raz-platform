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

const run = promisify(execFile);
async function eventually(check) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await pause(100);
  }
  throw new Error('Browser expectation timed out');
}

export async function checkTrainingBrowser({ appOrigin, apiOrigin, publicKey, sessions, operatorSession, certificate }) {
  if (process.env.GITHUB_ACTIONS !== 'true' || appOrigin !== 'http://127.0.0.1:3000'
    || !['http://127.0.0.1:54321', 'http://localhost:54321'].includes(apiOrigin)) {
    throw new Error('Disposable HTTP browser guard rejected');
  }
  let active = 'certificate-trust';
  let passed = 0;
  const contexts = [];
  const roleContexts = new Map();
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
    const trainer = await save('trainer', { display_name: 'مدرب اختبار المتصفح', bio: '', specialty: '',
      user_id: sessions.trainer.user.id, active: true });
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
    const offeringPath = `/admin/training/offerings/${offering.id}?tab=details`;
    const page = await pageFor('training');
    // Required fields include the visible word "مطلوب" in their accessible
    // label. Match the field name while retaining that assistive information.
    const title = page.getByLabel('اسم الدورة');
    const courseForm = page.locator('form').filter({ has: title });
    const saved = async form => eventually(async () => await form.getAttribute('data-training-dirty') !== 'true');
    const discard = async form => {
      page.once('dialog', dialog => dialog.accept());
      await form.getByRole('button', { name: 'التراجع عن التعديلات', exact: true }).click();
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
    await caseOf('leave-draft-cancel-and-confirm', async () => {
      await title.fill('مسودة قبل المغادرة');
      const courses = page.getByRole('navigation', { name: 'أقسام إدارة التدريب' }).getByRole('link', { name: 'الدورات', exact: true });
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
      await page.goto(appOrigin + offeringPath);
      const capacity = page.getByLabel('عدد المقاعد');
      const settings = page.locator('form').filter({ has: capacity });
      await capacity.fill('21');
      const version = await settings.locator('[name="expected_version"]').inputValue();
      await page.getByRole('tab', { name: 'الجلسات والمدربون', exact: true }).click();
      await page.getByText('إضافة مدرب جديد', { exact: true }).click();
      await page.getByLabel('اسم المدرب').fill('مدرب إضافي من المتصفح');
      await page.getByRole('button', { name: 'إضافة المدرب', exact: true }).click();
      await eventually(async () => await page.locator('.training-inline-create').getAttribute('open') === null);
      await page.getByRole('tab', { name: 'المواعيد والتسجيل', exact: true }).click();
      assert.equal(await capacity.inputValue(), '21');
      assert.equal(await settings.getAttribute('data-training-dirty'), 'true');
      assert.equal(await settings.locator('[name="expected_version"]').inputValue(), version);
      await settings.getByRole('button', { name: 'حفظ موعد الدورة وإعداداتها', exact: true }).click();
      await saved(settings);
      await page.reload();
      assert.equal(await capacity.inputValue(), '21');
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
      page.once('dialog', dialog => dialog.accept());
      await page.getByRole('button', { name: 'نشر صفحة الدورة الآن', exact: true }).click();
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
      await assigned.getByText('جلسة اختبار المتصفح', { exact: true }).waitFor();
      const other = await pageFor('unassigned');
      await other.goto(`${appOrigin}/trainer/offerings/${offering.id}`);
      await other.getByText('الصفحة غير موجودة', { exact: true }).waitFor();
    });
    if (process.env.RAZ_PRODUCT_MODULES_ENABLED === 'true') {
      active = 'product-learning-journeys';
      const { checkProductBrowser } = await import('./check-product-browser.mjs');
      await checkProductBrowser({ appOrigin, pageFor, rpc, caseOf, eventually, course, trainer });
    }
    console.log(`BROWSER_QA ${JSON.stringify({ scope: 'disposable local Auth; not hosted QA or Arabic screen-reader acceptance',
      cases: passed, viewport_widths: [320, 360], failures: 0 })}`);
  } catch (error) {
    // Fixed case labels only: Playwright errors may contain sensitive state.
    const kind = error instanceof Error && /^[a-zA-Z]+$/.test(error.name) ? error.name : 'Error';
    throw new Error(`Disposable HTTP browser failed: ${active}:${kind}`);
  } finally {
    for (const context of contexts) await context.close().catch(() => {});
    await browser?.close();
    await run('certutil', ['-D', '-d', `sql:${nss}`, '-n', nickname]);
  }
}

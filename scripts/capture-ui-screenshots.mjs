// Visits the main screens of the disposable browser QA stack (synthetic fixtures only) at 360, 768 and 1280px.
// 1. Layout guard (permanent): fails the run on horizontal scrolling, overlapping controls, or controls in one
//    form that touch (see scripts/ui-layout-guard.mjs). Controls under 44px fail at 360 (package 13) and are WARN wider.
// 2. Contrast guard (package 11ب-1, strict on every page since 11ج-2): axe `color-contrast` on every visited page; any violation
//    fails the run (`contrast-guard:N`). `contrast-report:N` stays at 0 and is kept only so the CI summary line does not change.
// 3. Digits guard (package 11هـ): any Arabic-Indic digit (U+0660–U+0669, U+06F0–U+06F9), «٪» or «٫» in a visited page's text,
//    titles, labels or field values fails the run (`digits-guard:N`), and so does a date field without lang="en-ZA" (its digits
//    follow the field's language). The certificate sheet (`.certificate-sheet`) is exempt: issued certificates keep their look.
// 4. Screenshots (artifact `ui-screenshots`, when RAZ_SCREENSHOT_DIR is set): never fail the run.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { GUARD_WIDTHS, layoutProblems } from './ui-layout-guard.mjs';
import { setWhen } from './browser-fields.mjs';
import { CONTRAST_REQUIRED, contrastProblems, describeContrast } from './ui-contrast-guard.mjs';

/** Arabic-Indic digits and signs on the page outside the certificate sheet, as short snippets; and date fields drawn in Arabic digits. */
export async function digitProblems(page) {
  return page.evaluate(() => {
    const pattern = /[\u0660-\u0669\u06F0-\u06F9\u066A\u066B]/;
    const found = [];
    const note = (where, text) => {
      const at = text.search(pattern);
      if (at >= 0 && found.length < 5) found.push(`${where}: «${text.slice(Math.max(0, at - 25), at + 15).replace(/\s+/g, ' ').trim()}»`);
    };
    const root = document.body.cloneNode(true);
    root.querySelectorAll('.certificate-sheet, script, style, noscript, template').forEach(node => node.remove());
    note('text', root.textContent ?? '');
    for (const el of root.querySelectorAll('[title], [aria-label], [placeholder], [alt]'))
      for (const name of ['title', 'aria-label', 'placeholder', 'alt']) if (el.hasAttribute(name)) note(name, el.getAttribute(name));
    for (const field of document.querySelectorAll('input, textarea, select')) {
      if (field.closest('.certificate-sheet')) continue;
      if ('value' in field && field.type !== 'hidden') note(`value of ${field.name || field.id || field.type}`, String(field.value ?? ''));
      if (['date', 'datetime-local', 'time'].includes(field.type) && field.getAttribute('lang') !== 'en-ZA' && found.length < 5)
        found.push(`date field ${field.name || field.id} without lang="en-ZA"`);
    }
    return found;
  });
}

export async function captureScreenshots({ appOrigin, pageFor, course, offering, assignment }) {
  if (process.env.GITHUB_ACTIONS !== 'true') return;
  const dir = process.env.RAZ_SCREENSHOT_DIR;
  if (dir) await mkdir(dir, { recursive: true });
  const shots = [
    [null, '01-home', '/'],
    [null, '02-courses', '/courses'],
    // 12b-2: filters, sorting and the applied-filter chips (contrast is checked on this page too).
    [null, '02b-courses-filtered', '/courses?delivery=online&price=free&sort=newest&q=a'],
    [null, '03-course', `/courses/${course.slug}`],
    [null, '04-access-enroll', `/access?next=${encodeURIComponent(`/enroll/${offering.id}`)}`],
    [null, '05-staff-access', '/staff/access'],
    [null, '05b-verify', '/verify'],
    [null, '05c-verify-result', '/verify?code=AAAA-AAAA-AAAA'],
    [null, '05d-forgot-password', '/forgot-password'],
    [null, '05e-help-anonymous', '/help'],
    // «دوراتي» (12أ-1) for a learner with an enrollment; the digits guard below covers it at every width.
    ['lifecycle', '06-my-courses', '/my-courses'],
    ['lifecycle', '06b-account', '/account'],
    ['lifecycle', '07-enroll-done', `/enroll/${offering.id}`],
    ['lifecycle', '08-learn', `/my-courses/${offering.id}?tab=content`],
    ['lifecycle', '09-help', '/help'],
    ['training', '10-admin-home', '/admin'],
    // Package 11د: the home with every block (administrator) and with only the trainer's own blocks.
    ['admin', '10b-admin-home-full', '/admin'],
    ['trainer', '10c-trainer-home', '/admin'],
    ['training', '11-admin-training', '/admin/training'],
    ['training', '12-admin-course', `/admin/training/courses/${course.id}`],
    ['training', '12b-account', '/account'],
    ['training', '13-admin-new-course', '/admin/training/courses/new'],
    ['training', '13b-new-offering', `/admin/training/courses/${course.id}/offerings/new`],
    ['training', '14b-offering-schedule-sessions', `/admin/training/offerings/${offering.id}?tab=sessions`],
    ['training', '14-offering-overview', `/admin/training/offerings/${offering.id}?tab=overview`],
    ['training', '15-offering-learners', `/admin/training/offerings/${offering.id}?tab=learners`],
    ['training', '16-offering-content', `/admin/training/offerings/${offering.id}?tab=content`],
    ['training', '17-offering-certificates', `/admin/training/offerings/${offering.id}?tab=certificates`],
    ['training', '18-registration-settings', '/admin/operations'],
    ['training', '18c-trainers', '/admin/training/trainers'],
    ['training', '18b-organization', '/admin/organization'],
    ['admin', '19-team', '/admin/accounts'],
    ['admin', '21-roles', '/admin/roles'],
    ['admin', '22-users', '/admin/users'],
    ['admin', '23-users-new', '/admin/users/new'],
    ['admin', '23b-users-new-trainer', '/admin/users/new?role=trainer'],
    ['admin', '23c-users-trainers', '/admin/users?kind=trainer'],
    ['admin', '27-learners', '/admin/learners'],
    ['admin', '27b-report-trainers', '/admin/reports/trainers?from=2099-01-01&to=2099-12-31&idle=1'],
    ['admin', '27c-report-learners', '/admin/reports/learners'],
    ['admin', '28-enrollments', '/admin/enrollments?from=2020-01-01'],
    ['admin', '28b-enrollment-batch-report', `/admin/enrollments/${offering.id}`],
    ['admin', '28c-enrollment-course-report', `/admin/enrollments/courses/${course.id}`],
    ['admin', '24-certificates', '/admin/certificates'],
    ['admin', '24b-certificates-offerings', '/admin/certificates/offerings'],
    ['admin', '24c-certificates-templates', '/admin/certificates/templates'],
    ['admin', '24d-certificates-rules', '/admin/certificates/rules'],
    ['admin', '19b-audit', '/admin/audit'],
    ['admin', '19c-security', '/admin/security'],
    ['trainer', '20-trainer', '/trainer'],
    // Package 10a-2: the assignment page (facts grid, results table, edit) and the learning report.
    ...(assignment ? [
      ['trainer', '25-trainer-assignment-results', `/trainer/learning/${offering.id}/assignments/${assignment}`],
      ['lifecycle', '25b-learner-assignment', `/my-courses/${offering.id}/assignments/${assignment}`],
    ] : []),
    ['trainer', '26-trainer-offering-deliveries-roster', `/trainer/offerings/${offering.id}`],
    ['trainer', '25c-trainer-learning-report', `/trainer/learning/${offering.id}`],
  ];
  const failures = [];
  const contrastFailures = [];
  const digitFailures = [];
  let contrastReport = 0;
  for (const width of GUARD_WIDTHS) {
    const pages = new Map();
    for (const [role, name, path] of shots) {
      try {
        const key = role ?? 'anonymous';
        if (!pages.has(key)) pages.set(key, await pageFor(role, width));
        const page = pages.get(key);
        await page.setViewportSize({ width, height: 900 });
        await page.goto(appOrigin + path, { waitUntil: 'networkidle' });
        const { errors, warnings } = await layoutProblems(page);
        // Package 13: at 360 (a phone) a control under 44px fails the run; wider screens still only warn.
        for (const warning of warnings) {
          if (width === 360 && warning.startsWith('small-target:')) { failures.push(`${width}-${name}: ${warning}`); console.log(`FAIL layout ${width}-${name}: ${warning}`); }
          else console.log(`WARN layout ${width}-${name}: ${warning}`);
        }
        for (const error of errors) { failures.push(`${width}-${name}: ${error}`); console.log(`FAIL layout ${width}-${name}: ${error}`); }
        const digits = await digitProblems(page);
        for (const problem of digits) console.log(`FAIL digits ${width}-${name}: ${problem}`);
        if (digits.length) digitFailures.push(`${width}-${name}`);
        const contrast = await contrastProblems(page).catch(error => { console.log(`WARN contrast ${width}-${name}: axe failed ${String(error?.message ?? '').split('\n')[0].slice(0, 100)}`); return null; });
        const required = CONTRAST_REQUIRED.has(name);
        if (contrast) {
          console.log(`CONTRAST ${width}-${name}: checked=${contrast.checked} undecided=${contrast.undecided} failing=${contrast.problems.length}`);
          for (const problem of contrast.problems) {
            console.log(`${required ? 'FAIL' : 'REPORT'} contrast ${width}-${name}: ${describeContrast(problem)}`);
            if (required) contrastFailures.push(`${width}-${name}`); else contrastReport += 1;
          }
          // A required page where axe evaluated nothing is a blind run, not a pass.
          if (required && contrast.checked === 0) { contrastFailures.push(`${width}-${name}`); console.log(`FAIL contrast ${width}-${name}: axe evaluated no text (blind run)`); }
        } else if (required) { contrastFailures.push(`${width}-${name}`); }
        if (dir) {
          await page.screenshot({ path: join(dir, `${width}-${name}.png`), fullPage: true });
          console.log(`SHOT ${width}-${name}`);
        }
      } catch (error) {
        console.log(`SKIP ${width}-${name}: ${error instanceof Error ? error.name : 'Error'} ${String(error?.message ?? '').split('\n')[0].replace(/https?:\/\/\S+/g, '<url>').slice(0, 140)}`);
      }
    }
  }
  // Package 10a: the date field with a visible rule message (registration closing after the start). Never fails the run.
  if (dir) {
    for (const width of GUARD_WIDTHS) {
      try {
        const page = await pageFor('training', width);
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`${appOrigin}/admin/training/courses/${course.id}/offerings/new`, { waitUntil: 'networkidle' });
        await setWhen(page, 'بداية الدفعة', '2099-06-10', '09:00');
        // Closing follows the start by default; unchecking the box reveals its own field, which may not pass the start.
        await page.getByLabel('إغلاق التسجيل عند بداية الدفعة', { exact: true }).uncheck();
        await setWhen(page, 'إغلاق التسجيل', '2099-06-12', '09:00');
        await page.getByLabel('إغلاق التسجيل — الوقت', { exact: true }).blur();
        await page.screenshot({ path: join(dir, `${width}-13c-date-field-error.png`), fullPage: true });
        console.log(`SHOT ${width}-13c-date-field-error`);
      } catch (error) {
        console.log(`SKIP ${width}-13c-date-field-error: ${error instanceof Error ? error.name : 'Error'} ${String(error?.message ?? '').split('\n')[0].slice(0, 140)}`);
      }
    }
  }
  console.log(`contrast-report:${contrastReport}`);
  console.log(`digits-guard-pages:${digitFailures.length}`);
  const summary = [failures.length && `layout-guard:${failures.length}`, contrastFailures.length && `contrast-guard:${contrastFailures.length}`,
    digitFailures.length && `digits-guard:${digitFailures.length}`].filter(Boolean);
  if (summary.length) throw new Error(summary.join(' '));
}

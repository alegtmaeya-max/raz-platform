// Captures full-page screenshots of the main screens from the disposable browser
// QA stack (synthetic fixtures only) for visual review of the UX refresh.
// Failures are logged and never fail the acceptance run.
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function captureScreenshots({ appOrigin, pageFor, course, offering }) {
  const dir = process.env.RAZ_SCREENSHOT_DIR;
  if (!dir || process.env.GITHUB_ACTIONS !== 'true') return;
  await mkdir(dir, { recursive: true });
  const shots = [
    [null, '01-home', '/'],
    [null, '02-courses', '/courses'],
    [null, '03-course', `/courses/${course.slug}`],
    [null, '04-access-enroll', `/access?next=${encodeURIComponent(`/enroll/${offering.id}`)}`],
    [null, '05-staff-access', '/staff/access'],
    ['lifecycle', '06-my-courses', '/my-courses'],
    ['lifecycle', '07-enroll-done', `/enroll/${offering.id}`],
    ['lifecycle', '08-learn', `/my-courses/${offering.id}/learn`],
    ['training', '10-admin-home', '/admin'],
    ['training', '11-admin-training', '/admin/training'],
    ['training', '12-admin-course', `/admin/training/courses/${course.id}`],
    ['training', '13-admin-new-course', '/admin/training/courses/new'],
    ['training', '14-offering-overview', `/admin/training/offerings/${offering.id}?tab=publish`],
    ['training', '15-offering-learners', `/admin/training/offerings/${offering.id}?tab=learners`],
    ['training', '16-offering-attendance', `/admin/training/offerings/${offering.id}?tab=attendance`],
    ['training', '17-offering-activities', `/admin/training/offerings/${offering.id}?tab=activities`],
    ['training', '18-registration-settings', '/admin/operations'],
    ['admin', '19-team', '/admin/accounts'],
    ['trainer', '20-trainer', '/trainer'],
  ];
  for (const width of [1280, 390]) {
    const pages = new Map();
    for (const [role, name, path] of shots) {
      try {
        const key = role ?? 'anonymous';
        if (!pages.has(key)) pages.set(key, await pageFor(role, width));
        const page = pages.get(key);
        await page.goto(appOrigin + path, { waitUntil: 'networkidle' });
        await page.screenshot({ path: join(dir, `${width === 1280 ? 'desktop' : 'mobile'}-${name}.png`), fullPage: true });
        if (process.env.RAZ_SCREENSHOT_LOG === '1') {
          const file = join(dir, `${width === 1280 ? 'desktop' : 'mobile'}-${name}.jpg`);
          await page.screenshot({ path: file, fullPage: true, type: 'jpeg', quality: 55 });
          const data = (await readFile(file)).toString('base64');
          for (let i = 0; i < data.length; i += 60000) console.log(`IMG ${width}-${name} ${i / 60000} ${data.slice(i, i + 60000)}`);
        }
        console.log(`SHOT ${width}-${name}`);
      } catch (error) {
        console.log(`SKIP screenshot ${width}-${name}: ${error instanceof Error ? error.name : 'Error'}`);
      }
    }
  }
}

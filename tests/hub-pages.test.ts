import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=(path:string)=>readFileSync(new URL(`../${path}`,import.meta.url),'utf8');

test('the settings hub and the reports entry check the session and each page keeps its own permission',()=>{
  assert.match(read('src/app/admin/settings/page.tsx'),/requireStaff\(\)/);
  assert.match(read('src/app/admin/reports/page.tsx'),/requireStaff\(\)/);
  // the hub only links; the pages behind it still guard themselves
  assert.match(read('src/app/admin/reports/learners/page.tsx'),/requireStaff\('registrations\.manage'\)/);
  assert.match(read('src/app/admin/reports/trainers/page.tsx'),/requireStaff\('training\.manage'\)/);
  assert.match(read('src/app/admin/audit/page.tsx'),/requireStaff\('audit\.view'\)/);
});

test('the three report pages show the same tabs and mark their own tab',()=>{
  for(const [path,current] of [['src/app/admin/reports/learners/page.tsx','/admin/reports/learners'],['src/app/admin/reports/trainers/page.tsx','/admin/reports/trainers'],['src/app/admin/audit/page.tsx','/admin/audit']])
    assert.ok(read(path).includes(`current="${current}"`),path);
});

test('the section tabs are links that mark the current page, and a single page shows no bar',()=>{
  const source=read('src/components/ui/section-tabs.tsx');
  assert.match(source,/tabs\.length < 2\) return null/);
  assert.match(source,/aria-current=\{tab\.href === current \? 'page' : undefined\}/);
});

test('the training frame has no menu bar of its own; the batch list shows its status views as links',()=>{
  assert.ok(!read('src/components/training/frame.tsx').includes('training-nav'));
  assert.match(read('src/app/admin/enrollments/page.tsx'),/<SectionTabs label="عروض الدفعات"/);
  assert.ok(!read('src/app/admin/enrollments/page.tsx').includes("name: 'status'"));
});

test('the batch page opens with one summary (status, dates, seats, trainers, next step) instead of a context bar and a journey strip',()=>{
  const page=read('src/app/admin/training/offerings/[id]/page.tsx');
  assert.match(page,/<BatchSummary /);
  assert.ok(!page.includes('training-context-bar')&&!page.includes('<CourseJourney'));
  // it only reads what the page already loaded, and the missing-requirement link comes from the publication checks
  assert.match(page,/publication=\{canPublish \? \{ ready: readiness\.ready/);
  const summary=read('src/components/training/batch-summary.tsx');
  assert.match(summary,/aria-label="ملخص الدفعة"/);
  assert.match(summary,/لم يُسند مدرب/);
  assert.match(summary,/الخطوة التالية/);
});

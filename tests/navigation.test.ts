import {test} from 'node:test';
import assert from 'node:assert/strict';
import {availablePages,staffNavLinks,reportLinks,settingsLinks,firstReportHref,SETTINGS_PAGES,trainerNavLinks,learnerNavLinks,showLearnerSection,PROFILE_LINK} from '../src/lib/access/navigation';
import {PERMISSIONS} from '../src/lib/access/permissions';

const ctx=(roles:string[],permissions:string[]=[])=>({roles,permissions});
const hrefs=(items:Array<{href:string}>)=>items.map((item)=>item.href);

test('every staff sidebar carries the profile link above account security',()=>{
  for(const context of [ctx(['system_admin']),ctx(['training_admin'],['training.manage']),ctx(['support'],['support.reply']),ctx(['trainer'],['trainer.portal'])]){
    const links=hrefs(staffNavLinks(context,true));
    assert.ok(links.includes('/account'));assert.ok(links.indexOf('/account')<links.indexOf('/admin/security'));
  }
  const trainer=hrefs(trainerNavLinks());assert.ok(trainer.indexOf('/account')>=0&&trainer.indexOf('/account')<trainer.indexOf('/admin/security'));
  assert.equal(PROFILE_LINK.label,'ملفي الشخصي');
});

test('«الصفحات المتاحة لي» is exactly the sidebar without the profile page and the public site link, for each role',()=>{
  const cases:Array<[string,ReturnType<typeof ctx>]>=[['system_admin',ctx(['system_admin'])],['training_admin',ctx(['training_admin'],['training.manage','certificates.issue','registrations.manage','settings.manage','legal.manage'])],
    ['support',ctx(['support'],['support.reply'])],['trainer',ctx(['trainer'],['trainer.portal'])],['users',ctx(['custom'],['users.view','audit.view'])]];
  for(const product of [true,false])for(const [name,context] of cases){
    const sidebar=staffNavLinks(context,product).filter((item)=>item.href!=='/account'&&item.href!=='/').map((item)=>item.label);
    assert.deepEqual(availablePages({...context,staff_verified:true},product).map((item)=>item.label),sidebar,`${name} product=${product}`);
  }
});

test('a learner sees only learner pages; nothing administrative leaks',()=>{
  const learner=availablePages({roles:[],permissions:[],staff_verified:false},true);
  assert.deepEqual(hrefs(learner),['/my-courses','/my-courses/certificates','/help']);
  assert.deepEqual(hrefs(availablePages({roles:[],permissions:[]},false)),['/my-courses']);
  assert.deepEqual(hrefs(learnerNavLinks(false)),['/my-courses']);
  assert.ok(!hrefs(learner).some((href)=>href.startsWith('/admin')||href.startsWith('/trainer')));
});

test('pages follow the permissions: a support-only account has no training or user pages; a system administrator has every section',()=>{
  const support=hrefs(availablePages({...ctx(['support'],['support.reply']),staff_verified:true},true));
  assert.ok(support.includes('/admin/support'));assert.ok(!support.includes('/admin/training')&&!support.includes('/admin/users')&&!support.includes('/trainer'));
  const admin=hrefs(availablePages({...ctx(['system_admin']),staff_verified:true},true,1));
  for(const href of ['/admin','/admin/training','/admin/certificates','/admin/support','/trainer','/admin/learners','/admin/enrollments','/admin/reports','/admin/settings','/admin/security','/my-courses'])assert.ok(admin.includes(href),href);
  assert.ok(PERMISSIONS.length>0);
});

test('the learner section follows one rule: an account with a staff role sees it only after enrolling; a roleless account always does',()=>{
  assert.equal(showLearnerSection([],0),true);
  assert.equal(showLearnerSection(['trainer'],0),false);
  assert.equal(showLearnerSection(['trainer'],1),true);
  assert.equal(showLearnerSection(['system_admin','trainer'],0),false);
  const staff=ctx(['training_admin'],['training.manage']);
  assert.ok(!hrefs(staffNavLinks(staff,true,0)).includes('/my-courses'));
  assert.ok(hrefs(staffNavLinks(staff,true,2)).includes('/my-courses'));
  assert.ok(!hrefs(trainerNavLinks(0)).includes('/my-courses'));
  assert.ok(hrefs(trainerNavLinks(1)).includes('/my-courses'));
  assert.ok(!hrefs(availablePages({...staff,staff_verified:true},true,0)).includes('/my-courses'));
  assert.ok(hrefs(availablePages({...staff,staff_verified:true},true,1)).includes('/my-courses'));
  // the sidebar and the profile page list stay identical in both states
  for(const count of [0,3]){
    const sidebar=staffNavLinks(staff,true,count).filter((item)=>item.href!=='/account'&&item.href!=='/').map((item)=>item.label);
    assert.deepEqual(availablePages({...staff,staff_verified:true},true,count).map((item)=>item.label),sidebar);
  }
  // a roleless learner keeps every learner page with no enrolments yet
  assert.deepEqual(hrefs(availablePages({roles:[],permissions:[]},true,0)),['/my-courses','/my-courses/certificates','/help']);
});

test('the staff sidebar is grouped: training, then the centre (reports and settings as one door each); every old route still opens',()=>{
  const admin=staffNavLinks(ctx(['system_admin']),true,1);
  const bySection=(key:string)=>admin.filter((item)=>item.section===key).map((item)=>item.label);
  assert.deepEqual(bySection('operations'),['الدورات','التسجيل والدفعات','المتدربون','الشهادات','الدعم']);
  assert.deepEqual(bySection('center'),['التقارير','الإعدادات']);
  assert.equal(admin.find((item)=>item.href==='/admin/support')?.label,'الدعم');
  assert.equal(admin.find((item)=>item.href==='/admin/reports')?.label,'التقارير');
  assert.equal(admin.find((item)=>item.href==='/admin/settings')?.label,'الإعدادات');
  // the old per-report and per-setting entries are not separate sidebar rows any more
  const sidebar=hrefs(admin);
  for(const href of ['/admin/reports/trainers','/admin/reports/learners','/admin/audit','/admin/organization','/admin/operations','/admin/about','/admin/legal','/admin/users','/admin/roles'])assert.ok(!sidebar.includes(href),href);
  // …but the hubs keep them highlighted and reachable
  const reportsEntry=admin.find((item)=>item.href==='/admin/reports');
  assert.deepEqual(reportsEntry?.also?.map((page)=>page.href),['/admin/audit']);
  assert.deepEqual(reportLinks(ctx(['system_admin']),true).map((link)=>link.href),['/admin/reports/trainers','/admin/reports/learners','/admin/audit']);
  assert.deepEqual(settingsLinks(ctx(['system_admin']),true).map((link)=>link.href),['/admin/organization','/admin/operations','/admin/about','/admin/legal','/admin/users','/admin/roles']);
  for(const link of settingsLinks(ctx(['system_admin']),true))assert.ok(SETTINGS_PAGES.some((page)=>page.href===link.href),`${link.href} is covered by the back link and the active state`);
  assert.equal(admin.find((item)=>item.href==='/admin/training')?.label,'الدورات');
  assert.equal(admin.find((item)=>item.href==='/admin/enrollments')?.label,'التسجيل والدفعات');
  // the trainer workspace link sits outside every group, right after home
  assert.deepEqual(admin.slice(0,2).map((item)=>item.href),['/admin','/trainer']);
  assert.equal(admin.find((item)=>item.href==='/trainer')?.section,undefined);
  assert.ok(!admin.some((item)=>item.label==='الدورات والمواعيد'||item.label==='الدورات والتسجيل'||item.label==='رسائل المتدربين'));
});

test('the reports hub follows each report’s own permission; a trainer-only account sees none',()=>{
  const reports=(context:ReturnType<typeof ctx>,product=true)=>reportLinks(context,product).map((link)=>link.href);
  assert.deepEqual(reports(ctx(['training_admin'],['training.manage','registrations.manage'])),['/admin/reports/trainers','/admin/reports/learners']);
  assert.deepEqual(reports(ctx(['custom'],['training.manage'])),['/admin/reports/trainers']);
  assert.deepEqual(reports(ctx(['custom'],['registrations.manage'])),['/admin/reports/learners']);
  assert.deepEqual(reports(ctx(['custom'],['registrations.manage']),false),[]);
  assert.deepEqual(reports(ctx(['custom'],['audit.view'])),['/admin/audit']);
  assert.deepEqual(reports(ctx(['trainer'],['trainer.portal'])),[]);
  // the single sidebar entry exists exactly when there is something behind it, and opens the first tab
  const entry=(context:ReturnType<typeof ctx>,product=true)=>staffNavLinks(context,product).some((item)=>item.href==='/admin/reports');
  assert.equal(entry(ctx(['custom'],['audit.view'])),true);
  assert.equal(entry(ctx(['custom'],['registrations.manage']),false),false);
  assert.equal(entry(ctx(['trainer'],['trainer.portal'])),false);
  assert.equal(firstReportHref(ctx(['custom'],['audit.view']),true),'/admin/audit');
  assert.equal(firstReportHref(ctx(['custom'],['training.manage','audit.view']),true),'/admin/reports/trainers');
  assert.equal(firstReportHref(ctx(['trainer'],['trainer.portal']),true),null);
});

test('the settings hub lists only what the person may open, and the sidebar entry exists only when there is something behind it',()=>{
  const pages=(context:ReturnType<typeof ctx>,product=true)=>settingsLinks(context,product).map((link)=>link.href);
  assert.deepEqual(pages(ctx(['custom'],['users.view'])),['/admin/users']);
  assert.deepEqual(pages(ctx(['custom'],['roles.manage','legal.manage'])),['/admin/about','/admin/legal','/admin/roles']);
  assert.deepEqual(pages(ctx(['custom'],['registrations.manage']),false),[]);
  assert.deepEqual(pages(ctx(['support'],['support.reply'])),[]);
  const entry=(context:ReturnType<typeof ctx>,product=true)=>staffNavLinks(context,product).some((item)=>item.href==='/admin/settings');
  assert.equal(entry(ctx(['custom'],['users.view'])),true);
  assert.equal(entry(ctx(['support'],['support.reply'])),false);
  assert.equal(entry(ctx(['trainer'],['trainer.portal'])),false);
});

test('«اليوم» is the first entry and «الدورات» lists its own pages, so training pages need no second menu bar',()=>{
  const admin=staffNavLinks(ctx(['system_admin']),true,1);
  assert.deepEqual(admin[0],{href:'/admin',label:'اليوم',icon:'home'});
  const training=admin.find((item)=>item.href==='/admin/training');
  assert.deepEqual(training?.children?.map((child)=>child.href),['/admin/training','/admin/training/courses','/admin/training/trainers','/admin/training/categories']);
  assert.ok(training?.children?.find((child)=>child.href==='/admin/training/courses')?.also?.some((page)=>page.href==='/admin/training/offerings'));
  // the pages list and the profile page list stay equal: children are not separate entries
  assert.ok(!hrefs(availablePages({...ctx(['system_admin']),staff_verified:true},true,1)).includes('/admin/training/trainers'));
});

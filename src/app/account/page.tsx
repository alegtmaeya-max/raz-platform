import Link from 'next/link';
import { requireLearner } from '@/lib/access/server';
import { availablePages, showLearnerSection } from '@/lib/access/navigation';
import { actionNames } from '@/lib/access/action-labels';
import { productModulesEnabled } from '@/lib/product/config';
import { parseOwnProfile } from '@/lib/profile/server';
import { makkahDate } from '@/components/training/display';
import { ProfileForm } from './profile-form';
import { TrainerProfileForm } from './trainer-profile-form';
import { requestAccountClosure, withdrawAccountClosure } from './actions';
import { ActionForm } from '@/components/product/action-form';
import '@/components/product/product.css';
import './account.css';
export const metadata = { title: 'ملفي الشخصي', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

const STATUS_LABEL = { approved: 'معتمد', pending: 'بانتظار الاعتماد', returned: 'أُعيد للتعديل' } as const;
const GROUP_LABEL: Record<string, string> = {
  training: 'التدريب', learning: 'التعلّم', certificates: 'الشهادات', support: 'الدعم', users: 'المستخدمون', roles: 'الأدوار', audit: 'المتابعة', settings: 'الإعدادات', finance: 'المالية', trainer: 'المدرب',
};
const num = (value: number) => value.toLocaleString('ar-SA-u-nu-latn');

export default async function AccountPage() {
  const { db, context } = await requireLearner('/account');
  const { data, error } = await db.rpc('profile_read');
  const profile = error ? null : parseOwnProfile(data);
  if (!profile) throw new Error('Profile could not be loaded');
  const product = productModulesEnabled();
  const enrollments = profile.learner.active + profile.learner.completed + profile.learner.cancelled;
  const showLearner = showLearnerSection(context.roles, enrollments);
  const pages = availablePages(context, product, enrollments);
  const staff = profile.is_staff;
  const trainer = profile.trainer;
  const groups = new Map<string, string[]>();
  for (const permission of profile.permissions) groups.set(permission.group, [...(groups.get(permission.group) ?? []), permission.label]);
  const bundle = profile.user;
  // Staff and trainer accounts are closed by an administrator; a learner may ask from here.
  const closure = !staff && !profile.roles.length ? await db.rpc('account_closure_status') : null;
  const closureAt = closure && !closure.error ? (closure.data as { requested_at?: string } | null)?.requested_at : undefined;
  return <main id="main" tabIndex={-1}>
    <section className="account-hero"><div className="container learner-hero-inner">
      <div><span className="eyebrow">حسابي</span><h1>ملفي الشخصي</h1><p>بياناتك وأدوارك والصفحات المتاحة لك في مكان واحد.</p></div>
    </div></section>
    <div className="container section account-body">
      <section className="panel account-panel" aria-labelledby="account-basics"><h2 id="account-basics">بياناتي</h2>
        <ProfileForm name={bundle.full_name ?? ''} email={bundle.email ?? ''} phone={bundle.phone ?? ''} />
        <p className="hint account-created">أُنشئ الحساب في {makkahDate(bundle.created_at)}</p>
      </section>

      <section className="panel account-panel" aria-labelledby="account-roles"><h2 id="account-roles">أدواري وصلاحياتي</h2>
        {profile.roles.length ? <ul className="account-roles">{profile.roles.map((role) => <li key={role.name}><strong>{role.label}</strong>{role.description && <p className="hint">{role.description}</p>}</li>)}</ul>
          : <p><strong>حساب متدرب</strong></p>}
        {profile.permissions.length > 0 && <details className="account-permissions"><summary>ما الذي يمكنني فعله؟ ({num(profile.permissions.length)})</summary>
          {[...groups].map(([group, labels]) => <div key={group}><h3>{GROUP_LABEL[group] ?? 'أخرى'}</h3><ul>{labels.map((label) => <li key={label}>{label}</li>)}</ul></div>)}</details>}
      </section>

      <section className="panel account-panel" aria-labelledby="account-pages"><h2 id="account-pages">الصفحات المتاحة لي</h2>
        <nav aria-label="الصفحات المتاحة لي"><ul className="account-pages">{pages.map((page) => <li key={page.href}><Link href={page.href}>{page.label}</Link></li>)}</ul></nav>
      </section>

      {showLearner && <section className="panel account-panel" aria-labelledby="account-learner"><h2 id="account-learner">دوراتي وشهاداتي</h2>
        <dl className="account-counts">
          <div><dt>تسجيلات جارية</dt><dd>{num(profile.learner.active)}</dd></div>
          <div><dt>دورات مكتملة</dt><dd>{num(profile.learner.completed)}</dd></div>
          <div><dt>تسجيلات ملغاة</dt><dd>{num(profile.learner.cancelled)}</dd></div>
          <div><dt>شهاداتي</dt><dd>{num(profile.learner.certificates)}</dd></div>
        </dl>
        <p className="account-links"><Link className="button secondary" href="/my-courses">دوراتي</Link>{product && <Link className="button secondary" href="/my-courses/certificates">شهاداتي</Link>}</p>
      </section>}

      {trainer && <section className="panel account-panel" aria-labelledby="account-trainer"><h2 id="account-trainer">ملفي كمدرب</h2>
        <p>لديك {num(trainer.assigned_offerings)} {trainer.assigned_offerings === 1 ? 'دفعة مسندة' : 'دفعات مسندة'}. <Link href="/trainer">فتح مساحة المدرب</Link></p>
        <p className="account-status"><span className={`role-badge${trainer.profile.status === 'approved' ? '' : ' disabled'}`}>{STATUS_LABEL[trainer.profile.status]}</span>
          {!trainer.profile.active && <span className="role-badge disabled">غير فعّال</span>}</p>
        <h3>ما يراه المتدربون الآن</h3>
        <dl className="account-trainer-view"><div><dt>الاسم</dt><dd>{trainer.profile.display_name}</dd></div>
          <div><dt>التخصص</dt><dd>{trainer.profile.specialty || '—'}</dd></div>
          <div><dt>النبذة</dt><dd className="training-preserve">{trainer.profile.bio || '—'}</dd></div></dl>
        {trainer.returned && <div className="account-returned" role="note"><strong>أعاد المسؤول ملفك للتعديل</strong><p>{trainer.returned.reason || 'يرجى مراجعة ملفك وتحديثه ثم إرساله مجددًا'}</p></div>}
        {trainer.pending && <div className="account-pending" role="note"><strong>تعديل ينتظر الاعتماد</strong>
          <p>أُرسل في {makkahDate(trainer.pending.submitted_at ?? '')}. لا يظهر للمتدربين قبل الاعتماد.</p></div>}
        <h3>{trainer.pending ? 'استبدال التعديل المنتظر' : 'تعديل ملفي المعروض'}</h3>
        <TrainerProfileForm key={`${trainer.profile.version}-${trainer.returned?.id ?? ''}`}
          name={(trainer.pending ?? trainer.returned ?? trainer.profile).display_name} specialty={(trainer.pending ?? trainer.returned ?? trainer.profile).specialty}
          bio={(trainer.pending ?? trainer.returned ?? trainer.profile).bio} pendingExists={Boolean(trainer.pending)} />
      </section>}

      {staff && <section className="panel account-panel" aria-labelledby="account-staff"><h2 id="account-staff">عملي في المنصة</h2>
        <p><Link className="button secondary" href="/admin">لوحة التحكم</Link></p>
        <h3>آخر إجراءاتي</h3>
        {profile.recent_actions.length ? <ul className="account-actions">{profile.recent_actions.map((item, index) => <li key={`${item.created_at}-${index}`}>
          <span>{actionNames[item.action] ?? 'إجراء إداري'}</span><time dateTime={item.created_at}>{makkahDate(item.created_at)}</time></li>)}</ul>
          : <p className="hint">لا توجد إجراءات مسجلة باسمك بعد.</p>}
      </section>}

      <section className="panel account-panel" aria-labelledby="account-security"><h2 id="account-security">الأمان</h2>
        <p className="account-links">
          {staff && <Link className="button secondary" href="/admin/security">أمان الحساب وكلمة المرور</Link>}
          {!staff && <Link className="button secondary" href="/forgot-password">تغيير كلمة المرور</Link>}
        </p>
        {!staff && <p className="hint">يصلك رابط على بريدك الإلكتروني لاختيار كلمة مرور جديدة.</p>}
      </section>

      {closure && !closure.error && <section className="panel account-panel" aria-labelledby="account-closure"><h2 id="account-closure">إلغاء الحساب</h2>
        <p>{closureAt ? <>أرسلت طلب إلغاء حسابك في {makkahDate(closureAt)}. تراجعه إدارة المركز، ويمكنك سحبه قبل تنفيذه.</>
          : 'تستطيع طلب إلغاء حسابك. تراجع إدارة المركز الطلب، ثم تحذف الحساب، أو تؤرشفه إن كانت له سجلات يلزم حفظها مثل الشهادات.'}</p>
        <ActionForm action={closureAt ? withdrawAccountClosure : requestAccountClosure} label={closureAt ? 'سحب الطلب' : 'طلب إلغاء الحساب'}
          confirm={closureAt ? undefined : { title: 'طلب إلغاء الحساب', lead: 'سيصل طلبك إلى إدارة المركز لإلغاء حسابك.', confirmLabel: 'إرسال الطلب' }}>
          {!closureAt && <label>السبب (اختياري)<textarea name="note" rows={3} maxLength={500}/></label>}
        </ActionForm>
      </section>}
    </div>
  </main>;
}

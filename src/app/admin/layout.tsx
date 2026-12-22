import { requireStaff } from '@/lib/access/server';
import { hasPermission, roleLabel } from '@/lib/access/types';
import { staffNavLinks } from '@/lib/access/navigation';
import { readEnrollmentCount } from '@/lib/access/enrollment-count';
import { productModulesEnabled } from '@/lib/product/config';
import { signOut } from '@/lib/access/actions';
import { WorkspaceSidebar } from '@/components/workspace-sidebar';
import { SettingsBackLink } from '@/components/settings-back-link';
import '@fontsource/readex-pro/arabic-400.css';
import '@fontsource/readex-pro/arabic-500.css';
import '@fontsource/readex-pro/arabic-600.css';
import '@fontsource/readex-pro/latin-400.css';
import '@fontsource/readex-pro/latin-500.css';
import '@fontsource/readex-pro/latin-600.css';
import '@fontsource/noto-naskh-arabic/arabic-400.css';
import '@fontsource/noto-naskh-arabic/arabic-500.css';
import './workspace.css';
import './workspace-v2.css';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'مساحة فريق راز' };
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { context, db } = await requireStaff();
  const canSearch = hasPermission(context, 'training.manage') || hasPermission(context, 'registrations.manage') || hasPermission(context, 'users.view');
  const links = staffNavLinks(context, productModulesEnabled(), await readEnrollmentCount(db));
  return <main id="main" tabIndex={-1} className="workspace">
    <WorkspaceSidebar title="لوحة تحكم راز" eyebrow="مساحة العمل" description={context.roles.map((r) => roleLabel(context, r)).join('، ')} label="أقسام مساحة العمل" links={links}>
      <form action={signOut}><button className="button secondary">تسجيل الخروج</button></form>
    </WorkspaceSidebar><div className="workspace-content">
      <header className="workspace-top">
        {canSearch ? <form method="get" action="/admin/search" role="search" className="workspace-quick-search"><label className="visually-hidden" htmlFor="quick-search">بحث سريع</label>
          <input id="quick-search" type="search" name="q" placeholder="بحث سريع: دورة، متدرب، عضو فريق" autoComplete="off" maxLength={100} /></form> : <span />}
        <p className="workspace-top-date">{new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { timeZone: 'Asia/Riyadh', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date())}</p>
      </header>
      <div className="workspace-page"><SettingsBackLink />{children}</div></div>
  </main>;
}

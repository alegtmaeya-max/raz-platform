import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/access/server';
import { settingsLinks, type SettingsHubLink } from '@/lib/access/navigation';
import { productModulesEnabled } from '@/lib/product/config';
import { PageHeader } from '@/components/ui/page-header';
export const metadata = { title: 'الإعدادات' };
export const dynamic = 'force-dynamic';

const GROUPS: Array<{ key: SettingsHubLink['group']; title: string }> = [{ key: 'center', title: 'المركز' }, { key: 'team', title: 'الفريق والأدوار' }];

/** One door to every settings page. The pages keep their routes and their own permission checks; this list only shows what the person may open. */
export default async function SettingsHub() {
  const { context } = await requireStaff();
  const links = settingsLinks(context, productModulesEnabled());
  if (!links.length) redirect('/admin');
  return <>
    <PageHeader title="الإعدادات" description="بيانات المركز، وما يراه المتدرب عند التسجيل، ومن يدخل لوحة التحكم وماذا يستطيع." />
    {GROUPS.map(({ key, title }) => {
      const items = links.filter((link) => link.group === key);
      return items.length ? <section key={key} className="ui-hub-group" aria-labelledby={`hub-${key}`}>
        <h2 id={`hub-${key}`}>{title}</h2>
        <ul className="ui-hub-grid">{items.map((link) => <li key={link.href}>
          <Link href={link.href} prefetch={false}><strong>{link.label}</strong><span>{link.description}</span></Link>
        </li>)}</ul>
      </section> : null;
    })}
  </>;
}

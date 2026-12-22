import Link from 'next/link';
import { readRoles } from '@/lib/access/roles-server';
import { PERMISSIONS, permissionsByGroup } from '@/lib/access/permissions';
import { count, formatNumber } from '@/lib/format/plural';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button';
import { DataTable, NameCell, RowLink, type Column } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { RowActions } from '@/components/ui/row-actions';
import { SectionTabs } from '@/components/ui/section-tabs';
import { teamLinks } from '@/lib/access/navigation';
export const metadata = { title: 'الأدوار والصلاحيات' };
type Role = Awaited<ReturnType<typeof readRoles>>['roles'][number];

export default async function RolesPage() {
  const { roles, context } = await readRoles('roles.manage');
  const has = (role: Role, key: string) => role.name === 'system_admin' || role.permissions.includes(key);
  const columns: Column<Role>[] = [
    { key: 'name', label: 'الدور', cell: r => <NameCell primary={<RowLink href={`/admin/roles/${encodeURIComponent(r.name)}`}>{r.label}</RowLink>} secondary={r.description || undefined} /> },
    { key: 'kind', label: 'النوع', cell: r => <span className="ui-badges"><Badge tone={r.is_system ? 'info' : 'neutral'}>{r.is_system ? 'دور أساسي' : 'دور مخصص'}</Badge>{!r.active && <Badge tone="warning">معطّل</Badge>}</span> },
    { key: 'members', label: 'الأعضاء', align: 'end', cell: r => <span className="num">{count(r.holders, 'member')}</span> },
    { key: 'permissions', label: 'الصلاحيات', align: 'end', cell: r => <span className="num">{formatNumber(PERMISSIONS.filter(p => has(r, p.key)).length)} من {formatNumber(PERMISSIONS.length)}</span> },
    { key: 'actions', label: 'الإجراءات', hideLabel: true, align: 'end', cell: r => <RowActions><ButtonLink variant="ghost" size="sm" href={`/admin/roles/${encodeURIComponent(r.name)}`}>{r.name === 'system_admin' ? 'عرض' : 'تعديل'}</ButtonLink></RowActions> },
  ];
  return <>
    <PageHeader title="الأدوار والصلاحيات" total={roles.length} action={<ButtonLink href="/admin/roles/new">دور جديد</ButtonLink>}
      description={<>تُمنح الأدوار للأشخاص من صفحة <Link href="/admin/accounts">الفريق والصلاحيات</Link>.</>} />
    <SectionTabs label="الفريق والأدوار" tabs={teamLinks(context)} current="/admin/roles" />
    {!context.mfa_recent && <div className="notice workspace-note"><p>سجّل الدخول مجددًا قبل تعديل دور.</p><Link href="/staff/access">تسجيل الدخول</Link></div>}
    <DataTable caption="الأدوار وعدد أعضاء كل دور" columns={columns} rows={roles} rowKey={r => r.name}
      empty={<EmptyState text="لا توجد أدوار بعد." action={<ButtonLink href="/admin/roles/new">دور جديد</ButtonLink>} />} />
    <section className="ui-matrix-section" aria-labelledby="matrix-heading">
      <h2 id="matrix-heading">ماذا يستطيع كل دور؟</h2>
      <div className="ui-table-card"><div className="ui-matrix-scroll" role="region" aria-label="مصفوفة الصلاحيات" tabIndex={0}>
        <table className="ui-matrix">
          <caption className="visually-hidden">الصلاحيات التي يملكها كل دور</caption>
          <thead><tr><th scope="col">الصلاحية</th>{roles.map(r => <th scope="col" key={r.name} data-align="center">{r.label}</th>)}</tr></thead>
          {permissionsByGroup().map(group => <tbody key={group.group}>
            <tr className="ui-matrix-group"><th scope="colgroup" colSpan={roles.length + 1}>{group.label}</th></tr>
            {group.items.map(p => <tr key={p.key}>
              <th scope="row"><span>{p.label}</span><small>{p.description}</small></th>
              {roles.map(r => <td key={r.name} data-align="center">{has(r, p.key) ? <><span aria-hidden="true" className="ui-yes">✓</span><span className="visually-hidden">نعم</span></> : <><span aria-hidden="true" className="ui-no">—</span><span className="visually-hidden">لا</span></>}</td>)}
            </tr>)}
          </tbody>)}
        </table>
      </div></div>
    </section>
  </>;
}

import Link from 'next/link';
import { requireStaff } from '@/lib/access/server';
import { hasPermission } from '@/lib/access/types';
import { productModulesEnabled } from '@/lib/product/config';
import { QUICK_SEARCH_MIN, QUICK_SEARCH_PER_GROUP, parseQuickSearch, quickSearchReady } from '@/lib/access/quick-search';
import { courseSearchHref } from '@/lib/training/course-search';
import { userSearchHref } from '@/lib/admin-users/input';
import { formatNumber } from '@/lib/format/plural';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
export const metadata = { title: 'البحث' };
export const dynamic = 'force-dynamic';
type Hit = { href: string; title: string; hint?: string };
type Group = { key: string; label: string; hits: Hit[]; total: number; all: string; failed: boolean };

export default async function QuickSearchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { db, context } = await requireStaff();
  const q = parseQuickSearch((await searchParams).q);
  const ready = quickSearchReady(q);
  const groups: Group[] = [];
  if (ready) {
    const attempts: Array<Promise<Group | null>> = [];
    if (hasPermission(context, 'training.manage')) attempts.push((async (): Promise<Group> => {
      const { data, error } = await db.rpc('training_course_page', { search_text: q, filter_status: '', filter_category_id: null, page_number: 1, page_size: QUICK_SEARCH_PER_GROUP });
      const courses = Array.isArray(data?.courses) ? data.courses as Array<{ id: string; title: string; status: string }> : [];
      return { key: 'courses', label: 'الدورات', total: Number.isSafeInteger(data?.total) ? data.total : courses.length, failed: Boolean(error || !data), all: courseSearchHref({ q, status: '', category: '' }),
        hits: courses.map(c => ({ href: `/admin/training/courses/${c.id}`, title: c.title, hint: c.status === 'published' ? 'منشورة' : c.status === 'archived' ? 'مؤرشفة' : 'مسودة' })) };
    })());
    if (hasPermission(context, 'registrations.manage') && productModulesEnabled()) attempts.push((async (): Promise<Group> => {
      const { data, error } = await db.rpc('learners_list', { search_text: q, course_filter: null, offering_filter: null, status_filter: '', cursor_name: null, cursor_id: null, page_size: QUICK_SEARCH_PER_GROUP });
      const rows = Array.isArray(data?.learners) ? data.learners as Array<{ user_id: string; full_name: string | null; email: string | null }> : [];
      return { key: 'learners', label: 'المتدربون', total: Number.isSafeInteger(data?.total) ? data.total : rows.length, failed: Boolean(error || !data), all: `/admin/learners?q=${encodeURIComponent(q)}`,
        hits: rows.map(l => ({ href: `/admin/learners/${l.user_id}`, title: l.full_name || l.email || 'حساب دون اسم', hint: l.full_name ? l.email ?? undefined : undefined })) };
    })());
    if (hasPermission(context, 'users.view')) attempts.push((async (): Promise<Group> => {
      const { data, error } = await db.rpc('admin_users_search', { search_text: q, kind: 'staff', role_filter: '', status_filter: 'all', page_number: 1, page_size: QUICK_SEARCH_PER_GROUP });
      const rows = Array.isArray(data?.users) ? data.users as Array<{ user_id: string; full_name: string | null; email: string | null }> : [];
      return { key: 'team', label: 'الفريق والحسابات', total: Number.isSafeInteger(data?.total) ? data.total : rows.length, failed: Boolean(error || !data), all: userSearchHref({ q, kind: 'staff' }),
        hits: rows.map(u => ({ href: `/admin/users/${u.user_id}`, title: u.full_name || u.email || 'حساب دون اسم', hint: u.full_name ? u.email ?? undefined : undefined })) };
    })());
    for (const group of await Promise.all(attempts)) if (group) groups.push(group);
  }
  const found = groups.reduce((sum, g) => sum + g.hits.length, 0);
  return <>
    <PageHeader title="البحث" description={ready ? `نتائج البحث عن «${q}» في الأقسام المتاحة لك.` : 'ابحث عن دورة أو متدرب أو عضو في الفريق.'} />
    <form method="get" action="/admin/search" role="search" className="quick-search-page">
      <label className="ui-field ui-field-search"><span>كلمة البحث</span><input type="search" name="q" defaultValue={q} placeholder="اسم، بريد، أو عنوان دورة" autoComplete="off" maxLength={100} /></label>
      <button type="submit" className="button">بحث</button>
    </form>
    {!ready && q.length > 0 && <p className="hint" role="status">اكتب {formatNumber(QUICK_SEARCH_MIN)} أحرف على الأقل.</p>}
    {ready && groups.length === 0 && <EmptyState text="لا توجد أقسام للبحث فيها بصلاحياتك الحالية." />}
    {ready && groups.length > 0 && found === 0 && !groups.some(g => g.failed) && <EmptyState text="لا نتائج مطابقة. جرّب كلمة أقصر أو جزءًا من الاسم." />}
    {ready && groups.map(group => <section key={group.key} className="panel quick-search-group" aria-labelledby={`qs-${group.key}`}>
      <div className="quick-search-head"><h2 id={`qs-${group.key}`}>{group.label}</h2>{group.total > 0 && <span className="hint num">{formatNumber(group.total)}</span>}</div>
      {group.failed ? <p className="hint" role="status">تعذّر البحث في هذا القسم الآن. أعد المحاولة بعد قليل.</p>
        : group.hits.length === 0 ? <p className="hint">لا نتائج في هذا القسم.</p>
        : <ul className="quick-search-list">{group.hits.map(hit => <li key={hit.href}><Link prefetch={false} href={hit.href}><strong>{hit.title}</strong>{hit.hint && <span className="hint">{hit.hint}</span>}</Link></li>)}</ul>}
      {group.total > group.hits.length && <Link prefetch={false} className="quick-search-more" href={group.all}>عرض كل النتائج ({formatNumber(group.total)})</Link>}
    </section>)}
  </>;
}

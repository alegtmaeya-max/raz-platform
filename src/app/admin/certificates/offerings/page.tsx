import Link from 'next/link';
import { formatRange } from '@/lib/format/range';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/access/server';
import { formatMakkahDate } from '@/lib/catalog-data';
import { productModulesEnabled } from '@/lib/product/config';
import { OFFERING_PAGE_SIZE, isOfferingOverviewList } from '@/lib/product/certificate-admin';
import { CertificateHelp, CertificateTabs, Pager } from '@/components/product/certificate-admin-parts';
import '@/components/users/user-admin.css';
export const metadata = { title: 'الشهادات حسب الدفعة' };
export const dynamic = 'force-dynamic';

export default async function CertificateOfferingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!productModulesEnabled()) notFound();
  const { db } = await requireStaff('certificates.issue');
  const raw = (await searchParams).page;
  const text = typeof raw === 'string' ? raw : '';
  const page = /^\d{1,6}$/.test(text) ? Math.max(1, Number(text)) : 1;
  const { data, error } = await db.rpc('certificate_offerings', { page_number: page, page_size: OFFERING_PAGE_SIZE });
  if (error || !isOfferingOverviewList(data)) throw new Error('Certificate offerings could not be loaded');
  const number = (n: number) => n.toLocaleString('ar-SA-u-nu-latn');
  return <>
    <div className="page-heading"><span className="eyebrow">التدريب</span><h1>الدفعات والمؤهلون</h1>
      <p>الدفعات التي فيها متدربون مؤكدون، الأحدث انتهاءً أولًا. افتح الدفعة لترى من يستوفي الشروط وتصدر الشهادات.</p></div>
    <CertificateTabs current="offerings" />
    <CertificateHelp />
    <div className="user-table">{data.rows.length ? data.rows.map((o) => <article className="panel user-row" key={o.id}>
      <h2><Link className="user-link" href={`/admin/certificates/offerings/${o.id}`}>{o.course_title}</Link></h2>
      <p>{formatRange(o.starts_at, o.ends_at)}</p>
      <div className="user-meta">
        <span className={`role-badge ${o.ended ? '' : 'disabled'}`}>{o.ended ? 'انتهت' : 'لم تنتهِ بعد'}</span>
        <span>المتدربون: {number(o.enrolled)}</span><span>صادرة: {number(o.issued)}</span>
        {o.ready > 0 && <strong>جاهزة للإصدار: {number(o.ready)}</strong>}
      </div>
    </article>) : <p className="panel">لا توجد دفعات فيها متدربون مؤكدون بعد.</p>}</div>
    <Pager page={data.page} pageSize={data.page_size} total={data.total} href={(p) => (p > 1 ? `/admin/certificates/offerings?page=${p}` : '/admin/certificates/offerings')} />
  </>;
}

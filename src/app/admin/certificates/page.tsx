import Link from 'next/link';
import { count } from '@/lib/format/plural';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/access/server';
import { formatMakkahDate } from '@/lib/catalog-data';
import { productModulesEnabled } from '@/lib/product/config';
import { formatCertificateCode } from '@/lib/product/certificates';
import {
  CERTIFICATE_PAGE_SIZE, certificateSearchHref, isCertificateFilters, isCertificateList, parseCertificateSearch, type CertificateSearch,
} from '@/lib/product/certificate-admin';
import { CertificateHelp, CertificateTabs, Pager } from '@/components/product/certificate-admin-parts';
import '@/components/users/user-admin.css';
export const metadata = { title: 'الشهادات' };
export const dynamic = 'force-dynamic';

export default async function CertificatesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!productModulesEnabled()) notFound();
  const { db } = await requireStaff('certificates.issue');
  const search = parseCertificateSearch(await searchParams);
  const [list, filters] = await Promise.all([
    db.rpc('certificate_search', {
      search_text: search.q, course_filter: search.course || null, offering_filter: search.offering || null, status_filter: search.status,
      from_date: search.from || null, to_date: search.to || null, page_number: search.page, page_size: CERTIFICATE_PAGE_SIZE,
    }),
    db.rpc('certificate_filters'),
  ]);
  if (list.error || !isCertificateList(list.data) || filters.error || !isCertificateFilters(filters.data)) throw new Error('Certificates could not be loaded');
  const result = list.data, options = filters.data;
  const number = (n: number) => n.toLocaleString('ar-SA-u-nu-latn');
  const link = (patch: Partial<CertificateSearch>) => certificateSearchHref({ ...search, ...patch, page: patch.page ?? 1 });
  const offerings = search.course ? options.offerings.filter((o) => o.course_id === search.course) : options.offerings;
  const courseTitle = new Map(options.courses.map((c) => [c.id, c.title]));
  const filtered = Boolean(search.q || search.course || search.offering || search.status !== 'all' || search.from || search.to);
  const first = (result.page - 1) * result.page_size + 1;
  return <>
    <div className="page-heading"><span className="eyebrow">التدريب</span><h1>الشهادات</h1>
      <p>كل الشهادات الصادرة. ابحث، افتح الشهادة لرؤيتها وسجلها، أو انتقل إلى الدفعات لإصدار شهادات جديدة.</p></div>
    <CertificateTabs current="all" />
    <CertificateHelp />
    <form className="panel user-filters" action="/admin/certificates" method="get">
      <div><label htmlFor="cert-q">الاسم أو البريد أو الرقم أو الرمز</label><input id="cert-q" type="search" name="q" dir="auto" defaultValue={search.q} maxLength={160} /></div>
      <div><label htmlFor="cert-course">الدورة</label><select id="cert-course" name="course" defaultValue={search.course}><option value="">كل الدورات</option>
        {options.courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select></div>
      <div><label htmlFor="cert-offering">الدفعة</label><select id="cert-offering" name="offering" defaultValue={search.offering}><option value="">كل الدفعات</option>
        {offerings.map((o) => <option key={o.id} value={o.id}>{courseTitle.get(o.course_id) ?? 'دورة'}، {formatMakkahDate(o.starts_at)}</option>)}</select></div>
      <div><label htmlFor="cert-status">الحالة</label><select id="cert-status" name="status" defaultValue={search.status}>
        <option value="all">الكل</option><option value="issued">سارية</option><option value="revoked">ملغاة</option></select></div>
      <div><label htmlFor="cert-from">صدرت من</label><input id="cert-from" type="date" lang="en-ZA" name="from" defaultValue={search.from} /></div>
      <div><label htmlFor="cert-to">صدرت حتى</label><input id="cert-to" type="date" lang="en-ZA" name="to" defaultValue={search.to} /></div>
      <button className="button" type="submit">بحث</button>
      {filtered && <Link className="button secondary" href="/admin/certificates">مسح التصفية</Link>}
    </form>
    <div className="actions">
      <a className="button secondary" href={certificateSearchHref({ offering: search.offering, status: search.status }, '/admin/certificates/export')}>تصدير السجل CSV</a>
    </div>
    <p className="hint" aria-live="polite">
      {result.rows.length ? `عرض ${number(first)}–${number(first + result.rows.length - 1)} من ${count(result.total, 'certificate')}` : 'لا توجد شهادات مطابقة.'}
      {' '}سارية: {number(result.issued)}، ملغاة: {number(result.revoked)}
    </p>
    <div className="user-table">{result.rows.map((c) => <article className="panel user-row" key={c.id}>
      <h2><Link className="user-link" href={`/admin/certificates/${c.id}`}>{c.learner_name || 'متدرب'}</Link></h2>
      <p>{c.course_title}، {formatMakkahDate(c.starts_at)}{c.email && <>، <bdi>{c.email}</bdi></>}</p>
      <div className="user-meta">
        <span className={`role-badge ${c.status === 'issued' ? '' : 'disabled'}`}>{c.status === 'issued' ? 'سارية' : 'ملغاة'}</span>
        {c.certificate_number && <code dir="ltr">{c.certificate_number}</code>}
        <code dir="ltr">{formatCertificateCode(c.verification_code)}</code>
        <span className="hint">صدرت {formatMakkahDate(c.issued_at)}</span>
      </div>
    </article>)}</div>
    <Pager page={result.page} pageSize={result.page_size} total={result.total} href={(page) => link({ page })} />
  </>;
}

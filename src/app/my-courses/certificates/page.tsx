import Link from 'next/link';
import { formatMakkahDate } from '@/lib/catalog-data';
import { readMyCertificates } from '@/lib/product/certificate-server';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'شهاداتي' };
export default async function MyCertificates() {
  const certificates = await readMyCertificates();
  return <main id="main" tabIndex={-1} className="container section">
    <p><Link href="/my-courses">العودة إلى دوراتي</Link></p>
    <h1>شهاداتي</h1>
    {certificates.length ? <div className="course-grid">{certificates.map(c => <article className="panel" key={c.id}>
      <h2>{c.snapshot.course_title}</h2>
      <p>{c.status === 'issued' ? `صادرة في ${formatMakkahDate(c.issued_at, true)}` : `ملغاة في ${formatMakkahDate(c.revoked_at ?? c.issued_at, true)}`}</p>
      {c.status === 'issued' && <div className="actions"><Link className="button" href={`/my-courses/certificates/${c.id}`}>عرض الشهادة وطباعتها</Link>
        <a className="button secondary" href={`/my-courses/certificates/${c.id}/pdf`}>تنزيل PDF</a></div>}
    </article>)}</div> : <div className="empty"><h2>لا توجد شهادات بعد</h2><p>تظهر الشهادة هنا بعد إتمام متطلبات الدورة واعتماد الإدارة لها.</p></div>}
  </main>;
}

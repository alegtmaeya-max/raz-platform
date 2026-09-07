import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getCourse } from '@/lib/catalog';
export const dynamic = 'force-dynamic';
export default async function CoursePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { course, offerings, failed } = await getCourse(slug);
  if (failed) throw new Error('Could not load course');
  if (!course) notFound();
  return <main id="main" className="container section"><Link href="/courses">العودة إلى الدورات</Link><div className="page-heading"><span className="eyebrow">مركز راز للتدريب</span><h1>{course.title}</h1><p className="lead">{course.summary}</p></div><div className="detail-grid"><section className="panel"><h2>ماذا ستتعلم؟</h2><ul className="outcomes">{course.outcomes.map((outcome, i) => <li key={i}>{outcome}</li>)}</ul></section><section className="panel"><h2>الدفعات القادمة</h2>{offerings.length ? offerings.map((offering) => <div className="offering" key={offering.id}><h3>{new Intl.DateTimeFormat('ar-SA', { dateStyle: 'long', timeZone: 'Asia/Riyadh', calendar: 'gregory' }).format(new Date(offering.starts_at))}</h3><p>{offering.delivery_mode === 'online' ? 'عن بُعد' : 'حضوري'}</p><strong>{new Intl.NumberFormat('ar-SA', { style: 'currency', currency: 'SAR' }).format(offering.price_halalas / 100)}</strong><p className="hint">التسجيل الإلكتروني غير متاح بعد.</p></div>) : <p>سيُعلن موعد الدفعة القادمة هنا.</p>}</section></div></main>;
}

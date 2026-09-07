import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getCourse } from '@/lib/catalog';
export const dynamic = 'force-dynamic';
export default async function CoursePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { course, offerings, state } = await getCourse(slug);
  const retryUrl = `/courses/${encodeURIComponent(slug)}`;
  if (state === 'unconfigured' || state === 'error') return <main id="main" className="container section"><Link href="/courses">العودة إلى الدورات</Link><div className="empty" role="status"><h1>{state === 'unconfigured' ? 'تفاصيل الدورات غير متاحة حاليًا' : 'تعذر تحميل تفاصيل الدورة'}</h1><p>{state === 'unconfigured' ? 'خدمة عرض الدورات لم تُفعّل بعد. يرجى العودة لاحقًا.' : 'لم نتمكن من جلب تفاصيل الدورة الآن. يرجى المحاولة مرة أخرى بعد قليل.'}</p><a className="button secondary" href={retryUrl}>إعادة المحاولة</a></div></main>;
  if (!course) notFound();
  return <main id="main" className="container section"><Link href="/courses">العودة إلى الدورات</Link><div className="page-heading"><span className="eyebrow">مركز راز للتدريب</span><h1>{course.title}</h1><p className="lead">{course.summary}</p></div><div className="detail-grid"><section className="panel"><h2>ماذا ستتعلم؟</h2><ul className="outcomes">{course.outcomes.map((outcome, i) => <li key={i}>{outcome}</li>)}</ul></section><section className="panel"><h2>الدفعات القادمة</h2>{state === 'offerings_error' ? <div role="status"><p>تعذر تحميل مواعيد الدفعات. تفاصيل الدورة متاحة، ويمكنك إعادة المحاولة للاطلاع على المواعيد.</p><a className="button secondary" href={retryUrl}>إعادة المحاولة</a></div> : offerings.length ? offerings.map((offering) => <div className="offering" key={offering.id}><h3>{new Intl.DateTimeFormat('ar-SA', { dateStyle: 'long', timeZone: 'Asia/Riyadh', calendar: 'gregory' }).format(new Date(offering.starts_at))}</h3><p>{offering.delivery_mode === 'online' ? 'عن بُعد' : 'حضوري'}</p><strong>{new Intl.NumberFormat('ar-SA', { style: 'currency', currency: 'SAR' }).format(offering.price_halalas / 100)}</strong><p className="hint">التسجيل الإلكتروني غير متاح بعد.</p></div>) : <p>سيُعلن موعد الدفعة القادمة هنا.</p>}</section></div></main>;
}

import type { ReactNode } from 'react';
import type { OfferingContext } from '@/lib/training/types';
import { STATUS_LABELS } from '@/lib/training/types';
import { formatDateTime, westernDigits } from '@/lib/format/locale';
const dates = { format: formatDateTime };
export function OfferingOverview({ value, tabs }: { value: OfferingContext; tabs?: ReactNode }) {
  const { course, offering, sessions, trainers, enrollment, terms } = value;
  return <><div className="page-heading"><span className="eyebrow">{enrollment ? 'دورتي التدريبية' : 'الدفعة المسندة إليك'}</span><h1>{course.title}</h1><p>{course.summary}</p></div>
    {tabs}
    <div className="detail-grid"><section className="panel"><h2>تفاصيل الدفعة</h2><p>{STATUS_LABELS[offering.status]}</p><p>البداية: {dates.format(new Date(offering.starts_at))}</p><p>النهاية: {dates.format(new Date(offering.ends_at))}</p><p className="hint">جميع المواعيد بتوقيت مكة المكرمة</p><p>{offering.delivery_mode === 'online' ? 'تدريب عن بُعد' : 'تدريب حضوري'}{offering.delivery_mode === 'in_person' && offering.location && ` — ${offering.location}`}</p>
      {trainers.length > 0 && <><h3>فريق التدريب</h3><ul>{trainers.map(t => <li key={t.id}>{t.display_name}{t.specialty ? ` — ${t.specialty}` : ''}</li>)}</ul></>}
      {offering.status === 'archived' && enrollment && <p className="notice">هذه الدفعة مؤرشفة. يبقى سجل تسجيلك وتفاصيله متاحًا لك.</p>}
    </section><section className="panel"><h2>{enrollment ? 'شروط تسجيلك المحفوظة' : 'متطلبات الإتمام'}</h2>{terms ? <>{enrollment && <p>اسم الدورة عند التسجيل: {terms.course_title}</p>}<p>الحضور المطلوب: {new Intl.NumberFormat('ar-SA-u-nu-latn', { maximumFractionDigits: 2 }).format(terms.attendance_threshold_bps / 100)}%</p><p style={{ whiteSpace: 'pre-wrap' }}>{westernDigits(terms.completion_requirements)}</p><p>رسوم الدفعة: {new Intl.NumberFormat('ar-SA-u-nu-latn', { style: 'currency', currency: 'SAR' }).format(terms.price_halalas / 100)}</p>{enrollment && <p className="hint">تعرض هنا نسخة الشروط المرتبطة بتسجيلك. قيمة الرسوم ليست إثبات دفع.</p>}</> : <p>لم تتوفر نسخة الشروط. يرجى التواصل مع إدارة التدريب.</p>}</section></div>
    <section className="panel" style={{ marginBlockStart: '1.5rem' }}><h2>جدول الجلسات</h2>{sessions.length ? <ol>{sessions.map(session => <li key={session.id} style={{ marginBlock: '1rem' }}><h3>{session.title}</h3><p>{dates.format(new Date(session.starts_at))} — {dates.format(new Date(session.ends_at))}</p></li>)}</ol> : <p>لا توجد جلسات مجدولة متاحة حاليًا.</p>}</section>
  </>;
}

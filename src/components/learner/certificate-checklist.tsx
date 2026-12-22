import Link from 'next/link';
import { certificateChecklist, type CardData } from '@/lib/learner/dashboard';

/** «ما تبقّى لشهادتك»: the eligibility verdict and each condition, read from certificate_eligibility (nothing is decided here). */
export function Checklist({ card, product }: { card: CardData; product: boolean }) {
  const c = card.certificate;
  if (c.certificate_id) return <section className="learner-cert" aria-label="شهادتك">
    <h3>شهادتك</h3><p>صدرت شهادتك لهذه الدورة.</p>{product && <Link className="button" href={`/my-courses/certificates/${c.certificate_id}`}>عرض الشهادة</Link>}</section>;
  const items = certificateChecklist(card);
  const verdict = !c.offering_ended ? 'قيد الدراسة' : c.eligible ? 'مؤهل للشهادة' : 'غير مؤهل للشهادة';
  const tone = !c.offering_ended ? 'neutral' : c.eligible ? 'success' : 'warning';
  return <section className="learner-cert" aria-label="ما تبقّى لشهادتك">
    <h3>ما تبقّى لشهادتك <span className={`badge ${tone}`}>{verdict}</span></h3>
    <ul className="learner-checklist">{items.map(item => <li key={item.key} data-state={item.ok === null ? 'pending' : item.ok ? 'met' : 'unmet'}>
      <span className="learner-check-mark" aria-hidden="true">{item.ok === null ? '…' : item.ok ? '✓' : '✗'}</span>
      <span><span className="visually-hidden">{item.ok === null ? 'قيد الدراسة: ' : item.ok ? 'مستوفى: ' : 'غير مستوفى: '}</span>{item.text}</span></li>)}</ul>
    {c.offering_ended && !c.eligible && items.every(item => item.ok !== false) && <p className="hint">يراجع المركز بقية الشروط قبل إصدار الشهادة.</p>}
  </section>;
}

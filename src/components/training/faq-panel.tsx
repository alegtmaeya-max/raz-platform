'use client';
import { useActionState } from 'react';
import { saveCourseFaq } from '@/lib/training/content-actions';
import { MAX_FAQ } from '@/lib/course-page-data';
import type { ProductResult } from '@/lib/product/types';

/** The course's FAQ: up to eight question/answer pairs, shown on the public course page. */
export function FaqPanel({ courseId, version, items }: { courseId: string; version: number; items: Array<{ q: string; a: string }> }) {
  const [state, action, pending] = useActionState<ProductResult, FormData>(saveCourseFaq, {});
  const rows = Array.from({ length: MAX_FAQ }, (_, i) => i);
  const shown = Math.min(MAX_FAQ, Math.max(2, items.length + 1));
  return <section className="panel training-editor-card" aria-labelledby="faq-admin-heading">
    <div className="training-section-heading"><div><h2 id="faq-admin-heading">الأسئلة الشائعة</h2>
      <p className="hint">اختيارية، وتظهر في صفحة الدورة العامة. حتى {MAX_FAQ} أسئلة؛ اترك الزوج فارغًا لتجاهله.</p></div></div>
    <form action={action} className="form-stack" aria-busy={pending}>
      <input type="hidden" name="course_id" value={courseId} /><input type="hidden" name="version" value={version} />
      {rows.slice(0, shown).map((i) => <FaqPair key={i} index={i} item={items[i]} pending={pending} />)}
      {shown < MAX_FAQ && <details className="training-edit"><summary>أسئلة إضافية</summary>
        <div className="form-stack">{rows.slice(shown).map((i) => <FaqPair key={i} index={i} item={items[i]} pending={pending} />)}</div></details>}
      <button className="button secondary" disabled={pending}>{pending ? 'جارٍ الحفظ…' : 'حفظ الأسئلة'}</button>
    </form>
    <div role="status" aria-live="polite">{state.error && <p className="form-error">{state.error}</p>}{state.message && <p>{state.message}</p>}</div>
  </section>;
}

function FaqPair({ index, item, pending }: { index: number; item?: { q: string; a: string }; pending: boolean }) {
  return <fieldset className="training-faq-pair">
    <legend>السؤال {index + 1}</legend>
    <label htmlFor={`faq-q-${index}`}>السؤال</label>
    <input id={`faq-q-${index}`} name={`q${index}`} defaultValue={item?.q ?? ''} maxLength={160} disabled={pending} />
    <label htmlFor={`faq-a-${index}`}>الجواب</label>
    <textarea id={`faq-a-${index}`} name={`a${index}`} defaultValue={item?.a ?? ''} maxLength={1000} rows={3} disabled={pending} />
  </fieldset>;
}

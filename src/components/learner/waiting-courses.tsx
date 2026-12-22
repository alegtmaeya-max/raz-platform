import Link from 'next/link';
import { formatMakkahDate } from '@/lib/catalog-data';
import type { CourseInterest } from '@/lib/learner/interest-data';
import { setCourseInterest } from '@/lib/learner/interest-actions';

/** «Courses waiting for a date»: the courses the learner asked to be told about, with one click to stop waiting. */
export function WaitingCourses({ items, notice }: { items: CourseInterest[]; notice?: string }) {
  if (!items.length && !notice) return null;
  return <section aria-labelledby="waiting-heading" className="learner-section">
    <h2 id="waiting-heading">دورات تنتظر موعدًا</h2>
    {notice && <p className="form-error" role="alert">{notice === 'limit' ? 'وصلت إلى الحد الأقصى من الدورات المنتظرة (30).' : 'تعذر حفظ طلبك الآن. حاول مرة أخرى بعد قليل.'}</p>}
    <ul className="learner-deadlines">{items.map((item) => <li key={item.course_id}>
      <div><Link href={`/courses/${encodeURIComponent(item.slug)}`}><strong>{item.title}</strong></Link>
        <span>{item.open_offering_id ? 'فُتح موعد للتسجيل الآن.' : <>طلبت إبلاغك في <time dateTime={item.created_at}>{formatMakkahDate(item.created_at)}</time></>}</span></div>
      <div className="learner-deadline-when">
        {item.open_offering_id && <Link className="button" href={`/enroll/${item.open_offering_id}`}>سجّل الآن</Link>}
        <form action={setCourseInterest}>
          <input type="hidden" name="course_id" value={item.course_id} /><input type="hidden" name="slug" value={item.slug} />
          <input type="hidden" name="return" value="/my-courses" /><input type="hidden" name="wanted" value="0" />
          <button className="button secondary" type="submit" aria-label={`إلغاء الاهتمام بدورة ${item.title}`}>إلغاء الاهتمام</button>
        </form>
      </div>
    </li>)}</ul>
  </section>;
}

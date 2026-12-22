import { setCourseInterest } from '@/lib/learner/interest-actions';

const NOTICE: Record<string, string> = {
  limit: 'وصلت إلى الحد الأقصى من الدورات المنتظرة (30). ألغِ اهتمامك بدورة من «دوراتي» ثم أعد المحاولة.',
  error: 'تعذر حفظ طلبك الآن. حاول مرة أخرى بعد قليل.',
};

/** «Notify me when a date opens» for a course without an open date, in its three states: visitor, signed in, and already waiting. */
export function InterestForm({ courseId, slug, interested, signedIn, returnTo, notice, compact = false }: {
  courseId: string; slug: string; interested: boolean; signedIn: boolean; returnTo: string; notice?: string; compact?: boolean;
}) {
  const hidden = <><input type="hidden" name="course_id" value={courseId} /><input type="hidden" name="slug" value={slug} /><input type="hidden" name="return" value={returnTo} /></>;
  return <div className={compact ? 'interest interest-compact' : 'interest'}>
    {notice && NOTICE[notice] && <p className="form-error" role="alert">{NOTICE[notice]}</p>}
    {interested ? <>
      <p className="interest-state" role="status">سُجّل اهتمامك بهذه الدورة، وتجدها في «دوراتي» تحت «دورات تنتظر موعدًا».</p>
      {!compact && <p className="hint">سيصلك إشعار بالبريد عند فتح موعد حين تُفعَّل خدمة الإشعارات.</p>}
      <form action={setCourseInterest}>{hidden}<input type="hidden" name="wanted" value="0" /><button className="button secondary" type="submit">إلغاء الاهتمام</button></form>
    </> : <form action={setCourseInterest}>{hidden}<input type="hidden" name="wanted" value="1" />
      <button className="button secondary" type="submit">أبلغني عند فتح موعد</button>
      {!signedIn && <p className="hint">تحتاج إلى حساب أو تسجيل الدخول، ثم تعود إلى هذه الدورة.</p>}
    </form>}
  </div>;
}

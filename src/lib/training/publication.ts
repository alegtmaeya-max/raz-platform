import type { TrainingCategory, TrainingCourse, TrainingOffering, TrainingSession, TrainingWorkspace } from './types';
import { formatDateTime } from '@/lib/format/locale';

export type PublicationCheck = {
  id: string;
  label: string;
  ready: boolean;
  href: string;
  detail: string;
  actionLabel: string;
};

/** Guidance from the saved workspace. The database still validates every publication atomically. */
export function publicationSummary(checks: PublicationCheck[]) {
  const missing = checks.filter((check) => !check.ready);
  return { ready: checks.length > 0 && missing.length === 0, complete: checks.length - missing.length, total: checks.length, missing, next: missing[0] ?? null };
}

export function coursePublicationChecks(course: TrainingCourse, categories: TrainingCategory[]): PublicationCheck[] {
  const href = `/admin/training/courses/${course.id}?tab=info`;
  const category = categories.find((item) => item.id === course.category_id);
  const outcomesReady = course.outcomes.length > 0 && course.outcomes.every((outcome) => outcome.trim().length > 0);
  return [
    { id: 'category', label: 'تصنيف الدورة', ready: Boolean(category?.active), href: `${href}&focus=category_id`, detail: category?.active ? category.name : 'اختر تصنيفًا مفعّلًا للدورة.', actionLabel: 'اختيار التصنيف' },
    { id: 'outcomes', label: 'مخرجات التعلّم', ready: outcomesReady, href: `${href}&focus=outcomes`, detail: outcomesReady ? 'مخرجات التعلّم محفوظة.' : 'أضف مخرجًا تعليميًا واحدًا على الأقل، واحذف الأسطر الفارغة.', actionLabel: 'إضافة المخرجات' },
    { id: 'audience', label: 'الفئة المستهدفة', ready: Boolean(course.audience.trim()), href: `${href}&focus=audience`, detail: course.audience.trim() ? 'الفئة المستهدفة محدّدة.' : 'حدّد لمن تقدّم هذه الدورة.', actionLabel: 'تحديد الفئة' },
    { id: 'course-status', label: 'حالة الدورة', ready: course.status === 'draft' || course.status === 'published', href: `/admin/training/courses/${course.id}?tab=publish`, detail: course.status === 'draft' ? 'تُنشر الدورة مع الدفعة عند تأكيد النشر.' : course.status === 'published' ? 'الدورة منشورة.' : 'الدورة مؤرشفة؛ أعدها إلى المسودة قبل النشر.', actionLabel: 'مراجعة حالة الدورة' },
  ];
}

function formatDate(value: string) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? `${formatDateTime(time)} بتوقيت مكة` : 'تاريخ غير صحيح';
}
function interval(item: Pick<TrainingSession, 'starts_at' | 'ends_at'>) {
  const start = Date.parse(item.starts_at);
  const end = Date.parse(item.ends_at);
  return { start, end, valid: Number.isFinite(start) && Number.isFinite(end) && start < end };
}
function overlaps(a: Pick<TrainingSession, 'starts_at' | 'ends_at'>, b: Pick<TrainingSession, 'starts_at' | 'ends_at'>) {
  const left = interval(a);
  const right = interval(b);
  return left.valid && right.valid && left.start < right.end && right.start < left.end;
}

function scheduleCheck(offering: TrainingOffering, data: TrainingWorkspace): PublicationCheck {
  const href = `/admin/training/offerings/${offering.id}?tab=sessions`;
  const base = { id: 'schedule', label: 'الجلسات ومواعيدها', href, actionLabel: 'تجهيز الجلسات' };
  const sessions = data.sessions.filter((session) => session.offering_id === offering.id && session.active);
  if (!sessions.length) return { ...base, ready: false, detail: 'أضف جلسة تدريب واحدة على الأقل.' };
  const range = interval(offering);
  if (!range.valid) return { ...base, ready: false, href: `/admin/training/offerings/${offering.id}?tab=overview`, actionLabel: 'تصحيح موعد الدفعة', detail: 'حدّد بداية ونهاية صحيحتين للدفعة قبل ترتيب الجلسات.' };
  const invalid = sessions.find((session) => !interval(session).valid);
  if (invalid) return { ...base, ready: false, actionLabel: 'تصحيح موعد الجلسة', detail: `موعد «${invalid.title}» غير صحيح؛ يجب أن تسبق البداية النهاية.` };
  const outside = sessions.find((session) => { const time = interval(session); return time.start < range.start || time.end > range.end; });
  if (outside) return { ...base, ready: false, actionLabel: 'تصحيح موعد الجلسة', detail: `جلسة «${outside.title}» خارج فترة الدفعة. اجعلها بين ${formatDate(offering.starts_at)} و${formatDate(offering.ends_at)}، أو عدّل موعد الدفعة.` };
  for (let index = 0; index < sessions.length; index++) {
    const conflict = sessions.slice(index + 1).find((session) => overlaps(sessions[index], session));
    if (conflict) return { ...base, ready: false, actionLabel: 'حل تعارض الجلسات', detail: `يتداخل موعد «${sessions[index].title}» مع «${conflict.title}». عدّل أحد الموعدين.` };
  }
  const assigned = new Set(data.assignments.filter((assignment) => assignment.offering_id === offering.id && assignment.active).map((assignment) => assignment.trainer_id));
  for (const assignment of data.assignments) {
    if (!assignment.active || assignment.offering_id === offering.id || !assigned.has(assignment.trainer_id)) continue;
    const otherOffering = data.offerings.find((item) => item.id === assignment.offering_id && (item.status === 'published' || item.status === 'closed'));
    if (!otherOffering) continue;
    const otherSessions = data.sessions.filter((session) => session.offering_id === otherOffering.id && session.active);
    const conflict = sessions.find((session) => otherSessions.some((other) => overlaps(session, other)));
    if (conflict) {
      const trainer = data.trainers.find((item) => item.id === assignment.trainer_id);
      return { ...base, ready: false, actionLabel: 'حل تعارض المدرب', detail: `موعد «${conflict.title}» يتعارض مع جلسة أخرى للمدرب ${trainer?.display_name ?? 'المسند'} في دفعة منشورة أو مغلقة. عدّل الموعد أو إسناد المدرب.` };
    }
  }
  return { ...base, ready: true, detail: 'الجلسات داخل فترة الدفعة، ولا يظهر تعارض في المواعيد المحفوظة.' };
}

/** Mirrors the six publishing requirement groups without changing any saved dates or status. */
export function offeringPublicationChecks(offering: TrainingOffering, course: TrainingCourse, data: TrainingWorkspace, now: number | Date = Date.now()): PublicationCheck[] {
  const detailHref = `/admin/training/offerings/${offering.id}?tab=overview`;
  const scheduleHref = `/admin/training/offerings/${offering.id}?tab=sessions`;
  const courseChecks = coursePublicationChecks(course, data.categories);
  const courseSummary = publicationSummary(courseChecks);
  const assignedIds = new Set(data.assignments.filter((assignment) => assignment.offering_id === offering.id && assignment.active).map((assignment) => assignment.trainer_id));
  const assignedTrainers = data.trainers.filter((trainer) => assignedIds.has(trainer.id));
  const eligibleAccounts = new Set(data.trainer_accounts.map((account) => account.user_id));
  const invalidLinkedTrainer = assignedTrainers.find((trainer) => trainer.user_id !== null && !eligibleAccounts.has(trainer.user_id));
  const missingProfile = assignedTrainers.length !== assignedIds.size;
  const trainerReady = assignedTrainers.some((trainer) => trainer.active) && !invalidLinkedTrainer && !missingProfile;
  const starts = Date.parse(offering.starts_at);
  const opens = Date.parse(offering.registration_opens_at);
  const closes = Date.parse(offering.registration_closes_at);
  const clock = now instanceof Date ? now.getTime() : now;
  const validWindow = [starts, opens, closes, clock].every(Number.isFinite) && opens < closes && closes <= starts;
  const registrationReady = validWindow && closes > clock;
  const hasSessions = data.sessions.some((session) => session.offering_id === offering.id && session.active);
  const pastStart = validWindow && !registrationReady && starts <= clock;
  const scheduleBeforeDates = pastStart && hasSessions;
  let registrationDetail = `يغلق التسجيل في ${formatDate(offering.registration_closes_at)}.`;
  if (!validWindow) registrationDetail = 'حدّد فتح التسجيل قبل إغلاقه، واجعل الإغلاق في موعد بداية التدريب أو قبله.';
  else if (!registrationReady) registrationDetail = `انتهى موعد التسجيل في ${formatDate(offering.registration_closes_at)}. ${scheduleBeforeDates
    ? 'موعد بداية التدريب مضى أيضًا. راجع الجلسات أولًا، وانقل أي جلسة مضت إلى موعد قادم داخل فترة الدفعة. إذا احتجت فترة أطول، مدّد نهاية الدفعة قبل نقل الجلسات. بعد ذلك حدّد بداية قادمة لا تتجاوز أول جلسة، وإغلاقًا قادمًا للتسجيل لا يتجاوز البداية.'
    : pastStart ? 'موعد بداية التدريب مضى أيضًا؛ حدّد موعدًا قادمًا للدفعة وإغلاقًا قادمًا للتسجيل لا يتجاوز البداية، ثم أضف الجلسات داخل الفترة الجديدة.'
      : 'حدّد إغلاقًا قادمًا للتسجيل لا يتجاوز بداية التدريب.'}`;
  const locationReady = offering.delivery_mode === 'online' || (offering.delivery_mode === 'in_person' && Boolean(offering.location.trim()));
  return [
    { id: 'course', label: 'معلومات الدورة', ready: course.id === offering.course_id && courseSummary.ready, href: courseSummary.next?.href ?? `/admin/training/courses/${course.id}?tab=info`, detail: course.id !== offering.course_id ? 'راجع ارتباط الدفعة بالدورة.' : courseSummary.missing.length ? courseSummary.missing.map((check) => check.detail).join(' ') : course.status === 'draft' ? 'معلومات الدورة مكتملة؛ ستُنشر مع الدفعة.' : 'معلومات الدورة مكتملة ومنشورة.', actionLabel: courseSummary.next?.actionLabel ?? 'مراجعة معلومات الدورة' },
    { id: 'trainer', label: 'إسناد المدرب', ready: Boolean(trainerReady), href: invalidLinkedTrainer ? `/admin/training/trainers?q=${encodeURIComponent(invalidLinkedTrainer.display_name)}` : scheduleHref, detail: invalidLinkedTrainer ? `حساب المدرب «${invalidLinkedTrainer.display_name}» المرتبط لم يعد مؤهلًا للتدريب. حدّث ارتباط الحساب أو أزل الإسناد واختر مدربًا مؤهلًا.` : missingProfile ? 'تعذّر العثور على أحد ملفات المدربين المسندين؛ راجع الإسنادات.' : trainerReady ? 'يوجد مدرب مفعّل للدفعة.' : 'اختر مدربًا مفعّلًا وأسنده لهذه الدفعة.', actionLabel: invalidLinkedTrainer ? 'مراجعة حساب المدرب' : 'إسناد مدرب' },
    scheduleCheck(offering, data),
    { id: 'registration', label: 'موعد التسجيل', ready: registrationReady, href: scheduleBeforeDates ? scheduleHref : `${detailHref}&focus=${pastStart ? 'starts_at' : 'registration_closes_at'}`, detail: registrationDetail, actionLabel: scheduleBeforeDates ? 'مراجعة مواعيد الجلسات' : 'تعديل المواعيد والتسجيل' },
    { id: 'delivery', label: 'طريقة التدريب وموقعه', ready: locationReady, href: `${detailHref}&focus=location`, detail: locationReady ? offering.delivery_mode === 'online' ? 'التدريب عن بُعد.' : offering.location : 'حدّد موقع انعقاد التدريب الحضوري.', actionLabel: 'تحديد موقع التدريب' },
  ];
}

/** Advice that never blocks publication: the public page reads best with four to six learning outcomes. */
export function courseAdvice(course: Pick<TrainingCourse, 'outcomes'>): string[] {
  const filled = course.outcomes.filter((outcome) => outcome.trim().length > 0).length;
  return filled > 0 && filled < 4 ? [`«ماذا ستتعلم» فيها ${filled} من البنود فقط؛ يُنصح بـ4 إلى 6 بنود. يمكنك النشر دون إضافتها.`]
    : filled > 6 ? [`«ماذا ستتعلم» فيها ${filled} بندًا؛ يُنصح بـ4 إلى 6 بنود ليبقى العرض مقروءًا.`] : [];
}

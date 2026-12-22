import type { TrainingAssignment, TrainingCategory, TrainingCourse, TrainingEntity, TrainingOffering, TrainingSession, TrainingStatus, TrainingTrainer, TrainerAccount } from './types';
import { meetingLinkAllowed } from '@/lib/product/meeting-links';
import { offeringDateErrors, formatInstantArabic, instantToLocal, pastTimeNote } from './schedule-rules';
import { decimalHundredths, resolveMakkahInput, normalizeDigits, toMakkahInput, UUID_PATTERN } from './validation';

export type TrainingInputContext = {
  entity: TrainingEntity | 'assignment';
  creating: boolean;
  recordId?: string;
  /** Current offering for its form; parent offering for a session form. */
  offering?: TrainingOffering;
  sessions?: TrainingSession[];
  /** Original record, so unchanged minute controls keep imported sub-minute precision. */
  session?: TrainingSession;
  /** Sessions in other published/closed offerings sharing an assigned trainer. */
  crossTrainerSessions?: TrainingSession[];
  occupiedSeats?: number;
  courseStatus?: TrainingStatus;
  categories?: TrainingCategory[];
  trainerAccounts?: TrainerAccount[];
  courses?: TrainingCourse[];
  /** Active assignments of the trainer profile being edited, including draft/archived offerings. */
  assignedOfferings?: TrainingOffering[];
  trainers?: TrainingTrainer[];
  assignments?: TrainingAssignment[];
  offerings?: TrainingOffering[];
};
export type TrainingInputValidation = {
  errors: Record<string, string>;
  warnings: Record<string, string>;
  bounds: Record<string, { min?: string | number; max?: string | number; required?: boolean }>;
};

const MIN_DATE = '2000-01-01T00:00';
const MAX_DATE = '2200-12-31T23:59';
const MINUTE = 60_000;
const MAX_INTEGER = 2147483647;

/** Advisory client checks: the mutation and its authorization are still rechecked by the server. */
export function validateTrainingInput(values: Record<string, string>, context: TrainingInputContext, now = Date.now()): TrainingInputValidation {
  const errors: Record<string, string> = {};
  const warnings: Record<string, string> = {};
  const bounds: TrainingInputValidation['bounds'] = {};
  const value = (key: string) => (values[key] ?? '').trim();
  const originalDates = context.creating ? undefined : context.entity === 'offering' ? context.offering
    : context.entity === 'session' ? context.session ?? context.sessions?.find(session => session.id === (context.recordId ?? value('id'))) : undefined;
  const preservedDates = new Set<string>();
  const error = (key: string, message: string) => { errors[key] ??= message; };
  const required = (key: string, enabled = true) => { bounds[key] = { ...bounds[key], required: enabled }; };
  const text = (key: string, label: string, min: number, max: number) => {
    required(key, min > 0);
    if (value(key).length < min) error(key, value(key) ? `${label}: أدخل ${min} أحرف على الأقل.` : `أدخل ${label}.`);
    if (value(key).length > max) error(key, `${label}: الحد الأقصى ${max} حرفًا.`);
  };
  const uuid = (key: string, label: string) => {
    if (value(key) && !UUID_PATTERN.test(value(key))) error(key, `اختر ${label} من القائمة.`);
  };
  const boolean = (key: string) => {
    if (!['true', 'false'].includes(value(key))) error(key, 'اختر حالة صحيحة من القائمة.');
  };
  const publishRequirement = (key: string, message: string, enforced: boolean) => {
    if (enforced) error(key, message);
    else warnings[key] = `${message} يمكنك استكماله قبل النشر.`;
  };
  const checkSlug = () => {
    required('slug', !context.creating);
    if ((!context.creating || value('slug')) && (value('slug').length > 120 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(value('slug')))) {
      error('slug', 'استخدم حروفًا إنجليزية صغيرة وأرقامًا وشرطات بين الكلمات، حتى 120 حرفًا.');
    }
  };
  const date = (key: string, label: string, mandatory = true): number | null => {
    bounds[key] = { min: MIN_DATE, max: MAX_DATE, required: mandatory };
    if (!value(key)) {
      if (mandatory) error(key, `حدد ${label}.`);
      return null;
    }
    const normalized = normalizeDigits(value(key));
    const original = originalDates && key in originalDates ? Reflect.get(originalDates, key) as string : undefined;
    const parsed = resolveMakkahInput(normalized, original);
    if (!parsed) {
      error(key, 'أدخل تاريخًا ووقتًا صحيحين بتوقيت مكة، بين عامي 2000 و2200.');
      return null;
    }
    if (original && parsed === original) preservedDates.add(key);
    return Date.parse(parsed);
  };
  const dateMin = (key: string, timestamp: number) => {
    const next = toMakkahInput(new Date(timestamp).toISOString());
    const previous = String(bounds[key]?.min ?? MIN_DATE);
    bounds[key] = { ...bounds[key], min: next > previous ? next : previous };
  };
  const dateMax = (key: string, timestamp: number) => {
    const next = toMakkahInput(new Date(timestamp).toISOString());
    const previous = String(bounds[key]?.max ?? MAX_DATE);
    bounds[key] = { ...bounds[key], max: next < previous ? next : previous };
  };

  if (context.entity === 'category') {
    text('name', 'اسم التصنيف', 2, 120);
    text('description', 'وصف التصنيف', 0, 2000);
    checkSlug();
    boolean('active');
    if (value('active') === 'false' && context.courses?.some(course => course.category_id === context.recordId && course.status === 'published')) {
      error('active', 'هذا التصنيف مستخدم في دورة منشورة. انقل دوراتها إلى تصنيف آخر أو أرشفها قبل إيقافه.');
    }
  }
  if (context.entity === 'trainer') {
    text('display_name', 'اسم المدرب', 2, 160);
    text('specialty', 'التخصص', 0, 300);
    text('bio', 'نبذة المدرب', 0, 4000);
    uuid('user_id', 'حساب المدرب');
    if (value('active') === 'true' && value('user_id') && context.trainerAccounts && !context.trainerAccounts.some(account => account.user_id === value('user_id'))) {
      error('user_id', 'الحساب المرتبط غير متاح بدور مدرب فعّال. اختر حسابًا متاحًا أو أزل الربط.');
    }
    if (value('user_id') && context.trainers?.some(trainer => trainer.id !== context.recordId && trainer.user_id === value('user_id'))) {
      error('user_id', 'هذا الحساب مرتبط بملف مدرب آخر. استخدم حسابًا مختلفًا أو أزل الربط السابق أولًا.');
    }
    if (value('active') === 'false' && context.assignedOfferings?.some(offering => offering.status === 'published' || offering.status === 'closed')) {
      error('active', 'المدرب مسند إلى دفعة منشورة أو مغلقة التسجيل. أزل إسناده منها قبل إيقاف ملفه.');
    }
    boolean('active');
  }
  if (context.entity === 'assignment') {
    const selectedId = value('trainer_id');
    required('trainer_id');
    if (!selectedId) error('trainer_id', 'اختر المدرب قبل الإسناد.');
    uuid('trainer_id', 'المدرب');
    boolean('enabled');
    const enabled = value('enabled') === 'true';
    const offering = context.offering;
    const trainer = context.trainers?.find(item => item.id === selectedId);
    if (selectedId && context.trainers && (!trainer || (enabled && !trainer.active))) {
      error('trainer_id', 'ملف المدرب غير متاح للإسناد. اختر مدربًا مفعّلًا.');
    }
    if (enabled && trainer?.user_id && context.trainerAccounts && !context.trainerAccounts.some(account => account.user_id === trainer.user_id)) {
      error('trainer_id', 'حساب هذا المدرب لا يحمل دور مدرب فعّال. امنح الحساب دور «مدرب» من قسم المستخدمين أولًا.');
    }
    if (offering?.status === 'archived') error('trainer_id', 'الدفعة مؤرشفة؛ استعدها قبل تعديل إسناداتها.');
    if (selectedId && offering) {
      const assignedIds = new Set((context.assignments ?? []).filter(item => item.active && item.offering_id === offering.id).map(item => item.trainer_id));
      if (enabled) assignedIds.add(selectedId); else assignedIds.delete(selectedId);
      const published = offering.status === 'published' || offering.status === 'closed';
      if (published && context.assignments && context.trainers && !context.trainers.some(item => item.active && assignedIds.has(item.id))) {
        error('trainer_id', 'هذه الدفعة تحتاج إلى مدرب مفعّل واحد على الأقل. أسند مدربًا بديلًا قبل إزالة الإسناد الحالي.');
      }
      if (published && context.trainerAccounts && context.trainers?.some(item => assignedIds.has(item.id) && item.user_id && !context.trainerAccounts?.some(account => account.user_id === item.user_id))) {
        error('trainer_id', 'يوجد مدرب مسند بحساب غير متاح. صحح حسابه أو أزل إسناده قبل حفظ التغيير.');
      }
      // Mirror the database's final assignment set. Removing a trainer can resolve a conflict.
      const otherOfferingIds = new Set((context.assignments ?? []).filter(item => item.active && assignedIds.has(item.trainer_id) && item.offering_id !== offering.id && context.offerings?.some(other => other.id === item.offering_id && (other.status === 'published' || other.status === 'closed'))).map(item => item.offering_id));
      const ownSessions = (context.sessions ?? []).filter(item => item.active && item.offering_id === offering.id);
      const conflict = (context.sessions ?? []).find(other => other.active && otherOfferingIds.has(other.offering_id) && ownSessions.some(own => Date.parse(own.starts_at) < Date.parse(other.ends_at) && Date.parse(other.starts_at) < Date.parse(own.ends_at)));
      if (conflict) error('trainer_id', `يتعارض الإسناد مع جلسة «${conflict.title}» في دفعة أخرى. اختر مدربًا متاحًا أو عدّل المواعيد.`);
    }
  }
  if (context.entity === 'course') {
    const published = context.courseStatus === 'published';
    text('title', 'اسم الدورة', 3, 180);
    text('summary', 'وصف الدورة', 10, 2000);
    text('audience', 'الفئة المستهدفة', 0, 2000);
    text('prerequisites', 'متطلبات الالتحاق', 0, 2000);
    text('outcomes', 'مخرجات التعلّم', 0, 10000);
    checkSlug();
    uuid('category_id', 'التصنيف');
    const category = context.categories?.find(item => item.id === value('category_id'));
    if (value('category_id') && context.categories && !category) error('category_id', 'التصنيف المحدد لم يعد متاحًا. اختر تصنيفًا من القائمة.');
    if (!value('category_id') || category?.active === false) publishRequirement('category_id', 'اختر تصنيفًا مفعّلًا للدورة.', published);
    if (!value('audience')) publishRequirement('audience', 'حدد الفئة المستهدفة.', published);
    const outcomes = value('outcomes').split(/\r?\n/).map(item => item.trim()).filter(Boolean);
    if (outcomes.length > 30) error('outcomes', 'الحد الأقصى 30 مخرجًا؛ اكتب كل مخرج في سطر مستقل.');
    if (outcomes.some(item => item.length > 500)) error('outcomes', 'اختصر كل مخرج تعلّم إلى 500 حرف أو أقل.');
    if (!outcomes.length) publishRequirement('outcomes', 'أضف مخرج تعلّم واحدًا على الأقل.', published);
    for (const key of ['category_id', 'audience', 'outcomes']) required(key, published);
  }
  if (context.entity === 'offering' || context.entity === 'session') {
    const starts = date('starts_at', 'تاريخ ووقت البداية');
    const ends = date('ends_at', 'تاريخ ووقت النهاية');
    if (starts !== null) dateMin('ends_at', starts + MINUTE);
    if (ends !== null) dateMax('starts_at', ends - MINUTE);
    if (starts !== null && ends !== null && ends <= starts) {
      error('starts_at', 'يجب أن تكون البداية قبل النهاية.');
      error('ends_at', 'حدد نهاية بعد البداية بدقيقة على الأقل.');
    }

    const offering = context.offering;
    const siblings = (context.sessions ?? []).filter(session => session.active && (!offering || session.offering_id === offering.id));
    const occupied = context.occupiedSeats ?? offering?.occupied_seats ?? 0;
    if (context.entity === 'offering') {
      // «Open now» and «close when the batch starts» are the defaults: the two dates are then derived, never typed, so they cannot drift from the start.
      const openNow = value('open_now') === 'true', closeAtStart = value('close_at_start') === 'true';
      const opens = openNow ? Math.floor(now / MINUTE) * MINUTE : date('registration_opens_at', 'موعد فتح التسجيل', !context.creating);
      const closes = closeAtStart ? starts : date('registration_closes_at', 'موعد إغلاق التسجيل', !context.creating);
      // These defaults match parseTrainingChange. Optional blank fields are not made mandatory.
      const effectiveOpens = context.creating && !value('registration_opens_at') && !openNow ? Math.floor(now / MINUTE) * MINUTE : opens;
      const effectiveCloses = context.creating && !value('registration_closes_at') && !closeAtStart ? starts : closes;
      const closesDerived = closeAtStart || (context.creating && !value('registration_closes_at'));
      const closesField = closesDerived ? 'starts_at' : 'registration_closes_at';
      if (starts !== null && !closeAtStart) dateMax('registration_closes_at', starts);
      if (effectiveOpens !== null) {
        if (!closeAtStart) dateMin('registration_closes_at', effectiveOpens + MINUTE);
        dateMin('starts_at', effectiveOpens + MINUTE);
      }
      if (effectiveCloses !== null && !openNow) dateMax('registration_opens_at', effectiveCloses - MINUTE);
      if (closes !== null && !closeAtStart) dateMin('starts_at', closes);
      const pastClose = effectiveCloses !== null && effectiveCloses <= now && offering?.status !== 'closed' && offering?.status !== 'archived'
        && (context.creating || effectiveCloses !== Date.parse(offering?.registration_closes_at ?? ''));
      if (pastClose && effectiveCloses !== null) {
        const note = pastTimeNote(instantToLocal(effectiveCloses), now);
        error(closesField, closesDerived ? `${note}. التسجيل يُغلق عند بداية الدفعة، فاختر بداية قادمة.` : `${note}. اختر موعد إغلاق قادمًا لا يتجاوز بداية الدفعة.`);
        if (closesDerived && !closeAtStart) error('registration_closes_at', `${note}.`);
      } else if (effectiveOpens !== null && effectiveCloses !== null && effectiveOpens >= effectiveCloses) {
        error(openNow ? closesField : 'registration_opens_at', 'يجب فتح التسجيل قبل إغلاقه بدقيقة على الأقل.');
        if (!closeAtStart) error('registration_closes_at', 'حدد إغلاق التسجيل بعد فتحه بدقيقة على الأقل.');
        if (closeAtStart || (context.creating && !value('registration_closes_at'))) error('starts_at', 'بداية الدفعة هي موعد إغلاق التسجيل الافتراضي؛ اجعلها بعد فتح التسجيل أو خصص فترة التسجيل.');
      }
      if (effectiveCloses !== null && starts !== null && effectiveCloses > starts) {
        error('registration_closes_at', offeringDateErrors({ starts, closes: effectiveCloses }).registration_closes_at ?? 'يجب إغلاق التسجيل عند بداية الدفعة أو قبلها.');
        error('starts_at', 'لا يمكن أن تبدأ الدفعة قبل إغلاق التسجيل. عدّل البداية أو موعد إغلاق التسجيل.');
      }
      if (starts !== null && starts <= now) warnings.starts_at = `${pastTimeNote(instantToLocal(starts), now)}. اختر بداية قادمة.`;
      if (!closeAtStart && effectiveCloses !== null && effectiveCloses <= now) warnings.registration_closes_at = `${pastTimeNote(instantToLocal(effectiveCloses), now)}.`;
      if (siblings.length) {
        const shiftMode = value('session_mode') === 'shift' && originalDates && 'starts_at' in originalDates;
        const originalStart = shiftMode ? Date.parse(originalDates.starts_at) : null;
        const delta = shiftMode && starts !== null && originalStart !== null ? starts - originalStart : 0;
        // When the sessions are moved with the offering, the check applies to where they will be, not to where they are now.
        const planned = siblings.map(session => ({ title: session.title, starts: Date.parse(session.starts_at) + delta, ends: Date.parse(session.ends_at) + delta }));
        const firstStart = Math.min(...planned.map(session => session.starts));
        const lastEnd = Math.max(...planned.map(session => session.ends));
        const when = (session: { starts: number; ends: number }) => `${formatInstantArabic(session.starts)} – ${formatInstantArabic(session.ends)}`;
        if (!shiftMode) { dateMax('starts_at', firstStart); dateMin('ends_at', lastEnd); }
        const early = planned.find(session => session.starts === firstStart);
        const late = planned.find(session => session.ends === lastEnd);
        const fix = shiftMode ? 'عدّل موعد الجلسة أولًا.' : 'اختر «انقل الجلسات بنفس الفارق» أو عدّل موعد الجلسة أولًا.';
        if (starts !== null && starts > firstStart && early) error('starts_at', `توجد جلسة تبدأ قبل هذا الموعد: «${early.title}» (${when(early)}). قدّم بداية الدفعة أو ${fix}`);
        if (ends !== null && ends < lastEnd && late) error('ends_at', `توجد جلسة تنتهي بعد هذا الموعد: «${late.title}» (${when(late)}). أخّر نهاية الدفعة أو ${fix}`);
      }
      const capacity = normalizeDigits(value('capacity'));
      const minimumCapacity = Math.max(1, occupied);
      bounds.capacity = { min: minimumCapacity, max: MAX_INTEGER, required: true };
      if (!/^\d+$/.test(capacity) || !Number.isSafeInteger(Number(capacity)) || Number(capacity) < minimumCapacity || Number(capacity) > MAX_INTEGER) {
        error('capacity', Number(capacity) > MAX_INTEGER ? 'عدد المقاعد يتجاوز الحد المسموح. أدخل عددًا أقل.'
          : occupied ? `أدخل عدد مقاعد صحيحًا لا يقل عن ${occupied}؛ وهي المقاعد المشغولة حاليًا.` : 'أدخل عدد مقاعد صحيحًا لا يقل عن 1.');
      }
      bounds.price_sar = { min: 0, max: MAX_INTEGER / 100, required: true };
      bounds.attendance_percent = { min: 0, max: 100, required: true };
      if (decimalHundredths(value('price_sar')) === null) error('price_sar', 'أدخل سعرًا صحيحًا ضمن الحد المسموح، بمنزلتين عشريتين كحد أقصى. استخدم صفرًا للدورة المجانية.');
      if (decimalHundredths(value('attendance_percent'), 10000) === null) error('attendance_percent', 'أدخل نسبة حضور من 0 إلى 100، بمنزلتين عشريتين كحد أقصى.');
      if (!['online', 'in_person'].includes(value('delivery_mode'))) error('delivery_mode', 'اختر التدريب عن بُعد أو الحضوري.');
      text('location', 'مقر التدريب', 0, 500);
      text('completion_requirements', 'شروط إكمال الدورة', 0, 4000);
      // In person needs a place and online needs a meeting link, from the first save: a draft without them cannot be published later by accident.
      const inPerson = value('delivery_mode') === 'in_person', online = value('delivery_mode') === 'online';
      required('location', inPerson);
      if (inPerson && !value('location')) error('location', 'أدخل مقر التدريب الحضوري: اسم المدينة أو القاعة.');
      required('meeting_url', online);
      if (online) {
        const link = value('meeting_url');
        if (!link) error('meeting_url', 'أدخل رابط اجتماع الدفعة. تُستخدم الروابط من Zoom أو Teams أو Google Meet.');
        else if (!meetingLinkAllowed(link)) error('meeting_url', 'الرابط غير مقبول. استخدم رابط https من Zoom أو Microsoft Teams أو Google Meet.');
      }
      uuid('trainer_id', 'المدرب');
    } else {
      text('title', 'عنوان الجلسة', 2, 180);
      boolean('active');
      const active = value('active') === 'true';
      const ownId = context.recordId ?? value('id');
      if (active && offering) {
        const parentStart = Date.parse(offering.starts_at), parentEnd = Date.parse(offering.ends_at);
        dateMin('starts_at', parentStart);
        dateMax('starts_at', parentEnd - MINUTE);
        dateMin('ends_at', parentStart + MINUTE);
        dateMax('ends_at', parentEnd);
        if (starts !== null && (starts < parentStart || starts >= parentEnd)) error('starts_at', `يجب أن تبدأ الجلسة ضمن مواعيد الدفعة (من ${formatInstantArabic(parentStart)} إلى ${formatInstantArabic(parentEnd)}).`);
        if (ends !== null && (ends > parentEnd || ends <= parentStart)) error('ends_at', `يجب أن تنتهي الجلسة ضمن مواعيد الدفعة (من ${formatInstantArabic(parentStart)} إلى ${formatInstantArabic(parentEnd)}).`);
      }
      if (active && starts !== null && ends !== null && starts < ends) {
        const overlap = siblings.find(session => session.id !== ownId && starts < Date.parse(session.ends_at) && Date.parse(session.starts_at) < ends);
        const trainerOverlap = (context.crossTrainerSessions ?? []).find(session => session.active && session.id !== ownId && starts < Date.parse(session.ends_at) && Date.parse(session.starts_at) < ends);
        const message = overlap ? `يتداخل الموعد مع جلسة «${overlap.title}» (${formatInstantArabic(Date.parse(overlap.starts_at))} – ${formatInstantArabic(Date.parse(overlap.ends_at))}). اختر موعدًا لا يتداخل معها.` : trainerOverlap ? `المدرب مسند إلى جلسة أخرى «${trainerOverlap.title}» في هذا الموعد. اختر موعدًا آخر.` : null;
        if (message) { error('starts_at', message); error('ends_at', message); }
      }
      if (!active && (offering?.status === 'published' || offering?.status === 'closed') && !siblings.some(session => session.id !== ownId)) {
        error('active', 'هذه آخر جلسة قائمة في دفعة منشورة. أضف جلسة بديلة قبل إلغائها.');
      }
      if (context.creating && occupied > 0) error('title', 'للدفعة تسجيلات قائمة؛ إضافة جلسة تحتاج إلى إجراء تعديل جدول المتدربين.');
      if (offering?.status === 'archived') error('title', 'الدفعة مؤرشفة. استعدها قبل تعديل جلساتها.');
    }
  }
  // A field with a blocking error does not also announce a secondary publication warning.
  for (const key of Object.keys(errors)) delete warnings[key];
  // Native minute bounds must include a valid unchanged source value even if its
  // duration is shorter than a minute. Exact containment/conflict checks above
  // still reject invalid schedules; changing the control resumes normal bounds.
  for (const key of preservedDates) {
    if (errors[key]) continue;
    const displayed = normalizeDigits(value(key));
    if (displayed < String(bounds[key]?.min ?? MIN_DATE)) bounds[key].min = displayed;
    if (displayed > String(bounds[key]?.max ?? MAX_DATE)) bounds[key].max = displayed;
  }
  return { errors, warnings, bounds };
}

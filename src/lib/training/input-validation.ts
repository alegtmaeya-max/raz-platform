import type { TrainingCategory, TrainingEntity, TrainingOffering, TrainingSession, TrainingStatus, TrainerAccount } from './types';
import { decimalHundredths, fromMakkahInput, normalizeDigits, toMakkahInput, UUID_PATTERN } from './validation';

export type TrainingInputContext = {
  entity: TrainingEntity;
  creating: boolean;
  recordId?: string;
  /** Current offering for its form; parent offering for a session form. */
  offering?: TrainingOffering;
  sessions?: TrainingSession[];
  /** Sessions in other published/closed offerings sharing an assigned trainer. */
  crossTrainerSessions?: TrainingSession[];
  occupiedSeats?: number;
  courseStatus?: TrainingStatus;
  categories?: TrainingCategory[];
  trainerAccounts?: TrainerAccount[];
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
      error('slug', 'استخدم حروفًا إنجليزية صغيرة وأرقامًا وشرطات بين الكلمات، حتى ١٢٠ حرفًا.');
    }
  };
  const date = (key: string, label: string, mandatory = true): number | null => {
    bounds[key] = { min: MIN_DATE, max: MAX_DATE, required: mandatory };
    if (!value(key)) {
      if (mandatory) error(key, `حدد ${label}.`);
      return null;
    }
    const parsed = fromMakkahInput(normalizeDigits(value(key)));
    if (!parsed) {
      error(key, 'أدخل تاريخًا ووقتًا صحيحين بتوقيت مكة، بين عامي ٢٠٠٠ و٢٢٠٠.');
      return null;
    }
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
  }
  if (context.entity === 'trainer') {
    text('display_name', 'اسم المدرب', 2, 160);
    text('specialty', 'التخصص', 0, 200);
    text('bio', 'نبذة المدرب', 0, 4000);
    uuid('user_id', 'حساب المدرب');
    if (value('user_id') && context.trainerAccounts && !context.trainerAccounts.some(account => account.user_id === value('user_id'))) {
      error('user_id', 'الحساب المرتبط غير متاح بدور مدرب فعّال. اختر حسابًا متاحًا أو أزل الربط.');
    }
    boolean('active');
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
    if (outcomes.length > 30) error('outcomes', 'الحد الأقصى ٣٠ مخرجًا؛ اكتب كل مخرج في سطر مستقل.');
    if (outcomes.some(item => item.length > 500)) error('outcomes', 'اختصر كل مخرج تعلّم إلى ٥٠٠ حرف أو أقل.');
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
      const opens = date('registration_opens_at', 'موعد فتح التسجيل', !context.creating);
      const closes = date('registration_closes_at', 'موعد إغلاق التسجيل', !context.creating);
      // These defaults match parseTrainingChange. Optional blank fields are not made mandatory.
      const effectiveOpens = context.creating && !value('registration_opens_at') ? Math.floor(now / MINUTE) * MINUTE : opens;
      const effectiveCloses = context.creating && !value('registration_closes_at') ? starts : closes;
      if (starts !== null) dateMax('registration_closes_at', starts);
      if (effectiveOpens !== null) {
        dateMin('registration_closes_at', effectiveOpens + MINUTE);
        dateMin('starts_at', effectiveOpens + MINUTE);
      }
      if (effectiveCloses !== null) dateMax('registration_opens_at', effectiveCloses - MINUTE);
      if (closes !== null) dateMin('starts_at', closes);
      if (effectiveOpens !== null && effectiveCloses !== null && effectiveOpens >= effectiveCloses) {
        error('registration_opens_at', 'يجب فتح التسجيل قبل إغلاقه بدقيقة على الأقل.');
        error('registration_closes_at', 'حدد إغلاق التسجيل بعد فتحه بدقيقة على الأقل.');
        if (context.creating && !value('registration_closes_at')) error('starts_at', 'بداية الدفعة هي موعد إغلاق التسجيل الافتراضي؛ اجعلها بعد فتح التسجيل أو خصص فترة التسجيل.');
      }
      if (effectiveCloses !== null && starts !== null && effectiveCloses > starts) {
        error('registration_closes_at', 'يجب إغلاق التسجيل عند بداية الدفعة أو قبلها.');
        error('starts_at', 'لا يمكن أن تبدأ الدفعة قبل إغلاق التسجيل. عدّل البداية أو موعد إغلاق التسجيل.');
      }
      if (starts !== null && starts <= now) warnings.starts_at = 'هذا الموعد مضى. يمكنك حفظ المسودة، لكن يلزم موعد قادم لنشر الدفعة.';
      if (effectiveCloses !== null && effectiveCloses <= now) warnings.registration_closes_at = 'موعد إغلاق التسجيل مضى. حدّد موعدًا قادمًا قبل نشر الدفعة أو إعادة فتح التسجيل.';
      if (siblings.length) {
        const firstStart = Math.min(...siblings.map(session => Date.parse(session.starts_at)));
        const lastEnd = Math.max(...siblings.map(session => Date.parse(session.ends_at)));
        dateMax('starts_at', firstStart);
        dateMin('ends_at', lastEnd);
        if (starts !== null && starts > firstStart) error('starts_at', 'توجد جلسة تبدأ قبل هذا الموعد. قدّم بداية الدفعة أو عدّل موعد الجلسة أولًا.');
        if (ends !== null && ends < lastEnd) error('ends_at', 'توجد جلسة تنتهي بعد هذا الموعد. أخّر نهاية الدفعة أو عدّل موعد الجلسة أولًا.');
      }
      const capacity = normalizeDigits(value('capacity'));
      const minimumCapacity = Math.max(1, occupied);
      bounds.capacity = { min: minimumCapacity, max: MAX_INTEGER, required: true };
      if (!/^\d+$/.test(capacity) || !Number.isSafeInteger(Number(capacity)) || Number(capacity) < minimumCapacity || Number(capacity) > MAX_INTEGER) {
        error('capacity', occupied ? `أدخل عدد مقاعد صحيحًا لا يقل عن ${occupied}؛ وهي المقاعد المشغولة حاليًا.` : 'أدخل عدد مقاعد صحيحًا لا يقل عن ١ وضمن الحد الأقصى ٢١٤٧٤٨٣٦٤٧.');
      }
      bounds.price_sar = { min: 0, max: MAX_INTEGER / 100, required: true };
      bounds.attendance_percent = { min: 0, max: 100, required: true };
      if (decimalHundredths(value('price_sar')) === null) error('price_sar', 'أدخل سعرًا من صفر إلى ٢١٤٧٤٨٣٦٫٤٧ ر.س، بمنزلتين عشريتين كحد أقصى.');
      if (decimalHundredths(value('attendance_percent'), 10000) === null) error('attendance_percent', 'أدخل نسبة حضور من ٠ إلى ١٠٠، بمنزلتين عشريتين كحد أقصى.');
      if (!['online', 'in_person'].includes(value('delivery_mode'))) error('delivery_mode', 'اختر التدريب عن بُعد أو الحضوري.');
      text('location', 'مقر التدريب', 0, 500);
      text('completion_requirements', 'شروط إكمال الدورة', 0, 4000);
      const published = offering?.status === 'published' || offering?.status === 'closed';
      if (value('delivery_mode') === 'in_person' && !value('location')) publishRequirement('location', 'أدخل مقر التدريب الحضوري.', published);
      if (!value('completion_requirements')) publishRequirement('completion_requirements', 'أضف وصف شروط إكمال الدورة.', published);
      required('location', published && value('delivery_mode') === 'in_person');
      required('completion_requirements', published);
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
        if (starts !== null && (starts < parentStart || starts >= parentEnd)) error('starts_at', 'يجب أن تبدأ الجلسة ضمن مواعيد الدفعة وقبل نهايتها.');
        if (ends !== null && (ends > parentEnd || ends <= parentStart)) error('ends_at', 'يجب أن تنتهي الجلسة ضمن مواعيد الدفعة وبعد بدايتها.');
      }
      if (active && starts !== null && ends !== null && starts < ends) {
        const overlap = siblings.find(session => session.id !== ownId && starts < Date.parse(session.ends_at) && Date.parse(session.starts_at) < ends);
        const trainerOverlap = (context.crossTrainerSessions ?? []).find(session => session.active && session.id !== ownId && starts < Date.parse(session.ends_at) && Date.parse(session.starts_at) < ends);
        const message = overlap ? `يتداخل الموعد مع جلسة «${overlap.title}». اختر موعدًا لا يتداخل معها.` : trainerOverlap ? `المدرب مسند إلى جلسة أخرى «${trainerOverlap.title}» في هذا الموعد. اختر موعدًا آخر.` : null;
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
  return { errors, warnings, bounds };
}

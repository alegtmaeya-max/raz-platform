import type { TrainingEntity } from './types';
import { meetingLinkAllowed } from '@/lib/product/meeting-links';
import { offeringDateErrors, formatInstantArabic, instantToLocal, pastTimeNote } from './schedule-rules';

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const entities: TrainingEntity[] = ['category', 'trainer', 'course', 'offering', 'session'];
export function normalizeDigits(value: string) {
  return value.trim().replace(/[٠-٩]/g, (n) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(n))).replace(/[۰-۹]/g, (n) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(n))).replace('٫', '.');
}
// Decimal string conversion avoids floating point money and silently rounded inputs.
export function decimalHundredths(value: string, maximum = 2147483647): number | null {
  const normalized = normalizeDigits(value);
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const [whole, fraction = ''] = normalized.split('.');
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(amount) && amount <= maximum ? amount : null;
}
export function toMakkahInput(value: string | null | undefined): string {
  if (!value) return '';
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time + 3 * 60 * 60 * 1000).toISOString().slice(0, 16) : '';
}
export function fromMakkahInput(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(`${value}:00+03:00`);
  if (!Number.isFinite(date.getTime()) || toMakkahInput(date.toISOString()) !== value) return null;
  const year = Number(value.slice(0, 4));
  return year >= 2000 && year <= 2200 ? date.toISOString() : null;
}
/** Keep source seconds/microseconds when a minute-level control is unchanged.
 * The original is submitted data, not an authorization claim: SQL still checks
 * versions, ownership, schedule constraints and immutable occupied-offering dates.
 */
export function resolveMakkahInput(value: string, original?: string): string | null {
  const parsed = fromMakkahInput(value);
  if (!parsed) return null;
  if (original && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(original) && toMakkahInput(original) === value) return original;
  return parsed;
}
function stringValue(form: FormData, key: string): string { const v = form.get(key); return typeof v === 'string' ? v.trim() : ''; }
function bounded(form: FormData, key: string, min: number, max: number) {
  const value = stringValue(form, key);
  if (value.length < min || value.length > max) throw new Error('راجع أطوال الحقول المطلوبة.');
  return value;
}
function uuid(form: FormData, key: string, optional = false) {
  const value = stringValue(form, key);
  if (optional && !value) return null;
  if (!UUID_PATTERN.test(value)) throw new Error('اختر سجلًا صحيحًا من القائمة.');
  return value;
}
function integer(form: FormData, key: string, min: number, max: number) {
  const value = normalizeDigits(stringValue(form, key));
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max) throw new Error('راجع السعة وإصدار السجل؛ يلزم عدد صحيح ضمن الحدود.');
  return Number(value);
}
function boolean(form: FormData, key: string) {
  const value = stringValue(form, key);
  if (!['true', 'false'].includes(value)) throw new Error('اختر حالة صحيحة.');
  return value === 'true';
}
function date(form: FormData, key: string, preserveOriginal = false) {
  const value = resolveMakkahInput(stringValue(form, key), preserveOriginal ? stringValue(form, `original_${key}`) : undefined);
  if (!value) throw new Error('راجع التاريخ والوقت بتوقيت مكة.');
  return value;
}
function slug(form: FormData, entity: 'course' | 'category', creating: boolean) {
  const supplied = stringValue(form, 'slug');
  if (!supplied && !creating) throw new Error('احتفظ بالرابط المختصر الحالي أو أدخل رابطًا بديلًا صالحًا.');
  // New Arabic titles need no manual transliteration. Existing URLs are never regenerated.
  const value = !supplied && creating ? `${entity}-${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}` : bounded(form, 'slug', 1, 120);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(value)) throw new Error('الرابط المختصر يقبل حروفًا إنجليزية صغيرة وأرقامًا وشرطات بين الكلمات.');
  return value;
}
export function parseTrainingChange(form: FormData, kind: 'save' | 'transition' | 'assign' | 'publish', now = new Date()) {
  try {
    const expected_version = integer(form, 'expected_version', 0, 2147483647);
    if (kind === 'publish') {
      if (expected_version < 1) throw new Error('حدّث الصفحة لتحميل إصدار الدفعة الحالي.');
      return { params: { offering_id: uuid(form, 'offering_id'), expected_version, expected_course_version: integer(form, 'expected_course_version', 1, 2147483647) } };
    }
    if (kind === 'assign') return { params: { offering_id: uuid(form, 'offering_id'), trainer_id: uuid(form, 'trainer_id'), enabled: boolean(form, 'enabled'), expected_version } };
    const entity = stringValue(form, 'entity') as TrainingEntity;
    if (!entities.includes(entity)) throw new Error('اختر نوع سجل صحيحًا.');
    if (kind === 'transition') {
      const new_status = stringValue(form, 'new_status');
      if (!['course', 'offering'].includes(entity) || !['draft', 'published', 'closed', 'archived'].includes(new_status) || expected_version < 1) throw new Error('اختر حالة صحيحة للسجل.');
      return { params: { entity, entity_id: uuid(form, 'entity_id'), expected_version, new_status } };
    }
    const id = uuid(form, 'id', true);
    if ((id && expected_version === 0) || (!id && expected_version !== 0)) throw new Error('حدّث الصفحة لتحميل إصدار السجل الحالي.');
    const payload: Record<string, unknown> = id ? { id } : {};
    let meetingLink: string | null = null, newTrainer: string | null = null;
    if (entity === 'category') Object.assign(payload, { name: bounded(form, 'name', 2, 120), slug: slug(form, 'category', !id), description: bounded(form, 'description', 0, 2000), active: boolean(form, 'active') });
    if (entity === 'trainer') Object.assign(payload, { display_name: bounded(form, 'display_name', 2, 160), bio: bounded(form, 'bio', 0, 4000), specialty: bounded(form, 'specialty', 0, 300), user_id: uuid(form, 'user_id', true), active: boolean(form, 'active') });
    if (entity === 'course') {
      const outcomes = bounded(form, 'outcomes', 0, 10000).split(/\r?\n/).map(x => x.trim()).filter(Boolean);
      if (!outcomes.length) throw new Error('أضف مخرج تعلّم واحدًا على الأقل.');
      if (!stringValue(form, 'audience')) throw new Error('حدد الفئة المستهدفة للدورة.');
      if (!uuid(form, 'category_id', true)) throw new Error('اختر تصنيفًا للدورة.');
      if (outcomes.length > 30 || outcomes.some(x => x.length > 500)) throw new Error('أدخل حتى 30 مخرجًا، بحد أقصى 500 حرف لكل مخرج.');
      Object.assign(payload, { slug: slug(form, 'course', !id), title: bounded(form, 'title', 3, 180), summary: bounded(form, 'summary', 10, 2000), outcomes, audience: bounded(form, 'audience', 0, 2000), prerequisites: bounded(form, 'prerequisites', 0, 2000), category_id: uuid(form, 'category_id', true) });
    }
    if (entity === 'offering' || entity === 'session') {
      const starts_at = date(form, 'starts_at', Boolean(id)), ends_at = date(form, 'ends_at', Boolean(id));
      if (Date.parse(ends_at) <= Date.parse(starts_at)) throw new Error(`النهاية (${formatInstantArabic(Date.parse(ends_at))}) يجب أن تكون بعد البداية (${formatInstantArabic(Date.parse(starts_at))}).`);
      Object.assign(payload, { starts_at, ends_at });
    }
    if (entity === 'offering') {
      const price_halalas = decimalHundredths(stringValue(form, 'price_sar'));
      const attendance_threshold_bps = decimalHundredths(stringValue(form, 'attendance_percent'), 10000);
      if (price_halalas === null || attendance_threshold_bps === null) throw new Error('أدخل سعرًا غير سالب ونسبة حضور من 0 إلى 100، بمنزلتين عشريتين كحد أقصى.');
      const delivery_mode = stringValue(form, 'delivery_mode');
      if (!['online', 'in_person'].includes(delivery_mode)) throw new Error('اختر طريقة تقديم الدورة.');
      // In person needs a place, online needs one meeting link; the field that does not apply is dropped, never kept as stale data.
      const location = delivery_mode === 'in_person' ? bounded(form, 'location', 0, 500) : '';
      if (delivery_mode === 'in_person' && !location) throw new Error('أدخل مقر التدريب الحضوري: اسم المدينة أو القاعة.');
      meetingLink = delivery_mode === 'online' ? bounded(form, 'meeting_url', 0, 500) : '';
      if (delivery_mode === 'online' && !meetingLink) throw new Error('أدخل رابط اجتماع الدفعة. تُستخدم الروابط من Zoom أو Teams أو Google Meet.');
      if (meetingLink && !meetingLinkAllowed(meetingLink)) throw new Error('رابط الاجتماع غير مقبول. استخدم رابط https من Zoom أو Microsoft Teams أو Google Meet.');
      if (!id) newTrainer = uuid(form, 'trainer_id', true) || null;
      // «Open when saved» (new offerings only) and «close when the batch starts» are decided here, on the server, so a stale or hand-built form cannot leave the closing date behind the start.
      const openNow = !id && stringValue(form, 'open_now') === 'true', closeAtStart = stringValue(form, 'close_at_start') === 'true';
      const registration_opens_at = openNow || (!id && !stringValue(form, 'registration_opens_at')) ? new Date(Math.floor(now.getTime() / 60000) * 60000).toISOString() : date(form, 'registration_opens_at', Boolean(id));
      const registration_closes_at = closeAtStart || (!id && !stringValue(form, 'registration_closes_at')) ? String(payload.starts_at) : date(form, 'registration_closes_at', Boolean(id));
      if (!id && Date.parse(registration_closes_at) <= now.getTime()) {
        throw new Error(`${pastTimeNote(instantToLocal(Date.parse(registration_closes_at)), now.getTime())}. موعد إغلاق التسجيل مضى؛ اختر موعدًا قادمًا.`);
      }
      const windowErrors = offeringDateErrors({ starts: Date.parse(String(payload.starts_at)), opens: Date.parse(registration_opens_at), closes: Date.parse(registration_closes_at) });
      const windowMessage = windowErrors.registration_opens_at ?? windowErrors.registration_closes_at;
      if (windowMessage) throw new Error(windowMessage);
      Object.assign(payload, { course_id: uuid(form, 'course_id'), registration_opens_at, registration_closes_at, delivery_mode, location, price_halalas, capacity: integer(form, 'capacity', 1, 2147483647), attendance_threshold_bps, completion_requirements: bounded(form, 'completion_requirements', 0, 4000) });
    }
    if (entity === 'session') Object.assign(payload, { offering_id: uuid(form, 'offering_id'), title: bounded(form, 'title', 2, 180), active: boolean(form, 'active') });
    // An offering whose start moved while the user chose «انقل الجلسات بنفس الفارق»: one call saves the offering and moves its sessions (one transaction).
    const shift = entity === 'offering' && id && stringValue(form, 'session_mode') === 'shift'
      && Date.parse(String(payload.starts_at)) !== Date.parse(stringValue(form, 'original_starts_at'));
    // A new offering is created in one call together with its link and trainer, so a failure leaves nothing half made.
    const createParams = entity === 'offering' && !id ? { payload, link: meetingLink || null, target_trainer: newTrainer } : undefined;
    return { params: { entity, payload, expected_version }, shiftParams: shift ? { payload, expected_version, shift_sessions: true } : undefined, createParams, meetingLink: entity === 'offering' && id ? meetingLink : null };
  } catch (error) { return { error: error instanceof Error ? error.message : 'راجع البيانات المدخلة.' }; }
}

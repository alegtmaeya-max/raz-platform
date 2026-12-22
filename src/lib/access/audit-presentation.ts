import { STATUS_LABELS, type TrainingStatus } from '../training/types';

type AuditDetail = { label: string; value: string; href?: string };
/** Readable names for the records an event points at. When given, an unknown record reads «غير متاح» and a raw ID is never shown. */
export type AuditNames = Partial<Record<'course' | 'offering' | 'trainer' | 'category', ReadonlyMap<string, string>>>;
const entityLabels = { category: 'التصنيف', trainer: 'المدرب', course: 'الدورة', offering: 'الدفعة', session: 'الجلسة' } as const;
type Entity = keyof typeof entityLabels;
const changedFieldLabels: Record<Entity, Record<string, string>> = {
  category: { name: 'الاسم', slug: 'المعرّف النصي', description: 'الوصف', active: 'التفعيل' },
  trainer: { display_name: 'اسم المدرب', bio: 'النبذة', specialty: 'التخصص', user_id: 'الحساب المرتبط', active: 'التفعيل' },
  course: { slug: 'المعرّف النصي', title: 'العنوان', summary: 'الملخص', outcomes: 'المخرجات', audience: 'الجمهور', prerequisites: 'المتطلبات السابقة', category_id: 'التصنيف' },
  offering: { course_id: 'الدورة', starts_at: 'وقت البداية', ends_at: 'وقت النهاية', registration_opens_at: 'فتح التسجيل', registration_closes_at: 'إغلاق التسجيل', delivery_mode: 'طريقة التدريب', location: 'الموقع', price_halalas: 'السعر', capacity: 'السعة', attendance_threshold_bps: 'نسبة الحضور', completion_requirements: 'متطلبات الإتمام' },
  session: { offering_id: 'الدفعة', title: 'العنوان', starts_at: 'وقت البداية', ends_at: 'وقت النهاية', active: 'التفعيل' },
};
const recordId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const version = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const status = (value: unknown): value is TrainingStatus => typeof value === 'string' && Object.hasOwn(STATUS_LABELS, value);

/** A deleted course or offering keeps a snapshot in its event: show what it was called, never its ID. */
function removedRecordDetails(entity: 'course' | 'offering', details: Record<string, unknown>, names: AuditNames): AuditDetail[] {
  const snapshot = details.snapshot && typeof details.snapshot === 'object' && !Array.isArray(details.snapshot) ? details.snapshot as Record<string, unknown> : {};
  const fields: AuditDetail[] = [];
  if (entity === 'course') {
    if (typeof snapshot.title === 'string' && snapshot.title.trim()) fields.push({ label: 'الدورة المحذوفة', value: snapshot.title.trim().slice(0, 160) });
    if (typeof details.offerings_deleted === 'number' && Number.isSafeInteger(details.offerings_deleted) && details.offerings_deleted > 0) fields.push({ label: 'دفعات حُذفت معها', value: details.offerings_deleted.toLocaleString('ar-SA-u-nu-latn') });
    return fields;
  }
  const course = recordId(details.course_id) ? names.course?.get(details.course_id) : undefined;
  fields.push({ label: 'الدورة', value: course ?? 'غير متاح (محذوفة أو خارج صلاحيتك)' });
  if (typeof snapshot.starts_at === 'string' && !Number.isNaN(Date.parse(snapshot.starts_at))) fields.push({ label: 'بداية الدفعة المحذوفة', value: new Date(snapshot.starts_at).toLocaleDateString('ar-SA-u-nu-latn-ca-gregory', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Riyadh' }) });
  return fields;
}

/** Render only recognized audit fields. Never forward payloads or arbitrary URLs. */
export function trainingAuditDetails(action: string, rawDetails: unknown, canManageTraining: boolean, names?: AuditNames): AuditDetail[] {
  if (!rawDetails || typeof rawDetails !== 'object' || Array.isArray(rawDetails)) return [];
  const details = rawDetails as Record<string, unknown>;
  const fields: AuditDetail[] = [];
  const removed = /^training\.(course|offering)\.deleted$/.exec(action);
  if (removed && names) return removedRecordDetails(removed[1] as 'course' | 'offering', details, names);
  const entityMatch = /^training\.(category|trainer|course|offering|session)\.(create|update|transition)$/.exec(action);
  const assignment = action === 'training.trainer.assign' || action === 'training.trainer.unassign';
  if (!entityMatch && !assignment) return fields;

  function addRecord(entity: Entity, id: unknown) {
    if (!recordId(id)) return;
    const path = entity === 'course' ? 'courses' : entity === 'offering' ? 'offerings' : null;
    const link = canManageTraining && path ? { href: `/admin/training/${path}/${id}` } : {};
    if (names) {
      const known = (entity === 'course' || entity === 'offering' || entity === 'trainer' || entity === 'category') ? names[entity]?.get(id) : undefined;
      // A record that no longer exists (or one this person may not read) has no name: say so instead of printing its ID.
      fields.push({ label: entityLabels[entity], value: known ?? 'غير متاح (محذوف أو خارج صلاحيتك)', ...(known ? link : {}) });
      return;
    }
    fields.push({ label: `معرف ${entityLabels[entity]}`, value: id, ...link });
  }

  if (entityMatch) {
    const entity = entityMatch[1] as Entity;
    if (entityMatch[2] === 'transition' && entity !== 'course' && entity !== 'offering') return [];
    fields.push({ label: 'السجل', value: entityLabels[entity] });
    addRecord(entity, details.entity_id);
  } else {
    addRecord('offering', details.offering_id);
    addRecord('trainer', details.trainer_id);
  }

  if (version(details.version)) {
    const previous = version(details.previous_version) ? ` (السابق ${details.previous_version.toLocaleString('ar-SA-u-nu-latn')})` : '';
    fields.push({ label: 'الإصدار', value: `${details.version.toLocaleString('ar-SA-u-nu-latn')}${previous}` });
  }
  if (entityMatch && entityMatch[2] !== 'transition' && Array.isArray(details.changed_fields)) {
    const labels = [...new Set(details.changed_fields
      .filter((field): field is string => typeof field === 'string')
      .map((field) => changedFieldLabels[entityMatch[1] as Entity][field])
      .filter((label): label is string => Boolean(label)))];
    if (labels.length > 0) fields.push({ label: 'الحقول المتغيرة', value: labels.join('، ') });
  }
  if (status(details.status)) {
    fields.push({ label: 'الحالة', value: status(details.previous_status) ? `من ${STATUS_LABELS[details.previous_status]} إلى ${STATUS_LABELS[details.status]}` : STATUS_LABELS[details.status] });
  }
  return fields;
}


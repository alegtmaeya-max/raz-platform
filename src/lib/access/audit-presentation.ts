import { STATUS_LABELS, type TrainingStatus } from '../training/types';

type AuditDetail = { label: string; value: string; href?: string };
const entityLabels = { category: 'التصنيف', trainer: 'المدرب', course: 'الدورة', offering: 'الدفعة', session: 'الجلسة' } as const;
type Entity = keyof typeof entityLabels;
const recordId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const version = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const status = (value: unknown): value is TrainingStatus => typeof value === 'string' && Object.hasOwn(STATUS_LABELS, value);

/** Render only recognized audit fields. Never forward payloads or arbitrary URLs. */
export function trainingAuditDetails(action: string, rawDetails: unknown, canManageTraining: boolean): AuditDetail[] {
  if (!rawDetails || typeof rawDetails !== 'object' || Array.isArray(rawDetails)) return [];
  const details = rawDetails as Record<string, unknown>;
  const fields: AuditDetail[] = [];
  const entityMatch = /^training\.(category|trainer|course|offering|session)\.(create|update|transition)$/.exec(action);
  const assignment = action === 'training.trainer.assign' || action === 'training.trainer.unassign';
  if (!entityMatch && !assignment) return fields;

  function addRecord(entity: Entity, id: unknown) {
    if (!recordId(id)) return;
    const path = entity === 'course' ? 'courses' : entity === 'offering' ? 'offerings' : null;
    fields.push({ label: `معرف ${entityLabels[entity]}`, value: id, ...(canManageTraining && path ? { href: `/admin/training/${path}/${id}` } : {}) });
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
    const previous = version(details.previous_version) ? ` (السابق ${details.previous_version.toLocaleString('ar-SA')})` : '';
    fields.push({ label: 'الإصدار', value: `${details.version.toLocaleString('ar-SA')}${previous}` });
  }
  if (status(details.status)) {
    fields.push({ label: 'الحالة', value: status(details.previous_status) ? `من ${STATUS_LABELS[details.previous_status]} إلى ${STATUS_LABELS[details.status]}` : STATUS_LABELS[details.status] });
  }
  return fields;
}

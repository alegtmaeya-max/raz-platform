import { formatCertificateDate } from '@/lib/catalog-data';

/** The only {variables} a template body may use. Must match private.certificate_template_check in the database. */
export const TEMPLATE_VARIABLES = ['{اسم_المتدرب}', '{اسم_الدورة}', '{عدد_الساعات}', '{تاريخ_البداية}', '{تاريخ_النهاية}', '{رقم_الشهادة}'] as const;
export type TemplateVariable = typeof TEMPLATE_VARIABLES[number];
export const MAX_SIGNATORIES = 3;
export type TemplateSignatory = { name: string; title: string; asset_id: string | null };
export type TemplateContent = {
  title: string; body: string; institution_name: string; license_number: string | null; orientation: 'landscape' | 'portrait';
  logo_asset_id: string | null; signatories: TemplateSignatory[];
};
/** What a certificate stores about the template that applied when it was issued. */
export type StoredTemplate = { version_id: string; course_id: string | null; version: number; content: TemplateContent };
export type TemplateVersionStatus = 'draft' | 'approved';
export type TemplateRead = {
  latest: { id: string; version: number; status: TemplateVersionStatus; content: TemplateContent; note: string; created_at: string } | null;
  in_force: { id: string; version: number; status: TemplateVersionStatus; created_at: string } | null;
  default_in_force: { id: string; version: number; status: TemplateVersionStatus; content: TemplateContent } | null;
  history: Array<{ id: string; version: number; status: TemplateVersionStatus; note: string; created_at: string; created_by_name: string | null }>;
};
export type TemplatesOverview = {
  default: { version: number; status: TemplateVersionStatus; created_at: string } | null; default_approved: boolean;
  courses: Array<{ course_id: string; title: string; version: number; status: TemplateVersionStatus; created_at: string; approved: boolean }>;
};
export type CertificateAsset = { id: string; kind: 'logo' | 'signature'; label: string; width: number; height: number; created_at: string };

/** Starting text for a new template: the wording of the built-in sheet, with variables in place of the learner's data. */
export const BUILT_IN_TEMPLATE: TemplateContent = {
  title: 'شهادة إتمام',
  body: 'يشهد مركز راز للتدريب بأن\n{اسم_المتدرب}\nقد أتمّ متطلبات الدورة التدريبية\n{اسم_الدورة}\nالمنعقدة من {تاريخ_البداية} إلى {تاريخ_النهاية}',
  institution_name: 'مركز راز للتدريب', license_number: null, orientation: 'landscape', logo_asset_id: null, signatories: [],
};

export type TemplateValues = { learnerName: string; courseTitle: string; hours: number | null | undefined; startsAt: string; endsAt: string; number: string | null };
export function templateValueMap(v: TemplateValues): Record<TemplateVariable, string> {
  return {
    '{اسم_المتدرب}': v.learnerName, '{اسم_الدورة}': v.courseTitle,
    '{عدد_الساعات}': typeof v.hours === 'number' && Number.isFinite(v.hours) && v.hours > 0 ? v.hours.toLocaleString('ar-SA') : '—',
    '{تاريخ_البداية}': formatCertificateDate(v.startsAt), '{تاريخ_النهاية}': formatCertificateDate(v.endsAt), '{رقم_الشهادة}': v.number ?? '—',
  };
}

export type BodySegment = { text: string; variable?: TemplateVariable };
/** Splits the body into lines, and each line into plain text and substituted variables. Output is plain text only: React escapes it. */
export function bodyLines(body: string, values: Record<TemplateVariable, string>): BodySegment[][] {
  const pattern = new RegExp(`(${TEMPLATE_VARIABLES.map((v) => v.replace(/[{}]/g, '\\$&')).join('|')})`, 'g');
  return body.replace(/\r\n?/g, '\n').split('\n').map((line) => line.trim()).filter(Boolean).map((line) =>
    line.split(pattern).filter((part) => part !== '').map((part) =>
      (TEMPLATE_VARIABLES as readonly string[]).includes(part) ? { text: values[part as TemplateVariable], variable: part as TemplateVariable } : { text: part }));
}

export function assetUrl(id: string): string { return `/certificate-assets/${id}`; }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const TEMPLATE_LIMITS = { title: [3, 80], body: [10, 1000], institution: [2, 100], license: 60, signatoryName: [2, 80], signatoryTitle: [2, 80] } as const;

type Parsed = { value: TemplateContent } | { error: string };
/** Reads the editor form. The database validates again and is the authority; this gives the person a precise message first. */
export function parseTemplateForm(form: FormData): Parsed {
  const text = (key: string) => { const v = form.get(key); return typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim() : ''; };
  const title = text('title'), body = text('body'), institution = text('institution_name'), license = text('license_number');
  const orientation = text('orientation') === 'portrait' ? 'portrait' : 'landscape';
  const within = (value: string, [min, max]: readonly [number, number]) => value.length >= min && value.length <= max;
  if (!within(title, TEMPLATE_LIMITS.title)) return { error: 'عنوان الشهادة من 3 إلى 80 حرفًا.' };
  if (!within(institution, TEMPLATE_LIMITS.institution)) return { error: 'اسم الجهة من حرفين إلى 100 حرف.' };
  if (!within(body, TEMPLATE_LIMITS.body)) return { error: 'نص الشهادة من 10 إلى 1000 حرف.' };
  if (license.length > TEMPLATE_LIMITS.license) return { error: 'رقم الترخيص أطول من 60 حرفًا.' };
  const allowed = new Set<string>(TEMPLATE_VARIABLES);
  const used = body.match(/\{[^{}]*\}/g) ?? [];
  const unknown = used.find((v) => !allowed.has(v));
  if (unknown) return { error: `المتغير ${unknown} غير معروف. استعمل المتغيرات المعروضة أسفل الحقل فقط.` };
  if (used.reduce((rest, v) => rest.replace(v, ''), body).match(/[{}]/)) return { error: 'في النص قوس { أو } بلا متغير كامل.' };
  const logo = text('logo_asset_id');
  if (logo && !UUID.test(logo)) return { error: 'الشعار المختار غير صالح.' };
  const signatories: TemplateSignatory[] = [];
  for (let i = 0; i < MAX_SIGNATORIES; i++) {
    const name = text(`signatory_name_${i}`), role = text(`signatory_title_${i}`), asset = text(`signatory_asset_${i}`);
    if (!name && !role && !asset) continue;
    if (!within(name, TEMPLATE_LIMITS.signatoryName) || !within(role, TEMPLATE_LIMITS.signatoryTitle)) return { error: `الموقّع ${i + 1}: اكتب الاسم والصفة (من حرفين إلى 80).` };
    if (asset && !UUID.test(asset)) return { error: `صورة توقيع الموقّع ${i + 1} غير صالحة.` };
    signatories.push({ name, title: role, asset_id: asset || null });
  }
  return { value: { title, body, institution_name: institution, license_number: license || null, orientation, logo_asset_id: logo || null, signatories } };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export function isTemplateContent(v: unknown): v is TemplateContent {
  return isRecord(v) && typeof v.title === 'string' && typeof v.body === 'string' && typeof v.institution_name === 'string'
    && (v.orientation === 'landscape' || v.orientation === 'portrait') && Array.isArray(v.signatories);
}
export function isStoredTemplate(v: unknown): v is StoredTemplate { return isRecord(v) && typeof v.version_id === 'string' && isTemplateContent(v.content); }
export const isTemplateRead = (v: unknown): v is TemplateRead => isRecord(v) && Array.isArray(v.history);
export const isTemplatesOverview = (v: unknown): v is TemplatesOverview => isRecord(v) && Array.isArray(v.courses);
export const isAssetList = (v: unknown): v is CertificateAsset[] => Array.isArray(v);

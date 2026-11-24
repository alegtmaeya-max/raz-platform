// Mirrors private.file_type_for in the database; the database check is authoritative.
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const FILE_BUCKET = 'raz-files';
const TYPES: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', txt: 'text/plain',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
export const ACCEPT_ATTRIBUTE = Object.keys(TYPES).map(ext => `.${ext}`).join(',');
export const ALLOWED_LABEL = 'PDF وصور PNG/JPG وملفات Word وExcel وPowerPoint ونص عادي، حتى 10 ميغابايت';

export function fileTypeFor(name: string): string | null {
  const ext = /\.([A-Za-z0-9]{1,5})$/.exec(name)?.[1]?.toLowerCase();
  return ext ? TYPES[ext] ?? null : null;
}

export type FileCheck = { ok: true; mime: string } | { ok: false; message: string };
export function checkFile(name: string, size: number): FileCheck {
  const mime = fileTypeFor(name);
  if (!mime) return { ok: false, message: 'نوع الملف غير مسموح. الأنواع المسموحة: ' + ALLOWED_LABEL + '.' };
  if (size < 1) return { ok: false, message: 'الملف فارغ.' };
  if (size > MAX_FILE_BYTES) return { ok: false, message: 'حجم الملف أكبر من 10 ميغابايت.' };
  return { ok: true, mime };
}

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} بايت`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} ك.ب`;
  return `${(bytes / 1024 / 1024).toFixed(1)} م.ب`;
}

export type FileItem = { id: string; name: string; mime: string; size: number };
export function parseFileList(value: unknown): FileItem[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is FileItem => Boolean(v) && typeof v.id === 'string' && typeof v.name === 'string' && typeof v.size === 'number')
    .map(v => ({ id: v.id, name: v.name, mime: String(v.mime), size: v.size }));
}

// Same request id for the same learner, assignment and attempt, so uploaded files survive page refreshes.
export async function stableSubmissionId(assignment: string, user: string, attempt: number) {
  const data = new TextEncoder().encode(`raz-submission:${assignment}:${user}:${attempt}`);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  hash[6] = (hash[6] & 0x0f) | 0x40; hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = Array.from(hash.slice(0, 16), b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

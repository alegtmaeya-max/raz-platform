// «تعرّف على راز»: PDF files (company profile, guides, policies) that visitors read on /about. Shared by the page, the reader and the admin screen.
export const ABOUT_BUCKET = 'raz-about-docs';
export type AboutKind = 'profile' | 'guide' | 'policy';
export const ABOUT_KINDS: readonly AboutKind[] = ['profile', 'guide', 'policy'];
export const ABOUT_KIND_LABELS: Record<AboutKind, string> = { profile: 'ملف تعريفي', guide: 'دليل', policy: 'سياسة' };
/** Tab names on the public page, in the plural. */
export const ABOUT_KIND_TABS: Record<AboutKind, string> = { profile: 'الملف التعريفي', guide: 'الأدلة', policy: 'السياسات' };
export type AboutStatus = 'draft' | 'published' | 'archived';
export const ABOUT_STATUS_LABELS: Record<AboutStatus, string> = { draft: 'مسودة', published: 'منشور', archived: 'مؤرشف' };

export type AboutDocument = {
  id: string; kind: AboutKind; title: string; description: string; file_name: string; size_bytes: number; page_count: number;
  allow_download: boolean; featured: boolean; status: AboutStatus; file_ready: boolean; revision: number; published_at: string | null; updated_at: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isAboutId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
const record = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const text = (value: unknown) => typeof value === 'string' ? value : null;
const whole = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;

export function parseAboutDocument(value: unknown): AboutDocument | null {
  const v = record(value); if (!v) return null;
  const id = text(v.id), title = text(v.title), name = text(v.file_name), size = whole(v.size_bytes), pages = whole(v.page_count), revision = whole(v.revision), updated = text(v.updated_at);
  const kind = ABOUT_KINDS.find(k => k === v.kind);
  const status = (['draft', 'published', 'archived'] as const).find(s => s === v.status);
  if (!isAboutId(id) || !title || !name || !size || !pages || !revision || !updated || !kind || !status) return null;
  return {
    id, kind, title, description: text(v.description) ?? '', file_name: name, size_bytes: size, page_count: pages,
    allow_download: v.allow_download === true, featured: v.featured === true, status, file_ready: v.file_status === 'ready', revision,
    published_at: text(v.published_at), updated_at: updated,
  };
}
export function parseAboutList(value: unknown): AboutDocument[] {
  return Array.isArray(value) ? value.flatMap(item => { const doc = parseAboutDocument(item); return doc ? [doc] : []; }) : [];
}

/** The database allows only PDFs up to 10 MB and up to 500 pages; the browser checks first so a person sees a clear reason. */
export const ABOUT_MAX_BYTES = 10 * 1024 * 1024;
export const ABOUT_MAX_PAGES = 500;
export type AboutFileCheck = { ok: true } | { ok: false; message: string };
export function checkAboutFile(name: string, size: number, mime: string): AboutFileCheck {
  if (!/\.pdf$/i.test(name) || (mime && mime !== 'application/pdf')) return { ok: false, message: 'الملف يجب أن يكون بصيغة PDF.' };
  if (size < 1) return { ok: false, message: 'الملف فارغ.' };
  if (size > ABOUT_MAX_BYTES) return { ok: false, message: 'حجم الملف أكبر من 10 ميغابايت. اضغط الملف أو اختر ملفًا أصغر.' };
  return { ok: true };
}
/** A real PDF starts with «%PDF-» within its first bytes; the name alone proves nothing. */
export function looksLikePdf(bytes: Uint8Array): boolean {
  const head = String.fromCharCode(...bytes.slice(0, 1024));
  return head.includes('%PDF-');
}

/** Cover colours by kind, taken from the platform palette. `band` is the stripe on the drawn first page. */
export const ABOUT_KIND_TINT: Record<AboutKind, { tint: string; band: string }> = {
  profile: { tint: '#17708c', band: '#e8b64a' },
  guide: { tint: '#0c2b38', band: '#17708c' },
  policy: { tint: '#6fc3dc', band: '#17708c' },
};

/** Tabs: «الكل» plus a tab for each kind that has at least one document. */
export function aboutTabs(docs: readonly AboutDocument[]): { id: 'all' | AboutKind; label: string; count: number }[] {
  return [{ id: 'all' as const, label: 'الكل', count: docs.length },
    ...ABOUT_KINDS.flatMap(kind => { const count = docs.filter(d => d.kind === kind).length; return count ? [{ id: kind, label: ABOUT_KIND_TABS[kind], count }] : []; })];
}

export const aboutFilePath = (id: string) => `${id}.pdf`;
export const aboutFileHref = (id: string, download = false) => `/about/files/${id}${download ? '?download=1' : ''}`;

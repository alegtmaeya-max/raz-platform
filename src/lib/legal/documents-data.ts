export type LegalDocType = 'privacy' | 'terms' | 'refund';
export const LEGAL_DOC_TYPES: readonly LegalDocType[] = ['privacy', 'terms', 'refund'];
export const LEGAL_DOC_LABELS: Record<LegalDocType, string> = { privacy: 'سياسة الخصوصية', terms: 'الشروط والأحكام', refund: 'سياسة الاسترجاع والإلغاء' };

export type PublishedLegalDocument = { id: string; version: number; title: string; body: string; published_at: string };
export type LegalReference = { id: string; version: number; title: string; published_at: string };
export type LegalCurrent = { privacy: LegalReference | null; terms: LegalReference | null; refund: LegalReference | null };
export type LegalDraft = { id: string; title: string; body: string; revision: number; updated_at: string };
export type LegalAdminDocument = {
  doc_type: LegalDocType; draft: LegalDraft | null; latest: PublishedLegalDocument | null;
  history: { version: number; title: string; published_at: string }[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const record = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const text = (value: unknown) => typeof value === 'string' ? value : null;
const whole = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;

export function parseReference(value: unknown): LegalReference | null {
  const v = record(value); if (!v) return null;
  const id = text(v.id), title = text(v.title), at = text(v.published_at), version = whole(v.version);
  return id && UUID.test(id) && title && at && version ? { id, version, title, published_at: at } : null;
}
export function parseLegalCurrent(value: unknown): LegalCurrent | null {
  const v = record(value); if (!v) return null;
  return { privacy: parseReference(v.privacy), terms: parseReference(v.terms), refund: parseReference(v.refund) };
}
export function parseLegalDocument(value: unknown): PublishedLegalDocument | null {
  const v = record(value); const ref = parseReference(v);
  const body = v ? text(v.body) : null;
  return ref && body ? { ...ref, body } : null;
}
export function parseLegalAdmin(value: unknown): LegalAdminDocument | null {
  const v = record(value); if (!v || !(LEGAL_DOC_TYPES as readonly unknown[]).includes(v.doc_type)) return null;
  const d = record(v.draft);
  const draft = d && text(d.id) && text(d.title) !== null && text(d.body) !== null && Number.isSafeInteger(d.revision) && text(d.updated_at)
    ? { id: d.id as string, title: d.title as string, body: d.body as string, revision: d.revision as number, updated_at: d.updated_at as string } : null;
  const history = Array.isArray(v.history) ? v.history.flatMap(item => {
    const h = record(item); const version = h && whole(h.version);
    return h && version && text(h.title) && text(h.published_at) ? [{ version, title: h.title as string, published_at: h.published_at as string }] : [];
  }) : [];
  return { doc_type: v.doc_type as LegalDocType, draft, latest: parseLegalDocument(v.latest), history };
}

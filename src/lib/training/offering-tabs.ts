// The offering page has five tabs. Every older ?tab= value still arrives from saved links, the home page, alerts and the
// publication checklist, so each one is mapped to the tab (and section) that now holds its content.
export const OFFERING_TABS = ['overview', 'learners', 'content', 'sessions', 'certificates'] as const;
export type OfferingTab = (typeof OFFERING_TABS)[number];

export const OFFERING_TAB_LABELS: Record<OfferingTab, string> = {
  overview: 'نظرة عامة',
  learners: 'المتدربون',
  content: 'المحتوى والأنشطة',
  sessions: 'الجلسات والمدربون',
  certificates: 'الشهادات والتقارير',
};

/** Old tab id → [new tab, section anchor inside it]. «learners» and «certificates» kept their ids, so they need no entry. */
export const LEGACY_OFFERING_TABS: Record<string, readonly [OfferingTab, string?]> = {
  publish: ['overview'],
  details: ['overview', 'details'],
  attendance: ['learners', 'attendance'],
  results: ['learners', 'attendance'],
  activities: ['content', 'activities'],
  assessments: ['content', 'activities'],
  materials: ['content', 'materials'],
  schedule: ['sessions', 'sessions'],
  trainers: ['sessions', 'trainers'],
  report: ['certificates', 'report'],
  'enrollment-report': ['certificates', 'enrollment-report'],
};

export type ResolvedOfferingTab = { tab: OfferingTab | null; section?: string; redirect: boolean };

/** A current id is used as it is; an old id says where to go; anything else (or nothing) lets the page pick its default. */
export function resolveOfferingTab(raw: string | null | undefined): ResolvedOfferingTab {
  if (!raw) return { tab: null, redirect: false };
  if ((OFFERING_TABS as readonly string[]).includes(raw)) return { tab: raw as OfferingTab, redirect: false };
  const legacy = Object.hasOwn(LEGACY_OFFERING_TABS, raw) ? LEGACY_OFFERING_TABS[raw] : undefined;
  return legacy ? { tab: legacy[0], section: legacy[1], redirect: true } : { tab: null, redirect: true };
}

/** The address an old link is sent to; other query parameters (focus) survive. */
export function offeringTabRedirect(offeringId: string, params: Record<string, string | undefined>): string | null {
  const resolved = resolveOfferingTab(params.tab);
  if (!resolved.redirect) return null;
  const query = new URLSearchParams();
  if (resolved.tab) query.set('tab', resolved.tab);
  for (const [key, value] of Object.entries(params)) if (key !== 'tab' && value) query.set(key, value);
  const qs = query.toString();
  return `/admin/training/offerings/${offeringId}${qs ? `?${qs}` : ''}${resolved.section ? `#${resolved.section}` : ''}`;
}

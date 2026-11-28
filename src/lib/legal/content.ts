// Structure of /contact. Privacy and terms are no longer defined here: they are edited in /admin/legal,
// stored in the database and shown only once published (see src/lib/legal/documents.ts).
// STRUCTURE ONLY: no wording is written here; until the owner approves the page it is not shown publicly.
export type LegalSlug = 'contact';
export type LegalSection = { heading: string; body: string[] | null };
export type LegalPage = {
  slug: LegalSlug; title: string; summary: string;
  approved: boolean;           // flip to true only with the owner's approved text
  updatedAt: string | null;    // ISO date of the approved text
  sections: LegalSection[];
};

export const PENDING_LABEL = 'بانتظار النص المعتمد';

export const LEGAL_PAGES: Record<LegalSlug, LegalPage> = {
  contact: {
    slug: 'contact', title: 'تواصل معنا', summary: 'قنوات الدعم وساعات العمل.', approved: false, updatedAt: null,
    sections: [
      { heading: 'البريد الإلكتروني للدعم', body: null },
      { heading: 'الجوال أو واتساب', body: null },
      { heading: 'ساعات العمل', body: null },
      { heading: 'العنوان', body: null },
    ],
  },
};

// The contact page shows the details administrators entered under "بيانات الجهة"; no wording is added here.
export function withOrganizationDetails(page: LegalPage, org: { support_email: string; phone: string; working_hours: string; address: string }): LegalPage {
  if (page.slug !== 'contact') return page;
  const values: Record<string, string> = { 'البريد الإلكتروني للدعم': org.support_email, 'الجوال أو واتساب': org.phone, 'ساعات العمل': org.working_hours, 'العنوان': org.address };
  return { ...page, sections: page.sections.map(section => ({ ...section, body: values[section.heading] ? [values[section.heading]] : section.body })) };
}

export const LEGAL_SLUGS = Object.keys(LEGAL_PAGES) as LegalSlug[];

// Preview deployments (and the QA database) may show pending pages so the
// structure can be reviewed; production shows a page only once it is approved.
export function legalPageVisible(page: LegalPage, env: Record<string, string | undefined> = process.env) {
  return page.approved || env.RAZ_LEGAL_PREVIEW === 'true';
}

export function publishedLegalLinks(env: Record<string, string | undefined> = process.env) {
  return LEGAL_SLUGS.map(slug => LEGAL_PAGES[slug]).filter(page => legalPageVisible(page, env))
    .map(page => ({ href: `/${page.slug}`, label: page.title }));
}

import { notFound } from 'next/navigation';
import { LEGAL_PAGES, legalPageVisible, PENDING_LABEL, withOrganizationDetails } from '@/lib/legal/content';
import { loadPublishedLegal } from '@/lib/legal/documents';
import { LEGAL_DOC_LABELS, type LegalDocType } from '@/lib/legal/documents-data';
import { loadOrganization } from '@/lib/organization';
import { LegalText } from './legal-text';

const SUMMARY: Record<LegalDocType, string> = { privacy: 'كيف يتعامل المركز مع بياناتك الشخصية.', terms: 'شروط استخدام المنصة والتسجيل في الدورات.' };
const dateFormat = new Intl.DateTimeFormat('ar-SA', { dateStyle: 'long', timeZone: 'Asia/Riyadh' });

export async function legalDocumentMetadata(kind: LegalDocType) {
  const document = await loadPublishedLegal(kind);
  return { title: document?.title ?? LEGAL_DOC_LABELS[kind], description: SUMMARY[kind], robots: document ? undefined : { index: false, follow: false } };
}

// Privacy and terms come from the database and appear only once published; otherwise the route is a 404.
export async function LegalDocumentView({ kind }: { kind: LegalDocType }) {
  const [organization, document] = await Promise.all([loadOrganization(), loadPublishedLegal(kind)]);
  if (!document) notFound();
  return <main id="main" tabIndex={-1} className="container section">
    <div className="page-heading"><span className="eyebrow">{organization.name}</span><h1>{document.title}</h1><p>{SUMMARY[kind]}</p></div>
    <article className="panel legal-text">
      <p className="hint">الإصدار {new Intl.NumberFormat('ar-SA').format(document.version)} — آخر تحديث: {dateFormat.format(new Date(document.published_at))}</p>
      <LegalText body={document.body} />
    </article>
  </main>;
}

export function legalMetadata(slug: 'contact') {
  const page = LEGAL_PAGES[slug];
  return { title: page.title, description: page.summary, robots: page.approved ? undefined : { index: false, follow: false } };
}

// The contact page still shows the structure with the details entered under "بيانات الجهة".
export async function LegalPageView({ slug }: { slug: 'contact' }) {
  const organization = await loadOrganization();
  const page = withOrganizationDetails(LEGAL_PAGES[slug], organization);
  if (!legalPageVisible(page)) notFound();
  return <main id="main" tabIndex={-1} className="container section">
    <div className="page-heading"><span className="eyebrow">{organization.name}</span><h1>{page.title}</h1><p>{page.summary}</p></div>
    {!page.approved && <div className="notice" role="status"><strong>{PENDING_LABEL}</strong><br />هذه الصفحة تعرض الهيكل فقط ولم يُعتمد نصها بعد.</div>}
    <article className="panel">
      {page.sections.map(section => <section key={section.heading}>
        <h2>{section.heading}</h2>
        {section.body ? section.body.map((paragraph, i) => <p key={i}>{paragraph}</p>) : <p className="hint">{PENDING_LABEL}</p>}
      </section>)}
      {page.approved && page.updatedAt && <p className="hint">آخر تحديث: {page.updatedAt}</p>}
    </article>
  </main>;
}

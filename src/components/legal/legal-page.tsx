import { notFound } from 'next/navigation';
import { CONTACT_SUMMARY, CONTACT_TITLE, contactSections, contactVisible } from '@/lib/legal/content';
import { loadPublishedLegal } from '@/lib/legal/documents';
import { LEGAL_DOC_LABELS, type LegalDocType } from '@/lib/legal/documents-data';
import { loadOrganization } from '@/lib/organization';
import { shareMetadata } from '@/lib/seo';
import { LegalText } from './legal-text';
import { formatDate } from '@/lib/format/locale';

const SUMMARY: Record<LegalDocType, string> = { privacy: 'كيف يتعامل المركز مع بياناتك الشخصية.', terms: 'شروط استخدام المنصة والتسجيل في الدورات.', refund: 'متى يُلغى التسجيل وكيف يُسترد المبلغ.' };
const dateFormat = { format: formatDate };

export async function legalDocumentMetadata(kind: LegalDocType) {
  const [organization, document] = await Promise.all([loadOrganization(), loadPublishedLegal(kind)]);
  if (!document) return { title: LEGAL_DOC_LABELS[kind], description: SUMMARY[kind], robots: { index: false, follow: false } };
  return { title: document.title, ...shareMetadata({ title: document.title, description: SUMMARY[kind], path: `/${kind}`, siteName: organization.name }) };
}

// Legal texts come from the database and appear only once published; otherwise the route is a 404.
export async function LegalDocumentView({ kind }: { kind: LegalDocType }) {
  const [organization, document] = await Promise.all([loadOrganization(), loadPublishedLegal(kind)]);
  if (!document) notFound();
  return <main id="main" tabIndex={-1} className="container section">
    <div className="page-heading"><span className="eyebrow">{organization.name}</span><h1>{document.title}</h1><p>{SUMMARY[kind]}</p></div>
    <article className="panel legal-text">
      <p className="hint">الإصدار {new Intl.NumberFormat('ar-SA-u-nu-latn').format(document.version)} — آخر تحديث: {dateFormat.format(new Date(document.published_at))}</p>
      <LegalText body={document.body} />
    </article>
  </main>;
}

export async function contactMetadata() {
  const organization = await loadOrganization();
  if (!contactVisible(organization)) return { title: CONTACT_TITLE, description: CONTACT_SUMMARY, robots: { index: false, follow: false } };
  return { title: CONTACT_TITLE, ...shareMetadata({ title: CONTACT_TITLE, description: CONTACT_SUMMARY, path: '/contact', siteName: organization.name }) };
}

// Shown as soon as an email or phone is entered under "بيانات الجهة"; 404 until then.
export async function ContactPageView() {
  const organization = await loadOrganization();
  if (!contactVisible(organization)) notFound();
  return <main id="main" tabIndex={-1} className="container section">
    <div className="page-heading"><span className="eyebrow">{organization.name}</span><h1>{CONTACT_TITLE}</h1><p>{CONTACT_SUMMARY}</p></div>
    <article className="panel">
      {contactSections(organization).map(section => <section key={section.heading}><h2>{section.heading}</h2><p>{section.text}</p></section>)}
    </article>
  </main>;
}

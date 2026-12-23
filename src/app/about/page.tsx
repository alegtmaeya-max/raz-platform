import { notFound } from 'next/navigation';
import { AboutLibrary } from '@/components/about/about-library';
import { isAboutId } from '@/lib/about/data';
import { loadAboutDocuments } from '@/lib/about/documents';
import { loadOrganization } from '@/lib/organization';
import { shareMetadata } from '@/lib/seo';
import './about.css';

export const dynamic = 'force-dynamic';
const SUMMARY = 'ملفاتنا التعريفية وأدلتنا وسياساتنا في مكان واحد. اقرأها هنا مباشرة.';

export async function generateMetadata() {
  const [organization, docs] = await Promise.all([loadOrganization(), loadAboutDocuments()]);
  const title = `تعرّف على ${organization.name}`;
  if (!docs.length) return { title, description: SUMMARY, robots: { index: false, follow: false } };
  return { title, ...shareMetadata({ title, description: SUMMARY, path: '/about', siteName: organization.name }) };
}

// Published PDFs only; with none published the page is a 404 and its links stay hidden, like the legal texts.
export default async function AboutPage({ searchParams }: { searchParams: Promise<{ doc?: string | string[] }> }) {
  const [organization, docs, query] = await Promise.all([loadOrganization(), loadAboutDocuments(), searchParams]);
  if (!docs.length) notFound();
  const wanted = Array.isArray(query.doc) ? query.doc[0] : query.doc;
  return <main id="main" tabIndex={-1} className="about-page">
    <section className="about-hero"><div className="container">
      <h1>تعرّف على {organization.name}</h1>
      <p>{SUMMARY}</p>
    </div></section>
    <AboutLibrary docs={docs} initialId={isAboutId(wanted) ? wanted : undefined} />
  </main>;
}

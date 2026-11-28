import { notFound } from 'next/navigation';
import { LEGAL_PAGES, legalPageVisible, PENDING_LABEL, type LegalSlug } from '@/lib/legal/content';

export function legalMetadata(slug: LegalSlug) {
  const page = LEGAL_PAGES[slug];
  return { title: page.title, description: page.summary, robots: page.approved ? undefined : { index: false, follow: false } };
}

export function LegalPageView({ slug }: { slug: LegalSlug }) {
  const page = LEGAL_PAGES[slug];
  if (!legalPageVisible(page)) notFound();
  return <main id="main" tabIndex={-1} className="container section">
    <div className="page-heading"><span className="eyebrow">مركز راز للتدريب</span><h1>{page.title}</h1><p>{page.summary}</p></div>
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

import Link from 'next/link';
import '@/components/enrollments/enrollments.css';

/** A tab body that points to the full registration report (the report is its own page so the heavy read happens only when it is opened). */
export function ReportLink({ href, title, description, label }: { href: string; title: string; description: string; label: string }) {
  return <section className="panel training-editor-card"><h2>{title}</h2><p>{description}</p><p><Link className="button" href={href}>{label}</Link></p></section>;
}

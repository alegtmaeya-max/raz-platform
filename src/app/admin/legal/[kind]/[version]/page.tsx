import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { hasPermission } from '@/lib/access/types';
import { requireStaff } from '@/lib/access/server';
import { LEGAL_DOC_LABELS, LEGAL_DOC_TYPES, parseLegalDocument, type LegalDocType } from '@/lib/legal/documents-data';
import { LegalText } from '@/components/legal/legal-text';
import '@/components/product/product.css';
import { formatDate } from '@/lib/format/locale';

export const metadata = { title: 'إصدار منشور' };
export const dynamic = 'force-dynamic';
const dateFormat = { format: formatDate };

export default async function LegalVersion({ params }: { params: Promise<{ kind: string; version: string }> }) {
  const { kind, version } = await params;
  const wanted = Number(version);
  if (!(LEGAL_DOC_TYPES as readonly string[]).includes(kind) || !Number.isSafeInteger(wanted) || wanted < 1) notFound();
  const { db, context } = await requireStaff();
  if (!hasPermission(context, 'legal.manage')) redirect('/access-denied?portal=staff');
  const { data, error } = await db.rpc('legal_admin_version', { kind, wanted });
  if (error) throw new Error('Legal version unavailable');
  const document = parseLegalDocument(data);
  if (!document) notFound();
  return <div className="product-shell"><Link href="/admin/legal">← النصوص القانونية</Link>
    <div className="page-heading"><span className="eyebrow">{LEGAL_DOC_LABELS[kind as LegalDocType]}</span><h1>{document.title}</h1>
      <p>الإصدار {new Intl.NumberFormat('ar-SA-u-nu-latn').format(document.version)} — نُشر في {dateFormat.format(new Date(document.published_at))}. هذا الإصدار محفوظ ولا يمكن تعديله.</p></div>
    <article className="panel legal-text"><LegalText body={document.body} /></article></div>;
}

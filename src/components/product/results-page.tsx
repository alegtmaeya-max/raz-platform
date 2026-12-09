import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { requireStaff } from '@/lib/access/server';
import { UUID_PATTERN } from '@/lib/training/validation';
import { productModulesEnabled } from '@/lib/product/config';
import { activityRoot } from '@/lib/product/activity-types';
import { sortKey, statusFilter, type ActivityResults, type ResultKind } from '@/lib/product/results';
import { ResultsView } from './results-view';
import './product.css';

/** One quiz or rating form's results as a page of its own (the assignment shows its table on its own page). */
export async function ResultsPage({ offering, kind, target, portal, sort, status }: { offering: string; kind: string; target: string; portal: 'admin' | 'trainer'; sort?: string; status?: string }) {
  if (!productModulesEnabled() || !['assignment', 'assessment', 'feedback'].includes(kind) || ![offering, target].every(id => UUID_PATTERN.test(id))) notFound();
  if (kind === 'assignment') redirect(`${activityRoot(offering, portal)}/assignments/${target}`);
  const { db } = await requireStaff(portal === 'admin' ? 'learning.manage' : 'trainer.portal');
  const { data, error } = await db.rpc('activity_results', { kind, target_id: target });
  if (error?.code === '42501' || error?.code === '22023') notFound();
  if (error || !data || !Array.isArray(data.rows)) throw new Error('Results unavailable');
  const results = data as ActivityResults, root = activityRoot(offering, portal);
  return <div className="product-shell"><Link href={root}>العودة إلى مساحة التعلم</Link><h1>{results.title}</h1>
    <ResultsView offering={offering} results={results} portal={portal} sort={sortKey(sort)} status={statusFilter(kind as ResultKind, status)} /></div>;
}

import { notFound } from 'next/navigation';
import Link from 'next/link';
import { productModulesEnabled } from '@/lib/product/config';
import { readOfferingContext } from '@/lib/training/server';
import { TrainerActionBar } from '@/components/trainer/action-bar';
import { OfferingOverview } from '@/components/training-shared/offering-overview';
import { SessionDeliveries } from '@/components/product/session-deliveries';
import { TrainerRoster } from '@/components/product/trainer-roster';
import '@/components/product/product.css';
export const dynamic = 'force-dynamic';
export default async function TrainerOffering({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ q?: string | string[] }> }) {
  const { id } = await params;
  const { q } = await searchParams;
  const value = await readOfferingContext(id, 'trainer');
  if (!value) notFound();
  const product = productModulesEnabled();
  return <><p><Link href="/trainer">العودة إلى دفعاتي</Link></p><OfferingOverview value={value} tabs={<TrainerActionBar offeringId={id} sessions={value.sessions} product={product} />} />
    {product && <div className="product-shell" style={{ marginBlockStart: '1.5rem' }}><SessionDeliveries offering={id} portal="trainer" /><TrainerRoster offering={id} query={typeof q === 'string' ? q.slice(0, 80) : ''} /></div>}</>;
}

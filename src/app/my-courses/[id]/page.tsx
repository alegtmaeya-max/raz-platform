import Link from 'next/link';
import { notFound } from 'next/navigation';
import { readOfferingContext } from '@/lib/training/server';
import { OfferingOverview } from '@/components/training-shared/offering-overview';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'تفاصيل دورتي' };
export default async function MyOffering({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const value = await readOfferingContext(id, 'learner');
  if (!value) notFound();
  return <main id="main" tabIndex={-1} className="container section"><p style={{ marginBlockEnd: '1rem' }}><Link href="/my-courses">العودة إلى دوراتي</Link></p><OfferingOverview value={value} /></main>;
}

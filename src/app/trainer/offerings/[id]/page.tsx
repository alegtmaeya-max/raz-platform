import { notFound } from 'next/navigation';
import { readOfferingContext } from '@/lib/training/server';
import { OfferingOverview } from '@/components/training-shared/offering-overview';
export default async function TrainerOffering({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const value = await readOfferingContext(id, 'trainer');
  if (!value) notFound();
  return <OfferingOverview value={value} />;
}

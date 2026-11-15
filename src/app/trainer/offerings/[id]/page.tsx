import { notFound } from 'next/navigation';
import Link from 'next/link';
import { productModulesEnabled } from '@/lib/product/config';
import { readOfferingContext } from '@/lib/training/server';
import { OfferingOverview } from '@/components/training-shared/offering-overview';
export default async function TrainerOffering({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const value = await readOfferingContext(id, 'trainer');
  if (!value) notFound();
  return <>{productModulesEnabled()&&<p><Link className="button" href={`/trainer/learning/${id}`}>إدارة المواد والحضور والاختبارات</Link></p>}<OfferingOverview value={value} /></>;
}


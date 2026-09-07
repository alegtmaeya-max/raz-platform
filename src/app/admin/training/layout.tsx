import { requireStaff } from '@/lib/access/server';
import { TrainingFrame } from '@/components/training/frame';

export const metadata = { title: 'إدارة التدريب | راز' };
export default async function TrainingLayout({ children }: { children: React.ReactNode }) {
  await requireStaff('training_admin');
  return <TrainingFrame>{children}</TrainingFrame>;
}

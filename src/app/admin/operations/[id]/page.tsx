import { notFound, redirect } from 'next/navigation';
import { requireStaff } from '@/lib/access/server';
import { UUID_PATTERN } from '@/lib/training/validation';
export const dynamic = 'force-dynamic';
// Registration, attendance, assessments and certificates now live as tabs of the
// single offering page; keep old links (and bookmarks) working.
export default async function OperationsOffering({ params }: { params: Promise<{ id: string }> }) {
  await requireStaff('registrations.manage');
  const { id } = await params;
  if (!UUID_PATTERN.test(id)) notFound();
  redirect(`/admin/training/offerings/${id}?tab=activities`);
}

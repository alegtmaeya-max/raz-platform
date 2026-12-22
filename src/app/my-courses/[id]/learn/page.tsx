import { notFound, redirect } from 'next/navigation';
import { productModulesEnabled } from '@/lib/product/config';
import { tabHref } from '@/lib/learner/course-tabs';
export const dynamic = 'force-dynamic';

/** The old «مساحة التعلم» address, kept so saved links and notifications still work: it opens the content section of the course page. */
export default async function Learn({ params }: { params: Promise<{ id: string }> }) {
  if (!productModulesEnabled()) notFound();
  const { id } = await params;
  redirect(tabHref(id, 'content'));
}

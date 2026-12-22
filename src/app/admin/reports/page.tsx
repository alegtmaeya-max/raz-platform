import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/access/server';
import { firstReportHref } from '@/lib/access/navigation';
import { productModulesEnabled } from '@/lib/product/config';

/** «التقارير» is one sidebar entry: it opens the first report tab this person may see. */
export default async function ReportsIndex() {
  const { context } = await requireStaff();
  redirect(firstReportHref(context, productModulesEnabled()) ?? '/admin');
}

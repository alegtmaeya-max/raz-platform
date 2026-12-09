import { NextResponse } from 'next/server';
import { readAccess } from '@/lib/access/server';
import { readEnrollmentCount } from '@/lib/access/enrollment-count';
import { showLearnerSection } from '@/lib/access/navigation';

export const dynamic = 'force-dynamic';

/**
 * Tells the public header whether to show «دوراتي»: the same rule as the sidebars and the profile page (showLearnerSection).
 * The header is a static client component, so it asks once after sign-in. No session or an error answers «show» so a learner never loses the link.
 */
export async function GET() {
  const headers = { 'Cache-Control': 'private, no-store' };
  const access = await readAccess();
  if (access.kind !== 'session') return NextResponse.json({ show: true }, { headers });
  const enrollments = await readEnrollmentCount(access.db);
  return NextResponse.json({ show: showLearnerSection(access.context.roles, enrollments) }, { headers });
}

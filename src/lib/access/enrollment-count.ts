import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';

/** How many enrolments the signed-in user has (any status). A read error counts as zero, which only hides the optional learner links. */
export async function readEnrollmentCount(db: Pick<SupabaseClient, 'rpc'>): Promise<number> {
  try {
    const { data, error } = await db.rpc('my_enrollment_count');
    return !error && typeof data === 'number' && Number.isFinite(data) ? data : 0;
  } catch { return 0; }
}

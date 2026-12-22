import 'server-only';

type Rpc = { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

/** How many learners asked to be told when this course opens a date (a demand indicator; never who). Null when it cannot be read, so the page just omits it. */
export async function readInterestCount(db: Rpc, courseId: string): Promise<number | null> {
  try {
    const { data, error } = await db.rpc('training_course_interest_counts', { course_ids: [courseId] });
    if (error || !data || typeof data !== 'object' || Array.isArray(data)) return null;
    const value = (data as Record<string, unknown>)[courseId];
    return value === undefined ? 0 : Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : null;
  } catch { return null; }
}

import 'server-only';

type Rpc = { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

/** The meeting link saved for one online offering, for its edit form. Empty when there is none or the database does not serve it. */
export async function readOfferingMeetingLink(db: Rpc, offeringId: string): Promise<string> {
  try {
    const { data, error } = await db.rpc('offering_meeting_get', { target_offering: offeringId });
    return !error && typeof data === 'string' ? data : '';
  } catch { return ''; }
}

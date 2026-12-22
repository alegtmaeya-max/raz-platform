import 'server-only';

type Rpc = { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

/** Session id → public description for one batch. Empty when the database does not serve it (yet): the editor then simply starts blank. */
export async function readSessionDescriptions(db: Rpc, offeringId: string): Promise<Record<string, string>> {
  try {
    const { data, error } = await db.rpc('training_session_descriptions', { target_offering: offeringId });
    if (error || !data || typeof data !== 'object' || Array.isArray(data)) return {};
    return Object.fromEntries(Object.entries(data as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === 'string').slice(0, 200));
  } catch { return {}; }
}

import 'server-only';
import { serverSupabase } from '@/lib/supabase/server';

export type OfferingViewer = { trainer: boolean; enrolled: boolean };
const NONE: OfferingViewer = { trainer: false, enrolled: false };

/** Is the signed-in visitor a trainer of this offering, or already enrolled? Anonymous visitors and read errors count as neither. */
export async function readOfferingViewer(offeringId: string): Promise<OfferingViewer> {
  try {
    const db = await serverSupabase();
    if (!db) return NONE;
    const { data: { user } } = await db.auth.getUser();
    if (!user) return NONE;
    const { data, error } = await db.rpc('offering_viewer_state', { target_offering: offeringId });
    if (error || !data || typeof data !== 'object') return NONE;
    const state = data as Partial<OfferingViewer>;
    return { trainer: state.trainer === true, enrolled: state.enrolled === true };
  } catch { return NONE; }
}

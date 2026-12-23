import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { unstable_cache } from 'next/cache';
import { supabaseConfig } from '@/lib/config';
import { parseLegalDocument, parseLegalCurrent, type LegalCurrent, type LegalDocType, type PublishedLegalDocument } from './documents-data';

export const LEGAL_TAG = 'legal-documents';

// Public, cookie-free reads of PUBLISHED texts only (drafts are never returned by these functions).
function publicClient() {
  const config = supabaseConfig();
  if (!config) return null;
  return createClient(config.url, config.key, { auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (url, options) => fetch(url, { ...options, cache: 'no-store' }) } });
}

async function fetchCurrent(): Promise<LegalCurrent> {
  const db = publicClient();
  if (!db) return { privacy: null, terms: null, refund: null };
  try {
    const { data, error } = await db.rpc('legal_current');
    return (!error && parseLegalCurrent(data)) || { privacy: null, terms: null, refund: null };
  } catch { return { privacy: null, terms: null, refund: null }; }
}
async function fetchPublished(kind: LegalDocType): Promise<PublishedLegalDocument | null> {
  const db = publicClient();
  if (!db) return null;
  try {
    const { data, error } = await db.rpc('legal_public', { kind });
    return error ? null : parseLegalDocument(data);
  } catch { return null; }
}

export const loadLegalCurrent = unstable_cache(fetchCurrent, ['legal-current'], { revalidate: 300, tags: [LEGAL_TAG] });
export const loadPublishedLegal = unstable_cache(fetchPublished, ['legal-published'], { revalidate: 300, tags: [LEGAL_TAG] });

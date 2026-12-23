import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { unstable_cache } from 'next/cache';
import { supabaseConfig } from '@/lib/config';
import { ABOUT_BUCKET, aboutFilePath, parseAboutDocument, parseAboutList, type AboutDocument } from './data';

export const ABOUT_TAG = 'about-documents';

// Public, cookie-free reads of PUBLISHED documents only (drafts and archived documents are never returned by these functions).
function publicClient() {
  const config = supabaseConfig();
  if (!config) return null;
  return createClient(config.url, config.key, { auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (url, options) => fetch(url, { ...options, cache: 'no-store' }) } });
}

async function fetchList(): Promise<AboutDocument[]> {
  const db = publicClient();
  if (!db) return [];
  try {
    const { data, error } = await db.rpc('about_docs_public');
    return error ? [] : parseAboutList(data);
  } catch { return []; }
}
export const loadAboutDocuments = unstable_cache(fetchList, ['about-documents'], { revalidate: 300, tags: [ABOUT_TAG] });

/** One published document and a short-lived address for its file, or null. Never cached: the address expires. */
export async function readAboutFile(id: string, download: boolean): Promise<{ doc: AboutDocument; url: string } | null> {
  const db = publicClient();
  if (!db) return null;
  try {
    const { data, error } = await db.rpc('about_doc_public_one', { doc: id });
    const doc = error ? null : parseAboutDocument(data);
    if (!doc || doc.status !== 'published' || !doc.file_ready) return null;
    if (download && !doc.allow_download) return null;
    const signed = await db.storage.from(ABOUT_BUCKET).createSignedUrl(aboutFilePath(doc.id), 300, download ? { download: doc.file_name } : undefined);
    return signed.error || !signed.data ? null : { doc, url: signed.data.signedUrl };
  } catch { return null; }
}

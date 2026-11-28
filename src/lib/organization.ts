import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { unstable_cache } from 'next/cache';
import { supabaseConfig } from '@/lib/config';
import { DEFAULT_ORGANIZATION, parseOrganization, type Organization } from '@/lib/organization-data';

export const ORGANIZATION_TAG = 'organization';

// Public, cookie-free read so the layout stays cacheable. Falls back to the built-in identity
// when the database is unreachable or returns an unexpected shape.
async function fetchOrganization(): Promise<Organization> {
  const config = supabaseConfig();
  if (!config) return DEFAULT_ORGANIZATION;
  try {
    const db = createClient(config.url, config.key, { auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (url, options) => fetch(url, { ...options, cache: 'no-store' }) } });
    const { data, error } = await db.rpc('organization_public');
    return (!error && parseOrganization(data)) || DEFAULT_ORGANIZATION;
  } catch { return DEFAULT_ORGANIZATION; }
}

export const loadOrganization = unstable_cache(fetchOrganization, ['organization-public'], { revalidate: 300, tags: [ORGANIZATION_TAG] });

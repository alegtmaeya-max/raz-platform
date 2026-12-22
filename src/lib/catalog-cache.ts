import type { RpcReader } from '@/lib/catalog-pages';

/** Tag every cached public catalog read carries; admin changes expire it (see catalog-revalidate.ts). */
export const CATALOG_TAG = 'catalog';
/** Upper bound on how stale a public catalog page can be when nothing expires the tag (registration windows are time based). */
export const CATALOG_REVALIDATE_SECONDS = 60;

export type CacheWrap = <T>(fn: () => Promise<T>, keyParts: string[]) => () => Promise<T>;
type Result = { data: unknown; error: unknown };

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * Only the views every visitor starts from are cached: the first page of the catalog and a course's default page.
 * Searches, categories, cursors and selected offerings take arbitrary input, so caching them would let anyone fill the cache.
 */
function cacheKey(name: string, args: Record<string, unknown>): string | null {
  if (name === 'training_catalog_page') {
    const plain = args.search_text === '' && args.category_slug === '' && args.after_created_at === null && args.after_id === null && args.category_after_slug === '';
    return plain ? 'catalog-page' : null;
  }
  if (name === 'training_catalog_browse') {
    const plain = args.search_text === '' && args.category_slug === '' && args.delivery === '' && args.month_filter === '' && args.price_filter === ''
      && args.sort_by === 'soonest' && args.page_offset === 0 && args.category_after_slug === '';
    return plain ? 'catalog-browse' : null;
  }
  if (name === 'training_public_course') {
    const plain = typeof args.course_slug === 'string' && args.offering_after_starts_at === null && args.offering_after_id === null && args.selected_offering_id === null
      && args.session_after_starts_at === null && args.session_after_id === null && args.trainer_after_id === null;
    return plain ? `course:${args.course_slug}` : null;
  }
  return null;
}

/** An unknown slug or a failed read is never stored: the next visitor asks the database again. */
function storable(name: string, data: unknown) {
  if (!isRecord(data)) return false;
  return name === 'training_public_course' ? data.course !== null && data.course !== undefined : true;
}

export function withCatalogCache(reader: RpcReader, wrap: CacheWrap): RpcReader {
  return async (name, args) => {
    const key = cacheKey(name, args);
    if (!key) return reader(name, args);
    let fresh: Result | undefined;
    try {
      const data = await wrap(async () => {
        const result = await reader(name, args);
        if (result.error || !storable(name, result.data)) { fresh = result; throw new Error('not_cacheable'); }
        return result.data;
      }, [key])();
      return { data, error: null };
    } catch {
      // Either this very read was not worth storing (return it as it is), or the cache layer failed: ask the database.
      return fresh ?? reader(name, args);
    }
  };
}

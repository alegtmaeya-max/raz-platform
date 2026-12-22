/** Quick search across the lists a staff member may open. Pure helpers; the page asks the existing permission-checked list functions. */
export const QUICK_SEARCH_MIN = 2;
export const QUICK_SEARCH_MAX = 100;
export const QUICK_SEARCH_PER_GROUP = 5;

export function parseQuickSearch(raw: string | string[] | undefined): string {
  const value = (Array.isArray(raw) ? raw[0] : raw) ?? '';
  return value.replace(/\s+/g, ' ').trim().slice(0, QUICK_SEARCH_MAX);
}

export function quickSearchReady(q: string): boolean {
  return q.length >= QUICK_SEARCH_MIN;
}

export function quickSearchHref(q: string): string {
  return q ? `/admin/search?q=${encodeURIComponent(q)}` : '/admin/search';
}

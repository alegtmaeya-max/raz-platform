export const ACCOUNT_SEARCH_LIMIT = 160;
export const ACCOUNT_PAGE_SIZE = 25;
const MAX_PAGE = 100_000;

export type AccountSearchParams = { q?: string | string[]; page?: string | string[] };

export function parseAccountSearch(params: AccountSearchParams) {
  const q = typeof params.q === 'string' ? params.q.trim().slice(0, ACCOUNT_SEARCH_LIMIT) : '';
  const candidate = typeof params.page === 'string' && /^[1-9]\d{0,5}$/.test(params.page) ? Number(params.page) : 1;
  return { q, page: candidate <= MAX_PAGE ? candidate : 1, pageSize: ACCOUNT_PAGE_SIZE };
}

export function accountSearchHref(q: string, page = 1) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return `/admin/accounts${query ? `?${query}` : ''}`;
}

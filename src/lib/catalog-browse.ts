import type { Category, Course } from './catalog-data';
import { loadCatalogPage, parseCategory, parseCourse, parseRows, type RpcReader } from './catalog-pages';

/** Catalog page with filters (12b-2). Offset paging by page number, so a sort by nearest date can page. */
export const BROWSE_PAGE_SIZE = 12;
export const MAX_BROWSE_PAGE = 40;
export const DELIVERY_CHOICES = [{ value: 'online', label: 'عن بعد' }, { value: 'in_person', label: 'حضوري' }] as const;
export const PRICE_CHOICES = [{ value: 'free', label: 'مجانية' }, { value: 'paid', label: 'مدفوعة' }] as const;
export const SORT_CHOICES = [{ value: 'soonest', label: 'الأقرب موعدًا' }, { value: 'newest', label: 'الأحدث إضافة' }] as const;
export type BrowseQuery = {
  q: string; category: string; categoryCursor: string;
  delivery: '' | 'online' | 'in_person'; month: string; price: '' | 'free' | 'paid'; sort: 'soonest' | 'newest'; page: number;
};
export type BrowseResult = {
  state: 'ready' | 'unconfigured' | 'error'; courses: Course[]; soon: Course[]; total: number; has_more: boolean;
  categories: Category[]; selected_category: Category | null; categories_has_more: boolean; categories_next_cursor: string | null;
};
type Params = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => ((Array.isArray(value) ? value[0] : value) ?? '').trim();
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const monthPattern = /^20[0-9]{2}-(0[1-9]|1[0-2])$/;

export function readBrowseQuery(params: Params): BrowseQuery {
  const category = first(params.category).slice(0, 120), cursor = first(params.categories_after);
  const delivery = first(params.delivery), price = first(params.price), month = first(params.month), page = Number.parseInt(first(params.page), 10);
  return {
    q: first(params.q).slice(0, 160), category, categoryCursor: slugPattern.test(cursor) && cursor.length <= 120 ? cursor : '',
    delivery: delivery === 'online' || delivery === 'in_person' ? delivery : '',
    month: monthPattern.test(month) ? month : '',
    price: price === 'free' || price === 'paid' ? price : '',
    sort: first(params.sort) === 'newest' ? 'newest' : 'soonest',
    page: Number.isInteger(page) && page >= 1 && page <= MAX_BROWSE_PAGE ? page : 1,
  };
}

/** Link to the catalog with the given changes. Anything that changes the result set returns to page 1 unless a page is given. */
export function browseHref(query: BrowseQuery, overrides: Partial<BrowseQuery> = {}): string {
  const value = { ...query, ...overrides }; const params = new URLSearchParams();
  if (value.q) params.set('q', value.q);
  if (value.category) params.set('category', value.category);
  if (value.delivery) params.set('delivery', value.delivery);
  if (value.month) params.set('month', value.month);
  if (value.price) params.set('price', value.price);
  if (value.sort !== 'soonest') params.set('sort', value.sort);
  if (value.page > 1) params.set('page', String(value.page));
  if (value.categoryCursor) params.set('categories_after', value.categoryCursor);
  return `/courses${params.size ? `?${params}` : ''}`;
}

export const hasActiveFilters = (query: BrowseQuery) => Boolean(query.q || query.category || query.delivery || query.month || query.price || query.sort !== 'soonest');

/** The next `count` Makkah months from `now`, as «YYYY-MM» values, for the month filter. */
export function upcomingMonths(now = new Date(), count = 6): string[] {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit' }).formatToParts(now);
  let year = Number(parts.find((part) => part.type === 'year')?.value), month = Number(parts.find((part) => part.type === 'month')?.value);
  const result: string[] = [];
  for (let i = 0; i < count; i++) {
    result.push(`${year}-${String(month).padStart(2, '0')}`);
    month += 1; if (month > 12) { month = 1; year += 1; }
  }
  return result;
}
export function monthLabel(value: string): string {
  const [year, month] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('ar-SA-u-nu-latn-ca-gregory', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, 1)));
}

function isMissingFunction(error: unknown): boolean {
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
  return code === 'PGRST202' || code === '42883';
}
async function olderCatalog(reader: RpcReader, query: BrowseQuery): Promise<BrowseResult> {
  const page = await loadCatalogPage(reader, { q: query.q, category: query.category, cursor: null, categoryCursor: query.categoryCursor });
  if (page.state !== 'ready') return { ...empty(), state: page.state };
  return { state: 'ready', courses: page.courses, soon: [], total: page.courses.length, has_more: false,
    categories: page.categories, selected_category: page.selected_category, categories_has_more: page.categories_has_more, categories_next_cursor: page.categories_next_cursor };
}

const empty = (): Omit<BrowseResult, 'state'> => ({ courses: [], soon: [], total: 0, has_more: false, categories: [], selected_category: null, categories_has_more: false, categories_next_cursor: null });

export async function loadCatalogBrowse(reader: RpcReader | null, query: BrowseQuery): Promise<BrowseResult> {
  if (!reader) return { ...empty(), state: 'unconfigured' };
  try {
    const { data, error } = await reader('training_catalog_browse', { search_text: query.q, category_slug: query.category, delivery: query.delivery,
      month_filter: query.month, price_filter: query.price, sort_by: query.sort, page_offset: (query.page - 1) * BROWSE_PAGE_SIZE,
      page_size: BROWSE_PAGE_SIZE, category_after_slug: query.categoryCursor });
    // Until the 12b-2 migration is applied the new function does not exist: keep the catalog up with the older one (search and category only).
    if (isMissingFunction(error)) return await olderCatalog(reader, query);
    if (error || !data || typeof data !== 'object' || Array.isArray(data)) throw new Error('catalog_unavailable');
    const value = data as Record<string, unknown>;
    const courses = parseRows(value.courses, 24, parseCourse), soon = parseRows(value.soon, 24, parseCourse), categories = parseRows(value.categories, 50, parseCategory);
    const selected = value.selected_category === null ? null : parseCategory(value.selected_category);
    if (!courses || !soon || !categories || (value.selected_category !== null && !selected)
      || typeof value.has_more !== 'boolean' || typeof value.categories_has_more !== 'boolean'
      || !Number.isSafeInteger(value.total) || (value.total as number) < 0
      || courses.some((course) => !course.next_offering) || soon.some((course) => course.next_offering)
      || (value.categories_has_more ? !categories.length || value.categories_next_cursor !== categories.at(-1)?.slug : value.categories_next_cursor !== null)) throw new Error('catalog_unavailable');
    return { state: 'ready', courses, soon, total: value.total as number, has_more: value.has_more, categories, selected_category: selected,
      categories_has_more: value.categories_has_more, categories_next_cursor: value.categories_next_cursor as string | null };
  } catch { return { ...empty(), state: 'error' }; }
}

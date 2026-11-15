import { UUID_PATTERN } from './validation';

export const COURSE_SEARCH_LIMIT = 160;
export const COURSE_PAGE_SIZE = 25;
const MAX_PAGE = 100_000;
const COURSE_STATUSES = ['draft', 'published', 'archived'] as const;

export type CourseSearchParams = {
  q?: string | string[];
  status?: string | string[];
  category?: string | string[];
  page?: string | string[];
};

export function parseCourseSearch(params: CourseSearchParams) {
  const q = typeof params.q === 'string' ? params.q.trim().slice(0, COURSE_SEARCH_LIMIT) : '';
  const status = typeof params.status === 'string' && COURSE_STATUSES.includes(params.status as (typeof COURSE_STATUSES)[number]) ? params.status : '';
  const category = typeof params.category === 'string' && UUID_PATTERN.test(params.category) ? params.category : '';
  const candidate = typeof params.page === 'string' && /^[1-9]\d{0,5}$/.test(params.page) ? Number(params.page) : 1;
  return { q, status, category, page: candidate <= MAX_PAGE ? candidate : 1, pageSize: COURSE_PAGE_SIZE };
}

export function courseSearchHref(filters: Pick<ReturnType<typeof parseCourseSearch>, 'q' | 'status' | 'category'>, page = 1) {
  const params = new URLSearchParams();
  if (filters.q) params.set('q', filters.q);
  if (filters.status) params.set('status', filters.status);
  if (filters.category) params.set('category', filters.category);
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return `/admin/training/courses${query ? `?${query}` : ''}`;
}

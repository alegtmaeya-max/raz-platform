import type { Category, Course, NextOffering, Offering, PublicSession, PublicTrainer } from './catalog-data';

export type Cursor = { at: string; id: string };
export type CatalogPageQuery = { q: string; category: string; cursor: Cursor | null; categoryCursor: string };
export type CoursePageQuery = { offeringCursor: Cursor | null; offeringId: string | null; sessionCursor: Cursor | null; trainerCursor: string | null };
type CatalogPage = {
  courses: Course[]; categories: Category[]; selected_category: Category | null;
  has_more: boolean; next_cursor: Cursor | null;
  categories_has_more: boolean; categories_next_cursor: string | null;
};
type PublicCoursePage = {
  course: Course | null; offerings: Offering[]; selected_offering: Offering | null; selection_unavailable: boolean;
  offerings_has_more: boolean; offerings_next_cursor: Cursor | null;
  sessions: PublicSession[]; sessions_has_more: boolean; sessions_next_cursor: Cursor | null;
  trainers: PublicTrainer[]; trainers_has_more: boolean; trainers_next_cursor: string | null;
};
export type CatalogPageResult = CatalogPage & { state: 'ready' | 'unconfigured' | 'error' };
export type PublicCourseResult = PublicCoursePage & { state: 'ready' | 'not_found' | 'unconfigured' | 'error' };
export type RpcReader = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
type Params = Record<string, string | string[] | undefined>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? '';
const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);
const date = (value: unknown): value is string => typeof value === 'string' && value.length <= 64 && value.includes('T') && Number.isFinite(Date.parse(value));
// PostgreSQL char_length counts code points, not UTF-16 code units.
const text = (value: unknown, max: number): value is string => typeof value === 'string' && [...value].length <= max;
const validSlug = (value: unknown): value is string => text(value, 120) && slug.test(value);

function readCursor(value: unknown): Cursor | null {
  return record(value) && date(value.at) && id(value.id) ? { at: value.at, id: value.id } : null;
}
function queryCursor(value: string): Cursor | null {
  if (value.length > 102) return null;
  const parts = value.split('|');
  return parts.length === 2 ? readCursor({ at: parts[0], id: parts[1] }) : null;
}
export function readCatalogPageQuery(params: Params): CatalogPageQuery {
  const category = first(params.category).trim();
  const categoryCursor = first(params.categories_after).trim();
  return { q: first(params.q).trim().slice(0, 160), category: category.slice(0, 120),
    cursor: queryCursor(first(params.after)), categoryCursor: validSlug(categoryCursor) ? categoryCursor : '' };
}
export function readCoursePageQuery(params: Params): CoursePageQuery {
  const offeringId = first(params.offering);
  const trainerCursor = first(params.trainers_after);
  return { offeringCursor: queryCursor(first(params.offerings_after)), offeringId: id(offeringId) ? offeringId : null,
    sessionCursor: queryCursor(first(params.sessions_after)), trainerCursor: id(trainerCursor) ? trainerCursor : null };
}
function setCursor(params: URLSearchParams, name: string, value: Cursor | null) {
  if (value) params.set(name, `${value.at}|${value.id}`);
}
export function catalogPageHref(query: CatalogPageQuery, overrides: Partial<CatalogPageQuery> = {}): string {
  const value = { ...query, ...overrides }; const params = new URLSearchParams();
  if (value.q) params.set('q', value.q);
  if (value.category) params.set('category', value.category);
  setCursor(params, 'after', value.cursor);
  if (value.categoryCursor) params.set('categories_after', value.categoryCursor);
  return `/courses${params.size ? `?${params}` : ''}`;
}
export function coursePageHref(courseSlug: string, query: CoursePageQuery, overrides: Partial<CoursePageQuery> = {}): string {
  const value = { ...query, ...overrides }; const params = new URLSearchParams();
  setCursor(params, 'offerings_after', value.offeringCursor);
  if (value.offeringId) params.set('offering', value.offeringId);
  setCursor(params, 'sessions_after', value.sessionCursor);
  if (value.trainerCursor) params.set('trainers_after', value.trainerCursor);
  return `/courses/${encodeURIComponent(courseSlug)}${params.size ? `?${params}` : ''}`;
}

function category(value: unknown): Category | null {
  return record(value) && id(value.id) && validSlug(value.slug) && text(value.name, 120)
    ? { id: value.id, slug: value.slug, name: value.name } : null;
}
function course(value: unknown): Course | null {
  if (!record(value) || !id(value.id) || !validSlug(value.slug) || !text(value.title, 180) || !text(value.summary, 2000)
    || !Array.isArray(value.outcomes) || value.outcomes.length > 30 || !value.outcomes.every((item) => text(item, 500))
    || !text(value.audience, 2000) || !text(value.prerequisites, 2000)) return null;
  const courseCategory = value.category === null ? null : category(value.category);
  if (value.category !== null && !courseCategory) return null;
  // Older database versions omit next_offering; a present value must be well formed or the page is rejected.
  let next: NextOffering | null = null;
  if (value.next_offering !== undefined && value.next_offering !== null) {
    const o = value.next_offering;
    if (!record(o) || !id(o.id) || !date(o.starts_at) || !Number.isSafeInteger(o.price_halalas) || (o.price_halalas as number) < 0
      || !['online', 'in_person'].includes(String(o.delivery_mode))) return null;
    next = { id: o.id, starts_at: o.starts_at, price_halalas: o.price_halalas as number, delivery_mode: o.delivery_mode as 'online' | 'in_person' };
  }
  return { id: value.id, slug: value.slug, title: value.title, summary: value.summary, outcomes: value.outcomes,
    audience: value.audience, prerequisites: value.prerequisites, category: courseCategory, next_offering: next };
}
function offering(value: unknown): Offering | null {
  if (!record(value) || !id(value.id) || !date(value.starts_at) || !date(value.ends_at)
    || !Number.isSafeInteger(value.price_halalas) || (value.price_halalas as number) < 0
    || !['online', 'in_person'].includes(String(value.delivery_mode))
    || !Number.isSafeInteger(value.capacity) || (value.capacity as number) < 1
    || !date(value.registration_opens_at) || !date(value.registration_closes_at)
    || !Number.isInteger(value.attendance_threshold_bps) || (value.attendance_threshold_bps as number) < 0 || (value.attendance_threshold_bps as number) > 10000
    || !text(value.completion_requirements, 4000) || !text(value.location, 500)) return null;
  return { id: value.id, starts_at: value.starts_at, ends_at: value.ends_at, price_halalas: value.price_halalas as number,
    delivery_mode: value.delivery_mode as string, capacity: value.capacity as number, registration_opens_at: value.registration_opens_at,
    registration_closes_at: value.registration_closes_at, attendance_threshold_bps: value.attendance_threshold_bps as number,
    completion_requirements: value.completion_requirements, location: value.location };
}
function session(value: unknown): PublicSession | null {
  return record(value) && id(value.id) && text(value.title, 180) && date(value.starts_at) && date(value.ends_at)
    ? { id: value.id, title: value.title, starts_at: value.starts_at, ends_at: value.ends_at } : null;
}
function trainer(value: unknown): PublicTrainer | null {
  return record(value) && id(value.id) && text(value.display_name, 160) && text(value.bio, 4000) && text(value.specialty, 300)
    ? { id: value.id, display_name: value.display_name, bio: value.bio, specialty: value.specialty } : null;
}
function rows<T extends { id: string }>(value: unknown, limit: number, parse: (row: unknown) => T | null): T[] | null {
  if (!Array.isArray(value) || value.length > limit) return null;
  const result: T[] = [];
  for (const item of value) { const parsed = parse(item); if (!parsed) return null; result.push(parsed); }
  return new Set(result.map((item) => item.id)).size === result.length ? result : null;
}
function continuation(more: unknown, next: unknown, last: { id: string } | undefined): boolean {
  return typeof more === 'boolean' && (more ? Boolean(last && readCursor(next)?.id === last.id) : next === null);
}
function emptyCatalog(): CatalogPage {
  return { courses: [], categories: [], selected_category: null, has_more: false, next_cursor: null, categories_has_more: false, categories_next_cursor: null };
}
function emptyCourse(): PublicCoursePage {
  return { course: null, offerings: [], selected_offering: null, selection_unavailable: false,
    offerings_has_more: false, offerings_next_cursor: null, sessions: [], sessions_has_more: false, sessions_next_cursor: null,
    trainers: [], trainers_has_more: false, trainers_next_cursor: null };
}

export async function loadCatalogPage(reader: RpcReader | null, query = readCatalogPageQuery({})): Promise<CatalogPageResult> {
  if (!reader) return { ...emptyCatalog(), state: 'unconfigured' };
  try {
    const { data, error } = await reader('training_catalog_page', { search_text: query.q, category_slug: query.category,
      after_created_at: query.cursor?.at ?? null, after_id: query.cursor?.id ?? null, category_after_slug: query.categoryCursor, page_size: 12 });
    if (error || !record(data)) throw new Error('catalog_unavailable');
    const courses = rows(data.courses, 24, course); const categories = rows(data.categories, 50, category);
    const selected = data.selected_category === null ? null : category(data.selected_category);
    if (!courses || !categories || (data.selected_category !== null && !selected)
      || !continuation(data.has_more, data.next_cursor, courses.at(-1)) || typeof data.categories_has_more !== 'boolean'
      || (data.categories_has_more ? !categories.length || data.categories_next_cursor !== categories.at(-1)?.slug : data.categories_next_cursor !== null)) throw new Error('catalog_unavailable');
    return { state: 'ready', courses, categories, selected_category: selected, has_more: data.has_more as boolean,
      next_cursor: readCursor(data.next_cursor), categories_has_more: data.categories_has_more, categories_next_cursor: data.categories_next_cursor as string | null };
  } catch { return { ...emptyCatalog(), state: 'error' }; }
}

export async function loadPublicCourse(reader: RpcReader | null, courseSlug: string, query = readCoursePageQuery({})): Promise<PublicCourseResult> {
  if (!reader) return { ...emptyCourse(), state: 'unconfigured' };
  if (!validSlug(courseSlug)) return { ...emptyCourse(), state: 'not_found' };
  try {
    const { data, error } = await reader('training_public_course', { course_slug: courseSlug,
      offering_after_starts_at: query.offeringCursor?.at ?? null, offering_after_id: query.offeringCursor?.id ?? null,
      selected_offering_id: query.offeringId, session_after_starts_at: query.sessionCursor?.at ?? null,
      session_after_id: query.sessionCursor?.id ?? null, trainer_after_id: query.trainerCursor });
    if (error || !record(data)) throw new Error('course_unavailable');
    const found = data.course === null ? null : course(data.course);
    const selected = data.selected_offering === null ? null : offering(data.selected_offering);
    const offerings = rows(data.offerings, 10, offering); const sessions = rows(data.sessions, 50, session); const trainers = rows(data.trainers, 20, trainer);
    if ((data.course !== null && !found) || (data.selected_offering !== null && !selected) || !offerings || !sessions || !trainers
      || (found && found.slug !== courseSlug) || typeof data.selection_unavailable !== 'boolean'
      || !continuation(data.offerings_has_more, data.offerings_next_cursor, offerings.at(-1))
      || !continuation(data.sessions_has_more, data.sessions_next_cursor, sessions.at(-1)) || typeof data.trainers_has_more !== 'boolean'
      || (data.trainers_has_more ? !trainers.length || data.trainers_next_cursor !== trainers.at(-1)?.id : data.trainers_next_cursor !== null)
      || (!found && (offerings.length || selected || sessions.length || trainers.length))
      || (!selected && (sessions.length || trainers.length)) || (data.selection_unavailable && selected)) throw new Error('course_unavailable');
    return { state: found ? 'ready' : 'not_found', course: found, offerings, selected_offering: selected, selection_unavailable: data.selection_unavailable,
      offerings_has_more: data.offerings_has_more as boolean, offerings_next_cursor: readCursor(data.offerings_next_cursor),
      sessions, sessions_has_more: data.sessions_has_more as boolean, sessions_next_cursor: readCursor(data.sessions_next_cursor),
      trainers, trainers_has_more: data.trainers_has_more, trainers_next_cursor: data.trainers_next_cursor as string | null };
  } catch { return { ...emptyCourse(), state: 'error' }; }
}

// The catalog browse loader (12b-2) validates the same course and category shapes.
export { category as parseCategory, course as parseCourse, rows as parseRows };

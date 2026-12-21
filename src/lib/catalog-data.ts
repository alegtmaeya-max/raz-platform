import { formatDate, formatDateTime } from './format/locale';
export type Category = { id: string; slug: string; name: string };
export type PublicTrainer = { id: string; display_name: string; bio: string; specialty?: string };
export type PublicSession = { id: string; title: string; starts_at: string; ends_at: string };
export type NextOffering = { id: string; starts_at: string; price_halalas: number; delivery_mode: 'online' | 'in_person' };
export type Course = {
  id: string; slug: string; title: string; summary: string; outcomes: string[];
  audience?: string; prerequisites?: string; category?: Category | null;
  next_offering?: NextOffering | null; // nearest upcoming published offering, shown on catalog cards
};
export type Offering = {
  id: string; starts_at: string; ends_at: string; price_halalas: number; delivery_mode: string;
  capacity?: number; registration_opens_at?: string | null; registration_closes_at?: string | null;
  attendance_threshold_bps?: number; completion_requirements?: string; location?: string;
  trainers?: PublicTrainer[]; sessions?: PublicSession[];
};

export type CatalogFilters = { q: string; category: string };

export function readCatalogFilters(params: Record<string, string | string[] | undefined>): CatalogFilters {
  const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value;
  return {
    q: (first(params.q) ?? '').trim().slice(0, 160),
    category: (first(params.category) ?? '').trim().slice(0, 160),
  };
}

function searchable(value: string) {
  return value.normalize('NFKC').toLocaleLowerCase('ar-SA')
    .replace(/[\u064b-\u065f\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا')
    .replace(/\s+/g, ' ').trim();
}

export function filterCourses(courses: Course[], filters: CatalogFilters): Course[] {
  const terms = searchable(filters.q).split(' ').filter(Boolean);
  return courses.filter((course) => {
    if (filters.category && course.category?.slug !== filters.category) return false;
    const text = searchable([course.title, course.summary, course.audience ?? '',
      course.category?.name ?? '', ...course.outcomes].join(' '));
    return terms.every((term) => text.includes(term));
  });
}

export function catalogCategories(courses: Course[]): Category[] {
  const unique = new Map<string, Category>();
  for (const course of courses) if (course.category) unique.set(course.category.slug, course.category);
  return [...unique.values()].sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}

/** «2026/12/11» or, with the time, «2026/12/11، 6:00 م» in Makkah time (the platform convention, see format/locale.ts). */
export function formatMakkahDate(value: string, includeTime = false): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'الموعد غير متاح';
  return includeTime ? formatDateTime(date) : formatDate(date);
}

/**
 * The certificate sheet and its PDF only: the long date with Arabic-Indic digits that issued certificates already carry
 * (day, month name and year in Arabic-Indic digits). Package 11هـ moved the rest of the platform to 0–9; certificates must keep looking exactly as issued.
 */
export function formatCertificateDate(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'الموعد غير متاح';
  return new Intl.DateTimeFormat('ar-SA', { dateStyle: 'long', timeZone: 'Asia/Riyadh', calendar: 'gregory' }).format(date);
}

export function formatHalalas(value: number): string {
  if (!Number.isSafeInteger(value) || value < 0) return 'السعر غير متاح';
  return new Intl.NumberFormat('ar-SA-u-nu-latn', { style: 'currency', currency: 'SAR' }).format(value / 100);
}

export function registrationWindow(offering: Offering, now = new Date()): 'upcoming' | 'open' | 'closed' {
  const time = now.getTime();
  const opens = offering.registration_opens_at ? Date.parse(offering.registration_opens_at) : -Infinity;
  const closes = Math.min(Date.parse(offering.registration_closes_at ?? offering.starts_at), Date.parse(offering.starts_at));
  if (!Number.isFinite(time) || Number.isNaN(opens) || !Number.isFinite(closes) || time >= closes) return 'closed';
  return time < opens ? 'upcoming' : 'open';
}

type QueryResult<T> = { data: T | null; error: unknown | null };

// The loader owns availability states; the server adapter owns credentials and queries.
export type CatalogSource = {
  courses: () => PromiseLike<QueryResult<Course[]>>;
  course: (slug: string) => PromiseLike<QueryResult<Course>>;
  offerings: (courseId: string, from: string) => PromiseLike<QueryResult<Offering[]>>;
};
type SourceFactory = () => CatalogSource | null;

type PublicCatalogPayload = {
  courses: (Omit<Course, 'category'> & { category_id: string | null; status: string })[];
  offerings: (Offering & { course_id: string; status: string })[];
  categories: Category[];
  trainers: PublicTrainer[];
  sessions: (PublicSession & { offering_id: string })[];
  assignments: { offering_id: string; trainer_id: string }[];
};

function rowsWithText(value: unknown, keys: string[]): value is Record<string, unknown>[] {
  return Array.isArray(value) && value.every((row) => row && typeof row === 'object'
    && keys.every((key) => typeof row[key] === 'string'));
}

function validCatalogPayload(value: Record<string, unknown>): boolean {
  return rowsWithText(value.courses, ['id', 'slug', 'title', 'summary', 'status'])
    && value.courses.every((row) => Array.isArray(row.outcomes) && row.outcomes.every((outcome: unknown) => typeof outcome === 'string'))
    && rowsWithText(value.offerings, ['id', 'course_id', 'starts_at', 'ends_at', 'delivery_mode', 'status'])
    && value.offerings.every((row) => Number.isSafeInteger(row.price_halalas) && (row.price_halalas as number) >= 0)
    && rowsWithText(value.categories, ['id', 'slug', 'name'])
    && rowsWithText(value.trainers, ['id', 'display_name', 'bio'])
    && rowsWithText(value.sessions, ['id', 'offering_id', 'title', 'starts_at', 'ends_at'])
    && rowsWithText(value.assignments, ['offering_id', 'trainer_id']);
}

// One anonymous RPC is shared only inside this source instance. Select known public
// fields explicitly; this adapter never consumes a staff workspace or session token.
export function publicCatalogSource(fetchCatalog: () => PromiseLike<QueryResult<unknown>>): CatalogSource {
  let pending: Promise<PublicCatalogPayload> | undefined;
  const read = () => pending ??= Promise.resolve(fetchCatalog()).then(({ data, error }) => {
    if (error || !data || typeof data !== 'object') throw new Error('catalog_unavailable');
    const value = data as Record<string, unknown>;
    if (!validCatalogPayload(value)) {
      throw new Error('catalog_unavailable');
    }
    return data as PublicCatalogPayload;
  });
  const courses = (data: PublicCatalogPayload): Course[] => data.courses.filter((course) => course.status === 'published').map((course) => {
    const category = data.categories.find((item) => item.id === course.category_id);
    return {
      id: course.id, slug: course.slug, title: course.title, summary: course.summary, outcomes: course.outcomes,
      audience: course.audience ?? '', prerequisites: course.prerequisites ?? '',
      category: category ? { id: category.id, slug: category.slug, name: category.name } : null,
    };
  });
  return {
    courses: async () => ({ data: courses(await read()), error: null }),
    course: async (slug) => ({ data: courses(await read()).find((course) => course.slug === slug) ?? null, error: null }),
    offerings: async (courseId, from) => {
      const data = await read();
      return {
        data: data.offerings.filter((offering) => offering.status === 'published' && offering.course_id === courseId
          && data.courses.some((course) => course.id === courseId && course.status === 'published')
          && Date.parse(offering.ends_at) >= Date.parse(from))
          .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at)).map((offering): Offering => ({
            id: offering.id, starts_at: offering.starts_at, ends_at: offering.ends_at,
            price_halalas: offering.price_halalas, delivery_mode: offering.delivery_mode,
            capacity: offering.capacity, registration_opens_at: offering.registration_opens_at,
            registration_closes_at: offering.registration_closes_at, attendance_threshold_bps: offering.attendance_threshold_bps,
            completion_requirements: offering.completion_requirements, location: offering.location,
            trainers: data.trainers.filter((trainer) => data.assignments.some((assignment) => assignment.offering_id === offering.id && assignment.trainer_id === trainer.id))
              .map((trainer) => ({ id: trainer.id, display_name: trainer.display_name, bio: trainer.bio, specialty: trainer.specialty })),
            sessions: data.sessions.filter((session) => session.offering_id === offering.id)
              .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
              .map((session) => ({ id: session.id, title: session.title, starts_at: session.starts_at, ends_at: session.ends_at })),
          })),
        error: null,
      };
    },
  };
}

export type CoursesResult = { courses: Course[]; state: 'ready' | 'unconfigured' | 'error' };
export type CourseResult =
  | { course: Course; offerings: Offering[]; state: 'ready' | 'offerings_error' }
  | { course: null; offerings: []; state: 'not_found' | 'unconfigured' | 'error' };

export async function loadCourses(createSource: SourceFactory): Promise<CoursesResult> {
  try {
    const source = createSource();
    if (!source) return { courses: [], state: 'unconfigured' };
    const { data, error } = await source.courses();
    if (error || !Array.isArray(data)) return { courses: [], state: 'error' };
    return { courses: data, state: 'ready' };
  } catch {
    return { courses: [], state: 'error' };
  }
}

export async function loadCourse(createSource: SourceFactory, slug: string, now = new Date()): Promise<CourseResult> {
  let course: Course;
  let source: CatalogSource;
  try {
    const configuredSource = createSource();
    if (!configuredSource) return { course: null, offerings: [], state: 'unconfigured' };
    source = configuredSource;
    const { data, error } = await source.course(slug);
    if (error) return { course: null, offerings: [], state: 'error' };
    if (!data) return { course: null, offerings: [], state: 'not_found' };
    course = data;
  } catch {
    return { course: null, offerings: [], state: 'error' };
  }

  try {
    const { data, error } = await source.offerings(course.id, now.toISOString());
    if (error || !Array.isArray(data)) return { course, offerings: [], state: 'offerings_error' };
    return { course, offerings: data, state: 'ready' };
  } catch {
    return { course, offerings: [], state: 'offerings_error' };
  }
}

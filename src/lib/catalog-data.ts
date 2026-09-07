export type Course = { id: string; slug: string; title: string; summary: string; outcomes: string[] };
export type Offering = { id: string; starts_at: string; ends_at: string; price_halalas: number; delivery_mode: string };

type QueryResult<T> = { data: T | null; error: unknown | null };

// The loader owns availability states; the server adapter owns credentials and queries.
export type CatalogSource = {
  courses: () => PromiseLike<QueryResult<Course[]>>;
  course: (slug: string) => PromiseLike<QueryResult<Course>>;
  offerings: (courseId: string, from: string) => PromiseLike<QueryResult<Offering[]>>;
};
type SourceFactory = () => CatalogSource | null;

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

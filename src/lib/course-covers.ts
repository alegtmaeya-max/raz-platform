// Course cover images: the file rules (shared by the upload action and its tests) and the default picture used when no cover was uploaded.
export const COVER_MAX_BYTES = 2 * 1024 * 1024;
export const COVER_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;
export type CoverMime = keyof typeof COVER_TYPES;
export const DEFAULT_COVER_COUNT = 4;

/** The real type of the file from its first bytes, never from its name or the type the browser claims. */
export function sniffCoverType(bytes: Uint8Array): CoverMime | null {
  const at = (offset: number, ...values: number[]) => values.every((value, i) => bytes[offset + i] === value);
  if (bytes.length >= 3 && at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (bytes.length >= 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (bytes.length >= 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return null;
}

export type CoverCheck = { ok: true; mime: CoverMime; extension: 'jpg' | 'png' | 'webp' } | { ok: false; error: string };
export function checkCoverFile(bytes: Uint8Array): CoverCheck {
  if (!bytes.length) return { ok: false, error: 'اختر صورة أولًا.' };
  if (bytes.length > COVER_MAX_BYTES) return { ok: false, error: 'حجم الصورة أكبر من 2 ميغابايت. اختر صورة أصغر.' };
  const mime = sniffCoverType(bytes);
  if (!mime) return { ok: false, error: 'نوع الملف غير مدعوم. استخدم صورة JPEG أو PNG أو WebP.' };
  return { ok: true, mime, extension: COVER_TYPES[mime] };
}

/** A stable default per category, so a category's courses look alike and a course never changes picture between visits. */
export function defaultCover(categorySlug?: string | null): string {
  let hash = 0;
  for (const char of categorySlug ?? '') hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return `/covers/v2/default-${(hash % DEFAULT_COVER_COUNT) + 1}.svg`;
}

const COVER_PATH = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(jpg|png|webp)$/;
export const isCoverPath = (value: unknown): value is string => typeof value === 'string' && COVER_PATH.test(value);

/** The public address of an uploaded cover, or the category's default picture. */
export function coverSrc(coverPath: string | null | undefined, supabaseUrl: string | null, categorySlug?: string | null): string {
  if (!isCoverPath(coverPath) || !supabaseUrl) return defaultCover(categorySlug);
  return `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/public/course-covers/${coverPath}`;
}

import sharp from 'sharp';

export type ImageKind = 'logo' | 'signature';
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // Vercel functions accept at most 4.5 MB of request body.
export const MAX_INPUT_PIXELS = 40_000_000;
export const MAX_OUTPUT_BYTES = 200_000; // the database accepts up to 262144
export const BOX: Record<ImageKind, { width: number; height: number }> = { logo: { width: 600, height: 600 }, signature: { width: 600, height: 240 } };
const ACCEPTED = new Set(['png', 'jpeg', 'webp']);

export type ShrunkImage = { base64: string; width: number; height: number; bytes: number };
export class ImageRejected extends Error {}

/**
 * Turns an uploaded PNG, JPEG or WebP into a small WebP that fits the box for its kind. The format is read from the file's own bytes (the
 * file name and declared type are ignored); SVG, GIF and anything else is refused. Orientation is applied and all metadata is dropped.
 */
export async function shrinkToWebp(input: Buffer, kind: ImageKind): Promise<ShrunkImage> {
  if (input.length === 0 || input.length > MAX_UPLOAD_BYTES) throw new ImageRejected('حجم الصورة يجب أن يكون أقل من 4 ميغابايت.');
  let format: string | undefined;
  try { format = (await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' }).metadata()).format; }
  catch { throw new ImageRejected('تعذّرت قراءة الصورة. استعمل ملف PNG أو JPEG أو WebP سليمًا.'); }
  if (!format || !ACCEPTED.has(format)) throw new ImageRejected('الأنواع المقبولة: PNG وJPEG وWebP.');
  const box = BOX[kind];
  for (const quality of [88, 76, 62, 48]) {
    try {
      const { data, info } = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' })
        .rotate().resize({ width: box.width, height: box.height, fit: 'inside', withoutEnlargement: true })
        .webp({ quality, alphaQuality: 90, effort: 4 }).toBuffer({ resolveWithObject: true });
      if (data.length <= MAX_OUTPUT_BYTES) return { base64: data.toString('base64'), width: info.width, height: info.height, bytes: data.length };
    } catch { throw new ImageRejected('تعذّرت معالجة الصورة. جرّب صورة أخرى.'); }
  }
  throw new ImageRejected('الصورة معقدة جدًا حتى بعد التصغير. استعمل صورة أبسط.');
}

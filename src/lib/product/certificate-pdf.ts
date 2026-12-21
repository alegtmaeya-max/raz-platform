import { PDFDocument, rgb, type PDFImage, type PDFPage } from 'pdf-lib';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { formatCertificateDate } from '@/lib/catalog-data';
import { drawLine, drawRotatedWord, embedFonts, measureText, wrapText, type Fonts, type FontBytes } from './arabic-pdf';
import { formatCertificateCode } from './certificates';
import { BUILT_IN_TEMPLATE, bodyLines, templateValueMap, type TemplateContent } from './certificate-template';

export type PdfCertificate = {
  learnerName: string; courseTitle: string; startsAt: string; endsAt: string; issuedAt: string;
  number: string | null; code: string; revoked: boolean; hours?: number | null;
  /** The template stored with the certificate; without one the built-in sheet is drawn and marked as an internal form. */
  template: TemplateContent | null; verifyUrl: string;
};
export type PdfResources = { fonts: FontBytes; defaultLogo: Uint8Array | null; images: Map<string, Uint8Array> };

const TEAL = rgb(0.122, 0.306, 0.373), GOLD = rgb(0.76, 0.6, 0.2), INK = rgb(0.12, 0.16, 0.22), GRAY = rgb(0.4, 0.44, 0.5), RED = rgb(0.78, 0.12, 0.12);
const A4 = { long: 841.89, short: 595.28 };
const LOGO_BOX = [256, 256] as const, SIGNATURE_BOX = [600, 240] as const;

/** Re-encoded at print size (about 300 dpi for what is drawn) so a large source image does not bloat the file. */
async function pngOf(bytes: Uint8Array, maxWidth: number, maxHeight: number): Promise<Uint8Array> {
  return new Uint8Array(await sharp(Buffer.from(bytes)).resize({ width: maxWidth, height: maxHeight, fit: 'inside', withoutEnlargement: true }).png({ compressionLevel: 9 }).toBuffer());
}

function drawQr(page: PDFPage, url: string, x: number, y: number, size: number) {
  const qr = QRCode.create(url, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size, cell = size / (n + 2);
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n;) {
      if (!qr.modules.get(row, col)) { col++; continue; }
      let end = col;
      while (end < n && qr.modules.get(row, end)) end++;
      page.drawRectangle({ x: x + (col + 1) * cell, y: y + size - (row + 2) * cell, width: (end - col) * cell, height: cell + 0.2, color: INK });
      col = end;
    }
  }
}

type BodyItem = { text: string; size: number; bold: boolean; color: ReturnType<typeof rgb>; underline: boolean; after: number };

/** The body lines as lines of the page: the name and the course are set large, long ones shrink and then wrap. */
function bodyItems(c: PdfCertificate, t: TemplateContent, fonts: Fonts, width: number): BodyItem[] {
  const lines = bodyLines(t.body, templateValueMap({ learnerName: c.learnerName, courseTitle: c.courseTitle, hours: c.hours, startsAt: c.startsAt, endsAt: c.endsAt, number: c.number }));
  const items: BodyItem[] = [];
  for (const segments of lines) {
    const text = segments.map((s) => s.text).join('');
    const only = segments.length === 1 ? segments[0].variable : undefined;
    const kind = only === '{اسم_المتدرب}' ? 'name' : only === '{اسم_الدورة}' ? 'course' : 'plain';
    let size = kind === 'name' ? 28 : kind === 'course' ? 20 : 13;
    const bold = kind !== 'plain', min = kind === 'name' ? 18 : kind === 'course' ? 14 : 11;
    while (size > min && measureText(text, fonts, { size, weight: bold ? 'bold' : 'regular' }) > width) size -= 1;
    const wrapped = wrapText(text, fonts, { size, weight: bold ? 'bold' : 'regular' }, width);
    wrapped.forEach((line, i) => items.push({ text: line, size, bold, color: kind === 'plain' ? INK : TEAL, underline: kind === 'name' && i === wrapped.length - 1,
      after: i === wrapped.length - 1 ? (kind === 'plain' ? 6 : 14) : 0 }));
  }
  return items;
}

async function drawCertificate(doc: PDFDocument, fonts: Fonts, c: PdfCertificate, res: PdfResources, cache: Map<string, PDFImage | null>) {
  const t = c.template ?? { ...BUILT_IN_TEMPLATE, logo_asset_id: null };
  const landscape = t.orientation === 'landscape';
  const W = landscape ? A4.long : A4.short, H = landscape ? A4.short : A4.long;
  const page = doc.addPage([W, H]);
  const x0 = 64, x1 = W - 64, mid = W / 2;
  const embed = async (key: string, load: () => Uint8Array | null | undefined, box: readonly [number, number]) => {
    if (cache.has(key)) return cache.get(key) ?? null;
    let image: PDFImage | null = null;
    try { const bytes = load(); if (bytes) image = await doc.embedPng(await pngOf(bytes, box[0], box[1])); } catch { image = null; }
    cache.set(key, image);
    return image;
  };

  page.drawRectangle({ x: 14, y: 14, width: W - 28, height: H - 28, borderWidth: 7, borderColor: TEAL });
  page.drawRectangle({ x: 28, y: 28, width: W - 56, height: H - 56, borderWidth: 1, borderColor: GOLD });
  if (!c.template) drawLine(page, 'نموذج داخلي حتى اعتماد قالب المركز', fonts, { size: 8, color: GRAY, x0: 36, x1: W - 36, y: H - 40, align: 'left' });

  let y = H - 52;
  const logo = c.template
    ? (t.logo_asset_id ? await embed(`asset:${t.logo_asset_id}`, () => res.images.get(t.logo_asset_id as string), LOGO_BOX) : null)
    : await embed('default-logo', () => res.defaultLogo, LOGO_BOX);
  const logoSize = landscape ? 52 : 64;
  if (logo) { page.drawImage(logo, { x: mid - logoSize / 2, y: y - logoSize, width: logoSize, height: logoSize }); y -= logoSize + 20; } else y -= 14;
  drawLine(page, t.institution_name, fonts, { size: 18, weight: 'bold', color: INK, x0, x1, y });
  if (t.license_number) { y -= 16; drawLine(page, `رقم الترخيص: ${t.license_number}`, fonts, { size: 10, color: GRAY, x0, x1, y }); }
  y -= landscape ? 40 : 46;
  drawLine(page, t.title, fonts, { size: 34, weight: 'bold', color: TEAL, x0, x1, y });
  const bodyTop = y - 22;

  // Bottom block: signatures above the footer, both measured from the page bottom.
  const footerY = 52, signaturesY = footerY + 112, hasSignatures = t.signatories.length > 0;
  const bodyBottom = hasSignatures ? signaturesY + 52 : footerY + 110; // the signature image rises 44pt above its line
  const items = bodyItems(c, t, fonts, x1 - x0);
  const total = items.reduce((sum, item) => sum + item.size * 1.55 + item.after, 0);
  let by = Math.min(bodyTop, (bodyTop + bodyBottom) / 2 + total / 2);
  for (const item of items) {
    by -= item.size * 1.2;
    const width = drawLine(page, item.text, fonts, { size: item.size, weight: item.bold ? 'bold' : 'regular', color: item.color, x0, x1, y: by });
    if (item.underline) page.drawLine({ start: { x: mid - width / 2 - 20, y: by - 6 }, end: { x: mid + width / 2 + 20, y: by - 6 }, thickness: 1.5, color: GOLD });
    by -= item.size * 0.35 + item.after;
  }

  if (hasSignatures) {
    const count = t.signatories.length, slot = (x1 - x0) / count;
    for (let i = 0; i < count; i++) {
      const s = t.signatories[i], cx = x0 + slot * (count - 1 - i) + slot / 2; // first signatory on the right, as in the on-screen sheet
      const image = s.asset_id ? await embed(`asset:${s.asset_id}`, () => res.images.get(s.asset_id as string), SIGNATURE_BOX) : null;
      if (image) { const scale = Math.min(130 / image.width, 44 / image.height); page.drawImage(image, { x: cx - (image.width * scale) / 2, y: signaturesY, width: image.width * scale, height: image.height * scale }); }
      page.drawLine({ start: { x: cx - 80, y: signaturesY - 4 }, end: { x: cx + 80, y: signaturesY - 4 }, thickness: 0.6, color: GRAY });
      drawLine(page, s.name, fonts, { size: 12, weight: 'bold', color: INK, x0: cx - slot / 2, x1: cx + slot / 2, y: signaturesY - 20 });
      drawLine(page, s.title, fonts, { size: 10, color: GRAY, x0: cx - slot / 2, x1: cx + slot / 2, y: signaturesY - 34 });
    }
  }

  const info = [`تاريخ الإصدار: ${formatCertificateDate(c.issuedAt)}`, ...(c.number ? [`رقم الشهادة: ${c.number}`] : []), `رمز التحقق: ${formatCertificateCode(c.code)}`];
  info.forEach((line, i) => drawLine(page, line, fonts, { size: 11, color: INK, x0, x1, y: footerY + 50 - i * 17, align: 'right' }));
  drawLine(page, 'للتحقق من صحة الشهادة امسح الرمز أو افتح صفحة التحقق وأدخل الرمز', fonts, { size: 9, color: GRAY, x0, x1, y: footerY - 8, align: 'right' });
  drawQr(page, c.verifyUrl, x0, footerY - 14, 84);
  if (c.revoked) drawRotatedWord(page, 'ملغاة', fonts, { size: 110, x: mid - 190, y: H / 2 - 60, angle: 18, color: RED, opacity: 0.2 });
}

/** One PDF with a page per certificate, fonts embedded once as subsets. Pure: no network, no database. */
export async function renderCertificatesPdf(items: PdfCertificate[], res: PdfResources): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(items.length === 1 ? 'شهادة إتمام' : `شهادات إتمام (${items.length})`);
  doc.setProducer('RAZ Platform');
  doc.setCreator('RAZ Platform');
  const fonts = await embedFonts(doc, res.fonts), cache = new Map<string, PDFImage | null>();
  for (const item of items) await drawCertificate(doc, fonts, item, res, cache);
  return doc.save();
}

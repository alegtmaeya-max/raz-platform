import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { renderCertificatesPdf, type PdfCertificate, type PdfResources } from '../src/lib/product/certificate-pdf';
import type { TemplateContent } from '../src/lib/product/certificate-template';
import { FONT_BYTES } from './helpers/pdf-fonts';

const LOGO = '11111111-1111-4111-8111-111111111111', SIGN = '22222222-2222-4222-8222-222222222222';
async function resources(): Promise<PdfResources> {
  const webp = async (color: string, w: number, h: number) => new Uint8Array(await sharp({ create: { width: w, height: h, channels: 4, background: color } }).webp().toBuffer());
  return { fonts: FONT_BYTES, defaultLogo: new Uint8Array(readFileSync(path.join(process.cwd(), 'public', 'raz-logo.png'))), images: new Map([[LOGO, await webp('#1f4e5f', 200, 200)], [SIGN, await webp('#444444', 320, 120)]]) };
}
const template = (orientation: 'landscape' | 'portrait', signatories = 2): TemplateContent => ({
  title: 'شهادة اجتياز', institution_name: 'مركز راز للتدريب', license_number: 'ترخيص ١٢٣٤٥', orientation, logo_asset_id: LOGO,
  body: 'يشهد مركز راز للتدريب بأن\n{اسم_المتدرب}\nقد أتمّ متطلبات الدورة التدريبية\n{اسم_الدورة}\nبواقع {عدد_الساعات} ساعة، المنعقدة من {تاريخ_البداية} إلى {تاريخ_النهاية}',
  signatories: [{ name: 'م. خالد الشهري', title: 'مدير التدريب', asset_id: SIGN }, { name: 'أ. سارة العتيبي', title: 'المديرة التنفيذية', asset_id: null }, { name: 'د. فهد القحطاني', title: 'رئيس اللجنة العلمية', asset_id: SIGN }].slice(0, signatories),
});
const cert = (over: Partial<PdfCertificate> = {}): PdfCertificate => ({
  learnerName: 'محمد عبدالله الغامدي', courseTitle: 'إدارة المشاريع الاحترافية (PMP) — المستوى 2', startsAt: '2026-12-01T06:00:00Z', endsAt: '2026-12-15T10:00:00Z',
  issuedAt: '2026-12-16T09:00:00Z', number: 'RAZ-2026-000123', code: '7K2M9QXA4T8B', revoked: false, hours: 24, template: template('landscape'),
  verifyUrl: 'https://raz.example/verify?code=7K2M9QXA4T8B', ...over,
});

test('a certificate PDF has a page per certificate at A4 in the template orientation, with the Arabic fonts embedded', async () => {
  const bytes = await renderCertificatesPdf([cert(), cert({ template: template('portrait', 3), learnerName: 'فاطمة بنت عبد الرحمن آل سعود' }), cert({ template: null, number: null })], await resources());
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), '%PDF-');
  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getPageCount(), 3);
  const [a, b, c] = doc.getPages().map((p) => p.getSize());
  assert.ok(Math.abs(a.width - 841.89) < 0.1 && Math.abs(a.height - 595.28) < 0.1, 'landscape A4');
  assert.ok(Math.abs(b.width - 595.28) < 0.1 && Math.abs(b.height - 841.89) < 0.1, 'portrait A4');
  assert.ok(Math.abs(c.width - 841.89) < 0.1, 'no template: the internal landscape sheet');
  const descriptors = doc.context.enumerateIndirectObjects().map(([, o]) => o).filter((o): o is PDFDict => o instanceof PDFDict && o.has(PDFName.of('FontFile2')));
  assert.ok(descriptors.length >= 2, 'TrueType font data is embedded for the Arabic and Latin fonts');
  assert.ok(descriptors.every((d) => /IBMPlexSansArabic/.test(String(d.get(PDFName.of('FontName'))))));
  assert.ok(bytes.length < 400_000, `stays small (${bytes.length} bytes)`);
});

test('very long names and titles, a revoked mark, no signatures and missing images all still produce a valid PDF', async () => {
  const res = await resources();
  const long = 'عبدالرحمن بن محمد بن عبدالله بن سليمان بن إبراهيم آل فلان الغامدي الزهراني القرشي الهاشمي';
  const bytes = await renderCertificatesPdf([cert({ learnerName: long, courseTitle: `${long} ${long}`, revoked: true }), cert({ template: template('landscape', 0) }),
    cert({ learnerName: 'Ahmed Al-Ghamdi', courseTitle: 'Quality Management 101' })], { ...res, images: new Map() });
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 3);
});

test('rendered pages are not blank, the revoked mark is red, and the file opens in poppler when it is installed', async () => {
  const bytes = await renderCertificatesPdf([cert(), cert({ revoked: true })], await resources());
  if (spawnSync('pdftoppm', ['-v']).error) return;
  const dir = mkdtempSync(path.join(tmpdir(), 'raz-pdf-'));
  const file = path.join(dir, 'c.pdf');
  writeFileSync(file, bytes);
  execFileSync('pdftoppm', ['-png', '-r', '40', file, path.join(dir, 'p')]);
  const stat = async (n: number) => {
    const { data, info } = await sharp(path.join(dir, `p-${n}.png`)).raw().toBuffer({ resolveWithObject: true });
    let dark = 0, red = 0;
    for (let i = 0; i < data.length; i += info.channels) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      if (r < 200 && g < 200 && b < 200) dark++;
      if (r > 180 && g > 130 && g < 235 && b > 130 && b < 235 && r > g + 15) red++;
    }
    return { dark: dark / (info.width * info.height), red };
  };
  const normal = await stat(1), revoked = await stat(2);
  assert.ok(normal.dark > 0.02 && normal.dark < 0.6, `ink share ${normal.dark}`);
  assert.ok(revoked.red > normal.red + 200, 'the revoked mark adds a visible red area');
});

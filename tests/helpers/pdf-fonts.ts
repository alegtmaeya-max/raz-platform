import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { FontBytes } from '../../src/lib/product/arabic-pdf';

const dir = path.join(process.cwd(), 'src', 'lib', 'product', 'pdf-fonts');
const font = (script: string, weight: string) => new Uint8Array(readFileSync(path.join(dir, `ibm-plex-sans-arabic-${script}-${weight}-normal.woff`)));
export const FONT_BYTES: FontBytes = { arabic: { regular: font('arabic', '400'), bold: font('arabic', '700') }, latin: { regular: font('latin', '400'), bold: font('latin', '700') } };

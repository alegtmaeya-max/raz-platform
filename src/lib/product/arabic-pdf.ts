import fontkit from '@pdf-lib/fontkit';
import bidiFactory from 'bidi-js';
import { degrees, rgb, type PDFDocument, type PDFFont, type PDFPage, type RGB } from 'pdf-lib';

/**
 * Arabic text for PDFs without a browser: bidi order from UAX #9 (bidi-js), letter shaping and ligatures from the font itself (fontkit),
 * both subsets of IBM Plex Sans Arabic embedded once per file. Everything here is pure: bytes in, drawing operations out.
 */
export type Weight = 'regular' | 'bold';
export type Align = 'center' | 'right' | 'left';
type FontSet = Record<Weight, Uint8Array>;
export type FontBytes = { arabic: FontSet; latin: FontSet };
export type Fonts = { arabic: Record<Weight, PDFFont>; latin: Record<Weight, PDFFont> };
export type TextStyle = { size: number; weight?: Weight };
export type Piece = { text: string; actual: string; font: 'arabic' | 'latin'; shaped: boolean } | { space: true };

const bidi = bidiFactory();

export async function embedFonts(doc: PDFDocument, bytes: FontBytes): Promise<Fonts> {
  doc.registerFontkit(fontkit);
  const one = (data: Uint8Array) => doc.embedFont(data, { subset: true });
  return {
    arabic: { regular: await one(bytes.arabic.regular), bold: await one(bytes.arabic.bold) },
    latin: { regular: await one(bytes.latin.regular), bold: await one(bytes.latin.bold) },
  };
}

type Kind = 'arabic' | 'digit' | 'latin' | 'space';
const inRanges = (cp: number, ranges: Array<[number, number]>) => ranges.some(([a, b]) => cp >= a && cp <= b);
const ARABIC_RANGES: Array<[number, number]> = [[0x0600, 0x065f], [0x066a, 0x06ef], [0x06fa, 0x06ff], [0x0750, 0x077f], [0x08a0, 0x08ff], [0xfb50, 0xfdff], [0xfe70, 0xfeff]];
const ARABIC_DIGITS: Array<[number, number]> = [[0x0660, 0x0669], [0x06f0, 0x06f9]];

function kindOf(char: string): Kind {
  const cp = char.codePointAt(0) as number;
  if (/\s/.test(char)) return 'space';
  if (inRanges(cp, ARABIC_DIGITS)) return 'digit';
  if (inRanges(cp, ARABIC_RANGES) || cp === 0x061f) return 'arabic';
  return 'latin';
}

type Placed = { char: string; level: number; kind: Kind };

/** Characters of one line in visual (left to right) order, with their bidi level (UAX #9 rule L2). */
function visualOrder(text: string): Placed[] {
  const chars = Array.from(text);
  const { levels } = bidi.getEmbeddingLevels(chars.join(''), 'rtl');
  // getEmbeddingLevels works on UTF-16 units; the texts here are BMP only, and anything else is reported by unsupportedCharacters.
  const placed: Placed[] = chars.map((char, i) => {
    const level = levels[i] ?? 1;
    const mirrored = level % 2 === 1 ? bidi.getMirroredCharacter(char) : null;
    const shown = mirrored ?? char;
    return { char: shown, level, kind: kindOf(shown) };
  });
  let max = 0, minOdd = 99;
  for (const p of placed) { max = Math.max(max, p.level); if (p.level % 2 === 1) minOdd = Math.min(minOdd, p.level); }
  for (let level = max; level >= minOdd && level >= 1; level--) {
    for (let i = 0; i < placed.length; i++) {
      if (placed[i].level < level) continue;
      let j = i;
      while (j < placed.length && placed[j].level >= level) j++;
      const slice = placed.slice(i, j).reverse();
      placed.splice(i, j - i, ...slice);
      i = j - 1;
    }
  }
  return placed;
}

/** The pieces to draw, left to right. An Arabic piece keeps its logical letter order: the font shapes and orders its glyphs. */
export function planLine(text: string, _fonts: Fonts | null, _style: TextStyle): Piece[] {
  void _fonts; void _style;
  const placed = visualOrder(text.replace(/\s+/g, ' ').trim());
  const pieces: Piece[] = [];
  let i = 0;
  while (i < placed.length) {
    const first = placed[i];
    if (first.kind === 'space') { pieces.push({ space: true }); i++; continue; }
    if (first.kind === 'digit') { pieces.push({ text: first.char, actual: first.char, font: 'arabic', shaped: false }); i++; continue; }
    // A piece is a run of one kind and one level; Arabic marks (diacritics) stay with their letter because they share its kind.
    let j = i;
    while (j < placed.length && placed[j].kind === first.kind && placed[j].level === first.level) j++;
    const run = placed.slice(i, j).map((p) => p.char);
    if (first.kind === 'arabic') {
      const logical = (first.level % 2 === 1 ? run.reverse() : run).join('');
      pieces.push({ text: logical, actual: logical, font: 'arabic', shaped: true });
    } else {
      const visual = run.join('');
      pieces.push({ text: visual, actual: visual, font: 'latin', shaped: false });
    }
    i = j;
  }
  return pieces;
}

const fontOf = (fonts: Fonts, piece: Exclude<Piece, { space: true }>, weight: Weight) => fonts[piece.font][weight];

export function measureText(text: string, fonts: Fonts, style: TextStyle): number {
  const weight = style.weight ?? 'regular';
  let width = 0;
  for (const piece of planLine(text, fonts, style)) {
    width += 'space' in piece ? fonts.arabic[weight].widthOfTextAtSize(' ', style.size) : fontOf(fonts, piece, weight).widthOfTextAtSize(piece.text, style.size);
  }
  return width;
}

export type LineStyle = TextStyle & { color?: RGB; opacity?: number; x0: number; x1: number; y: number; align?: Align };

/** Draws one line and returns its width. */
export function drawLine(page: PDFPage, text: string, fonts: Fonts, style: LineStyle): number {
  const weight = style.weight ?? 'regular';
  const pieces = planLine(text, fonts, style);
  const widths = pieces.map((p) => 'space' in p ? fonts.arabic[weight].widthOfTextAtSize(' ', style.size) : fontOf(fonts, p, weight).widthOfTextAtSize(p.text, style.size));
  const total = widths.reduce((a, b) => a + b, 0);
  const align = style.align ?? 'center';
  let x = align === 'center' ? (style.x0 + style.x1) / 2 - total / 2 : align === 'right' ? style.x1 - total : style.x0;
  pieces.forEach((piece, i) => {
    if (!('space' in piece)) page.drawText(piece.text, { x, y: style.y, size: style.size, font: fontOf(fonts, piece, weight), color: style.color ?? rgb(0, 0, 0), opacity: style.opacity });
    x += widths[i];
  });
  return total;
}

/** One Arabic word drawn at an angle (the «ملغاة» mark). */
export function drawRotatedWord(page: PDFPage, word: string, fonts: Fonts, o: { size: number; x: number; y: number; angle: number; color: RGB; opacity: number }) {
  page.drawText(word, { x: o.x, y: o.y, size: o.size, font: fonts.arabic.bold, color: o.color, opacity: o.opacity, rotate: degrees(o.angle) });
}

/** Greedy line breaking by measured width. A single word wider than the line stays whole on a line of its own. */
export function wrapText(text: string, fonts: Fonts, style: TextStyle, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (current && measureText(candidate, fonts, style) > maxWidth) { lines.push(current); current = word; } else current = candidate;
  }
  if (current) lines.push(current);
  return lines;
}

const fontCache = new WeakMap<Uint8Array, ReturnType<typeof fontkit.create>>();
function parsed(bytes: Uint8Array) {
  let f = fontCache.get(bytes);
  if (!f) { f = fontkit.create(bytes as Buffer); fontCache.set(bytes, f); }
  return f as unknown as { hasGlyphForCodePoint(cp: number): boolean };
}

/** Characters (other than white space) that neither embedded font can draw. A PDF with them would show empty boxes, so callers refuse. */
export function unsupportedCharacters(text: string, bytes: FontBytes): string[] {
  const fonts = [parsed(bytes.arabic.regular), parsed(bytes.latin.regular)];
  const bad = new Set<string>();
  for (const char of text) {
    if (/\s/.test(char)) continue;
    const cp = char.codePointAt(0) as number;
    if (!fonts.some((f) => f.hasGlyphForCodePoint(cp))) bad.add(char);
  }
  return [...bad];
}

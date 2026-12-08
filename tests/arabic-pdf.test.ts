import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { embedFonts, planLine, unsupportedCharacters, wrapText, measureText } from '../src/lib/product/arabic-pdf';
import { FONT_BYTES } from './helpers/pdf-fonts';

const fonts = async () => embedFonts(await PDFDocument.create(), FONT_BYTES);
const STYLE = { size: 20 };
const shown = (plan: ReturnType<typeof planLine>) => plan.map((p) => ('space' in p ? ' ' : p.text));
const actuals = (plan: ReturnType<typeof planLine>) => plan.filter((p) => !('space' in p)).map((p) => (p as { actual: string }).actual);

test('no character is lost, added or duplicated when a line is shaped and ordered', async () => {
  const f = await fonts();
  for (const line of ['محمد عبدالله الغامدي', 'لا إله إلا الله', 'دورة إدارة المشاريع (PMP) — المستوى 2', 'المنعقدة من ١ ديسمبر ٢٠٢٦ إلى ١٥ ديسمبر ٢٠٢٦', 'رقم الشهادة: RAZ-2026-000123', 'فاطمة بنت عبد الرحمن آل سعود', 'Ahmed Al-Ghamdi', '٣٥٧']) {
    const drawn = actuals(planLine(line, f, STYLE)).flatMap((a) => Array.from(a)).sort();
    assert.deepEqual(drawn, Array.from(line.replace(/ /g, '')).sort(), line);
  }
});

test('Arabic words run right to left and the first word is the rightmost', async () => {
  const f = await fonts();
  assert.deepEqual(actuals(planLine('محمد عبدالله الغامدي', f, STYLE)), ['الغامدي', 'عبدالله', 'محمد']);
  assert.deepEqual(planLine('محمد', f, STYLE).map((p) => (p as { font: string }).font), ['arabic']);
});

test('numbers and Latin text inside Arabic keep their own left-to-right order', async () => {
  const f = await fonts();
  const dates = shown(planLine('من ١٥ ديسمبر', f, STYLE));
  assert.ok(dates.indexOf('١') < dates.indexOf('٥'), 'digits of ١٥ read left to right');
  assert.ok(dates.indexOf('ديسمبر') < dates.indexOf('١'), 'the month sits to the left of the day number');
  assert.ok(dates.indexOf('٥') < dates.indexOf('من'), 'the first word stays rightmost');
  const mixed = shown(planLine('دورة PMP 2026', f, STYLE));
  assert.ok(mixed.indexOf('PMP') < mixed.indexOf('2026'), 'Latin words keep their order');
  assert.ok(mixed.indexOf('2026') < mixed.indexOf('دورة'), 'and the Arabic word is to their right');
  assert.ok(shown(planLine('رمز التحقق: 7K2M-9QXA-4T8B', f, STYLE)).join('').includes('7K2M-9QXA-4T8B'), 'a verification code is never reversed or split');
});

test('brackets are mirrored inside right-to-left text', async () => {
  const f = await fonts();
  const text = shown(planLine('إدارة (PMP) الحديثة', f, STYLE)).join('');
  assert.ok(text.includes('(PMP)'), text);
});

test('Arabic letters are drawn as shaped words (so letters join), digits one by one', async () => {
  const f = await fonts();
  const plan = planLine('إلى ٢٠٢٦', f, STYLE);
  const word = plan.find((p) => !('space' in p) && p.actual === 'إلى');
  assert.ok(word && 'shaped' in word && word.shaped === true);
  const digits = plan.filter((p) => !('space' in p) && p.actual.length === 1 && /[٠-٩]/.test(p.actual));
  assert.equal(digits.length, 4);
  assert.ok(digits.every((p) => 'shaped' in p && p.shaped === false));
});

test('the embedded fonts cover every Arabic letter and the Latin text a certificate uses; anything else is reported', () => {
  const letters = Array.from({ length: 0x64a - 0x621 + 1 }, (_, i) => String.fromCodePoint(0x621 + i)).join('');
  assert.deepEqual(unsupportedCharacters(`${letters} ٠١٢٣٤٥٦٧٨٩ 0123456789 ABC xyz - ( ) : ، ؛ ؟ ً ٌ ٍ َ ُ ِ ّ ْ`, FONT_BYTES), []);
  assert.deepEqual(unsupportedCharacters('محمد 日本', FONT_BYTES).sort(), ['日', '本'].sort());
  assert.deepEqual(unsupportedCharacters('  \n\t', FONT_BYTES), []);
});

test('wrapping keeps every line within the width and never drops a word', async () => {
  const f = await fonts();
  const text = 'دورة الإدارة المتقدمة للمشاريع والجودة وسلامة الحجاج في الحج والعمرة';
  const lines = wrapText(text, f, { size: 20 }, 300);
  assert.ok(lines.length > 1);
  for (const l of lines) assert.ok(measureText(l, f, { size: 20 }) <= 300, l);
  assert.equal(lines.join(' '), text);
  assert.deepEqual(wrapText('كلمةطويلةجداكلمةطويلةجداكلمةطويلةجدا', f, { size: 20 }, 50), ['كلمةطويلةجداكلمةطويلةجداكلمةطويلةجدا']);
  assert.deepEqual(wrapText('  ', f, { size: 20 }, 100), []);
});

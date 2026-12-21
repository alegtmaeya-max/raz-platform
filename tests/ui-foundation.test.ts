import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { count, countLabel, NOUNS, formatNumber } from '../src/lib/format/plural';

test('Arabic counts: 0, 1, 2, 3, 10, 11 and 100 take the right form, with the platform digits', () => {
  assert.equal(count(0, 'session'), 'لا جلسات');
  assert.equal(count(1, 'session'), 'جلسة واحدة');
  assert.equal(count(2, 'session'), 'جلستان');
  assert.equal(count(3, 'session'), `${formatNumber(3)} جلسات`);
  assert.equal(count(10, 'session'), `${formatNumber(10)} جلسات`);
  assert.equal(count(11, 'session'), `${formatNumber(11)} جلسة`);
  assert.equal(count(100, 'session'), `${formatNumber(100)} جلسة`);
  assert.equal(count(1, 'learner'), 'متدرب واحد');
  assert.equal(count(2, 'trainer'), 'مدربان');
  assert.equal(count(20, 'seat'), `${formatNumber(20)} مقعدًا`);
  assert.equal(countLabel(0, { ...NOUNS.offering, zero: 'لا دفعات حالية' }), 'لا دفعات حالية');
  assert.equal(formatNumber(12), '12', 'Western digits 0–9, the same as the rest of the product (package 11هـ)');
});

// WCAG contrast, from the real token values in globals.css.
const css = fs.readFileSync('src/app/globals.css', 'utf8');
const token = (name: string) => { const m = css.match(new RegExp(`--${name}:(#[0-9a-fA-F]{6})`)); assert.ok(m, name); return m![1]; };
const luminance = (hex: string) => {
  const channel = (i: number) => { const v = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
};
const ratio = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const surfaces = ['#ffffff', token('canvas'), token('soft'), token('success-bg'), token('warning-bg'), token('red-bg'), '#f1f6f9'];

test('--text-2 reaches 7:1 and --muted 4.5:1 on every surface the workspace uses', () => {
  for (const surface of surfaces) {
    assert.ok(ratio(token('text-2'), surface) >= 7, `text-2 on ${surface}: ${ratio(token('text-2'), surface).toFixed(2)}`);
    assert.ok(ratio(token('muted'), surface) >= 4.5, `muted on ${surface}: ${ratio(token('muted'), surface).toFixed(2)}`);
    assert.ok(ratio(token('ink'), surface) >= 12, `ink on ${surface}`);
  }
});

const cssFiles = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? cssFiles(path.join(dir, e.name)) : e.name.endsWith('.css') ? [path.join(dir, e.name)] : []);

test('no stylesheet sets text below 14px, and paragraphs are no longer grey by default', () => {
  for (const file of cssFiles('src')) {
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/font-size:\s*([0-9.]+)(rem|em|px)/g)) {
      const px = m[2] === 'px' ? Number(m[1]) : Number(m[1]) * 16;
      assert.ok(px >= 14, `${file}: ${m[0]}`);
    }
  }
  assert.doesNotMatch(css, /(^|[}\n])p\{color:var\(--muted\)\}/);
  assert.match(css, /--text-2:#2e4653/);
});

test('links lose the underline except inside sentences', () => {
  assert.match(css, /a\{color:var\(--teal\);text-decoration:none/);
  assert.match(css, /:where\(p,\.hint,\.notice,\.prose,\.legal-text\) a:not\(\.button,\.link-arrow,\.text-button\)\{text-decoration:underline\}/);
});

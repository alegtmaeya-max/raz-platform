import assert from 'node:assert/strict';
import test from 'node:test';
import { aboutFileHref, aboutTabs, checkAboutFile, looksLikePdf, parseAboutDocument, parseAboutList, ABOUT_MAX_BYTES } from '../src/lib/about/data';
import { pagesLabel } from '../src/lib/about/format';

const sample = { id: '4f0e1c1e-7a52-4f2a-9a6b-2f6a4f3c9d10', kind: 'guide', title: 'دليل المتدرب', description: '', file_name: 'guide.pdf', size_bytes: 1024, page_count: 12, allow_download: true, featured: false, status: 'published', file_status: 'ready', revision: 2, published_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' };

test('parses only well-formed documents', () => {
  assert.equal(parseAboutDocument(sample)?.file_ready, true);
  assert.equal(parseAboutDocument({ ...sample, kind: 'other' }), null);
  assert.equal(parseAboutDocument({ ...sample, id: 'not-an-id' }), null);
  assert.equal(parseAboutDocument({ ...sample, page_count: 0 }), null);
  assert.equal(parseAboutList([sample, { nope: 1 }, null]).length, 1);
  assert.deepEqual(parseAboutList('x'), []);
});
test('tabs show only kinds that have files', () => {
  const docs = parseAboutList([sample, { ...sample, id: '4f0e1c1e-7a52-4f2a-9a6b-2f6a4f3c9d11', kind: 'policy' }]);
  assert.deepEqual(aboutTabs(docs).map(t => [t.id, t.count]), [['all', 2], ['guide', 1], ['policy', 1]]);
});
test('file checks: PDF only and 10 MB', () => {
  assert.equal(checkAboutFile('a.pdf', 100, 'application/pdf').ok, true);
  assert.equal(checkAboutFile('a.docx', 100, 'application/pdf').ok, false);
  assert.equal(checkAboutFile('a.pdf', 100, 'image/png').ok, false);
  assert.equal(checkAboutFile('a.pdf', ABOUT_MAX_BYTES + 1, 'application/pdf').ok, false);
  assert.equal(checkAboutFile('a.pdf', 0, 'application/pdf').ok, false);
  assert.equal(looksLikePdf(new TextEncoder().encode('%PDF-1.7')), true);
  assert.equal(looksLikePdf(new TextEncoder().encode('<html>x')), false);
});
test('links and page counts', () => {
  assert.equal(aboutFileHref(sample.id), `/about/files/${sample.id}`);
  assert.equal(aboutFileHref(sample.id, true), `/about/files/${sample.id}?download=1`);
  assert.equal(pagesLabel(1), 'صفحة واحدة'); assert.equal(pagesLabel(2), 'صفحتان'); assert.equal(pagesLabel(7), '7 صفحات'); assert.equal(pagesLabel(12), '12 صفحة');
});

import { readFileSync } from 'node:fs';
test('the public file route only serves what the database says is published', () => {
  const route = readFileSync(new URL('../src/app/about/files/[id]/route.ts', import.meta.url), 'utf8');
  const reader = readFileSync(new URL('../src/lib/about/documents.ts', import.meta.url), 'utf8');
  assert.match(route, /readAboutFile\(/);
  assert.match(reader, /about_doc_public_one/);
  assert.match(route, /status:\s*404/);
  assert.match(route, /no-store/);
});

test('reader canvases draw left to right, so Arabic glyphs are not reordered by the RTL page', () => {
  const reader = readFileSync(new URL('../src/components/about/pdf-reader.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/app/about/about.css', import.meta.url), 'utf8');
  for (const tag of reader.match(/<canvas [^>]*>/g) ?? []) assert.match(tag, /dir="ltr"/);
  assert.match(css, /\.about-page-canvas[^{]*\{direction:ltr\}/);
});

test('the about page does not let a dark featured card melt into the hero when there are no tabs', () => {
  const css = readFileSync(new URL('../src/app/about/about.css', import.meta.url), 'utf8');
  const lib = readFileSync(new URL('../src/components/about/about-library.tsx', import.meta.url), 'utf8');
  assert.match(css, /\.about-library-plain>\.container\{margin-block-start:1\.5rem\}/);
  assert.match(lib, /about-library about-library-plain/);
});

test('admin action buttons share one height and baseline', () => {
  const css = readFileSync(new URL('../src/components/about/about-admin.css', import.meta.url), 'utf8');
  assert.match(css, /\.about-admin-actions\{[^}]*align-items:center/);
  assert.match(css, /\.about-admin-actions \.product-form fieldset\{margin:0\}/);
});

test('the favicon files keep a transparent background', () => {
  const png = readFileSync(new URL('../src/app/icon.png', import.meta.url));
  assert.equal(png[25], 6, 'icon.png must be RGBA (PNG colour type 6)');
  assert.ok(readFileSync(new URL('../src/app/favicon.ico', import.meta.url)).length > 100);
});

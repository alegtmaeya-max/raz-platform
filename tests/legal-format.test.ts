import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseLegalText, placeholderCount } from '../src/lib/legal/format';
import { LegalText } from '../src/components/legal/legal-text';
import { parseLegalAdmin, parseLegalCurrent } from '../src/lib/legal/documents-data';

const SAMPLE = `### 1. من نحن
مركز راز للتدريب.
للتواصل: **بريد الخصوصية**

### 2. البيانات
- **بيانات الحساب:** الاسم والبريد.
- بيانات التدريب.

1. الرسوم مجانية.
2. المقاعد محدودة.`;

test('legal text becomes headings, paragraphs and lists, with bold only where marked', () => {
  const blocks = parseLegalText(SAMPLE);
  assert.deepEqual(blocks.map(b => b.type), ['heading', 'paragraph', 'heading', 'list', 'list']);
  const html = renderToStaticMarkup(createElement(LegalText, { body: SAMPLE }));
  assert.match(html, /<h3>1\. من نحن<\/h3>/);
  assert.match(html, /<ul><li><strong>بيانات الحساب:<\/strong> الاسم والبريد\.<\/li><li>بيانات التدريب\.<\/li><\/ul>/);
  assert.match(html, /<ol><li>الرسوم مجانية\.<\/li><li>المقاعد محدودة\.<\/li><\/ol>/);
  assert.match(html, /مركز راز للتدريب\.<br\/>للتواصل: <strong>بريد الخصوصية<\/strong>/);
});

test('raw HTML in a legal text is shown as text and never interpreted', () => {
  const html = renderToStaticMarkup(createElement(LegalText, { body: '### عنوان <img src=x onerror=alert(1)>\n<script>alert(1)</script> [x](javascript:alert(1)) **<b>غامق</b>**' }));
  assert.doesNotMatch(html, /<script|<img|<b>|<a /);
  assert.match(html, /&lt;script&gt;/);
});

test('placeholders are counted so the editor can warn before publishing', () => {
  assert.equal(placeholderCount('لا شيء هنا (قوس عادي)'), 0);
  assert.equal(placeholderCount('رقم [السجل] و[التاريخ]'), 4);
});

test('database payloads are validated before use', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  // A payload without the refund key (cached before it existed) reads as «not published».
  assert.deepEqual(parseLegalCurrent({ privacy: null, terms: null }), { privacy: null, terms: null, refund: null });
  assert.equal(parseLegalCurrent({ privacy: { id: 'x', version: 1, title: 't', published_at: 'd' }, terms: null })?.privacy, null);
  assert.equal(parseLegalCurrent({ privacy: { id, version: 2, title: 't', published_at: '2026-11-28T00:00:00Z' }, terms: null })?.privacy?.version, 2);
  assert.equal(parseLegalCurrent('x'), null);
  assert.equal(parseLegalAdmin({ doc_type: 'cookies', draft: null, latest: null, history: [] }), null);
  const admin = parseLegalAdmin({ doc_type: 'terms', draft: { id, title: 'ت', body: 'ب', revision: 2, updated_at: 'd' }, latest: null, history: [{ version: 1, title: 't', published_at: 'd' }, { version: 0 }] });
  assert.equal(admin?.draft?.revision, 2); assert.equal(admin?.history.length, 1);
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PRIVATE_PATHS } from '../src/lib/indexing';
import { courseJsonLd, jsonLdScript, metaDescription, shareMetadata, siteShareDefaults } from '../src/lib/seo';

const LIVE = { RAZ_SITE_URL: 'https://raz.example' };

test('a meta description is one trimmed line, cut at a word with an ellipsis', () => {
  assert.equal(metaDescription('  دورة\n\nعملية  '), 'دورة عملية');
  const long = metaDescription('كلمة '.repeat(100), 60);
  assert.ok(long.length <= 60, String(long.length));
  assert.match(long, /كلمة…$/);
});

test('canonical and og:url appear only when the public https address is configured', () => {
  const off = shareMetadata({ title: 'الدورات', description: 'وصف', path: '/courses', siteName: 'راز' }, {});
  assert.equal(off.alternates, undefined);
  assert.equal(off.openGraph?.url, undefined);
  const on = shareMetadata({ title: 'الدورات', description: 'وصف', path: '/courses', siteName: 'راز' }, LIVE);
  assert.equal(on.alternates?.canonical, 'https://raz.example/courses');
  assert.equal(on.openGraph?.url, 'https://raz.example/courses');
  assert.equal(shareMetadata({ title: 'r', description: 'd', path: '/', siteName: 's' }, LIVE).alternates?.canonical, 'https://raz.example');
});

test('a share card is complete on its own and falls back to the center picture', () => {
  const card = shareMetadata({ title: 'دورة', description: 'وصف', path: '/courses/a', siteName: 'راز' }, {});
  assert.deepEqual(card.openGraph, { type: 'website', locale: 'ar_SA', siteName: 'راز', title: 'دورة', description: 'وصف', images: [{ url: '/og.png', width: 1200, height: 630, alt: 'راز' }] });
  assert.deepEqual(card.twitter, { card: 'summary_large_image', title: 'دورة', description: 'وصف', images: ['/og.png'] });
  const cover = shareMetadata({ title: 'دورة', description: 'وصف', path: '/courses/a', siteName: 'راز', image: 'https://p.example/c.jpg' }, {});
  assert.deepEqual(cover.openGraph?.images, [{ url: 'https://p.example/c.jpg', alt: 'دورة' }]);
});

test('site-wide defaults carry no title, url or canonical, so no page inherits another page address', () => {
  const defaults = siteShareDefaults('راز');
  assert.deepEqual(Object.keys(defaults).sort(), ['openGraph', 'twitter']);
  for (const key of ['title', 'url', 'description']) assert.equal(key in (defaults.openGraph ?? {}), false, key);
});

test('course structured data names the course and the center, and cannot break out of its script tag', () => {
  const data = courseJsonLd({ slug: 'a', title: 'دورة </script><script>alert(1)</script>', summary: 'ملخص' }, 'مركز راز', LIVE);
  assert.equal(data['@type'], 'Course');
  assert.equal(data.url, 'https://raz.example/courses/a');
  assert.deepEqual(data.provider, { '@type': 'Organization', name: 'مركز راز', url: 'https://raz.example' });
  const script = jsonLdScript(data);
  assert.doesNotMatch(script, /<\/?script/i);
  assert.equal(JSON.parse(script).name, data.name);
  assert.equal('url' in courseJsonLd({ slug: 'a', title: 't', summary: 's' }, 'n', {}), false);
});

test('account and password pages are kept out of search engines', () => {
  for (const path of ['/account', '/forgot-password', '/reset-password', '/admin', '/verify']) assert.ok(PRIVATE_PATHS.includes(path), path);
});

const pngSize = (path: string) => {
  const bytes = readFileSync(new URL(path, import.meta.url));
  assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
};

test('the site has its icons and a default share picture', () => {
  assert.deepEqual(pngSize('../src/app/icon.png'), [192, 192]);
  assert.deepEqual(pngSize('../src/app/apple-icon.png'), [180, 180]);
  assert.deepEqual(pngSize('../public/og.png'), [1200, 630]);
  assert.equal(readFileSync(new URL('../src/app/favicon.ico', import.meta.url)).readUInt16LE(2), 1);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { checkCoverFile, coverSrc, COVER_MAX_BYTES, defaultCover, isCoverPath, sniffCoverType } from '../src/lib/course-covers';

const bytes = (...values: number[]) => Uint8Array.from([...values, ...new Array(32).fill(0)]);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const JPG = bytes(0xff, 0xd8, 0xff, 0xe0);
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50, 0, 0]);
const read = (path: string) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const ID = '3f1c2b4a-5d6e-4f70-8a91-b2c3d4e5f607';

test('the file type comes from its first bytes, not from its name or the declared type', () => {
  assert.equal(sniffCoverType(PNG), 'image/png');
  assert.equal(sniffCoverType(JPG), 'image/jpeg');
  assert.equal(sniffCoverType(WEBP), 'image/webp');
  assert.equal(sniffCoverType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null, 'SVG can carry scripts and is refused');
  assert.equal(sniffCoverType(new TextEncoder().encode('GIF89a......')), null);
  assert.equal(sniffCoverType(new TextEncoder().encode('%PDF-1.7')), null);
  assert.equal(sniffCoverType(Uint8Array.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45])), null, 'a WAV file is RIFF too');
  assert.equal(sniffCoverType(new Uint8Array()), null);
});
test('a file is accepted only when it is a real allowed image within 2 MB', () => {
  assert.deepEqual(checkCoverFile(PNG), { ok: true, mime: 'image/png', extension: 'png' });
  assert.deepEqual(checkCoverFile(JPG), { ok: true, mime: 'image/jpeg', extension: 'jpg' });
  assert.equal(checkCoverFile(new Uint8Array()).ok, false);
  assert.equal(checkCoverFile(new TextEncoder().encode('not an image')).ok, false);
  const big = new Uint8Array(COVER_MAX_BYTES + 1); big.set(PNG);
  const refused = checkCoverFile(big);
  assert.equal(refused.ok, false);
  const exact = new Uint8Array(COVER_MAX_BYTES); exact.set(PNG);
  assert.equal(checkCoverFile(exact).ok, true);
});
test('cover addresses: only well-formed generated paths become public URLs; everything else gets the category default', () => {
  const path = `${ID}/${ID.replace('3f1c', '9a8b')}.webp`;
  assert.equal(isCoverPath(path), true);
  assert.equal(coverSrc(path, 'https://x.supabase.co/'), `https://x.supabase.co/storage/v1/object/public/course-covers/${path}`);
  for (const bad of [`${ID}/../etc.png`, 'x.png', `${ID}/a.svg`, null, undefined, 42]) assert.equal(isCoverPath(bad), false);
  assert.match(coverSrc('../../secret.png', 'https://x.supabase.co', 'design'), /^\/covers\/v2\/default-[1-4]\.svg$/);
  assert.match(coverSrc(path, null, 'design'), /^\/covers\/v2\/default-[1-4]\.svg$/, 'no Supabase address: default');
});
test('the default picture is stable per category and every default exists', () => {
  assert.equal(defaultCover('design'), defaultCover('design'));
  assert.match(defaultCover(null), /^\/covers\/v2\/default-[1-4]\.svg$/);
  for (let i = 1; i <= 4; i++) assert.match(read(`public/covers/v2/default-${i}.svg`), /^<svg /);
  assert.equal(new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(defaultCover)).size > 1, true, 'categories spread over the pictures');
});
test('the upload action checks id, size and real type before storing, cleans up on refusal, and the admin page uses it', () => {
  const action = read('src/lib/training/cover-actions.ts');
  assert.match(action, /file\.size > COVER_MAX_BYTES/);
  assert.ok(action.indexOf('checkCoverFile(bytes)') < action.indexOf('.upload(path'), 'type is checked before anything is stored');
  assert.match(action, /storage\.from\(BUCKET\)\.remove\(\[path\]\)/);
  assert.match(action, /course_set_cover/);
  assert.match(read('src/app/admin/training/courses/[id]/page.tsx'), /<CoverPanel /);
  assert.match(read('next.config.ts'), /bodySizeLimit: '3mb'/);
});

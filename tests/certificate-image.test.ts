import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { ImageRejected, MAX_OUTPUT_BYTES, shrinkToWebp } from '../src/lib/product/certificate-image';

const png = (width: number, height: number, channels: 3 | 4 = 4) =>
  sharp({ create: { width, height, channels, background: channels === 4 ? { r: 20, g: 60, b: 90, alpha: 0.5 } : { r: 20, g: 60, b: 90 } } }).png().toBuffer();

test('a large PNG becomes a small WebP that fits its box and keeps proportions', async () => {
  const out = await shrinkToWebp(await png(3000, 1500), 'signature');
  assert.ok(out.width <= 600 && out.height <= 240);
  assert.equal(out.width / out.height, 2);
  assert.ok(out.bytes <= MAX_OUTPUT_BYTES);
  const bytes = Buffer.from(out.base64, 'base64');
  assert.equal(bytes.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(bytes.subarray(8, 12).toString('ascii'), 'WEBP');
  assert.equal((await sharp(bytes).metadata()).format, 'webp');
  assert.equal(bytes.length, out.bytes);
});

test('small images are not enlarged, transparency survives, and the logo box differs from the signature box', async () => {
  const small = await shrinkToWebp(await png(100, 40), 'logo');
  assert.equal(small.width, 100);assert.equal(small.height, 40);
  assert.equal((await sharp(Buffer.from(small.base64, 'base64')).metadata()).hasAlpha, true);
  const logo = await shrinkToWebp(await png(2000, 2000), 'logo');
  assert.equal(logo.width, 600);assert.equal(logo.height, 600);
});

test('JPEG input is accepted and EXIF data is dropped', async () => {
  const jpeg = await sharp({ create: { width: 800, height: 400, channels: 3, background: '#336699' } }).withExif({ IFD0: { Copyright: 'someone' } }).jpeg().toBuffer();
  assert.ok((await sharp(jpeg).metadata()).exif);
  const out = await shrinkToWebp(jpeg, 'logo');
  assert.equal((await sharp(Buffer.from(out.base64, 'base64')).metadata()).exif, undefined);
});

test('the format comes from the bytes: SVG, GIF, text, empty and corrupt files are refused', async () => {
  const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } }).gif().toBuffer();
  const cases: Array<[string, Buffer]> = [
    ['svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>')],
    ['gif', gif], ['text', Buffer.from('hello world, not an image')], ['empty', Buffer.alloc(0)],
    ['truncated', (await png(500, 500)).subarray(0, 120)],
  ];
  for (const [name, input] of cases) await assert.rejects(shrinkToWebp(input, 'logo'), ImageRejected, name);
});

test('oversize uploads and decompression bombs are refused before decoding', async () => {
  await assert.rejects(shrinkToWebp(Buffer.alloc(4 * 1024 * 1024 + 1), 'logo'), /4 ميغابايت/);
  const bomb = await sharp({ create: { width: 9000, height: 9000, channels: 3, background: '#000' } }).png({ compressionLevel: 9 }).toBuffer();
  assert.ok(bomb.length < 4 * 1024 * 1024);
  await assert.rejects(shrinkToWebp(bomb, 'logo'), ImageRejected);
});

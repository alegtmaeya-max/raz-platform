import assert from 'node:assert/strict';
import test from 'node:test';
import { checkFile, fileTypeFor, MAX_FILE_BYTES, parseFileList, stableSubmissionId } from '../src/lib/product/file-types';

test('only document and image types pass, by extension', () => {
  assert.equal(fileTypeFor('a.PDF'), 'application/pdf');
  for (const bad of ['a.html', 'a.svg', 'a.js', 'a.exe', 'a.pdf.exe', 'noext', '.pdf.']) assert.equal(fileTypeFor(bad), null, bad);
  assert.equal(checkFile('a.pdf', 0).ok, false);
  assert.equal(checkFile('a.pdf', MAX_FILE_BYTES + 1).ok, false);
  assert.deepEqual(checkFile('a.pdf', 10), { ok: true, mime: 'application/pdf' });
});

test('file list parsing ignores malformed entries', () => {
  assert.deepEqual(parseFileList([{ id: 'x', name: 'n', mime: 'm', size: 3 }, { id: 1 }, null]), [{ id: 'x', name: 'n', mime: 'm', size: 3 }]);
  assert.deepEqual(parseFileList('nope'), []);
});

test('submission id is a stable uuid per learner, assignment and attempt', async () => {
  const a = await stableSubmissionId('asg', 'user', 1);
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(a, await stableSubmissionId('asg', 'user', 1));
  assert.notEqual(a, await stableSubmissionId('asg', 'user', 2));
  assert.notEqual(a, await stableSubmissionId('asg', 'other', 1));
});

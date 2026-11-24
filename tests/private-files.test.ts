import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { productFixture, productRpc as rpc } from './helpers/product';
import { asUser, createUser, userId } from './helpers/database';

const PDF = 'application/pdf';
async function setup() {
  const f = await productFixture();
  await f.enroll();
  await asUser(f.db, 3, { aal: 'aal2' });
  const material = await rpc<string>(f.db, 'learning_material_save($1,null,$2,$3,$4,true,$5,null,0)', [f.offering.id, 'Notes', 'Authorized notes', '', '2020-01-01']);
  const assignment = randomUUID();
  await rpc(f.db, 'assignment_publish($1,$2,$3,$4,$5,$6,$7,$8,$9)', [assignment, f.offering.id, 'Report', 'Upload your report as a document.', '2020-01-01', '2099-01-01', 2, 100, 70]);
  await asUser(f.db, 4);
  return { ...f, material, assignment };
}
// Stands in for the storage service: a client insert is checked by the RLS policy, then metadata is recorded.
async function upload(db: PGlite, id: string, size: number, mime = PDF) {
  await db.query(`insert into storage.objects(bucket_id,name,owner,metadata) values('raz-files',$1,auth.uid(),$2)`, [id, JSON.stringify({ size, mimetype: mime })]);
}
const readable = async (db: PGlite, id: string) => (await db.query<{ n: number }>(`select count(*)::int as n from storage.objects where bucket_id='raz-files' and name=$1`, [id])).rows[0].n === 1;

test('trainer uploads a material file; only enrolled learners of a published material can read it', async () => {
  const { db, material, offering } = await setup();
  try {
    await asUser(db, 3, { aal: 'aal2' });
    const prepared = await rpc(db, `file_upload_prepare('material',$1,'  ../notes?.pdf ',$2,2048)`, [material, PDF]);
    assert.equal(prepared.bucket, 'raz-files'); assert.match(prepared.path, /^[0-9a-f-]{36}$/); assert.equal(prepared.name, '.._notes_.pdf');
    await assert.rejects(rpc(db, 'file_upload_confirm($1)', [prepared.id]), { code: '22023' }, 'confirm before upload');
    await upload(db, prepared.id, 2048);
    assert.equal((await rpc(db, 'file_upload_confirm($1)', [prepared.id])).status, 'ready');
    assert.equal(await readable(db, prepared.id), true, 'assigned trainer can read');
    await asUser(db, 4); assert.equal(await readable(db, prepared.id), true, 'enrolled learner can read');
    assert.equal((await rpc(db, 'file_list($1,$2)', ['material', material])).length, 1);
    await asUser(db, 5); assert.equal(await readable(db, prepared.id), false, 'unenrolled learner cannot read');
    assert.deepEqual(await rpc(db, 'file_list($1,$2)', ['material', material]), []);
    await db.exec('reset role'); await db.exec('set role anon');
    await assert.rejects(db.query(`select 1 from storage.objects`), { code: '42501' }, 'anon has no storage access');
    await asUser(db, 3, { aal: 'aal2' }); await rpc(db, 'file_remove($1)', [prepared.id]);
    await asUser(db, 4); assert.equal(await readable(db, prepared.id), false, 'removed files are no longer readable');
    void offering;
  } finally { await db.close(); }
});

test('type, size and name rules reject HTML, SVG, scripts, mismatched types and oversize files', async () => {
  const { db, material } = await setup();
  try {
    await asUser(db, 3, { aal: 'aal2' });
    const bad: [string, string, number][] = [['page.html', 'text/html', 10], ['image.svg', 'image/svg+xml', 10], ['run.js', 'application/javascript', 10],
      ['fake.pdf', 'text/html', 10], ['report.pdf', 'image/png', 10], ['big.pdf', PDF, 10485761], ['empty.pdf', PDF, 0], ['noext', PDF, 10], ['x.pdf.exe', PDF, 10]];
    for (const [name, mime, size] of bad) await assert.rejects(rpc(db, 'file_upload_prepare($1,$2,$3,$4,$5)', ['material', material, name, mime, size]), { code: '22023' }, name);
    for (const [name, mime] of [['a.PDF', PDF], ['a.png', 'image/png'], ['a.jpeg', 'image/jpeg'], ['a.txt', 'text/plain']]) await rpc(db, 'file_upload_prepare($1,$2,$3,$4,$5)', ['material', material, name, mime, 5]);
  } finally { await db.close(); }
});

test('uploads are limited to the preparer, to the prepared object, once, and without overwrite or delete', async () => {
  const { db, material } = await setup();
  try {
    await asUser(db, 3, { aal: 'aal2' });
    const p = await rpc(db, `file_upload_prepare('material',$1,'a.pdf',$2,100)`, [material, PDF]);
    await asUser(db, 4); await assert.rejects(upload(db, p.id, 100), { code: '42501' });
    await assert.rejects(rpc(db, 'file_upload_confirm($1)', [p.id]), { code: '42501' });
    await assert.rejects(rpc(db, `file_upload_prepare('material',$1,'b.pdf',$2,5)`, [material, PDF]), { code: '42501' }, 'learner cannot add material files');
    await asUser(db, 3, { aal: 'aal2' });
    await assert.rejects(upload(db, randomUUID(), 100), { code: '42501' }, 'unprepared name');
    await upload(db, p.id, 100);
    await assert.rejects(rpc(db, 'file_upload_confirm($1)', [randomUUID()]), { code: '42501' });
    await rpc(db, 'file_upload_confirm($1)', [p.id]);
    await assert.rejects(upload(db, p.id, 100), { code: '42501' }, 'a confirmed object cannot be replaced');
    await assert.rejects(db.query(`delete from storage.objects where name=$1`, [p.id]), { code: '42501' });
    await assert.rejects(db.query(`update storage.objects set name='x' where name=$1`, [p.id]), { code: '42501' });
    // Declared and stored size must agree.
    const q = await rpc(db, `file_upload_prepare('material',$1,'c.pdf',$2,100)`, [material, PDF]);
    await upload(db, q.id, 999);
    await assert.rejects(rpc(db, 'file_upload_confirm($1)', [q.id]), { code: '22023' });
  } finally { await db.close(); }
});

test('submission files belong to the attempt: private to the learner, visible to the trainer only after submit, immutable afterwards', async () => {
  const { db, assignment } = await setup();
  try {
    const request = randomUUID();
    const prepare = (name = 'report.pdf') => rpc(db, `file_upload_prepare('submission',$1,$2,$3,500,$4)`, [assignment, name, PDF, request]);
    await asUser(db, 5); await assert.rejects(prepare(), { code: '42501' }, 'non-enrolled learner');
    await asUser(db, 4);
    const p = await prepare(); await upload(db, p.id, 500); await rpc(db, 'file_upload_confirm($1)', [p.id]);
    const stray = await prepare('draft.pdf'); // never uploaded
    assert.equal(await readable(db, p.id), true, 'owner reads before submitting');
    await asUser(db, 3, { aal: 'aal2' }); assert.equal(await readable(db, p.id), false, 'trainer cannot see unsubmitted files');
    await asUser(db, 4);
    await rpc(db, 'assignment_write($1,null,$2,0,false)', [assignment, 'Draft']);
    await rpc(db, 'assignment_write($1,$2,$3,1,true)', [assignment, request, 'Final answer']);
    await asUser(db, 3, { aal: 'aal2' }); assert.equal(await readable(db, p.id), true, 'trainer reads attached evidence');
    assert.equal((await rpc(db, 'file_list($1,$2)', ['submission', request])).length, 1);
    await asUser(db, 5); assert.equal(await readable(db, p.id), false);
    await asUser(db, 4);
    await assert.rejects(prepare('late.pdf'), { code: '23505' }, 'no files after the attempt exists');
    await assert.rejects(rpc(db, 'file_remove($1)', [p.id]), { code: '22023' });
    await db.exec('reset role');
    await assert.rejects(db.query(`update private.learning_files set status='removed' where id=$1`, [p.id]), { code: '42501' });
    const rows = (await db.query<any>(`select id,status,attached from private.learning_files where submission_id=$1 order by created_at`, [request])).rows;
    assert.deepEqual(rows.map(r => [r.status, r.attached]), [['ready', true], ['removed', false]]);
    assert.equal(rows[1].id, stray.id);
  } finally { await db.close(); }
});

test('submission uploads respect the assignment window and the per-attempt file limit', async () => {
  const { db, assignment, offering } = await setup();
  try {
    const request = randomUUID();
    for (let i = 0; i < 5; i += 1) await rpc(db, `file_upload_prepare('submission',$1,$2,$3,10,$4)`, [assignment, `f${i}.pdf`, PDF, request]);
    await assert.rejects(rpc(db, `file_upload_prepare('submission',$1,'g.pdf',$2,10,$3)`, [assignment, PDF, request]), { code: '23514' });
    await assert.rejects(rpc(db, `file_upload_prepare('submission',$1,'g.pdf',$2,10,null)`, [assignment, PDF]), { code: '22023' });
    await db.exec('reset role'); await db.query(`update private.learning_assignments set is_open=false`);
    await asUser(db, 4);
    await assert.rejects(rpc(db, `file_upload_prepare('submission',$1,'h.pdf',$2,10,$3)`, [assignment, PDF, randomUUID()]), { code: '23514' });
    void offering;
  } finally { await db.close(); }
});

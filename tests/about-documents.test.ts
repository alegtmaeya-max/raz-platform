import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { asAnon, asUser, createDatabase, createUser, userId } from './helpers/database';

const PDF = 'application/pdf';
const rpc = async <T = any>(db: PGlite, call: string, args: unknown[] = []): Promise<T> => (await db.query<{ value: T }>(`select public.${call} as value`, args)).rows[0].value;

async function setup() {
  const db = await createDatabase();
  for (let n = 1; n <= 4; n++) await createUser(db, n, { mfa: n <= 2 });
  await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), 'About documents fixture']);
  await asUser(db, 1, { aal: 'aal2' });
  await rpc(db, 'admin_set_role($1,$2,true,$3)', [userId(2), 'training_admin', 'Fixture training admin']);
  await db.exec('reset role; grant select on storage.objects to anon; grant execute on function private.about_doc_readable(text,text) to anon');
  return db;
}
// Stands in for the storage service: the client insert is checked by the RLS policy, then metadata is recorded.
async function upload(db: PGlite, id: string, size: number, mime = PDF) {
  await db.query(`insert into storage.objects(bucket_id,name,owner,metadata) values('raz-about-docs',$1,auth.uid(),$2)`, [`${id}.pdf`, JSON.stringify({ size, mimetype: mime })]);
}
const readable = async (db: PGlite, id: string) => (await db.query<{ n: number }>(`select count(*)::int as n from storage.objects where bucket_id='raz-about-docs' and name=$1`, [`${id}.pdf`])).rows[0].n === 1;
const prepare = (db: PGlite, over: Partial<{ kind: string; title: string; name: string; mime: string; size: number; pages: number; download: boolean; featured: boolean }> = {}) =>
  rpc(db, 'about_doc_prepare($1,$2,$3,$4,$5,$6,$7,$8,$9)', [over.kind ?? 'profile', over.title ?? 'الملف التعريفي', 'وصف قصير', over.name ?? 'profile.pdf', over.mime ?? PDF, over.size ?? 2048, over.pages ?? 8, over.download ?? false, over.featured ?? false]);

test('a document is private until published, and visitors then read only published files', async () => {
  const db = await setup();
  try {
    await asUser(db, 2, { aal: 'aal2' });
    const p = await prepare(db, { name: '  ../profile?.pdf ', download: true });
    assert.equal(p.bucket, 'raz-about-docs'); assert.equal(p.path, `${p.id}.pdf`);
    await assert.rejects(rpc(db, 'about_doc_confirm($1)', [p.id]), { code: '22023' }, 'confirm before upload');
    await upload(db, p.id, 2048);
    assert.equal((await rpc(db, 'about_doc_confirm($1)', [p.id])).status, 'draft');
    assert.equal(await readable(db, p.id), true, 'the uploader may preview a draft');
    const admin = await rpc(db, 'about_docs_admin()');
    assert.equal(admin.length, 1); assert.equal(admin[0].file_name, '.._profile_.pdf'); assert.equal(admin[0].status, 'draft');
    await asAnon(db);
    assert.deepEqual(await rpc(db, 'about_docs_public()'), [], 'drafts are not listed');
    assert.equal(await rpc(db, 'about_doc_public_one($1)', [p.id]), null);
    assert.equal(await readable(db, p.id), false, 'anon cannot read a draft file');
    await asUser(db, 2, { aal: 'aal2' });
    await assert.rejects(rpc(db, 'about_doc_set_status($1,$2,$3)', [p.id, 'published', 99]), { code: '40001' }, 'stale revision');
    const published = await rpc(db, 'about_doc_set_status($1,$2,$3)', [p.id, 'published', admin[0].revision]);
    assert.equal(published.status, 'published'); assert.ok(published.published_at);
    await asAnon(db);
    const list = await rpc(db, 'about_docs_public()');
    assert.equal(list.length, 1); assert.equal(list[0].allow_download, true); assert.equal(list[0].title, 'الملف التعريفي');
    assert.equal(await readable(db, p.id), true, 'anon can read a published file');
    await asUser(db, 2, { aal: 'aal2' });
    const archived = await rpc(db, 'about_doc_set_status($1,$2,$3)', [p.id, 'archived', published.revision]);
    assert.equal(archived.status, 'archived');
    await asAnon(db);
    assert.deepEqual(await rpc(db, 'about_docs_public()'), []);
    assert.equal(await readable(db, p.id), false, 'archiving removes public access but keeps the file');
    await asUser(db, 2, { aal: 'aal2' });
    assert.equal(await readable(db, p.id), true, 'staff can still read it');
    const restored = await rpc(db, 'about_doc_set_status($1,$2,$3)', [p.id, 'draft', archived.revision]);
    assert.equal(restored.status, 'draft');
    await assert.rejects(db.query('delete from private.about_documents'), { code: '42501' });
  } finally { await db.close(); }
});

test('only staff with the legal permission manage documents, and the rules reject bad files', async () => {
  const db = await setup();
  try {
    await asUser(db, 4);
    await assert.rejects(prepare(db), { code: '42501' }, 'a learner cannot add documents');
    await assert.rejects(rpc(db, 'about_docs_admin()'), { code: '42501' });
    await asAnon(db);
    await assert.rejects(prepare(db), { code: '42501' }, 'anon cannot add documents');
    await asUser(db, 2, { aal: 'aal2' });
    const bad: Array<Partial<{ name: string; mime: string; size: number; pages: number; title: string; kind: string }>> = [
      { name: 'page.html', mime: 'text/html' }, { name: 'fake.pdf', mime: 'text/html' }, { name: 'a.png', mime: 'image/png' }, { name: 'x.pdf.exe' },
      { size: 10485761 }, { size: 0 }, { pages: 0 }, { pages: 501 }, { title: 'ab' }, { kind: 'other' }];
    for (const over of bad) await assert.rejects(prepare(db, over), { code: '22023' }, JSON.stringify(over));
    const p = await prepare(db);
    await asUser(db, 4);
    await assert.rejects(upload(db, p.id, 2048), { code: '42501' }, 'another account cannot upload to a prepared object');
    await asUser(db, 2, { aal: 'aal2' });
    await assert.rejects(upload(db, randomUUID(), 100), { code: '42501' }, 'unprepared name');
    await upload(db, p.id, 999);
    await assert.rejects(rpc(db, 'about_doc_confirm($1)', [p.id]), { code: '22023' }, 'declared and stored size must agree');
    await assert.rejects(rpc(db, 'about_doc_set_status($1,$2,$3)', [p.id, 'published', 1]), { code: '23514' }, 'a file that never arrived cannot be published');
  } finally { await db.close(); }
});

test('one featured document, edits keep the file fixed, and every change is audited', async () => {
  const db = await setup();
  try {
    await asUser(db, 2, { aal: 'aal2' });
    const a = await prepare(db, { title: 'الملف الأول', featured: true });
    const b = await prepare(db, { title: 'الدليل الثاني', kind: 'guide', name: 'guide.pdf' });
    await upload(db, a.id, 2048); await rpc(db, 'about_doc_confirm($1)', [a.id]);
    await upload(db, b.id, 2048); await rpc(db, 'about_doc_confirm($1)', [b.id]);
    let docs = await rpc(db, 'about_docs_admin()');
    assert.equal(docs.filter((d: { featured: boolean }) => d.featured).length, 1);
    const second = docs.find((d: { id: string }) => d.id === b.id);
    const updated = await rpc(db, 'about_doc_update($1,$2,$3,$4,$5,$6,$7)', [b.id, 'guide', 'دليل المتدرب', '', true, true, second.revision]);
    assert.equal(updated.featured, true); assert.equal(updated.revision, second.revision + 1); assert.equal(updated.allow_download, true);
    docs = await rpc(db, 'about_docs_admin()');
    assert.deepEqual(docs.filter((d: { featured: boolean }) => d.featured).map((d: { id: string }) => d.id), [b.id], 'featuring one clears the other');
    await assert.rejects(rpc(db, 'about_doc_update($1,$2,$3,$4,$5,$6,$7)', [b.id, 'guide', 'دليل المتدرب', '', true, true, second.revision]), { code: '40001' });
    await db.exec('reset role');
    await assert.rejects(db.query(`update private.about_documents set file_name='other.pdf' where id=$1`, [b.id]), { code: '42501' }, 'the file identity is fixed');
    const actions = (await db.query<{ action: string }>(`select action from private.audit_events where action like 'about.%' order by created_at,id`)).rows.map(r => r.action);
    assert.deepEqual(actions, ['about.document_added', 'about.document_added', 'about.document_updated']);
  } finally { await db.close(); }
});

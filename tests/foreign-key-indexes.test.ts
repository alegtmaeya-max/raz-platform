import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from './helpers/database';

// Every foreign key in public/private needs an index whose leading columns are the key columns.
// A partial index only counts when its predicate is "<column> is not null" (a foreign-key check
// always compares against a non-null value). Add a new foreign key without an index and this fails.
// Open decision (owner): audit_events.actor_id is covered only by a partial index for 'audit.read'
// rows; a full index there adds cost to every audit write, so it is listed here instead of silently added.
const KNOWN_UNINDEXED = new Set(['private.audit_events(actor_id)']);

const COVERAGE = `
  select n.nspname||'.'||c.relname||'('||(select string_agg(a.attname,',' order by k.ord)
           from unnest(con.conkey) with ordinality k(attnum,ord) join pg_attribute a on a.attrelid=con.conrelid and a.attnum=k.attnum)||')' as fk,
         exists(
           select 1 from pg_index i
           where i.indrelid=con.conrelid and i.indisvalid
             and (i.indkey::int2[])[0:cardinality(con.conkey)-1]=con.conkey
             and (i.indpred is null
               or pg_get_expr(i.indpred,i.indrelid) in (select '('||a.attname||' IS NOT NULL)' from pg_attribute a where a.attrelid=con.conrelid and a.attnum=any(con.conkey)))
         ) as covered
  from pg_constraint con join pg_class c on c.oid=con.conrelid join pg_namespace n on n.oid=c.relnamespace
  where con.contype='f' and n.nspname in ('public','private')
  order by 1`;

test('every foreign key in public and private has a covering index', async () => {
  const db = await createDatabase();
  try {
    const rows = (await db.query<{ fk: string; covered: boolean }>(COVERAGE)).rows;
    assert.ok(rows.length > 60, 'the catalog query must see the real foreign keys');
    const missing = rows.filter(r => !r.covered).map(r => r.fk).filter(fk => !KNOWN_UNINDEXED.has(fk));
    assert.deepEqual(missing, [], 'foreign keys without a covering index');
    for (const fk of KNOWN_UNINDEXED) assert.ok(rows.some(r => r.fk === fk && !r.covered), `${fk} is no longer an open exception; remove it from KNOWN_UNINDEXED`);
  } finally { await db.close(); }
});

test('the index migration only creates indexes and keeps nullable-column indexes partial', async () => {
  const { readFile } = await import('node:fs/promises');
  const sql = await readFile(new URL('../supabase/migrations/20261128130000_foreign_key_indexes.sql', import.meta.url), 'utf8');
  const statements = sql.split('\n').filter(l => l.trim() && !l.startsWith('--') && !['begin;', 'commit;'].includes(l.trim()));
  assert.equal(statements.length, 23);
  for (const s of statements) assert.match(s, /^create index [a-z_]+_idx on private\.[a-z_]+\([a-z_]+\)( where [a-z_]+ is not null)?;$/, s);
  const db = await createDatabase();
  try {
    const nullable = (await db.query<{ t: string; c: string }>(
      `select c.relname t,a.attname c from pg_index i join pg_class c on c.oid=i.indrelid join pg_attribute a on a.attrelid=c.oid and a.attnum=i.indkey[0]
       where c.relnamespace='private'::regnamespace and i.indpred is null and not a.attnotnull
         and exists(select 1 from pg_constraint k where k.contype='f' and k.conrelid=c.oid and k.conkey=array[a.attnum])
         and i.indexrelid::regclass::text like '%\\_idx' and i.indnatts=1`)).rows;
    // A full index on a nullable foreign-key column is allowed by the guard above but wasteful; keep new ones partial.
    const fromMigration = nullable.filter(r => sql.includes(`on private.${r.t}(${r.c})`) && !sql.includes(`on private.${r.t}(${r.c}) where`));
    assert.deepEqual(fromMigration, []);
  } finally { await db.close(); }
});

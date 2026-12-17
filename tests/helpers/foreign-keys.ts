import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';

export type ForeignKey = { parent: string; child: string; columns: string[]; parentColumns: string[]; action: 'cascade' | 'restrict' | 'no action' | 'set null' | 'set default' };
const ACTIONS: Record<string, ForeignKey['action']> = { a: 'no action', r: 'restrict', c: 'cascade', n: 'set null', d: 'set default' };

/** Every foreign key that points at `parent`, read from pg_constraint (never from the migration text). */
export async function foreignKeysTo(db: PGlite, parent: string): Promise<ForeignKey[]> {
  await db.exec('reset role');
  const rows = (await db.query<{ child: string; columns: string[]; parent_columns: string[]; action: string }>(`
    select c.conrelid::regclass::text as child,
      array(select a.attname::text from unnest(c.conkey) with ordinality k(n,o) join pg_attribute a on a.attrelid=c.conrelid and a.attnum=k.n order by k.o) as columns,
      array(select a.attname::text from unnest(c.confkey) with ordinality k(n,o) join pg_attribute a on a.attrelid=c.confrelid and a.attnum=k.n order by k.o) as parent_columns,
      c.confdeltype::text as action
    from pg_constraint c where c.contype='f' and c.confrelid=$1::regclass order by 1,2`, [parent])).rows;
  return rows.map((r) => ({ parent, child: r.child, columns: r.columns, parentColumns: r.parent_columns, action: ACTIONS[r.action] }));
}

/**
 * Proof that a delete left no orphan behind: for EVERY foreign key in public and private, no child row names a parent that is
 * gone. (The constraints already forbid it; this also catches a constraint added NOT VALID, or a trigger-disabled delete.)
 * References that are deliberately not foreign keys are listed in LOGICAL and checked by hand.
 */
export async function assertNoOrphans(db: PGlite) {
  await db.exec('reset role');
  const keys = (await db.query<{ child: string; parent: string; columns: string[]; parent_columns: string[] }>(`
    select c.conrelid::regclass::text as child, c.confrelid::regclass::text as parent,
      array(select a.attname::text from unnest(c.conkey) with ordinality k(n,o) join pg_attribute a on a.attrelid=c.conrelid and a.attnum=k.n order by k.o) as columns,
      array(select a.attname::text from unnest(c.confkey) with ordinality k(n,o) join pg_attribute a on a.attrelid=c.confrelid and a.attnum=k.n order by k.o) as parent_columns
    from pg_constraint c where c.contype='f' and split_part(c.conrelid::regclass::text,'.',1) in ('public','private')`)).rows;
  assert(keys.length > 60, `the scan must see the whole schema (found ${keys.length} foreign keys)`);
  const orphans: string[] = [];
  for (const k of keys) {
    const present = k.columns.map((c) => `c."${c}" is not null`).join(' and ');
    const same = k.columns.map((c, i) => `p."${k.parent_columns[i]}"=c."${c}"`).join(' and ');
    const n = (await db.query<{ n: number }>(`select count(*)::int n from ${k.child} c where ${present} and not exists(select 1 from ${k.parent} p where ${same})`)).rows[0].n;
    if (n > 0) orphans.push(`${k.child}(${k.columns.join(',')}) -> ${k.parent}: ${n}`);
  }
  // Logical references without a constraint: a stored file names its submission, which must still exist.
  const stray = (await db.query<{ n: number }>(`select count(*)::int n from private.learning_files f where f.submission_id is not null
    and not exists(select 1 from private.learning_submissions s where s.id=f.submission_id)`)).rows[0].n;
  if (stray) orphans.push(`private.learning_files(submission_id) -> private.learning_submissions: ${stray}`);
  assert.deepEqual(orphans, [], 'no row may name a parent that was deleted');
}

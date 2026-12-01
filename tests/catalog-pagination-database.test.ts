import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { PGlite } from '@electric-sql/pglite';
import { asAnon, asUser, createDatabase, createUser, userId } from './helpers/database';
import { catalogPageHref, coursePageHref, loadCatalogPage, loadPublicCourse, readCatalogPageQuery, readCoursePageQuery,
  type RpcReader } from '../src/lib/catalog-pages';

type Cursor = { at: string; id: string };
type Row = { id: string; slug?: string; [key: string]: unknown };
type Page = { courses: Row[]; categories: Row[]; selected_category: Row | null; has_more: boolean; next_cursor: Cursor | null;
  categories_has_more: boolean; categories_next_cursor: string | null };
type Detail = { course: Row | null; offerings: Row[]; selected_offering: Row | null; selection_unavailable: boolean;
  sessions: Row[]; trainers: Row[]; offerings_has_more: boolean; offerings_next_cursor: Cursor | null;
  sessions_has_more: boolean; sessions_next_cursor: Cursor | null; trainers_has_more: boolean; trainers_next_cursor: string | null };
const id = (n: number) => `70000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const emptyDetail: Detail = { course: null, offerings: [], selected_offering: null, selection_unavailable: false,
  sessions: [], trainers: [], offerings_has_more: false, offerings_next_cursor: null,
  sessions_has_more: false, sessions_next_cursor: null, trainers_has_more: false, trainers_next_cursor: null };
const value = async <T>(db: PGlite, sql: string, params: unknown[] = []) =>
  (await db.query<{ value: T }>(`select public.${sql} as value`, params)).rows[0].value;
const page = (db: PGlite, q = '', category = '', cursor: Cursor | null = null, categoryCursor = '', size = 12) =>
  value<Page>(db, 'training_catalog_page($1,$2,$3,$4,$5,$6)', [q, category, cursor?.at ?? null, cursor?.id ?? null, categoryCursor, size]);
const detail = (db: PGlite, slug = 'course-000', offeringCursor: Cursor | null = null, selected: string | null = null,
  sessionCursor: Cursor | null = null, trainerCursor: string | null = null) =>
  value<Detail>(db, 'training_public_course($1,$2,$3,$4,$5,$6,$7)', [slug, offeringCursor?.at ?? null, offeringCursor?.id ?? null,
    selected, sessionCursor?.at ?? null, sessionCursor?.id ?? null, trainerCursor]);

async function fixture() {
  const db = await createDatabase({ beforeMigration: async (database, filename) => {
    // Reproduce provider/default ACL drift. The new migration must clear both
    // inherited PUBLIC and explicit role defaults before granting its exact API.
    if (filename.endsWith('_bounded_public_catalog.sql')) await database.exec(`
      alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
      alter default privileges in schema private grant execute on functions to anon,authenticated,service_role;
    `);
  } });
  await createUser(db, 1);
  // Structural public-read fixture, inserted as owner. Training authoring and
  // schedule rules have separate tests; no live records or provider calls exist.
  for (let n = 0; n < 65; n++) {
    const slug = String(n).padStart(3, '0');
    await db.query(`insert into private.training_categories(id,name,slug,description) values($1,$2,$3,'private category description')`,
      [id(1000 + n), `Category ${slug}`, `category-${slug}`]);
    await db.query(`insert into public.courses(id,slug,title,summary,outcomes,audience,prerequisites,status,category_id,created_at)
      values($1,$2,$3,$4,$5,'Professionals','No prerequisites','published',$6,'2026-01-01T12:00:00.123456Z')`,
    [id(2000 + n), `course-${slug}`, n >= 63 ? 'إِدَارَةُ المشاريع' : `Published course ${slug}`,
      n >= 63 ? 'تخطيط العمل وتنفيذ المبادرات' : 'Public course summary for a bounded fixture',
      n === 64 ? ['ＡＢＣ', 'مهارات العمل', 'Literal 100%_safe'] : ['Demonstrate a skill'], id(1000 + n)]);
  }
  await db.query(`insert into private.training_categories(id,name,slug,active) values($1,'Inactive category','inactive',false),($2,'Draft only','draft-only',true)`, [id(1090), id(1091)]);
  await db.query(`insert into public.courses(id,slug,title,summary,status,category_id) values
    ($1,'draft-course','Draft course','Not visible in public readers','draft',$2),
    ($3,'archived-course','Archived course','Not visible in public readers','archived',$2)`, [id(2090), id(1091), id(2091)]);
  for (let n = 0; n < 13; n++) await db.query(`insert into public.offerings(id,course_id,starts_at,ends_at,delivery_mode,
    price_halalas,capacity,status,location,completion_requirements) values($1,$2,'2099-01-01T09:00:00.123456Z',
    '2099-01-02T09:00:00Z','online',12500,30,'published','Public location','Public completion terms')`, [id(4000 + n), id(2000)]);
  await db.query(`insert into public.offerings(id,course_id,starts_at,ends_at,delivery_mode,price_halalas,capacity,status) values
    ($1,$2,'2099-01-01T09:00:00Z','2099-01-02T09:00:00Z','online',0,10,'published'),
    ($3,$4,'2099-01-01T09:00:00Z','2099-01-02T09:00:00Z','online',0,10,'draft'),
    ($5,$4,'2001-01-01T09:00:00Z','2001-01-02T09:00:00Z','online',0,10,'published')`,
  [id(4020), id(2001), id(4021), id(2000), id(4022)]);
  for (let n = 0; n < 55; n++) await db.query(`insert into private.training_sessions(id,offering_id,title,starts_at,ends_at,active)
    values($1,$2,$3,'2099-01-01T09:00:00.123456Z','2099-01-01T10:00:00Z',$4)`, [id(5000 + n), id(4000), `Session ${n}`, n !== 54]);
  for (let n = 0; n < 26; n++) {
    if (n > 0) await createUser(db, 100 + n);
    await db.query(`insert into private.training_trainers(id,display_name,bio,specialty,user_id,active) values($1,$2,'Public biography','Public specialty',$3,$4)`,
      [id(3000 + n), `Trainer ${n}`, userId(n === 0 ? 1 : 100 + n), n !== 24]);
    await db.query('insert into private.training_assignments(offering_id,trainer_id,active) values($1,$2,$3)', [id(4000), id(3000 + n), n !== 25]);
  }
  await asAnon(db);
  return db;
}

test('bounded public catalog: SQL pagination, authority, compatibility and retirement', async (t) => {
  const db = await fixture();
  try {
    await t.test('course and category cursors traverse all rows once with equal timestamps, without total-count aggregation', async () => {
      const found: string[] = [];
      let cursor: Cursor | null = null;
      do {
        const result = await page(db, '', '', cursor);
        assert.ok(result.courses.length <= 12);
        assert.ok(result.categories.length <= 50);
        assert.equal('offerings' in result, false);
        found.push(...result.courses.map((row) => row.id));
        cursor = result.next_cursor;
        assert.equal(result.has_more, cursor !== null);
        if (cursor) assert.equal(cursor.id, result.courses.at(-1)?.id);
      } while (cursor);
      assert.deepEqual(found, Array.from({ length: 65 }, (_, n) => id(2064 - n)));
      assert.equal(new Set(found).size, 65);
      const first = await page(db);
      assert.equal(first.categories.length, 50);
      assert.equal(first.categories_next_cursor, 'category-049');
      const second = await page(db, '', 'category-001', null, first.categories_next_cursor!);
      assert.equal(second.categories.length, 15);
      assert.equal(second.categories_has_more, false);
      assert.equal(second.categories_next_cursor, null);
      assert.equal(second.selected_category?.slug, 'category-001', 'selected category is preserved outside the options page');
      assert.equal(second.courses.length, 1);
      assert.equal((await page(db, '', '', null, '', 24)).courses.length, 24);
    });

    await t.test('Arabic all-term literal search is server-side, normalized and independent of category pagination', async () => {
      assert.equal((await page(db, '  ادارة   مشاريع  ')).courses.length, 2);
      assert.deepEqual((await page(db, 'إدارة مشاريع', 'category-064')).courses.map((row) => row.id), [id(2064)]);
      assert.deepEqual((await page(db, 'abc')).courses.map((row) => row.id), [id(2064)], 'NFKC handles compatibility characters');
      assert.deepEqual((await page(db, '%_')).courses.map((row) => row.id), [id(2064)], 'SQL wildcards are literal text');
      assert.equal((await page(db, "'); DROP TABLE courses; --")).courses.length, 0);
      const noMatch = await page(db, 'no-matching-words', 'category-001');
      assert.equal(noMatch.courses.length, 0);
      assert.equal(noMatch.categories.length, 50, 'choices are independent of search result');
      assert.equal(noMatch.selected_category?.slug, 'category-001');
      assert.equal((await page(db, '', 'draft-only')).selected_category, null);
      assert.equal((await page(db, '', 'inactive')).courses.length, 0);
    });

    await t.test('details bound each list and select one published offering without leaking internal fields', async () => {
      const first = await detail(db);
      assert.equal(first.course?.id, id(2000));
      assert.equal(first.offerings.length, 10);
      assert.equal(first.selected_offering?.id, id(4000));
      assert.equal(first.sessions.length, 50);
      assert.equal(first.trainers.length, 20);
      assert.equal(first.offerings_has_more, true);
      assert.equal(first.sessions_has_more, true);
      assert.equal(first.trainers_has_more, true);
      assert.equal('sessions' in first.offerings[0], false);
      assert.equal('trainers' in first.offerings[0], false);
      const tail = await detail(db, 'course-000', first.offerings_next_cursor, id(4000), first.sessions_next_cursor, first.trainers_next_cursor);
      assert.deepEqual([...first.offerings, ...tail.offerings].map((row) => row.id), Array.from({ length: 13 }, (_, n) => id(4000 + n)));
      assert.deepEqual([...first.sessions, ...tail.sessions].map((row) => row.id), Array.from({ length: 54 }, (_, n) => id(5000 + n)));
      assert.deepEqual([...first.trainers, ...tail.trainers].map((row) => row.id), Array.from({ length: 24 }, (_, n) => id(3000 + n)));
      assert.equal(tail.offerings_next_cursor, null);
      assert.equal(tail.sessions_next_cursor, null);
      assert.equal(tail.trainers_next_cursor, null);
      assert.equal((await detail(db, 'course-000', first.offerings_next_cursor)).selected_offering?.id, id(4010), 'default selection follows the current offering page');
      const serialized = JSON.stringify(first);
      assert.doesNotMatch(serialized, /user_id|category_id|terms_version|occupied_seats|offering_id|trainer_id|"version"|"active"|"created_at"|private category description/);
      assert.equal(serialized.includes(userId(1)), false);
      for (const invalidSelection of [id(4020), id(4021), id(4022), id(9999)]) {
        const result = await detail(db, 'course-000', null, invalidSelection);
        assert.equal(result.selected_offering, null);
        assert.equal(result.selection_unavailable, true);
        assert.deepEqual(result.sessions, []);
        assert.deepEqual(result.trainers, []);
      }
      for (const slug of ['missing', 'draft-course', 'archived-course']) assert.deepEqual(await detail(db, slug, null, id(4000)), emptyDetail);
      const noOfferings = await detail(db, 'course-064');
      assert.equal(noOfferings.course?.slug, 'course-064');
      assert.deepEqual(noOfferings.offerings, []);
      assert.equal(noOfferings.selection_unavailable, false);
    });

    await t.test('real SQL JSON passes the TypeScript readers and preserves pagination and selected offering through links', async () => {
      const calls: string[] = [];
      const reader: RpcReader = async (name, args) => {
        calls.push(name);
        try {
          if (name === 'training_catalog_page') return { data: await value(db, 'training_catalog_page($1,$2,$3,$4,$5,$6)',
            [args.search_text, args.category_slug, args.after_created_at, args.after_id, args.category_after_slug, args.page_size]), error: null };
          if (name === 'training_public_course') return { data: await value(db, 'training_public_course($1,$2,$3,$4,$5,$6,$7)',
            [args.course_slug, args.offering_after_starts_at, args.offering_after_id, args.selected_offering_id,
              args.session_after_starts_at, args.session_after_id, args.trainer_after_id]), error: null };
          throw new Error(`Unexpected RPC: ${name}`);
        } catch (error) { return { data: null, error }; }
      };
      const query = readCatalogPageQuery({});
      const first = await loadCatalogPage(reader, query);
      assert.equal(first.state, 'ready');
      assert.equal(first.courses.length, 12);
      assert.match(first.next_cursor!.at, /\.123456/, 'SQL microseconds survive the parser');
      const nextHref = catalogPageHref(query, { cursor: first.next_cursor, categoryCursor: first.categories_next_cursor! });
      const nextQuery = readCatalogPageQuery(Object.fromEntries(new URL(nextHref, 'https://example.test').searchParams));
      const second = await loadCatalogPage(reader, nextQuery);
      assert.equal(second.state, 'ready');
      assert.equal(second.courses.length, 12);
      assert.equal(new Set([...first.courses, ...second.courses].map((row) => row.id)).size, 24);
      assert.deepEqual(second.courses.map((row) => row.id), Array.from({ length: 12 }, (_, n) => id(2052 - n)));
      assert.equal(second.categories.length, 15);
      const filtered = await loadCatalogPage(reader, readCatalogPageQuery({ q: 'ادارة مشاريع', category: 'category-064' }));
      assert.equal(filtered.state, 'ready');
      assert.deepEqual(filtered.courses.map((row) => row.id), [id(2064)]);
      assert.equal(filtered.selected_category?.slug, 'category-064');
      assert.equal(filtered.categories.some((row) => row.slug === 'category-064'), false);

      const programQuery = readCoursePageQuery({});
      const program = await loadPublicCourse(reader, 'course-000', programQuery);
      assert.equal(program.state, 'ready');
      assert.equal(program.selected_offering?.id, id(4000));
      assert.equal(program.sessions.length, 50);
      assert.equal(program.trainers.length, 20);
      const programHref = coursePageHref('course-000', programQuery, {
        offeringCursor: program.offerings_next_cursor, offeringId: program.selected_offering!.id,
        sessionCursor: program.sessions_next_cursor, trainerCursor: program.trainers_next_cursor,
      });
      const continuedQuery = readCoursePageQuery(Object.fromEntries(new URL(programHref, 'https://example.test').searchParams));
      const continued = await loadPublicCourse(reader, 'course-000', continuedQuery);
      assert.equal(continued.state, 'ready');
      assert.equal(continued.selected_offering?.id, id(4000), 'paging offerings does not silently change an explicit selection');
      assert.deepEqual(continued.offerings.map((row) => row.id), [id(4010), id(4011), id(4012)]);
      assert.deepEqual(continued.sessions.map((row) => row.id), [id(5050), id(5051), id(5052), id(5053)]);
      assert.deepEqual(continued.trainers.map((row) => row.id), [id(3020), id(3021), id(3022), id(3023)]);
      assert.equal(continued.sessions_next_cursor, null);
      assert.equal(continued.trainers_next_cursor, null);
      const unavailable = await loadPublicCourse(reader, 'course-000', readCoursePageQuery({ offering: id(4020) }));
      assert.equal(unavailable.state, 'ready');
      assert.equal(unavailable.selection_unavailable, true);
      assert.equal(unavailable.selected_offering, null);
      assert.deepEqual(unavailable.sessions, []);
      const missing = await loadPublicCourse(reader, 'draft-course');
      assert.deepEqual(missing, { ...emptyDetail, state: 'not_found' });
      assert.deepEqual([...new Set(calls)].sort(), ['training_catalog_page', 'training_public_course']);
    });

    await t.test('direct requests reject null/oversized/half/nonfinite parameters instead of bypassing bounds', async () => {
      const badPages: unknown[][] = [
        [null, '', null, null, '', 12], ['x'.repeat(161), '', null, null, '', 12], ['', null, null, null, '', 12],
        ['', 'x'.repeat(121), null, null, '', 12], ['', '%', null, null, '', 12], ['', '', null, null, null, 12],
        ['', '', null, null, 'x'.repeat(121), 12], ['', '', null, null, '', null], ['', '', null, null, '', 0],
        ['', '', null, null, '', 25], ['', '', null, id(2000), '', 12], ['', '', '2026-01-01', null, '', 12],
        ['', '', 'infinity', id(2000), '', 12],
      ];
      for (const params of badPages) await assert.rejects(value(db, 'training_catalog_page($1,$2,$3,$4,$5,$6)', params), { code: '22023' });
      const badDetails: unknown[][] = [
        [null, null, null, null, null, null, null], ['', null, null, null, null, null, null], ['x'.repeat(121), null, null, null, null, null, null],
        ['../course', null, null, null, null, null, null], ['course-000', null, id(4000), null, null, null, null],
        ['course-000', 'infinity', id(4000), null, null, null, null], ['course-000', null, null, null, '2026-01-01', null, null],
        ['course-000', null, null, null, '-infinity', id(5000), null],
      ];
      for (const params of badDetails) await assert.rejects(value(db, 'training_public_course($1,$2,$3,$4,$5,$6,$7)', params), { code: '22023' });
    });

    await t.test('fresh reads remove unpublished courses, expired offerings and inactive program data immediately', async () => {
      await db.exec('reset role;');
      await db.query("update public.courses set status='draft' where id=$1", [id(2000)]);
      await asAnon(db);
      assert.deepEqual(await detail(db), emptyDetail);
      assert.equal((await page(db, '', 'category-000')).courses.length, 0);
      assert.equal((await page(db, '', 'category-000')).selected_category, null);
      await db.exec('reset role;');
      await db.query("update public.courses set status='published' where id=$1", [id(2000)]);
      await db.query("update public.offerings set status='closed' where id=$1", [id(4000)]);
      await asAnon(db);
      assert.equal((await detail(db, 'course-000', null, id(4000))).selection_unavailable, true);
      await db.exec('reset role;');
      await db.query("update public.offerings set status='published' where id=$1", [id(4000)]);
      await db.query('update private.training_sessions set active=false where offering_id=$1', [id(4000)]);
      await db.query('update private.training_assignments set active=false where offering_id=$1', [id(4000)]);
      await asAnon(db);
      const result = await detail(db);
      assert.deepEqual(result.sessions, []);
      assert.deepEqual(result.trainers, []);
    });

    await t.test('ACLs survive broad defaults and legacy retirement is deliberately separate and denies both old functions', async () => {
      await asUser(db, 1);
      assert.equal((await page(db)).courses.length, 12);
      assert.equal((await detail(db)).course?.id, id(2000));
      await assert.rejects(db.query("select private.training_catalog_search_text('text')"), { code: '42501' });
      await assert.rejects(db.query('select * from private.training_trainers'), { code: '42501' });
      await asAnon(db);
      assert.ok((await value<{ courses: Row[] }>(db, 'training_catalog()')).courses.length > 24, 'additive rollout preserves old consumers until retirement');
      await db.exec('reset role;');
      const acl = await db.query<{ schema: string; name: string; definer: boolean; service: boolean; anonymous: boolean; config: string[] }>(`
        select n.nspname as schema,p.proname as name,p.prosecdef as definer,p.proconfig as config,
          has_function_privilege('service_role',p.oid,'execute') as service,has_function_privilege('anon',p.oid,'execute') as anonymous
        from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where p.proname in ('training_catalog_page','training_public_course','training_catalog_search_text') order by n.nspname,p.proname
      `);
      assert.equal(acl.rows.length, 5);
      for (const row of acl.rows) {
        assert.equal(row.service, false);
        assert.deepEqual(row.config, ['search_path=""']);
        assert.equal(row.definer, row.schema === 'private' && row.name !== 'training_catalog_search_text');
        assert.equal(row.anonymous, row.name !== 'training_catalog_search_text');
      }
      const retired = await readFile(new URL('../docs/catalog-retirement.sql', import.meta.url), 'utf8');
      await db.exec(retired);
      for (const setRole of [() => asAnon(db), () => asUser(db, 1)]) {
        await setRole();
        await assert.rejects(db.query('select public.training_catalog()'), { code: '42501' });
        await assert.rejects(db.query('select private.training_catalog()'), { code: '42501' });
        assert.equal((await page(db)).courses.length, 12);
        assert.equal((await detail(db)).course?.id, id(2000));
      }
    });
  } finally { await db.close(); }
});

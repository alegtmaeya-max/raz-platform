import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

export const userId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const sessionId = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const factorId = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export async function createDatabase(options: { beforeMigration?: (db: PGlite, filename: string) => Promise<void> } = {}) {
  const db = new PGlite();
  // Isolated structural fixture only. Production JWT verification, Auth lifecycle,
  // rate limits, provider delivery and concurrent connections are not emulated.
  // Referenced columns/types checked against project Auth schema read-only 2026-09-07.
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    -- Structural stand-in for Supabase Storage: tables only; the real service enforces limits and signing.
    create schema storage;
    create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner uuid, metadata jsonb, created_at timestamptz default now());
    alter table storage.objects enable row level security;
    grant usage on schema storage to anon, authenticated;
    grant select, insert on storage.objects to authenticated;
    create type auth.aal_level as enum ('aal1','aal2');
    create type auth.factor_type as enum ('totp','phone','webauthn');
    create type auth.factor_status as enum ('unverified','verified');
    create table auth.users (
      id uuid primary key, email varchar(255), email_confirmed_at timestamptz,
      deleted_at timestamptz, banned_until timestamptz, is_anonymous boolean default false,
      raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}',
      encrypted_password text default 'hash-initial', last_sign_in_at timestamptz, phone varchar(15)
    );
    create table auth.mfa_factors (
      id uuid primary key, user_id uuid not null references auth.users(id),
      factor_type auth.factor_type not null, status auth.factor_status not null,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now()
    );
    create table auth.sessions (
      id uuid primary key, user_id uuid not null references auth.users(id),
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
      factor_id uuid references auth.mfa_factors(id) on delete set null,
      aal auth.aal_level, not_after timestamptz, refreshed_at timestamp
    );
    create function auth.jwt() returns jsonb language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
    $$;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(auth.jwt()->>'sub', '')::uuid;
    $$;
    grant usage on schema auth to anon, authenticated;
    grant execute on function auth.uid(), auth.jwt() to anon, authenticated;
  `);
  const migrations = new URL('../../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) {
    await options.beforeMigration?.(db, file);
    await db.exec(await readFile(new URL(file, migrations), 'utf8'));
  }
  return db;
}

export async function createUser(db: PGlite, n: number, options: { verified?: boolean; mfa?: boolean } = {}) {
  await db.query(`insert into auth.users(id,email,email_confirmed_at) values ($1,$2,$3)`, [
    userId(n), `fixture${n}@example.test`, options.verified === false ? null : new Date().toISOString(),
  ]);
  if (options.mfa) {
    await db.query(`insert into auth.mfa_factors(id,user_id,factor_type,status) values($1,$2,'totp','verified')`, [factorId(n), userId(n)]);
  }
  await db.query(`insert into auth.sessions(id,user_id,aal,factor_id) values($1,$2,$3,$4)`, [
    sessionId(n), userId(n), options.mfa ? 'aal2' : 'aal1', options.mfa ? factorId(n) : null,
  ]);
}

export async function asUser(db: PGlite, n: number, options: {
  aal?: string; session?: string | null; amr?: unknown; metadata?: Record<string, unknown>;
} = {}) {
  await db.exec('reset role;');
  const claims = {
    sub: userId(n), role: 'authenticated', aal: options.aal ?? 'aal1',
    session_id: options.session === undefined ? sessionId(n) : options.session,
    amr: options.amr ?? [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) }],
    user_metadata: options.metadata ?? {},
  };
  await db.query(`select set_config('request.jwt.claims',$1,false)`, [JSON.stringify(claims)]);
  await db.exec('set role authenticated;');
}

export async function asAnon(db: PGlite) {
  await db.exec('reset role;');
  await db.query(`select set_config('request.jwt.claims','{}',false)`);
  await db.exec('set role anon;');
}

export type AccessContext = {
  user_id: string; status: 'active' | 'disabled' | 'archived'; session_valid: boolean;
  roles: string[]; aal: string; staff_verified: boolean; mfa_recent: boolean;
};

export async function context(db: PGlite) {
  return (await db.query<{ value: AccessContext }>('select public.access_context() as value')).rows[0].value;
}

export type TrainerFixture = { id: string; version: number; user_id: string; display_name: string; bio: string; specialty: string; active: boolean };

/**
 * A trainer is an account with the "trainer" role plus an automatically created profile.
 * Creates the account when it does not exist yet, grants the role (privileged, no admin session needed),
 * optionally sets the profile text, then restores the caller's database role and claims.
 */
export async function makeTrainer(db: PGlite, n: number, fields: { display_name?: string; bio?: string; specialty?: string; active?: boolean } = {}): Promise<TrainerFixture> {
  const user = (await db.query<{ u: string }>('select current_user u')).rows[0].u;
  const claims = (await db.query<{ c: string | null }>("select current_setting('request.jwt.claims',true) c")).rows[0].c;
  await db.exec('reset role');
  try {
    if (!(await db.query('select 1 from auth.users where id=$1', [userId(n)])).rows.length) await createUser(db, n, { mfa: true });
    await db.query(`insert into private.staff_role_grants(user_id,role_name,granted_by,grant_reason) values($1,'trainer',null,'Isolated trainer fixture')
      on conflict(user_id,role_name) do update set revoked_at=null,revoked_by=null,revoke_reason=null`, [userId(n)]);
    if (fields.display_name !== undefined || fields.bio !== undefined || fields.specialty !== undefined || fields.active !== undefined) {
      await db.query(`update private.training_trainers set display_name=coalesce($2,display_name),bio=coalesce($3,bio),specialty=coalesce($4,specialty),active=coalesce($5,active),version=version+1 where user_id=$1`,
        [userId(n), fields.display_name ?? null, fields.bio ?? null, fields.specialty ?? null, fields.active ?? null]);
    }
    return (await db.query<TrainerFixture>('select id,version,user_id,display_name,bio,specialty,active from private.training_trainers where user_id=$1', [userId(n)])).rows[0];
  } finally {
    if (claims) await db.query("select set_config('request.jwt.claims',$1,false)", [claims]);
    if (user !== 'postgres') await db.exec(`set role ${user}`);
  }
}

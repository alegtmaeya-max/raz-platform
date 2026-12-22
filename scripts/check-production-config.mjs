#!/usr/bin/env node
// Package 13: verify a deployed RAZ site is configured for production. Read-only: it sends GET requests only.
//
//   node scripts/check-production-config.mjs https://example.sa
//   SUPABASE_ACCESS_TOKEN=... node scripts/check-production-config.mjs https://example.sa
//
// Without SUPABASE_ACCESS_TOKEN (a personal access token from supabase.com/dashboard/account/tokens) the Auth
// settings that are not public (leaked-password protection, CAPTCHA, SMTP, redirect URLs, migrations, functions,
// secrets) cannot be read, and the run FAILS unless --public-only is given (then they are listed as not verified).
// Options: --public-only  --allow-noindex (before launch approval)  --dev-ref=<ref> (default yyksxbfzjhmkdejnpgeq)
// Exit code 0 only when every check passed.
import { readdirSync } from 'node:fs';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback) => args.find((arg) => arg.startsWith(`--${name}=`))?.split('=').slice(1).join('=') ?? fallback;
const target = args.find((arg) => !arg.startsWith('--'));
const DEV_REF = option('dev-ref', 'yyksxbfzjhmkdejnpgeq');
const REQUIRED_FUNCTIONS = ['admin-users', 'send-notifications'];
const REQUIRED_SECRETS = ['RESEND_API_KEY', 'MAIL_FROM', 'SITE_URL', 'NOTIFICATIONS_SECRET'];

const results = [];
const pass = (name, detail = '') => results.push({ ok: true, name, detail });
const fail = (name, detail = '') => results.push({ ok: false, name, detail });
const skip = (name, detail = '') => results.push({ ok: null, name, detail });
const check = (condition, name, detail) => (condition ? pass(name, detail) : fail(name, detail));

// A request that cannot be made counts as a failed check (status 0), never as a crash.
async function get(url, init = {}) {
  try {
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15000), ...init });
    return { response, text: await response.text() };
  } catch (error) {
    return { response: new Response(null, { status: 599, statusText: String(error?.cause?.code ?? error) }), text: '' };
  }
}

if (!target) {
  console.error('Usage: node scripts/check-production-config.mjs https://<production-domain> [--public-only] [--allow-noindex]');
  process.exit(2);
}
let origin;
try {
  const url = new URL(target);
  origin = url.origin;
  check(url.protocol === 'https:', 'الرابط https', origin);
} catch {
  console.error(`Not a URL: ${target}`);
  process.exit(2);
}

// 1) The site and its headers.
const home = await get(`${origin}/`);
check(home.response.status === 200, 'الصفحة الرئيسية تعمل (200)', String(home.response.status));
const h = (name) => home.response.headers.get(name) ?? '';
check(/default-src 'self'/.test(h('content-security-policy')) && /frame-ancestors 'none'/.test(h('content-security-policy')), 'ترويسة CSP مفعّلة', h('content-security-policy').slice(0, 80));
check(/max-age=(\d+)/.test(h('strict-transport-security')) && Number(h('strict-transport-security').match(/max-age=(\d+)/)[1]) >= 31536000, 'ترويسة HSTS سنة على الأقل', h('strict-transport-security'));
check(h('x-frame-options') === 'DENY', 'X-Frame-Options = DENY', h('x-frame-options'));
check(h('referrer-policy') === 'strict-origin-when-cross-origin', 'Referrer-Policy', h('referrer-policy'));
check(h('x-content-type-options') === 'nosniff', 'X-Content-Type-Options = nosniff', h('x-content-type-options'));
check(!h('x-powered-by'), 'لا ترويسة X-Powered-By', h('x-powered-by'));
try {
  const plain = await fetch(origin.replace(/^https:/, 'http:') + '/', { redirect: 'manual', signal: AbortSignal.timeout(15000) });
  check([301, 307, 308].includes(plain.status) && (plain.headers.get('location') ?? '').startsWith('https://'), 'http يحوَّل إلى https', `${plain.status} ${plain.headers.get('location') ?? ''}`);
} catch (error) { fail('http يحوَّل إلى https', String(error)); }
const admin = await get(`${origin}/admin`);
// A redirect, or Next.js's streamed redirect (meta refresh) once the response has started.
const adminRedirect = (admin.response.headers.get('location') ?? '') || (admin.text.match(/id="__next-page-redirect"[^>]*url=([^"]+)"/)?.[1] ?? '');
check(adminRedirect.includes('/staff/access') && !/معرف الحساب|إضافة دفعة/.test(admin.text), 'لوحة التحكم تطلب الدخول', `${admin.response.status} ${adminRedirect}`);
for (const path of ['/courses', '/verify', '/access', '/staff/access', '/privacy', '/terms']) {
  const page = await get(`${origin}${path}`);
  check(page.response.status === 200, `${path} تعمل (200)`, String(page.response.status));
}

// 2) Indexing (RAZ_INDEXING_ENABLED, RAZ_SITE_URL).
const robots = await get(`${origin}/robots.txt`);
const indexing = /^Allow: \/\s*$/im.test(robots.text) && !/^Disallow: \/\s*$/im.test(robots.text);
if (flag('allow-noindex')) skip('الفهرسة', indexing ? 'مفعّلة' : 'متوقفة (مسموح بـ --allow-noindex)');
else check(indexing, 'الفهرسة مفعّلة (RAZ_INDEXING_ENABLED=true)', robots.text.split('\n').slice(0, 3).join(' | '));
if (indexing) {
  const sitemapLine = robots.text.match(/^Sitemap:\s*(\S+)/im)?.[1] ?? '';
  check(sitemapLine === `${origin}/sitemap.xml`, 'RAZ_SITE_URL يطابق الدومين (Sitemap في robots.txt)', sitemapLine || 'لا يوجد سطر Sitemap');
  const sitemap = await get(`${origin}/sitemap.xml`);
  const locs = [...sitemap.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  check(sitemap.response.status === 200 && locs.length > 0 && locs.every((loc) => loc.startsWith(`${origin}/`) || loc === origin), 'خريطة الموقع على الدومين نفسه', `${locs.length} رابط`);
  check(!/name="robots" content="noindex/i.test(home.text), 'الرئيسية بلا noindex');
}

// 3) Public configuration baked into the browser bundle (NEXT_PUBLIC_*).
const access = await get(`${origin}/access`);
const scripts = [...new Set([...access.text.matchAll(/src="(\/_next\/static\/[^"]+\.js)"/g)].map((m) => m[1]))];
let bundle = '';
for (const src of scripts) bundle += (await get(`${origin}${src}`)).text;
const supabaseUrl = bundle.match(/https:\/\/([a-z0-9]{20})\.supabase\.co/)?.[0] ?? '';
const ref = supabaseUrl.match(/https:\/\/([a-z0-9]{20})/)?.[1] ?? '';
const publishable = bundle.match(/sb_publishable_[A-Za-z0-9_-]{10,}/)?.[0] ?? '';
const turnstile = bundle.match(/["'](0x4[A-Za-z0-9_-]{10,}|[123]x0{8,}[A-Za-z0-9]*)["']/)?.[1] ?? '';
check(Boolean(ref), 'NEXT_PUBLIC_SUPABASE_URL موجود', supabaseUrl || 'لم يُعثر عليه في حزمة /access');
check(Boolean(ref) && ref !== DEV_REF, 'المنصة متصلة بمشروع الإنتاج لا مشروع التطوير', ref || '—');
check(Boolean(publishable), 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY من نوع sb_publishable_', publishable ? `${publishable.slice(0, 18)}…` : 'غير موجود');
check(/^0x4/.test(turnstile), 'NEXT_PUBLIC_TURNSTILE_SITE_KEY مفتاح حقيقي (لا مفتاح اختبار)', turnstile ? `${turnstile.slice(0, 8)}…` : 'غير موجود');
check(bundle.length > 0 && /sb_secret_[A-Za-z0-9_-]{8,}|service_role|c2VydmljZV9yb2xl/.test(bundle) === false, 'لا سر في حزمة المتصفح', `${scripts.length} ملف JS`);
check(Boolean(supabaseUrl) && h('content-security-policy').includes(supabaseUrl), 'CSP يسمح بمشروع Supabase المستخدم', supabaseUrl);

// 4) Public Auth settings.
if (ref && publishable) {
  try {
    const settings = JSON.parse((await get(`${supabaseUrl}/auth/v1/settings`, { headers: { apikey: publishable } })).text);
    check(settings.disable_signup === false, 'إنشاء حساب المتدرب متاح', `disable_signup=${settings.disable_signup}`);
    check(settings.mailer_autoconfirm === false, 'تأكيد البريد مفعّل', `mailer_autoconfirm=${settings.mailer_autoconfirm}`);
    check(settings.external?.email === true, 'الدخول بالبريد مفعّل', `email=${settings.external?.email}`);
  } catch (error) { fail('قراءة إعدادات Auth العامة', String(error)); }
}

// 5) Private settings through the Supabase Management API.
const token = process.env.SUPABASE_ACCESS_TOKEN;
const PRIVATE_CHECKS = ['حماية كلمات المرور المسرّبة', 'CAPTCHA = Turnstile', 'Site URL', 'Redirect URLs', 'SMTP (Resend)', 'الترحيلات كلها مطبّقة', 'دوال Edge منشورة', 'أسرار دوال Edge', 'النسخ الاحتياطي'];
if (!token || !ref) {
  for (const name of PRIVATE_CHECKS) (flag('public-only') ? skip : fail)(name, !ref ? 'لا مشروع Supabase' : 'يحتاج SUPABASE_ACCESS_TOKEN');
} else {
  const api = async (path) => {
    const response = await fetch(`https://api.supabase.com/v1/projects/${ref}${path}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    return response.json();
  };
  try {
    const auth = await api('/config/auth');
    check(auth.password_hibp_enabled === true, 'حماية كلمات المرور المسرّبة', `password_hibp_enabled=${auth.password_hibp_enabled}`);
    check(auth.security_captcha_enabled === true && auth.security_captcha_provider === 'turnstile', 'CAPTCHA = Turnstile', `${auth.security_captcha_enabled} ${auth.security_captcha_provider}`);
    check((auth.site_url ?? '').replace(/\/$/, '') === origin, 'Site URL', auth.site_url);
    const allow = String(auth.uri_allow_list ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    check(allow.some((u) => u.startsWith(origin)) && allow.every((u) => u.startsWith('https://')), 'Redirect URLs', allow.join(' '));
    check(Boolean(auth.smtp_host) && Boolean(auth.smtp_admin_email) && String(auth.smtp_admin_email).endsWith(`@${new URL(origin).hostname.replace(/^www\./, '')}`), 'SMTP (Resend)', `${auth.smtp_host ?? '—'} ${auth.smtp_admin_email ?? ''}`);
    check(Number(auth.password_min_length ?? 0) >= 10, 'أقل طول لكلمة المرور 10 على الأقل', String(auth.password_min_length));
    check(auth.external_phone_enabled !== true, 'الدخول بالجوال متوقف', String(auth.external_phone_enabled));
  } catch (error) { for (const name of PRIVATE_CHECKS.slice(0, 5)) fail(name, String(error)); }
  try {
    const applied = new Set((await api('/database/migrations')).map((m) => String(m.version)));
    const local = readdirSync(new URL('../supabase/migrations/', import.meta.url)).filter((f) => f.endsWith('.sql')).map((f) => f.split('_')[0]);
    const missing = local.filter((version) => !applied.has(version));
    check(missing.length === 0, 'الترحيلات كلها مطبّقة', missing.length ? `ناقص: ${missing.join(', ')}` : `${local.length} ترحيلًا`);
  } catch (error) { fail('الترحيلات كلها مطبّقة', String(error)); }
  try {
    const functions = (await api('/functions')).map((f) => f.slug);
    const missing = REQUIRED_FUNCTIONS.filter((slug) => !functions.includes(slug));
    check(missing.length === 0, 'دوال Edge منشورة', missing.length ? `ناقص: ${missing.join(', ')}` : functions.join(', '));
  } catch (error) { fail('دوال Edge منشورة', String(error)); }
  try {
    const names = (await api('/secrets')).map((s) => s.name);
    const missing = REQUIRED_SECRETS.filter((name) => !names.includes(name));
    check(missing.length === 0, 'أسرار دوال Edge', missing.length ? `ناقص: ${missing.join(', ')}` : 'كاملة');
  } catch (error) { fail('أسرار دوال Edge', String(error)); }
  try {
    const backups = await api('/database/backups');
    check(backups.pitr_enabled === true || (Array.isArray(backups.backups) && backups.backups.length > 0), 'النسخ الاحتياطي', backups.pitr_enabled ? 'PITR' : `${backups.backups?.length ?? 0} نسخة`);
  } catch (error) { fail('النسخ الاحتياطي', String(error)); }
}

// Report.
for (const r of results) console.log(`${r.ok === true ? 'PASS' : r.ok === false ? 'FAIL' : 'SKIP'}  ${r.name}${r.detail ? `  —  ${r.detail}` : ''}`);
const failed = results.filter((r) => r.ok === false).length;
const skipped = results.filter((r) => r.ok === null).length;
console.log(`\n${results.length - failed - skipped} ناجح، ${failed} فاشل، ${skipped} لم يُتحقق منه.`);
process.exit(failed ? 1 : 0);

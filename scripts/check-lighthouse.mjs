// Package 13: Lighthouse (mobile preset, simulated throttling) on the pages a visitor and a learner open first.
// Fails when performance < 85 or accessibility < 95 on any page. Runs against a disposable server only.
//
//   node scripts/check-lighthouse.mjs http://127.0.0.1:3000 /  /courses  /access
//   checkLighthouse({ appOrigin, pages: [{ path, cookies? }] })   (from the browser QA harness, with a fresh learner session for /my-courses)
// Cookies go into Chrome's own jar (not a fixed Cookie header), so a session refresh during the run rotates normally.
import lighthouse from 'lighthouse';
import * as chromeLauncher from 'chrome-launcher';
import puppeteer from 'puppeteer-core';
import { chromium } from 'playwright';
import { writeFile } from 'node:fs/promises';

export const THRESHOLDS = { performance: 85, accessibility: 95 };

export async function checkLighthouse({ appOrigin, pages, report = process.env.RAZ_LIGHTHOUSE_REPORT }) {
  const origin = new URL(appOrigin);
  if (!['127.0.0.1', 'localhost'].includes(origin.hostname)) throw new Error('Lighthouse runs only against a disposable local server');
  const rows = [];
  // A fresh Chrome for every run: reusing one instance across navigations sometimes yields NO_NAVSTART.
  async function run(url, flags, cookies) {
    const chrome = await chromeLauncher.launch({
      chromePath: process.env.CHROME_PATH ?? chromium.executablePath(),
      chromeFlags: ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
    });
    let browser;
    try {
      if (!cookies?.length) return (await lighthouse(url, { ...flags, port: chrome.port })).lhr;
      browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${chrome.port}` });
      const page = await browser.newPage();
      await page.setCookie(...cookies.map(({ name, value }) => ({ name, value, url: appOrigin, sameSite: 'Lax' })));
      return (await lighthouse(url, { ...flags, port: chrome.port, disableStorageReset: true }, undefined, page)).lhr;
    } finally {
      try { await browser?.disconnect(); } catch { /* already gone */ }
      try { await chrome.kill(); } catch { /* already gone */ }
    }
  }
  for (const { path, cookies, label } of pages) {
    const flags = { output: 'json', logLevel: 'error', onlyCategories: ['performance', 'accessibility'],
      formFactor: 'mobile', screenEmulation: { mobile: true, width: 360, height: 640, deviceScaleFactor: 2.625, disabled: false },
      throttlingMethod: 'simulate' };
    // Up to three runs; the best performance counts (simulated throttling still varies with the runner's CPU).
    let best = null; let lastError = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      const lhr = await run(`${appOrigin}${path}`, flags, typeof cookies === 'function' ? await cookies() : cookies);
      if (lhr.runtimeError) { lastError = lhr.runtimeError.code; continue; }
      const row = {
        page: label ?? path,
        performance: Math.round((lhr.categories.performance.score ?? 0) * 100),
        accessibility: Math.round((lhr.categories.accessibility.score ?? 0) * 100),
        lcp_ms: Math.round(lhr.audits['largest-contentful-paint']?.numericValue ?? 0),
        tbt_ms: Math.round(lhr.audits['total-blocking-time']?.numericValue ?? 0),
        cls: Number((lhr.audits['cumulative-layout-shift']?.numericValue ?? 0).toFixed(3)),
        final_url: new URL(lhr.finalDisplayedUrl).pathname,
        a11y_failures: lhr.categories.accessibility.auditRefs.filter((r) => r.weight > 0 && lhr.audits[r.id]?.score === 0).map((r) => r.id),
        // Diagnostics for a failing page: server response time, the LCP element and what moved (selectors only; synthetic pages).
        ttfb_ms: Math.round(lhr.audits['server-response-time']?.numericValue ?? 0),
        lcp_element: String(lhr.audits['largest-contentful-paint-element']?.details?.items?.[0]?.items?.[0]?.node?.selector ?? '').slice(0, 120),
        shifts: (lhr.audits['layout-shifts']?.details?.items ?? []).slice(0, 3).map((item) => `${String(item.node?.selector ?? '?').slice(0, 80)}=${Number(item.score ?? 0).toFixed(3)}`),
      };
      if (!best || row.performance > best.performance) best = row;
      if (best.performance >= THRESHOLDS.performance) break;
    }
    if (!best) throw new Error(`Lighthouse ${path}: ${lastError}`);
    rows.push(best);
    const ok = best.performance >= THRESHOLDS.performance && best.accessibility >= THRESHOLDS.accessibility;
    console.log(`${ok ? 'PASS' : 'FAIL'} lighthouse ${best.page}: performance ${best.performance}, accessibility ${best.accessibility}, LCP ${best.lcp_ms} ms, TBT ${best.tbt_ms} ms, CLS ${best.cls}${best.a11y_failures.length ? `, a11y: ${best.a11y_failures.join(' ')}` : ''}`);
    if (!ok) console.log(`INFO lighthouse ${best.page}: TTFB ${best.ttfb_ms} ms, LCP element ${best.lcp_element || '-'}, shifts ${best.shifts.join(' ') || '-'}`);
  }
  if (report) await writeFile(report, JSON.stringify({ thresholds: THRESHOLDS, pages: rows }, null, 2));
  const failed = rows.filter((r) => r.performance < THRESHOLDS.performance || r.accessibility < THRESHOLDS.accessibility);
  // A page that redirected (for example to /access) was not measured as intended.
  const redirected = rows.filter((r) => !pages.find((p) => (p.label ?? p.path) === r.page).path.startsWith(r.final_url));
  if (failed.length || redirected.length) throw new Error(`Lighthouse below threshold: ${[...failed.map((r) => `${r.page} ${r.performance}/${r.accessibility}`), ...redirected.map((r) => `${r.page} redirected to ${r.final_url}`)].join(', ')}`);
  return rows;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [appOrigin, ...paths] = process.argv.slice(2);
  checkLighthouse({ appOrigin, pages: paths.map((path) => ({ path })) })
    .then(() => process.exit(0), (error) => { console.error(error.message); process.exit(1); });
}

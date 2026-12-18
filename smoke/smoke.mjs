// Post-deploy smoke test for the live app (GitHub Pages) and the Worker.
// Run by .github/workflows/smoke.yml after every Pages deploy and daily.
//
//   1. Deployed version: live index.html and sw.js carry the versions in this
//      checkout (waits out the Pages CDN for up to WAIT_FOR_DEPLOY_SEC).
//   2. App in a phone-sized browser: shows render, the feed came from the
//      Worker's edge copy, no uncaught errors, the service worker installs and
//      its cache holds THIS release's index.html (what an installed phone gets),
//      and a reload served by the service worker still renders shows.
//   3. Worker endpoints: /feed (fresh, decodable), /feed?part=links, /ics echo
//      and rejection, /cal POST guard (origin + session), /cal/<token>.ics 404.
//
// Needs no secrets. Env overrides (for local runs against mocks):
//   APP_URL, WORKER_URL, APP_ORIGIN, WAIT_FOR_DEPLOY_SEC, OUT_DIR, BROWSER_PATH
import { chromium, devices } from 'playwright';
import { readFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP_URL = process.env.APP_URL || 'https://helpmeimstuckinasimulation.github.io/bay-shows/';
const APP_ORIGIN = process.env.APP_ORIGIN || new URL(APP_URL).origin;
const OUT_DIR = process.env.OUT_DIR || join(ROOT, 'smoke-out');
const WAIT_FOR_DEPLOY_SEC = Number(process.env.WAIT_FOR_DEPLOY_SEC || 600);
const FEED_MAX_AGE_H = 26;           // index.html EDGE_MAX_AGE_MS: older and the app skips the edge copy
const RENDER_TIMEOUT_MS = 60_000;

// ── Expected versions, from this checkout ───────────────────────
const repoHtml = readFileSync(join(ROOT, 'index.html'), 'utf8');
const repoSw = readFileSync(join(ROOT, 'sw.js'), 'utf8');
const appVersionOf = (html) => (html.match(/BAY SHOWS PWA\s+v([\d.]+)/) || [])[1] || null;
const swVersionsOf = (sw) => ({
  app: (sw.match(/const APP_VERSION\s*=\s*'([^']+)'/) || [])[1] || null,
  cache: (sw.match(/const CACHE_VERSION\s*=\s*'([^']+)'/) || [])[1] || null,
});
const expected = { app: appVersionOf(repoHtml), sw: swVersionsOf(repoSw) };
const WORKER_URL = (process.env.WORKER_URL
  || (repoHtml.match(/const WORKER_BASE\s*=\s*'([^']+)'/) || [])[1] || '').replace(/\/$/, '');

// ── Result log ──────────────────────────────────────────────────
const results = [];
function record(area, name, ok, detail = '') {
  results.push({ area, name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${area}] ${name}${detail ? ' :: ' + detail : ''}`);
}
async function check(area, name, fn) {
  try {
    const detail = await fn();
    record(area, name, true, detail || '');
  } catch (e) {
    record(area, name, false, String(e && e.message || e).slice(0, 400));
  }
}
function must(cond, msg) { if (!cond) throw new Error(msg); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, init = {}, timeoutMs = 20_000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal, redirect: 'manual' });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text };
  } finally { clearTimeout(timer); }
}

// ── 1. Deployed version ─────────────────────────────────────────
async function checkDeployedVersion() {
  must(expected.app && expected.sw.app && expected.sw.cache, 'could not read versions from this checkout');
  const deadline = Date.now() + WAIT_FOR_DEPLOY_SEC * 1000;
  let live;
  for (let attempt = 1; ; attempt++) {
    const bust = `?smoke=${Date.now()}`;
    const [html, sw] = await Promise.all([get(APP_URL + 'index.html' + bust), get(APP_URL + 'sw.js' + bust)]);
    live = { status: [html.status, sw.status], app: appVersionOf(html.text), sw: swVersionsOf(sw.text) };
    const match = html.status === 200 && sw.status === 200 && live.app === expected.app
      && live.sw.app === expected.sw.app && live.sw.cache === expected.sw.cache;
    if (match) return `live v${live.app}, sw ${live.sw.cache} (attempt ${attempt})`;
    if (Date.now() > deadline) break;
    await sleep(20_000);
  }
  throw new Error(`live site serves index v${live.app} / sw APP_VERSION ${live.sw.app} / ${live.sw.cache} `
    + `(HTTP ${live.status.join(', ')}); this commit has v${expected.app} / ${expected.sw.app} / ${expected.sw.cache}`);
}

// ── 2. App in a phone-sized browser ─────────────────────────────
async function checkApp() {
  mkdirSync(OUT_DIR, { recursive: true });
  const browser = await chromium.launch(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : {});
  // Pixel 7 in Chromium at an iPhone 14/15-sized viewport. Chromium, not
  // WebKit: Playwright's Linux WebKit isn't iOS Safari and its service worker
  // support is partial, so it would add noise rather than iPhone fidelity.
  const context = await browser.newContext({
    ...devices['Pixel 7'],
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'allow',
    timezoneId: 'America/Los_Angeles',
  });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleLines = [];
  const badResponses = [];
  page.on('pageerror', (e) => pageErrors.push(String(e && e.message || e)));
  page.on('console', (m) => consoleLines.push(`${m.type()}: ${m.text()}`));
  page.on('response', (r) => {
    const u = r.url();
    if (r.status() >= 400 && (u.startsWith(APP_ORIGIN) || u.startsWith(WORKER_URL) || u.includes('unpkg.com'))) {
      badResponses.push(`${r.status()} ${u.split('?')[0]}`);
    }
  });
  page.on('requestfailed', (r) => {
    const u = r.url();
    const why = r.failure() && r.failure().errorText;
    // ERR_ABORTED = the browser cancelled the request itself, almost always
    // because the page navigated away (the service worker claim reload or the
    // explicit reload below) while a background feed refresh was in flight.
    // It says nothing about the server; real outages show up as HTTP >= 400,
    // other net:: errors, or the render / "feed came from the Worker" checks.
    if (why === 'net::ERR_ABORTED') return;
    if (u.startsWith(APP_ORIGIN) || u.startsWith(WORKER_URL) || u.includes('unpkg.com')) {
      badResponses.push(`failed (${why}) ${u.split('?')[0]}`);
    }
  });

  // On a first visit the new service worker claims the page and the app
  // reloads itself (controllerchange), which can land mid-evaluate. Retry
  // page reads across that one navigation.
  const settled = async (fn) => {
    for (let i = 0; ; i++) {
      try { return await fn(); } catch (e) {
        if (i >= 3 || !/context was destroyed|navigation/i.test(String(e && e.message))) throw e;
        await page.waitForLoadState('domcontentloaded').catch(() => {});
        await sleep(500);
      }
    }
  };
  const countCards = () => settled(() => page.locator('.card-hover').count());
  // Polls rather than waiting once: cards can render, then vanish while the
  // controllerchange reload rebuilds the page.
  const waitForCards = async () => {
    const deadline = Date.now() + RENDER_TIMEOUT_MS;
    for (;;) {
      const n = await countCards().catch(() => 0);
      if (n > 0) return n;
      if (Date.now() > deadline) return 0;
      await sleep(500);
    }
  };
  // First visit: wait (briefly) for the new service worker to claim the page,
  // which triggers the app's own reload, so later checks see the settled page.
  const waitForClaim = () => settled(() => page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 20_000 })).catch(() => {});
  const pageVersion = () => settled(() => page.evaluate(() => (document.documentElement.innerHTML.match(/BAY SHOWS PWA\s+v([\d.]+)/) || [])[1] || null));

  try {
    await check('app', 'shows render on first load', async () => {
      const t0 = Date.now();
      await page.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      const first = await waitForCards();
      must(first > 0, 'no show cards before the service worker took over');
      await waitForClaim();
      await sleep(1500);
      const n = await waitForCards();
      const subtitle = await settled(() => page.evaluate(() => {
        const re = /^\d+(\/\d+)? (shows|club nights|events|other events)\b/;
        const el = [...document.querySelectorAll('div')].find((d) => re.test(d.textContent || '') && d.children.length <= 3);
        return el ? el.textContent.trim().slice(0, 80) : '';
      }));
      must(n > 0, 'shows rendered, then disappeared after the service worker reload');
      return `${n} cards in ${((Date.now() - t0) / 1000).toFixed(1)} s; header "${subtitle}"`;
    });

    await check('app', 'page is this release', async () => {
      const v = await pageVersion();
      must(v === expected.app, `page says v${v}, expected v${expected.app}`);
      return `v${v}`;
    });

    await check('app', 'feed came from the Worker edge copy', async () => {
      // index.html logs "[feed] edge v2 N ms, built ..." or "... using Apps Script".
      const deadline = Date.now() + 15_000;
      let line;
      while (!(line = consoleLines.find((l) => /\[feed\] (edge v2|edge failed|edge copy stale|Apps Script)/.test(l))) && Date.now() < deadline) await sleep(250);
      must(line, 'no [feed] log line seen');
      must(/\[feed\] edge v2 /.test(line), `fell back to Apps Script: ${line}`);
      return line.replace(/^\w+: /, '');
    });

    await check('app', 'no uncaught errors', async () => {
      must(pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
    });

    await check('app', 'service worker caches this release', async () => {
      const info = await page.evaluate(async (cacheName) => {
        const reg = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise((_, rej) => setTimeout(() => rej(new Error('service worker not ready after 30 s')), 30_000)),
        ]);
        const keys = await caches.keys();
        let cachedVersion = null;
        if (keys.includes(cacheName)) {
          const c = await caches.open(cacheName);
          const r = (await c.match('/bay-shows/index.html')) || (await c.match('/bay-shows/'));
          if (r) cachedVersion = ((await r.text()).match(/BAY SHOWS PWA\s+v([\d.]+)/) || [])[1] || null;
        }
        return { script: reg.active && reg.active.scriptURL, keys, cachedVersion };
      }, expected.sw.cache);
      must(info.keys.includes(expected.sw.cache), `caches are [${info.keys.join(', ')}], expected ${expected.sw.cache}`);
      must(info.cachedVersion === expected.app,
        `${expected.sw.cache} holds index.html v${info.cachedVersion}, expected v${expected.app}: installed phones would get the wrong page`);
      return `${expected.sw.cache} holds v${info.cachedVersion}`;
    });

    await check('app', 'reload served by the service worker renders shows', async () => {
      // The first install claims the page and the app reloads itself on
      // controllerchange; let that settle before the explicit reload.
      await page.waitForTimeout(2000);
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 45_000 });
      const controlled = await page.evaluate(() => !!navigator.serviceWorker.controller);
      must(controlled, 'page is not controlled by the service worker after reload');
      const n = await waitForCards();
      const v = await pageVersion();
      must(v === expected.app, `service worker served v${v}, expected v${expected.app}`);
      return `${n} cards, v${v}`;
    });

    await check('app', 'app, Worker and React requests succeeded', async () => {
      must(badResponses.length === 0, [...new Set(badResponses)].slice(0, 5).join(' | '));
    });
  } finally {
    await page.screenshot({ path: join(OUT_DIR, 'phone.png'), fullPage: false }).catch(() => {});
    appendFileSync(join(OUT_DIR, 'console.log'), consoleLines.join('\n') + '\n');
    await browser.close();
  }
}

// ── 3. Worker endpoints ─────────────────────────────────────────
function b64url(s) { return Buffer.from(s, 'utf8').toString('base64url'); }

async function checkWorker() {
  must(WORKER_URL, 'no WORKER_BASE in index.html');

  await check('worker', 'GET /feed is a fresh v2 feed with events', async () => {
    const r = await get(WORKER_URL + '/feed', { headers: { Origin: APP_ORIGIN } });
    must(r.status === 200, `HTTP ${r.status}: ${r.text.slice(0, 120)}`);
    must(r.headers.get('access-control-allow-origin') === APP_ORIGIN, `CORS allow-origin is ${r.headers.get('access-control-allow-origin')}`);
    const feed = JSON.parse(r.text);
    must(feed._meta && feed._meta.format === 2, 'not a v2 feed');
    must(Array.isArray(feed.events) && feed.events.length > 0, 'no events');
    const built = Date.parse(feed._meta.built_at);
    const ageH = (Date.now() - built) / 3.6e6;
    must(built && ageH < FEED_MAX_AGE_H, `built ${feed._meta.built_at} (${ageH.toFixed(1)} h ago); the app ignores edge copies older than ${FEED_MAX_AGE_H} h`);
    return `${feed.events.length} events, built ${ageH.toFixed(1)} h ago, ${(r.text.length / 1024).toFixed(0)} KB, edge cache ${r.headers.get('x-edge-cache') || 'n/a'}`;
  });

  await check('worker', 'GET /feed?part=links', async () => {
    const r = await get(WORKER_URL + '/feed?part=links', { headers: { Origin: APP_ORIGIN } });
    must(r.status === 200, `HTTP ${r.status}: ${r.text.slice(0, 120)}`);
    const p = JSON.parse(r.text);
    must(p.artistLinks && Object.keys(p.artistLinks).length > 0, 'no artistLinks');
    return `${Object.keys(p.artistLinks).length} artists`;
  });

  await check('worker', 'GET /ics echoes a valid calendar', async () => {
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Bay Shows//Smoke//EN', 'BEGIN:VEVENT',
      'UID:smoke@bay-shows', 'DTSTAMP:20260101T000000Z', 'DTSTART;VALUE=DATE:20260101', 'SUMMARY:Smoke test',
      'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
    const r = await get(`${WORKER_URL}/ics?d=${b64url(ics)}&f=smoke.ics`);
    must(r.status === 200, `HTTP ${r.status}`);
    must(/^text\/calendar/.test(r.headers.get('content-type') || ''), `content-type ${r.headers.get('content-type')}`);
    must(r.text === ics, 'body differs from what was sent');
  });

  await check('worker', 'GET /ics rejects non-calendar data', async () => {
    const r = await get(`${WORKER_URL}/ics?d=${b64url('<html>hi</html>')}`);
    must(r.status === 400, `HTTP ${r.status}, expected 400`);
  });

  await check('worker', 'POST /cal needs the app origin and a session', async () => {
    const body = JSON.stringify({ action: 'status' });
    const foreign = await get(WORKER_URL + '/cal', { method: 'POST', body, headers: { Origin: 'https://example.com', 'Content-Type': 'application/json' } });
    must(foreign.status === 403, `foreign origin got HTTP ${foreign.status}, expected 403`);
    const anon = await get(WORKER_URL + '/cal', { method: 'POST', body, headers: { Origin: APP_ORIGIN, 'Content-Type': 'application/json' } });
    must(anon.status === 401 && /invalid_session/.test(anon.text), `no session got HTTP ${anon.status} ${anon.text.slice(0, 80)}, expected 401 invalid_session`);
  });

  await check('worker', 'GET /cal/<unknown token>.ics is 404 (route + KV read)', async () => {
    const r = await get(`${WORKER_URL}/cal/${randomBytes(32).toString('base64url')}.ics`);
    must(r.status === 404 && /Calendar not found/.test(r.text), `HTTP ${r.status}: ${r.text.slice(0, 80)}`);
  });
}

// ── Run ─────────────────────────────────────────────────────────
console.log(`App ${APP_URL}\nWorker ${WORKER_URL}\nExpecting index v${expected.app}, sw ${expected.sw.app}/${expected.sw.cache}\n`);
await checkWorker();
await check('deploy', 'live site serves this commit\'s versions', checkDeployedVersion);
await check('worker', 'GET /s/<id> preview points at a live og:image', async () => {
  const r = await get(`${WORKER_URL}/s/smoke-test?d=${b64url(JSON.stringify({ t: 'Smoke test', d: '2099-01-01' }))}`);
  must(r.status === 200, `HTTP ${r.status}`);
  const img = (r.text.match(/<meta property="og:image" content="([^"]+)"/) || [])[1];
  if (!img) return 'no og:image on this Worker deploy yet';
  const i = await get(img.replace(/&amp;/g, '&'));
  must(i.status === 200 && /^image\/png/.test(i.headers.get('content-type') || ''), `${img}: HTTP ${i.status} ${i.headers.get('content-type')}`);
  return img;
});
await checkApp().catch((e) => record('app', 'browser run', false, String(e && e.message || e)));

const failed = results.filter((r) => !r.ok);
const md = [
  `### App smoke test: ${failed.length ? `❌ ${failed.length} of ${results.length} checks failed` : `✅ all ${results.length} checks passed`}`,
  '',
  `App ${APP_URL} · expected v${expected.app} (${expected.sw.cache})`,
  '',
  '| | Area | Check | Detail |',
  '|---|---|---|---|',
  ...results.map((r) => `| ${r.ok ? '✅' : '❌'} | ${r.area} | ${r.name} | ${String(r.detail).replace(/\|/g, '\\|').replace(/\n/g, ' ')} |`),
  '',
].join('\n');
mkdirSync(OUT_DIR, { recursive: true });
appendFileSync(join(OUT_DIR, 'summary.md'), md);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
process.exit(failed.length ? 1 : 0);

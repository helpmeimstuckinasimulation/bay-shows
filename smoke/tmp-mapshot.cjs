// TEMPORARY (removed before PR): screenshot the map view with real tiles.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]).replace(/^\/bay-shows/, '') || '/';
  if (p === '/') p = '/index.html';
  const f = path.join(ROOT, p);
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'text/javascript' });
  res.end(fs.readFileSync(f));
}).listen(8765);
const out = [];
(async () => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block', timezoneId: 'America/Los_Angeles', isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('pageerror', e.message));
  page.on('console', m => { if (m.type() === 'error') console.log('console', m.text()); });
  await page.goto('http://localhost:8765/bay-shows/');
  await page.waitForSelector('.card-hover', { timeout: 60000 });
  await page.click('button[aria-label="Map view"]');
  await page.waitForSelector('.map-pin', { timeout: 60000 });
  await page.click('text=/^7 days/');
  await page.waitForTimeout(9000);
  await page.screenshot({ path: '/tmp/week.png' }); out.push('/tmp/week.png');
  const pins = await page.$$('.map-pin');
  let best = null, bestN = -1;
  for (const p of pins) { const t = +(await p.evaluate(e => e.firstChild.textContent)); const b = await p.boundingBox(); if (b && b.y > 150 && b.y < 500 && t > bestN) { best = p; bestN = t; } }
  if (best) { await best.evaluate(e => e.click()); await page.waitForTimeout(1500); await page.screenshot({ path: '/tmp/sheet.png' }); out.push('/tmp/sheet.png'); }
  await browser.close(); srv.close();
  for (const f of out) { console.log('BEGIN ' + path.basename(f)); console.log(fs.readFileSync(f).toString('base64')); console.log('END'); }
})().catch(e => { console.error(e); process.exit(1); });
// rerun 1796624368

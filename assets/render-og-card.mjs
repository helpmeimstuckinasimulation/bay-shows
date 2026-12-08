// Renders assets/og-card.svg to og-card.png (1200x630) at the repo root,
// where GitHub Pages serves it as the link-preview image. Run from the repo
// root after editing the SVG:  node assets/render-og-card.mjs
// Needs Playwright with Chromium and the JetBrains Mono font installed.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const svg = readFileSync(new URL('./og-card.svg', import.meta.url), 'utf8');
const browser = await chromium.launch(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : {});
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.setContent(`<!DOCTYPE html><html><body style="margin:0;background:#0a0a0f">${svg}</body></html>`);
await page.evaluate(() => document.fonts.ready);
const png = await page.locator('svg').screenshot({ type: 'png' });
writeFileSync(new URL('../og-card.png', import.meta.url), png);
await browser.close();
console.log('og-card.png', png.length, 'bytes');

'use strict';
// Light / dark / match-system theme (index.html v19.55): the THEME block's
// choice handling, and contrast of the light palette, fixed colors included.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HTML = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');

function boot({ stored = null, systemLight = false, blocked = false } = {}) {
  const block = HTML.match(/\/\/ THEME_BEGIN[\s\S]*?\/\/ THEME_END/);
  assert.ok(block, 'index.html is missing the THEME_BEGIN/END block');
  const store = new Map(stored === null ? [] : [['bay-theme-v1', stored]]);
  const attrs = {}, bar = {}, on = {}, onMedia = [];
  const media = { matches: systemLight, addEventListener: (_, f) => onMedia.push(f) };
  const ctx = {
    localStorage: {
      getItem: k => { if (blocked) throw new Error('blocked'); return store.has(k) ? store.get(k) : null; },
      setItem: (k, v) => { if (blocked) throw new Error('blocked'); store.set(k, String(v)); },
    },
    document: {
      documentElement: { setAttribute: (k, v) => { attrs[k] = v; } },
      querySelector: () => ({ setAttribute: (k, v) => { bar[k] = v; } }),
    },
    Event: class { constructor(type) { this.type = type; } },
    matchMedia: () => media,
    addEventListener: (t, f) => { (on[t] = on[t] || []).push(f); },
    dispatchEvent: e => (on[e.type] || []).forEach(f => f(e)),
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(block[0] + '\n;globalThis.__t = { setTheme };', ctx);
  return {
    shown: () => attrs['data-theme'], bar: () => bar.content, store, set: ctx.__t.setTheme,
    system: light => { media.matches = light; onMedia.forEach(f => f()); },
    otherTab: v => { store.set('bay-theme-v1', v); ctx.dispatchEvent({ type: 'storage', key: 'bay-theme-v1' }); },
  };
}

test('follows the system until a choice is made; bad values do too', () => {
  assert.equal(boot({ systemLight: true }).shown(), 'light');
  assert.equal(boot({ systemLight: false }).shown(), 'dark');
  assert.equal(boot({ stored: 'purple', systemLight: true }).shown(), 'light');
  assert.equal(boot({ stored: 'dark', systemLight: true }).shown(), 'dark', 'a saved choice stays');
});

test('Match system follows the system, at load and while open', () => {
  const t = boot({ stored: 'system', systemLight: true });
  assert.equal(t.shown(), 'light');
  assert.equal(t.bar(), '#fbfbfd');
  t.system(false);
  assert.equal(t.shown(), 'dark');
  assert.equal(t.bar(), '#0a0a0f');
});

test('Light and Dark ignore the system, are saved, and reach other tabs', () => {
  const t = boot({ systemLight: false });
  t.set('light');
  assert.equal(t.store.get('bay-theme-v1'), 'light');
  t.system(true); t.system(false);
  assert.equal(t.shown(), 'light');
  t.otherTab('dark');
  assert.equal(t.shown(), 'dark');
});

test('with storage blocked the choice still works for the visit', () => {
  const t = boot({ blocked: true, systemLight: true });
  assert.equal(t.shown(), 'light');
  t.set('dark');
  assert.equal(t.shown(), 'dark');
  t.system(false); t.system(true);
  assert.equal(t.shown(), 'dark');
});

// ── Palette ──
const vars = css => Object.fromEntries([...css.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));
const DARK = vars(HTML.match(/:root \{([\s\S]*?)\n    \}/)[1]);
const LIGHT = vars(HTML.match(/:root\[data-theme="light"\] \{([\s\S]*?)\n    \}/)[1]);

const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, k) => a.map((x, i) => x * k + b[i] * (1 - k));
const lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

for (const [name, theme] of [['light', LIGHT], ['dark', DARK]]) test(`${name} text is readable (4.5:1) on every ${name} surface`, () => {
  for (const t of ['--text', '--text2', '--text3', '--accent', '--red', '--green', '--blue'])
    for (const b of ['--bg', '--bg2', '--bg3']) {
      const c = contrast(rgb(theme[t]), rgb(theme[b]));
      assert.ok(c >= 4.5, `${t} on ${b}: ${c.toFixed(2)}`);
    }
});

const readableInk = vm.runInNewContext(HTML.match(/\/\/ INK_BEGIN[\s\S]*?\/\/ INK_END/)[0] + '\nreadableInk');

test('genre, badge and streamer colors are readable as text on both themes', () => {
  const k = parseFloat(LIGHT['--ink']) / 100;
  assert.equal(DARK['--ink'], '100%', 'dark uses readableInk as is');
  const colors = new Set([...HTML.matchAll(/(?:color: |inlineBadge\(|ink\(|\? )'(#[0-9a-f]{6})'/g)].map(m => m[1]));
  for (const m of HTML.match(/const FALLBACK_COLORS = \[(.*?)\]/)[1].matchAll(/#[0-9a-f]{6}/g)) colors.add(m[0]);
  colors.delete('#e8ff47');   // NEW badge uses --accent for its text
  assert.ok(colors.size > 25);
  for (const h of colors) {
    // on its own 13% tint, as badges draw it
    const text = rgb(readableInk(h));
    const c = contrast(mix(text, [0, 0, 0], k), mix(rgb(h), rgb(LIGHT['--bg']), 0x22 / 255));
    assert.ok(c >= 4.5, `${h} on light: ${c.toFixed(2)}`);
    for (const b of ['--bg', '--bg2']) {
      const d = contrast(text, mix(rgb(h), rgb(DARK[b]), 0x22 / 255));
      assert.ok(d >= 4.5, `${h} on dark ${b}: ${d.toFixed(2)}`);
    }
  }
});

test('readableInk leaves readable colors and non-hex values alone', () => {
  for (const c of ['#e07b3d', '#16a34a', 'var(--text2)', '']) assert.equal(readableInk(c), c);
  assert.notEqual(readableInk('#525252'), '#525252');
});

test('every light variable exists in dark, and both bars match --bg', () => {
  for (const v of Object.keys(LIGHT)) assert.ok(v in DARK, v);
  assert.ok(HTML.includes(`{ light: '${LIGHT['--bg']}', dark: '${DARK['--bg']}' }`));
});

test('no fixed genre-style color is used as text without ink()', () => {
  const app = HTML.slice(HTML.indexOf('// ── Styles'));
  const raw = app.split('\n').filter(l => !/^\s*\/\//.test(l) && /[{,]\s*color: *(?:'#(?!fff')|color\b|[\w.]+\.color\b)/.test(l) && !/label: /.test(l));
  // S.tag / genre chips passing a color on to a helper are not styles.
  assert.deepEqual(raw.map(l => l.trim().slice(0, 120)), []);
});

test('the map has a light base map', () => {
  assert.match(HTML, /const MAP_STYLE_LIGHT_URL = 'https:\/\/tiles\.openfreemap\.org\/styles\/positron'/);
});

test('iOS top edge: no status-bar tag, and a solid fixed bar iOS can sample', () => {
  assert.ok(!/<meta name="apple-mobile-web-app-status-bar-style"/.test(HTML));
  const css = HTML.match(/\.edge-top \{([^}]*)\}/)[1];
  assert.match(css, /position: fixed; top: 0; left: 0; right: 0;/);
  assert.ok(parseInt(css.match(/height: (\d+)px/)[1], 10) > 4);
  assert.match(css, /background: var\(--bg\)/);
});

test('app heights use --app-h, never vh directly (iOS counts the clock area in 100vh)', () => {
  assert.match(HTML, /--app-h: min\(100vh, calc\(100dvh \+ var\(--safe-top\)\)\);/);
  assert.match(HTML, /app: \{[^}]*height: 'var\(--app-h\)'/);
  assert.deepEqual(HTML.match(/(?:height|Height): '[^']*\d[dsl]?vh[^']*'/g), null);
});

// i18n engine + parity tests
const assert = require('assert');
const path = require('path');
const I = require(path.join(__dirname, '..', 'extension', 'i18n.js'));

let n = 0;
function test(name, fn) { fn(); n++; console.log('ok -', name); }

test('normLang sanitizes to en|vi', () => {
  assert.strictEqual(I.normLang('fr'), 'en');
  assert.strictEqual(I.normLang({}), 'en');
  assert.strictEqual(I.normLang(null), 'en');
  assert.strictEqual(I.normLang('vi'), 'vi');
});

test('t returns English by default and Vietnamese after setLang', () => {
  I.register('vi', { 'Add to map': 'Thêm vào bản đồ', '{n} threads': '{n} luồng' });
  I.setLang('en');
  assert.strictEqual(I.t('Add to map'), 'Add to map');
  I.setLang('vi');
  assert.strictEqual(I.t('Add to map'), 'Thêm vào bản đồ');
});

test('t substitutes params literally, in one pass', () => {
  I.setLang('vi');
  assert.strictEqual(I.t('{n} threads', { n: 3 }), '3 luồng');
  assert.strictEqual(I.t('{n} threads', { n: '{n}' }), '{n} luồng');
  assert.strictEqual(I.t('{n} threads', { n: '$&' }), '$& luồng');
});

test('unknown key falls back to the key', () => {
  I.setLang('vi');
  assert.strictEqual(I.t('Not translated yet'), 'Not translated yet');
});

test('re-executing i18n.js keeps the live instance and its language', () => {
  I.setLang('vi');
  delete require.cache[path.join(__dirname, '..', 'extension', 'i18n.js')];
  const again = require(path.join(__dirname, '..', 'extension', 'i18n.js'));
  assert.strictEqual(again, I, 'a second execution must reuse the existing MMi18n');
  assert.strictEqual(again.getLang(), 'vi');
});

test('onChange fires once per real change', () => {
  I.setLang('en');
  let calls = 0;
  I.onChange(() => { calls++; });
  I.setLang('vi'); I.setLang('vi');
  assert.strictEqual(calls, 1);
});


// ---- parity: every tr('...') key in swept files has a Vietnamese entry with matching placeholders ----
const fsP = require('fs');
const ROOT = path.join(__dirname, '..', 'extension');
const SWEPT_JS = ['sidepanel.js', 'sidepanel-views.js', 'views.js', 'viewer.js', 'viewer-audit.js', 'viewer-canvas.js', 'viewer-modals.js', 'viewer-nav.js', 'viewer-rail.js', 'viewer-sync.js', 'order/import.js', 'background.js', 'content.js'];
const STATIC_HTML = ['sidepanel.html', 'viewer.body.html'];
function collectKeys(src) {
  const keys = [];
  const re = /(?<![\w.$])(?:tr|te)\(\s*('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\$]|\\.)*`)/g;
  let m;
  while ((m = re.exec(src))) keys.push(new Function('return ' + m[1])());
  return keys;
}
function collectHtmlKeys(src) {
  const keys = [];
  const re = /data-i18n(?:-title|-placeholder|-aria)?="([^"]*)"/g;
  let m;
  while ((m = re.exec(src))) keys.push(m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"'));
  return keys;
}
// Data labels (TYPES, LINK_LABELS, AI provider text) are translated at render time via tr(variable);
// their English source literals live in these files, so vi entries matching them are not orphans.
const DATA_SRC = ['core.js', 'ai.js', 'scan.js', 'viewer-canvas.js', 'viewer-sync.js'];
function collectLiterals(src) {
  const out = new Set();
  const re = /'((?:[^'\\\n]|\\.)*)'/g;
  let m;
  while ((m = re.exec(src))) out.add(m[1].replace(/\\'/g, "'"));
  return out;
}
const phs = (s) => (s.match(/\{\w+\}/g) || []).sort().join(',');
test('swept files: every tr() key has a Vietnamese entry with matching placeholders, and no entry is orphaned', () => {
  let captured = null;
  const saved = globalThis.MMi18n;
  globalThis.MMi18n = { register: (l, d) => { captured = d; } };
  delete require.cache[path.join(ROOT, 'i18n-vi.js')];
  require(path.join(ROOT, 'i18n-vi.js'));
  globalThis.MMi18n = saved;
  assert.ok(captured, 'i18n-vi.js must register a dictionary');
  const used = new Set();
  for (const f of SWEPT_JS) {
    const keys = collectKeys(fsP.readFileSync(path.join(ROOT, f), 'utf8'));
    assert.ok(keys.length > 0, f + ' has no tr() calls');
    for (const k of keys) used.add(k);
  }
  for (const f of STATIC_HTML) for (const k of collectHtmlKeys(fsP.readFileSync(path.join(ROOT, f), 'utf8'))) used.add(k);
  for (const k of used) {
    assert.ok(captured[k] && captured[k].trim(), 'missing vi entry: ' + JSON.stringify(k));
    assert.strictEqual(phs(captured[k]), phs(k), 'placeholder mismatch: ' + JSON.stringify(k));
  }
  const dataLits = new Set();
  for (const f of DATA_SRC) for (const k of collectLiterals(fsP.readFileSync(path.join(ROOT, f), 'utf8'))) dataLits.add(k);
  for (const k of Object.keys(captured)) if (!used.has(k) && !dataLits.has(k)) assert.ok(false, 'orphan vi entry: ' + JSON.stringify(k));
});

// ---- prefs persistence (core.js) ----
const fs = require('fs');
const vm = require('vm');
const { webcrypto } = require('node:crypto');
const memStore = {};
const ctx = {
  console, URL, TextDecoder, TextEncoder, Uint8Array, BigInt, crypto: webcrypto, setTimeout,
  btoa: (x) => Buffer.from(x, 'binary').toString('base64'),
  atob: (x) => Buffer.from(x, 'base64').toString('binary'),
  localStorage: undefined,
  chrome: {
    runtime: { id: 'test-ext-id' },
    storage: {
      local: {
        get: async (k) => (typeof k === 'string' ? { [k]: memStore[k] } : {}),
        set: async (obj) => Object.assign(memStore, obj),
        remove: async (keys) => { for (const k of [].concat(keys)) delete memStore[k]; },
      },
      onChanged: { addListener: () => {} },
    },
  },
};
ctx.self = ctx;
vm.createContext(ctx);
for (const f of ['extension/vault.js', 'extension/core.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx);
const { MM } = ctx;

(async () => {
  assert.strictEqual((await MM.prefs()).lang, 'en', 'default lang is en');
  await MM.setPrefs({ strict: false, lang: 'vi' });
  assert.strictEqual((await MM.prefs()).lang, 'vi');
  memStore[MM.PREFS] = { strict: false, lang: 'fr' };
  assert.strictEqual((await MM.prefs()).lang, 'en', 'corrupt lang becomes en');
  memStore[MM.PREFS] = { strict: true, lang: 'vi' };
  await MM.wipeAll();
  const after = await MM.prefs();
  assert.strictEqual(after.lang, 'vi', 'wipeAll keeps lang');
  assert.strictEqual(after.strict, true, 'wipeAll keeps strict');
  await MM.setPrefs({ lang: 'vi', strict: false });
  await MM.setPrefs({ strict: true });
  assert.strictEqual((await MM.prefs()).lang, 'vi', 'setPrefs({strict}) must not drop lang');
  // a failed prefs read must not let a language change overwrite strict mode
  memStore[MM.PREFS] = { strict: true, lang: 'en' };
  const realGet = ctx.chrome.storage.local.get;
  ctx.chrome.storage.local.get = async () => { throw new Error('transient'); };
  await MM.setPrefs({ lang: 'vi' }).catch(() => {});
  ctx.chrome.storage.local.get = realGet;
  assert.strictEqual(memStore[MM.PREFS].strict, true, 'setPrefs must not turn strict off when prefs cannot be read');
  // overlapping prefs writes from different surfaces must both land
  memStore[MM.PREFS] = { strict: false, lang: 'en' };
  ctx.chrome.storage.local.get = async (k) => { const v = { [k]: JSON.parse(JSON.stringify(memStore[k] === undefined ? null : memStore[k])) }; await new Promise((r) => setTimeout(r, 15)); return v; };
  await Promise.all([MM.setPrefs({ strict: true }), MM.setPrefs({ lang: 'vi' })]);
  ctx.chrome.storage.local.get = realGet;
  const both = await MM.prefs();
  assert.strictEqual(both.strict, true, 'concurrent setPrefs must not drop strict');
  assert.strictEqual(both.lang, 'vi', 'concurrent setPrefs must not drop lang');
  n += 1;
  n += 5;
  console.log('ok - prefs lang default, persist, sanitize, survive wipe');
  console.log(`i18n: ${n} tests passed`);
})().catch((e) => { console.error(e); process.exit(1); });

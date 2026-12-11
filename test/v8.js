const assert = require('node:assert/strict');
// v0.8: AI provider choice (Claude / Gemini API / Gemini Nano on device / Vertex AI), always-visible Ask AI, strict mode blocks AI
const { chromium } = require('playwright'); const path = require('path'); const fs = require('fs');
(async () => {
  const ext = path.resolve('extension');
  const ctx = await chromium.launchPersistentContext('/tmp/claude-0/mm8' + Date.now(), { headless: true, channel: 'chromium', args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
  await ctx.route('https://mail.google.com/**', (r) => r.fulfill({ contentType: 'text/html', body: fs.readFileSync('test/gmail.html', 'utf8') }));
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
  const calls = [];
  const gem = (text) => JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }], modelVersion: 'gemini-3.5-flash-lite' });
  await ctx.route('https://*.googleapis.com/**', (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const req = r.request(); const body = JSON.parse(req.postData()); calls.push({ url: req.url(), headers: req.headers(), body });
    const read = /Thread:/.test(body.contents[0].parts[0].text);
    const text = read ? JSON.stringify({ items: [{ m: 'M1', type: 'decision', quote: 'Quote for 500 kits is $2,140', text: 'Price agreed', due: '', owner: '' }] })
      : JSON.stringify({ links: [], roles: [], add: [], queries: [{ q: 'kits quote', why: 'other quotes' }] });
    r.fulfill({ status: 200, headers: Object.assign({ 'content-type': 'application/json' }, cors), body: gem(text) });
  });
  let netOther = 0; ctx.on('request', (q) => { if (!/^(chrome-extension|https:\/\/mail\.google\.com|data:|https:\/\/fonts\.)/.test(q.url()) && !/googleapis\.com|anthropic/.test(q.url())) netOther++; });
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker'); const id = sw.url().split('/')[2];
  const errors = [];
  const g = await ctx.newPage(); g.on('pageerror', (e) => errors.push('gmail ' + e.message));
  await g.goto('https://mail.google.com/mail/u/0/#inbox/FMfcgzQXJWxyzABCDEFG'); await g.waitForTimeout(900);
  const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push('panel ' + e.message)); await p.setViewportSize({ width: 400, height: 1400 });
  await p.goto(`chrome-extension://${id}/sidepanel.html`); await p.waitForTimeout(700);
  await p.click('[data-act="newMap"]'); await p.waitForTimeout(600);
  console.log('version', (await sw.evaluate(() => chrome.runtime.getManifest().version)));
  assert.equal(await sw.evaluate(() => chrome.runtime.getManifest().version), '0.27.0');
  // 1. AI off: Ask button is still visible and leads to the AI tab
  console.log('ask button with AI off:', await p.locator('[data-act="goAI"]').allInnerTexts());
  await p.locator('.card [data-act="goAI"]').first().click(); await p.waitForTimeout(300);
  console.log('AI tab selected:', await p.getAttribute('#tabAI', 'aria-selected'), '| providers:', (await p.locator('[name="aiProv"]').evaluateAll((els) => els.map((e) => e.value))).join(','));
  await p.screenshot({ path: 'test/out/8-ai-tab.png', fullPage: true });
  // 2. Gemini API via the settings UI
  await p.evaluate(() => { chrome.permissions.request = async (o) => { window.__asked = o.origins; return true; }; chrome.permissions.contains = async () => true; });
  await p.check('[name="aiProv"][value="gemini"]'); await p.waitForTimeout(200);
  await p.check('#aiOn'); await p.fill('#aiKey', 'AIzaTEST-gem-5678'); await p.click('[data-act="saveAI"]'); await p.waitForTimeout(400);
  console.log('asked origin:', await p.evaluate(() => window.__asked), '| saved:', JSON.stringify(await sw.evaluate(async () => { const s = (await chrome.storage.local.get('mailmap_ai_v1')).mailmap_ai_v1; return { p: s.provider, on: s.enabled, k: s.keys.gemini.slice(-4) }; })));
  await p.screenshot({ path: 'test/out/8-gemini-saved.png', fullPage: true });
  await p.click('#tabThread'); await p.waitForTimeout(300);
  console.log('thread button now:', await p.locator('[data-act="aiRead"]').innerText());
  await p.click('[data-act="aiRead"]'); await p.waitForTimeout(1500);
  const c1 = calls[0];
  assert.ok(calls[0], 'gemini called'); assert.equal(calls[0].headers['x-goog-api-key'], 'AIzaTEST-gem-5678'); assert.equal(calls[0].body.generationConfig.responseMimeType, 'application/json'); console.log('gemini call:', c1 && c1.url.replace(/^https:\/\//, ''), '| key header:', c1 && c1.headers['x-goog-api-key'], '| json mode:', c1 && c1.body.generationConfig.responseMimeType, '| system:', !!(c1 && c1.body.systemInstruction));
  console.log('found now:', (await p.locator('.sugg.cand .small.muted').allInnerTexts()).filter((x) => /Gemini/.test(x)), '| err', await p.locator('[style*="--bad"]').allInnerTexts());
  await p.screenshot({ path: 'test/out/8-gemini-read.png', fullPage: true });
  // 3. Vertex AI (regional, access token)
  const m = (await sw.evaluate(() => MM.load())).maps[0];
  await sw.evaluate(() => chrome.storage.local.set({ mailmap_ai_v1: { enabled: true, provider: 'vertex', keys: { vertex: 'ya29.token123' }, vertex: { project: 'dan-proj', location: 'us-central1' } } }));
  const v = await ctx.newPage(); v.on('pageerror', (e) => errors.push('viewer ' + e.message)); await v.setViewportSize({ width: 1400, height: 900 });
  await v.goto(`chrome-extension://${id}/viewer.html#${m.id}`); await v.waitForTimeout(700);
  await v.evaluate(() => { chrome.permissions.contains = async () => true; });
  console.log('top button:', await v.locator('#aiTop').innerText());
  await v.click('#aiTop'); await v.waitForTimeout(1500);
  const c2 = calls[1];
  assert.ok(calls[1] && /aiplatform\.googleapis\.com\/v1\/projects\/dan-proj/.test(calls[1].url), 'vertex called'); assert.equal(calls[1].headers.authorization, 'Bearer ya29.token123'); console.log('vertex call:', c2 && c2.url.replace(/^https:\/\//, ''), '| auth:', c2 && c2.headers.authorization);
  console.log('viewer chips:', await v.locator('.rail .chipbtn').allInnerTexts(), '| err', await v.locator('.rail [style*="--bad"]').allInnerTexts());
  await v.screenshot({ path: 'test/out/8-vertex.png' });
  // 4. Gemini Nano: missing API -> clear message, no network
  await sw.evaluate(() => chrome.storage.local.set({ mailmap_ai_v1: { enabled: true, provider: 'nano' } })); await v.waitForTimeout(300);
  const before = calls.length;
  await v.click('[data-act="askAI"]'); await v.waitForTimeout(600);
  console.log('nano missing ->', await v.locator('.rail [style*="--bad"]').allInnerTexts());
  assert.match((await v.locator('.rail [style*="--bad"]').allInnerTexts()).join(' '), /Gemini Nano is not available/);
  // fake on-device model
  await v.evaluate(() => { window.__nanoIn = []; window.LanguageModel = { availability: async () => 'available', create: async (o) => ({ contextWindow: 3000, contextUsage: 200,
    measureContextUsage: async (t) => Math.ceil(t.length / 4), prompt: async (t, opt) => { window.__nanoIn.push({ len: t.length, schema: !!(opt && opt.responseConstraint), sys: o.initialPrompts[0].role }); return JSON.stringify({ links: [], roles: [], add: [], queries: [{ q: 'nano search', why: 'on device' }] }); }, destroy() {} }) }; });
  await v.click('[data-act="askAI"]'); await v.waitForTimeout(800);
  console.log('nano prompts:', JSON.stringify(await v.evaluate(() => window.__nanoIn)), '| network calls added:', calls.length - before, '| chips:', await v.locator('.rail .chipbtn').allInnerTexts(), '| hint:', await v.locator('.rail .rail-body .row .faint').first().innerText());
  assert.equal(calls.length - before, 0, 'nano used no network'); assert.equal(await v.evaluate(() => window.__nanoIn.length), 1);
  await v.screenshot({ path: 'test/out/8-nano.png' });
  // 5. strict mode blocks every provider, button stays visible but disabled
  await sw.evaluate(() => MM.setPrefs({ strict: true }));
  await v.reload(); await v.waitForTimeout(700); await v.click('[data-act="railTab"][data-r="sugg"]'); await v.waitForTimeout(200);
  console.log('strict viewer button disabled:', await v.locator('.rail button:has-text("Ask AI")').isDisabled());
  let strictErr = ''; try { await v.evaluate(() => MMAI.suggest(MM, 'x')); } catch (e) { strictErr = e.message.split('\n')[0]; }
  console.log('strict suggest:', /PRD-strict/.test(strictErr));
  assert.match(strictErr, /PRD-strict/);
  await sw.evaluate(() => MM.setPrefs({ strict: false }));
  // 6. AI off: Full map button sends you to the side panel AI tab
  await sw.evaluate(() => chrome.storage.local.set({ mailmap_ai_v1: { enabled: false } })); await v.reload(); await v.waitForTimeout(700);
  await p.click('#tabMap'); await p.waitForTimeout(200);
  await v.click('#aiTop'); await v.waitForTimeout(600);
  console.log('panel switched to AI tab:', await p.getAttribute('#tabAI', 'aria-selected'));
  assert.equal(await p.getAttribute('#tabAI', 'aria-selected'), 'true');
  // legacy v0.7 settings migrate
  await sw.evaluate(() => chrome.storage.local.set({ mailmap_ai_v1: { enabled: true, key: 'sk-ant-old-0000' } }));
  console.log('migrated:', JSON.stringify(await v.evaluate(async () => { const s = await MMAI.settings(); return { p: s.provider, k: s.keys.claude.slice(-4) }; })), '| key in export?', JSON.stringify(await sw.evaluate(() => MM.load())).includes('AIza'));
  assert.equal(JSON.stringify(await sw.evaluate(() => MM.load())).includes('AIza'), false); assert.equal(netOther, 0); assert.deepEqual(errors, []);
  console.log('other network', netOther, 'errors', errors); await ctx.close();
  console.log('V8 OK');
})().catch((e) => { console.error(e); process.exit(1); });

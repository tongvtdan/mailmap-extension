const assert = require('node:assert/strict');
const { chromium } = require('playwright'); const path = require('path'); const fs = require('fs');
(async () => {
  const ext = path.resolve('extension');
  const ctx = await chromium.launchPersistentContext('/tmp/claude-0/mmq' + Date.now(), { headless: true, channel: 'chromium', args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
  await ctx.route('https://mail.google.com/**', (r) => r.fulfill({ contentType: 'text/html', body: fs.readFileSync('test/gmail2.html', 'utf8') }));
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker'); const id = sw.url().split('/')[2];
  const errors = [];
  const g = await ctx.newPage(); g.on('pageerror', (e) => errors.push('gmail ' + e.message));
  await g.goto('https://mail.google.com/mail/u/0/#inbox/FMfcgzQXJWxyzABCDEFG'); await g.waitForTimeout(900);
  const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push('panel ' + e.message)); await p.setViewportSize({ width: 400, height: 1000 });
  await p.goto(`chrome-extension://${id}/sidepanel.html`); await p.waitForTimeout(700);
  console.log('thread:', await p.locator('.subject').innerText(), '|', await p.locator('.subject + div').innerText());
  await p.click('[data-act="newMap"]'); await p.waitForTimeout(500);
  let db = await sw.evaluate(() => MM.load());
  const m = db.maps[0]; console.log('map:', m.name, 'keywords:', m.rules.keywords, 'msgs stored:', Object.values(db.threads)[0].messages.length, 'key', Object.keys(db.threads));
  console.log('query:', await p.inputValue('#relQ'));
  assert.deepEqual(m.rules.keywords, ['MKR261118001', '2026709999']); assert.equal(Object.values(db.threads)[0].messages.length, 3); assert.deepEqual(Object.keys(db.threads), ['18d7a1b2c3d4e5f6']);
  assert.equal(await p.inputValue('#relQ'), 'MKR261118001 OR 2026709999');
  await p.screenshot({ path: 'test/out/p-thread.png', fullPage: true });
  await p.click('[data-act="searchRelated"]'); await p.waitForTimeout(1500);
  await p.evaluate(() => window.__mmRefresh()); await p.waitForTimeout(300);
  console.log('list header:', await p.locator('h3').first().innerText(), '| button:', await p.locator('[data-act="addRows"]').innerText());
  assert.match(await p.locator('[data-act="addRows"]').innerText(), /Add 3 threads/);
  await p.screenshot({ path: 'test/out/p-list.png', fullPage: true });
  await p.click('[data-act="addRows"]'); await p.waitForTimeout(500);
  db = await sw.evaluate(() => MM.load());
  console.log('threads:', Object.values(db.threads).map((t) => [t.key, t.roles[m.id], t.messages.length].join(' ')));
  assert.equal(Object.keys(db.threads).length, 4);
  assert.deepEqual(Object.values(db.threads).map((t) => t.roles[m.id]).sort(), ['customer', 'material', 'order', 'subvendor']);
  // link material -> PO and log an item for the viewer
  await sw.evaluate((mid) => MM.update((db) => { MM.addLink(db, mid, '18d7a1b2c3d40bbb', '18d7a1b2c3d4e5f6', 'material for'); MM.addLink(db, mid, '18d7a1b2c3d40ccc', '18d7a1b2c3d4e5f6', 'sub-vendor for'); MM.addLink(db, mid, '18d7a1b2c3d40aaa', '18d7a1b2c3d4e5f6', 'feeds into');
    MM.addItem(db, { mapId: mid, type: 'decision', text: 'Revised PO to 110 pcs processed material', evidence: { threadKey: '18d7a1b2c3d4e5f6', date: '2026-11-24T06:43:00Z' } });
    MM.addItem(db, { mapId: mid, type: 'commitment', text: 'Plating vendor confirms zinc nickel lead time', owner: 'Minh', due: '2026-11-28', evidence: { threadKey: '18d7a1b2c3d40ccc', date: '2026-11-17T10:00:00Z' } }); }), m.id);
  const v = await ctx.newPage(); v.on('pageerror', (e) => errors.push('viewer ' + e.message)); await v.setViewportSize({ width: 1400, height: 760 });
  await v.goto(`chrome-extension://${id}/viewer.html`); await v.waitForTimeout(500);
  for (const k of ['mindmap', 'flow', 'timeline']) { await v.click(`[data-act="view"][data-v="${k}"]`); await v.waitForTimeout(250); await v.screenshot({ path: `test/out/p-${k}.png` }); }
  await v.click('.lane >> nth=0'); await v.waitForTimeout(200); await v.selectOption('#roleIn', 'internal'); await v.waitForTimeout(300);
  db = await sw.evaluate(() => MM.load()); console.log('role changed:', Object.values(db.threads).map((t) => t.roles[m.id]).join(','));
  assert.ok(Object.values(db.threads).some((t) => t.roles[m.id] === 'internal'), 'role changed');
  // reopen thread after collapsed -> expanded: message merge check
  assert.deepEqual(errors, []);
  console.log('errors', errors); await ctx.close();
  console.log('PROJECT OK');
})().catch((e) => { console.error(e); process.exit(1); });

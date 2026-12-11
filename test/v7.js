// v0.7: PRD alignment — Needs review on new reply, resolve by message, follow-up alarms, account isolation, strict mode, delete all
const { chromium } = require('playwright'); const assert = require('assert'); const path = require('path'); const fs = require('fs');
(async () => {
  const ext = path.resolve('extension');
  const ctx = await chromium.launchPersistentContext('/tmp/claude-0/mm7' + Date.now(), { headless: true, channel: 'chromium', args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
  await ctx.route('https://mail.google.com/**', (r) => r.fulfill({ contentType: 'text/html', body: fs.readFileSync('test/gmail.html', 'utf8') }));
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker'); const id = sw.url().split('/')[2];
  const errors = [];
  const g = await ctx.newPage(); g.on('pageerror', (e) => errors.push('gmail ' + e.message));
  await g.goto('https://mail.google.com/mail/u/0/#inbox/FMfcgzQXJWxyzABCDEFG'); await g.waitForTimeout(900);
  const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push('panel ' + e.message)); await p.setViewportSize({ width: 400, height: 1300 });
  await p.goto(`chrome-extension://${id}/sidepanel.html`); await p.waitForTimeout(700);
  await p.click('[data-act="newMap"]'); await p.waitForTimeout(500);
  let db = await sw.evaluate(() => MM.load()); const m = db.maps[0]; const key = Object.keys(db.threads)[0];
  console.log('map account:', m.account); assert.strictEqual(m.account, 'dan@test.com');
  // a map from another mailbox must not show here
  await sw.evaluate(() => MM.update((db) => { const o = MM.createMap(db, 'Other mailbox map'); o.account = 'someone@else.com'; db.settings.lastMapId = db.maps[0].id; }));
  await p.waitForTimeout(300);
  await p.click('#mapManageDetails summary');
  console.log('add-to options:', await p.locator('#addSel option').allInnerTexts().catch(() => []), '| new map button:', await p.locator('[data-act="newMap"]').innerText());
  assert.ok(!(await p.locator('#addSel option').allInnerTexts().catch(() => [])).some((x) => /Other mailbox/.test(x)), 'other mailbox map must stay hidden');
  // commitment waiting -> new inbound reply -> needs review
  await sw.evaluate(({ mid, key }) => MM.update((db) => { const t = db.threads[key]; MM.addItem(db, { mapId: mid, type: 'commitment', text: 'Lee sends print proofs', owner: 'Lee', followUp: '2026-11-20T09:00', evidence: { threadKey: key, messageId: t.messages[0].id, date: '2026-11-19T17:00:00Z' } });
    t.messages.push({ id: 'new1', from: 'lee@printhouse.co', fromName: 'Lee Chen', date: '2026-11-21T09:00:00Z', snippet: 'Proofs attached, please check.' }); }), { mid: m.id, key });
  await p.click('#tabMap'); await p.waitForTimeout(400);
  console.log('panel states:', await p.locator('.item .pill').allInnerTexts());
  assert.ok((await p.locator('.item .pill').allInnerTexts()).includes('Needs review'), 'new reply marks Needs review');
  await p.screenshot({ path: 'test/out/7-panel.png', fullPage: true });
  const v = await ctx.newPage(); v.on('pageerror', (e) => errors.push('viewer ' + e.message)); await v.setViewportSize({ width: 1400, height: 900 });
  await v.goto(`chrome-extension://${id}/viewer.html#${m.id}`); await v.waitForTimeout(700);
  console.log('brief alert:', await v.locator('.bsec.alert h3').innerText().catch(() => 'none'), '| follow-ups:', await v.locator('.bsec h3', { hasText: 'Follow-ups' }).innerText().catch(() => 'none'));
  await v.screenshot({ path: 'test/out/7-brief.png' });
  await v.click('.bsec.alert [data-act="resolveBy"]'); await v.waitForTimeout(400);
  db = await sw.evaluate(() => MM.load()); const it = db.items.find((i) => i.type === 'commitment'); console.log('resolved:', it.status, JSON.stringify(it.resolvedBy)); assert.strictEqual(it.status, 'done'); assert.strictEqual(it.resolvedBy.messageId, 'new1');
  // follow-up alarm for a future time
  await sw.evaluate(({ mid, key }) => MM.update((db) => { MM.addItem(db, { mapId: mid, type: 'commitment', text: 'Chase plating quote', followUp: '2030-01-01T09:00', evidence: { threadKey: key } }); }), { mid: m.id, key });
  await new Promise((r) => setTimeout(r, 1200)); console.log('alarms:', (await sw.evaluate(() => chrome.alarms.getAll())).map((a) => a.name.slice(0, 9)));
  assert.strictEqual((await sw.evaluate(() => chrome.alarms.getAll())).filter((a) => a.name.startsWith('mm:fu:')).length, 1, 'one future follow-up alarm');
  // strict mode strips stored text
  const before = JSON.stringify(await sw.evaluate(() => MM.load())).includes('"cands"');
  await p.reload(); await p.waitForTimeout(600); await p.click('#tabMap'); await p.waitForTimeout(300); await p.click('#strictIn'); await p.waitForTimeout(500);
  const after = JSON.stringify(await sw.evaluate(() => MM.load())).includes('"cands"');
  await p.click('#tabThread'); await p.waitForTimeout(300); console.log('cands before/after strict:', before, after, '| found card in strict:', await p.locator('.sugg.cand').count());
  assert.strictEqual(before, true); assert.strictEqual(after, false); assert.strictEqual(await p.locator('.sugg.cand').count(), 0);
  await p.click('#tabMap'); await p.waitForTimeout(200); await p.click('[data-act="wipe"]'); await p.click('[data-act="wipeYes"]'); await p.waitForTimeout(500);
  db = await sw.evaluate(() => MM.load()); console.log('after wipe maps:', db.maps.length, 'items:', db.items.length);
  assert.strictEqual(db.maps.length, 0); assert.strictEqual(db.items.length, 0);
  // Delete all keeps PRD-strict on, and clears reminders
  assert.strictEqual((await sw.evaluate(() => MM.prefs())).strict, true, 'Delete all must not switch strict mode off');
  assert.strictEqual((await sw.evaluate(() => chrome.alarms.getAll())).filter((a) => a.name.startsWith('mm:fu:')).length, 0);
  // a damaged export (numeric date) imports without breaking the thread
  await sw.evaluate(() => MM.update((db) => { MM.mergeImport(db, { maps: [{ id: 'mx', name: 'Imp' }], threads: { k1: { key: 'k1', subject: 's', mapIds: ['mx'], messages: [{ id: 'a', date: 5, snippet: 'secret text', cands: [{ t: 1 }] }] } } }); }));
  db = await sw.evaluate(() => MM.load()); assert.strictEqual(db.threads.k1.messages[0].date, undefined, 'non-string date dropped on import');
  console.log('errors', errors); await ctx.close();
  assert.deepStrictEqual(errors, []); console.log('V7 OK');
})().catch((e) => { console.error(e); process.exit(1); });

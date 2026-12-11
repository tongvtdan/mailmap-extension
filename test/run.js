const { chromium } = require('playwright');
const path = require('path'); const fs = require('fs');
(async () => {
  const ext = path.resolve('extension'); const out = path.resolve('test/out'); fs.mkdirSync(out, { recursive: true });
  const ctx = await chromium.launchPersistentContext('/tmp/claude-0/mmprofile' + Date.now(), { headless: true, channel: 'chromium',
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
  const errors = [];
  await ctx.route('https://mail.google.com/**', (r) => r.fulfill({ contentType: 'text/html', body: fs.readFileSync('test/gmail.html', 'utf8') }));
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = sw.url().split('/')[2];
  sw.on('console', (m) => console.log('[sw]', m.text()));
  // a map with a domain rule
  await sw.evaluate(() => MM.update((db) => { MM.createMap(db, 'Falcon launch', { domains: ['acme.com'], keywords: [] }); }));
  const g = await ctx.newPage(); g.on('pageerror', (e) => errors.push('gmail: ' + e.message));
  await g.goto('https://mail.google.com/mail/u/0/#inbox/FMfcgzQXJWxyz');
  await g.waitForTimeout(1500);
  let db = await sw.evaluate(() => MM.load());
  const t = Object.values(db.threads)[0];
  console.log('auto-mapped:', t && t.key, t && t.mapIds.length, t && t.addedHow, 'msgs', t && t.messages.length, 'dates', t && t.messages.map((m) => m.date));
  console.log('self emails', db.settings.selfEmails);
  // select text and click the floating pill
  const box = await g.locator('#b2').boundingBox();
  await g.mouse.move(box.x + 2, box.y + 8); await g.mouse.down(); await g.mouse.move(box.x + 180, box.y + 8); await g.mouse.up();
  await g.waitForTimeout(300);
  const pos = await g.evaluate(() => { const h = document.documentElement.lastElementChild; return { top: parseFloat(h.style.top), left: parseFloat(h.style.left), disp: h.style.display }; });
  console.log('pill', pos);
  await g.mouse.click(pos.left + 30, pos.top + 14);
  await g.waitForTimeout(800);
  await g.screenshot({ path: out + '/gmail-toast.png' });
  db = await sw.evaluate(() => MM.load());
  console.log('items:', JSON.stringify(db.items.map((i) => ({ type: i.type, text: i.text, ev: i.evidence.messageId, date: i.evidence.date }))));
  // side panel as a page, pointed at the gmail tab
  const gTabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://mail.google.com/*' }))[0].id);
  const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push('panel: ' + e.message));
  await p.setViewportSize({ width: 380, height: 900 });
  await p.goto(`chrome-extension://${id}/sidepanel.html`);
  await p.evaluate((tid) => { chrome.tabs.query = async () => [{ id: tid, url: 'https://mail.google.com/mail/u/0/' }]; return window.__mmRefresh(); }, gTabId);
  await p.waitForTimeout(500);
  await p.screenshot({ path: out + '/panel-thread.png', fullPage: true });
  // log a commitment through the panel form
  await p.click('button[data-t="commitment"]');
  await p.fill('#capText', 'Lee ships kits to Austin'); await p.fill('#capOwner', 'Lee'); await p.fill('#capDue', '2026-12-03');
  await p.click('button[data-act="capture"]'); await p.waitForTimeout(500);
  // new map from the panel and a link
  await p.click('#tabMap'); await p.waitForTimeout(300);
  const pvSvgCount = await p.locator('#mmPreviewStage svg[role="img"]').count();
  const pvLaneCount = await p.locator('#mmPreviewStage .lane').count();
  const pvScrollW = await p.evaluate(() => document.documentElement.scrollWidth);
  console.log('mindmap preview:', { pvSvgCount, pvLaneCount, pvScrollW });
  if (pvSvgCount !== 1 || pvLaneCount < 1 || pvScrollW > 380) throw new Error('Mind map preview check failed');
  await p.click('[data-act="mmToggleItems"]'); await p.waitForTimeout(150);
  const pvMarkCount = await p.locator('#mmPreviewStage .mark').count();
  if (pvMarkCount < 1) throw new Error('Mind map preview items toggle did not show items');
  await p.screenshot({ path: out + '/panel-map.png', fullPage: true });
  await p.click('[data-act="mmToggleFit"]'); await p.waitForTimeout(100);
  if ((await p.getAttribute('[data-act="mmToggleFit"]', 'aria-pressed')) !== 'false') throw new Error('Fit toggle did not switch to 100%');
  await p.click('[data-act="mmToggleFit"]'); await p.waitForTimeout(100);
  if ((await p.getAttribute('[data-act="mmToggleFit"]', 'aria-pressed')) !== 'true') throw new Error('Fit toggle did not switch back to Fit');
  db = await sw.evaluate(() => MM.load());
  console.log('items now', db.items.length, db.items.map((i) => i.type + ':' + (i.owner || '') + ':' + (i.due || '')).join(' | '));
  // viewer (verify ?view=mindmap deep-link)
  const v = await ctx.newPage(); v.on('pageerror', (e) => errors.push('viewer: ' + e.message));
  await v.setViewportSize({ width: 1280, height: 800 });
  await v.goto(`chrome-extension://${id}/viewer.html?view=mindmap`); await v.waitForTimeout(600);
  if ((await v.getAttribute('[data-act="view"][data-v="mindmap"]', 'aria-pressed')) !== 'true') throw new Error('viewer.html?view=mindmap did not open Mind map view');
  await v.screenshot({ path: out + '/viewer-ext.png' });
  // shortcut path: simulate the command handler logic
  console.log('errors:', errors);
  await ctx.close();
})().catch((e) => { console.error(e); process.exit(1); });

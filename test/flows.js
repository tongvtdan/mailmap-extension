// Thread-to-map UI & flow tests: Add to, Or create new map, Switch to, Also add, Create & switch, Undo, auto-add exclusion, listView
const assert = require('assert');
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

(async () => {
  const ext = path.resolve('extension');
  const out = path.resolve('test/out');
  fs.mkdirSync(out, { recursive: true });
  const ctx = await chromium.launchPersistentContext('/tmp/claude-0/mmflows' + Date.now(), {
    headless: true,
    channel: 'chromium',
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  await ctx.route('https://mail.google.com/**', (r) => r.fulfill({ contentType: 'text/html', body: fs.readFileSync('test/gmail2.html', 'utf8') }));
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = sw.url().split('/')[2];
  const errors = [];

  const g = await ctx.newPage();
  g.on('pageerror', (e) => errors.push('gmail: ' + e.message));
  await g.goto('https://mail.google.com/mail/u/0/#inbox/18d7a1b2c3d4e5f6');
  await g.waitForTimeout(900);

  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push('panel: ' + e.message));
  await p.setViewportSize({ width: 380, height: 920 });
  await p.goto(`chrome-extension://${id}/sidepanel.html`);
  await p.waitForTimeout(700);

  // 1. State A: Unassigned, 0 maps -> "Create map", Enter key creates map and clears #newMap
  assert.strictEqual(await p.locator('[data-act="newMap"]').innerText(), 'Create map');
  await p.fill('#newMap', '839-317129-014_A');
  await p.press('#newMap', 'Enter');
  await p.waitForTimeout(500);

  let db = await sw.evaluate(() => MM.load());
  assert.strictEqual(db.maps.length, 1);
  const mapA = db.maps[0];
  assert.strictEqual(mapA.name, '839-317129-014_A');
  const tKey = Object.keys(db.threads)[0];

  // Stale draft fix + clean State C (collapsed disclosure, no Add buttons)
  assert.strictEqual(await p.locator('#mapManageDetails').getAttribute('open'), null, 'disclosure must be collapsed by default');
  assert.strictEqual(await p.locator('[data-act="addTo"], [data-act="addSel"]').count(), 0, 'no Add buttons when already mapped');
  await p.screenshot({ path: path.join(out, 'flow-mapped.png'), fullPage: true });

  await p.click('#mapManageDetails summary');
  await p.waitForTimeout(150);
  assert.strictEqual(await p.inputValue('#newMap'), '', 'newMap input must be empty after creation (no stale 839-317129-014_A)');
  assert.strictEqual(await p.locator('[data-act="newMap"]').innerText(), 'Create & switch');
  await p.click('#mapManageDetails summary');
  await p.waitForTimeout(150);

  // Log an item & set role to "internal" on mapA to verify move carries both over
  await p.selectOption(`#role_${mapA.id}`, 'internal');
  await p.waitForTimeout(300);
  await p.fill('#capText', 'Cut 110 pcs stainless');
  await p.click('[data-act="capture"]');
  await p.waitForTimeout(400);

  // Create a 2nd map sharing participant lena@buyer.example (1 shared participant)
  await sw.evaluate(() => MM.update((db) => {
    const m2 = MM.createMap(db, 'MTS-Order 715-B38437-001+002');
    m2.account = 'dan@test.com';
    MM.addThreadToMap(db, {
      key: 'other_thread_1',
      subject: 'MTS-Order 715-B38437-001+002',
      account: 'dan@test.com',
      participants: [{ email: 'lena@buyer.example', name: 'Lena Ong' }],
      messages: [
        { id: 'om1', from: 'lena@buyer.example', date: '2026-11-20T10:00:00Z', snippet: 'hi' },
        { id: 'om2', from: 'lena@buyer.example', date: '2026-11-21T10:00:00Z', snippet: 'follow up' },
      ],
    }, m2.id, 'manual');
    db.settings.lastMapId = db.maps[0].id;
  }));
  await p.waitForTimeout(400);

  // Disclosure should show suggested map with Switch to + Also add, and NO duplicate #addSel since only 1 other map exists
  await p.click('#mapManageDetails summary');
  await p.waitForTimeout(150);
  assert.strictEqual(await p.locator('#mapManageDetails [data-act="switchTo"]').innerText(), 'Switch to');
  assert.strictEqual(await p.locator('#mapManageDetails [data-act="alsoAddTo"]').innerText(), 'Also add');
  assert.strictEqual(await p.locator('#addSel').count(), 0, 'sole suggested other map must not duplicate in #addSel');
  const sharedText = await p.locator('#mapManageDetails .suggest .small.muted').innerText();
  assert.strictEqual(sharedText, '1 shared participant', 'shared participants should be deduplicated per email');
  await p.screenshot({ path: path.join(out, 'flow-switch-open.png'), fullPage: true });

  // 2. Switch to mapB -> verify thread, role, logged item move, pill updates, and Undo works
  await p.click('[data-act="switchTo"]');
  await p.waitForTimeout(500);
  db = await sw.evaluate(() => MM.load());
  const mapB = db.maps.find((m) => m.name.startsWith('MTS-Order'));
  assert.deepStrictEqual(db.threads[tKey].mapIds, [mapB.id]);
  assert.strictEqual(db.threads[tKey].roles[mapB.id], 'internal');
  assert.strictEqual(db.items[0].mapId, mapB.id);
  assert.strictEqual(await p.locator('#spMapPill').innerText(), mapB.name);

  // Click Undo -> restores mapA, item, and clears exclusion
  await p.click('.toast-item button:has-text("Undo")');
  await p.waitForTimeout(500);
  db = await sw.evaluate(() => MM.load());
  assert.deepStrictEqual(db.threads[tKey].mapIds, [mapA.id]);
  assert.strictEqual(db.items[0].mapId, mapA.id);

  // Switch again and reload Gmail tab -> auto-add rule on mapA must NOT pull thread back
  await p.click('#mapManageDetails summary');
  await p.waitForTimeout(150);
  await p.click('[data-act="switchTo"]');
  await p.waitForTimeout(500);
  await g.reload();
  await g.waitForTimeout(1000);
  db = await sw.evaluate(() => MM.load());
  assert.deepStrictEqual(db.threads[tKey].mapIds, [mapB.id], 'auto-add must not re-add excluded thread after switch');

  // 3. Secondary "Also add" -> thread belongs to both mapB and mapA
  await p.click('#mapManageDetails summary');
  await p.waitForTimeout(150);
  await p.click('[data-act="alsoAddTo"]');
  await p.waitForTimeout(400);
  db = await sw.evaluate(() => MM.load());
  assert.strictEqual(db.threads[tKey].mapIds.length, 2);

  // 4. Create & switch -> moves thread into newly created map + Undo deletes created map and restores both
  await p.click('#mapManageDetails summary');
  await p.waitForTimeout(150);
  await p.fill('#newMap', 'Project Gamma');
  await p.click('[data-act="newMap"]');
  await p.waitForTimeout(500);
  db = await sw.evaluate(() => MM.load());
  const mapC = db.maps.find((m) => m.name === 'Project Gamma');
  assert(mapC, 'Project Gamma created');
  assert.deepStrictEqual(db.threads[tKey].mapIds, [mapC.id]);
  assert.strictEqual(db.items[0].mapId, mapC.id);

  await p.locator('.toast-item', { hasText: 'Project Gamma' }).locator('button:has-text("Undo")').click();
  await p.waitForTimeout(500);
  db = await sw.evaluate(() => MM.load());
  assert.strictEqual(db.maps.some((m) => m.name === 'Project Gamma'), false, 'Undo of Create & switch must delete empty new map');
  assert.strictEqual(db.threads[tKey].mapIds.length, 2);

  // 5. P02 Detach evidence review (mapB has 1 logged item -> inline #detachConfirm; Cancel, Detach & remove + Undo, Detach & keep; mapA has 0 items -> immediate detach)
  await p.locator('[data-act="unmap"]').first().click();
  await p.waitForSelector('#detachConfirm');
  assert((await p.locator('#detachConfirm').innerText()).includes('1 logged item'), 'detachConfirm should summarize affected item');
  await p.click('#detachConfirm [data-act="cancelUnmap"]');
  await p.waitForTimeout(200);
  assert.strictEqual(await p.locator('#detachConfirm').count(), 0, 'Cancel should dismiss #detachConfirm');
  assert.strictEqual((await sw.evaluate(() => MM.load())).threads[tKey].mapIds.length, 2);

  await p.locator('[data-act="unmap"]').first().click();
  await p.waitForSelector('#detachConfirm');
  await p.click('#detachConfirm [data-act="confirmUnmap"][data-remove-items="1"]');
  await p.waitForTimeout(400);
  db = await sw.evaluate(() => MM.load());
  assert.strictEqual(db.threads[tKey].mapIds.length, 1);
  assert.strictEqual(db.items.length, 0, 'Detach & remove should delete items citing this thread in that map');

  await p.locator('.toast-item', { hasText: 'Removed from' }).locator('button:has-text("Undo")').click();
  await p.waitForTimeout(400);
  db = await sw.evaluate(() => MM.load());
  assert.strictEqual(db.threads[tKey].mapIds.length, 2);
  assert.strictEqual(db.items.length, 1, 'Undo should restore removed items along with thread');

  await p.locator(`[data-act="unmap"][data-map="${mapB.id}"]`).click();
  await p.waitForSelector('#detachConfirm');
  await p.click('#detachConfirm [data-act="confirmUnmap"][data-remove-items="0"]');
  await p.waitForTimeout(300);
  db = await sw.evaluate(() => MM.load());
  assert.strictEqual(db.threads[tKey].mapIds.length, 1);
  assert.strictEqual(db.items.length, 1, 'Detach & keep should preserve logged items');

  // Remove remaining mapA (0 items, 0 links -> detaches immediately with no #detachConfirm)
  await p.locator('[data-act="unmap"]').first().click();
  await p.waitForTimeout(400);

  // Unassigned with 2 maps (both suggested): both show "Add to", no redundant #addSel
  const addToBtns = await p.locator('[data-act="addTo"]').allInnerTexts();
  assert.deepStrictEqual(addToBtns, ['Add to', 'Add to']);
  assert.strictEqual(await p.locator('#addSel').count(), 0, 'no redundant dropdown when every map is already suggested');

  // Add a 3rd un-suggested map -> #addSel + "Add to" appears alongside suggested cards and "Or create new map"
  await sw.evaluate(() => MM.update((db) => { const m3 = MM.createMap(db, 'Archive Project'); m3.account = 'dan@test.com'; }));
  await p.waitForTimeout(400);
  assert.strictEqual(await p.locator('[data-act="addSel"]').innerText(), 'Add to');
  assert.strictEqual(await p.locator('[data-act="newMap"]').innerText(), 'Create new map');
  const suggestVal = await p.locator('#newMap').getAttribute('data-suggest');
  assert(suggestVal && suggestVal.length > 0, 'newMap should carry data-suggest');
  assert.strictEqual(await p.inputValue('#newMap'), '');
  await p.focus('#newMap');
  await p.press('#newMap', 'Tab');
  assert.strictEqual(await p.inputValue('#newMap'), suggestVal, 'first Tab fills #newMap from data-suggest');
  assert.strictEqual(await p.evaluate(() => document.activeElement && document.activeElement.id), 'newMap', 'focus stays on #newMap after accepting placeholder');
  await p.press('#newMap', 'Tab');
  assert.notStrictEqual(await p.evaluate(() => document.activeElement && document.activeElement.id), 'newMap', 'second Tab moves focus normally');
  await p.fill('#newMap', '');
  assert.strictEqual(await p.locator('.divider-or').innerText(), 'OR');
  await p.screenshot({ path: path.join(out, 'flow-unassigned.png'), fullPage: true });

  // Verify no horizontal overflow on side panel
  const scrollW = await p.evaluate(() => document.documentElement.scrollWidth);
  assert(scrollW <= 380, `Expected no horizontal overflow, got ${scrollW}`);

  // 6. List view shows "in “<Other Map>”" when a search result belongs to a different map
  await sw.evaluate((mid) => MM.update((db) => {
    MM.addThreadToMap(db, {
      key: '18d7a1b2c3d40bbb',
      subject: 'Material for MKR261118001 - SS304 round bar',
      account: 'dan@test.com',
      participants: [{ email: 'th@metals.example', name: 'Tom' }],
      messages: [],
    }, mid, 'manual');
    db.settings.lastMapId = db.maps[0].id;
  }), mapB.id);
  await g.goto('https://mail.google.com/mail/u/0/#search/MKR261118001');
  await g.waitForTimeout(1000);
  await p.evaluate(() => window.__mmRefresh());
  await p.waitForTimeout(400);
  const listTexts = await p.locator('.lrow').allInnerTexts();
  assert(listTexts.some((txt) => txt.includes(`in “${mapB.name}”`)), 'listView should badge threads belonging to another map');

  // 7. P03 Start related email: compose intent -> cross-account mismatch guard -> match & bind on sent thread -> link created + undo
  await g.goto('https://mail.google.com/mail/u/0/#inbox/FMfcgzQXJWxyzABCDEFG');
  await g.waitForTimeout(800);
  await p.evaluate(() => window.__mmRefresh());
  await p.waitForTimeout(300);
  await sw.evaluate(({ mid, key }) => MM.update((db) => {
    MM.addThreadToMap(db, { key, subject: 'Re: MTS-Order', account: 'dan@test.com', messages: [] }, mid, 'manual');
  }), { mid: mapB.id, key: tKey });
  await p.evaluate(() => window.__mmRefresh());
  await p.waitForTimeout(300);
  await p.click('#startRelatedDetails summary');
  await p.waitForSelector('#srSubject');
  await p.fill('#srSubject', 'Follow-up on plating spec');
  await p.fill('#srTo', 'plating@vendor.example');
  await p.selectOption('#srLabel', 'branched from');
  await p.evaluate(() => {
    chrome.tabs.create = (o) => { window.__openedCompose = o.url; return Promise.resolve({ id: 999 }); };
  });
  await p.click('#startRelatedDetails [data-act="startRelatedEmail"]');
  await p.waitForTimeout(400);
  const openedUrl = await p.evaluate(() => window.__openedCompose);
  assert(openedUrl && openedUrl.includes('https://mail.google.com/mail/') && openedUrl.includes('view=cm') && openedUrl.includes('plating%40vendor.example'), 'composeGmailUrl opened: ' + openedUrl);
  db = await sw.evaluate(() => MM.load());
  assert.strictEqual(db.pendingComposes.length, 1, 'pendingCompose should be stored');
  const pcId = db.pendingComposes[0].id;
  // Cross-account thread must never match pending compose
  const foreignMatch = await sw.evaluate(async () => {
    const d = await MM.load();
    return MM.matchPendingCompose(d, { key: '18d7a1b2c3d40fff', subject: 'Follow-up on plating spec', account: 'other@example.com' });
  });
  assert.strictEqual(foreignMatch, null, 'cross-account thread must not match pending compose');
  // Simulate opening newly sent thread on dan@test.com with matching subject & current timestamp
  await g.evaluate(() => {
    document.title = 'Follow-up on plating spec - dan@test.com - Gmail';
    const h2 = document.querySelector('h2.hP') || document.querySelector('[role="main"] h2');
    if (h2) {
      h2.textContent = 'Follow-up on plating spec';
      h2.setAttribute('data-thread-perm-id', 'thread-f:' + BigInt('0x18d7a1b2c3d40ccc').toString());
      h2.setAttribute('data-legacy-thread-id', '18d7a1b2c3d40ccc');
    }
    const nowStr = new Date().toUTCString();
    document.querySelectorAll('#main span.g3').forEach((el) => el.setAttribute('title', nowStr));
    const mEl = document.querySelector('#main [data-legacy-message-id]');
    if (mEl) mEl.setAttribute('data-legacy-message-id', 'msg_sent_001');
  });
  await p.evaluate(() => window.__mmRefresh());
  await p.waitForSelector('#pendingComposeBanner');
  await p.click(`#pendingComposeBanner [data-act="bindPendingCompose"][data-id="${pcId}"]`);
  await p.waitForTimeout(400);
  db = await sw.evaluate(() => MM.load());
  assert.strictEqual(db.pendingComposes.length, 0, 'binding should consume pendingCompose');
  assert(db.threads['18d7a1b2c3d40ccc'] && db.threads['18d7a1b2c3d40ccc'].mapIds.includes(mapB.id), 'bound thread must join mapB');
  assert.strictEqual(db.threads['18d7a1b2c3d40ccc'].addedHow[mapB.id], 'compose', 'addedHow should record compose');
  assert(db.links.some((l) => l.mapId === mapB.id && ((l.a === tKey && l.b === '18d7a1b2c3d40ccc') || (l.a === '18d7a1b2c3d40ccc' && l.b === tKey)) && l.label === 'branched from'), 'binding should create requested link to source thread');

  assert.strictEqual(errors.length, 0, 'Page errors: ' + errors.join('; '));
  console.log('flows: all assertions passed');
  await ctx.close();
})().catch((e) => { console.error(e); process.exit(1); });

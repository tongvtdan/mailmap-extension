// Quick log: rail composer (map + thread) and modal, in the standalone viewer build
const assert = require('assert');
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
(async () => {
  fs.mkdirSync('test/out', { recursive: true });
  const b = await chromium.launch(); const errors = [];
  const html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>' + fs.readFileSync('dist/artifact/mailmap.html', 'utf8') + '</body></html>';
  fs.writeFileSync('test/out/quicklog-wrapped.html', html);
  const url = 'file://' + path.resolve('test/out/quicklog-wrapped.html');
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } }); p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(url); await p.waitForTimeout(400);
  const db = () => p.evaluate(() => JSON.parse(localStorage.getItem('mailmap_db_v1')));
  const last = async () => { const d = await db(); return d.items[d.items.length - 1]; };
  const before = (await db()).items.length;

  // 1. Ledger composer: 4 types, empty submit shows accessible error
  assert.strictEqual(await p.locator('#railLogForm [data-act="log"]').count(), 4, 'four log types');
  await p.click('#railLogForm button[type="submit"]');
  assert.strictEqual(await p.getAttribute('#railCapText', 'aria-invalid'), 'true');
  assert.ok(await p.locator('#railLogErr').isVisible(), 'error visible');
  assert.strictEqual(await p.evaluate(() => document.activeElement.id), 'railCapText');

  // 2. Map-level note: no evidence, Map badge, Notes filter
  await p.click('#railLogForm [data-act="log"][data-t="note"]');
  await p.fill('#railCapText', 'Kickoff call recorded on shared drive');
  await p.click('#railLogForm button[type="submit"]'); await p.waitForTimeout(300);
  let it = await last();
  assert.strictEqual(it.type, 'note'); assert.ok(!it.evidence, 'map-level note has no evidence');
  await p.click('[data-act="filter"][data-f="note"]');
  assert.ok((await p.locator('.rail .item', { hasText: 'Kickoff call recorded' }).locator('.pill', { hasText: 'Map' }).count()) === 1, 'Map badge');
  await p.click('[data-act="filter"][data-f="all"]');

  // 3. Commitment to a specific thread with owner and quick date
  await p.click('#railLogForm [data-act="log"][data-t="commitment"]');
  await p.selectOption('#railLogTarget', 's3');
  await p.fill('#railCapText', 'Send revised proofs');
  await p.fill('#ownerIn', 'Lee');
  await p.click('[data-act="pickRailDue"] >> nth=0');
  await p.click('#railLogForm button[type="submit"]'); await p.waitForTimeout(300);
  it = await last();
  assert.strictEqual(it.type, 'commitment'); assert.strictEqual(it.evidence.threadKey, 's3');
  assert.strictEqual(it.owner, 'Lee'); assert.ok(/^\d{4}-\d\d-\d\d$/.test(it.due), 'due set');

  // 4. Thread inspector: defaults to thread, freeform question, use selection
  await p.click('[data-act="view"][data-v="timeline"]'); await p.waitForTimeout(150);
  await p.click('.lane >> nth=1'); await p.waitForTimeout(250);
  const tk = await p.inputValue('#railLogTarget');
  assert.ok(tk, 'target defaults to open thread');
  await p.click('#railLogForm [data-act="log"][data-t="question"]');
  await p.fill('#railCapText', 'Who signs off the proofs?');
  await p.click('#railLogForm button[type="submit"]'); await p.waitForTimeout(300);
  it = await last();
  assert.strictEqual(it.type, 'question'); assert.strictEqual(it.evidence.threadKey, tk);
  await p.evaluate(() => { const el = document.querySelector('.msg .snip'); const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
  await p.click('[data-act="useRailSel"]');
  assert.ok((await p.inputValue('#railCapText')).length > 3, 'selection copied into draft');
  await p.click('#railLogForm [data-act="log"][data-t="decision"]');
  await p.click('#railLogForm button[type="submit"]'); await p.waitForTimeout(300);
  it = await last();
  assert.strictEqual(it.type, 'decision'); assert.ok(it.evidence.quote, 'evidence quote kept');
  // one-click selection log still works with empty draft
  await p.evaluate(() => { const el = document.querySelector('.msg .snip'); const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
  await p.click('#railLogForm [data-act="log"][data-t="note"]'); await p.waitForTimeout(300);
  it = await last();
  assert.strictEqual(it.type, 'note'); assert.ok(it.evidence.quote);

  // 5. Modal: rail collapsed, L shortcut, Ctrl+Enter
  await p.click('[data-act="back"]'); await p.waitForTimeout(150);
  await p.click('#railToggleBtn'); await p.waitForTimeout(150);
  const n = (await db()).items.length;
  await p.locator('body').click({ position: { x: 5, y: 5 } });
  await p.keyboard.press('l'); await p.waitForTimeout(200);
  assert.ok(await p.locator('#quickLogDlg').evaluate((d) => d.open), 'modal opens with L');
  assert.strictEqual(await p.inputValue('#qlTarget'), '', 'defaults to map in ledger');
  await p.click('#quickLogDlg [data-act="qlType"][data-t="decision"]');
  await p.fill('#qlText', 'Ship by sea freight');
  await p.keyboard.press('Control+Enter'); await p.waitForTimeout(400);
  assert.ok(!(await p.locator('#quickLogDlg').evaluate((d) => d.open)), 'modal closed');
  assert.strictEqual((await db()).items.length, n + 1);
  it = await last(); assert.strictEqual(it.type, 'decision'); assert.ok(!it.evidence);
  assert.ok(await p.locator('.toast-item').count() >= 1, 'toast shown');
  // empty modal submit shows error
  await p.click('#quickLogBtn'); await p.waitForTimeout(150);
  await p.click('#qlSubmit');
  assert.strictEqual(await p.getAttribute('#qlText', 'aria-invalid'), 'true');
  await p.keyboard.press('Escape'); await p.waitForTimeout(150);
  // 5b. Edit form includes Delete action and removes item with Undo toast
  await p.click('#railToggleBtn'); await p.waitForTimeout(150);
  const beforeDel = (await db()).items.length;
  await p.locator('.rail .item [data-act="editItem"]').first().click(); await p.waitForTimeout(150);
  assert.strictEqual(await p.locator('.rail .item .edit-stack [data-act="delItem"]').count(), 1, 'Delete in edit form');
  await p.click('.rail .item .edit-stack [data-act="delItem"]'); await p.waitForTimeout(300);
  assert.strictEqual((await db()).items.length, beforeDel - 1, 'item deleted from edit form');
  assert.ok((await p.locator('.toast-item button', { hasText: 'Undo' }).count()) >= 1, 'Undo toast shown');
  await p.click('#railToggleBtn'); await p.waitForTimeout(150);

  await p.click('[data-act="view"][data-v="kanban"]'); await p.waitForTimeout(200);
  assert.ok((await p.locator('.kcol[data-col="note"]').count()) === 1, 'Notes column');
  assert.ok((await db()).items.length > before);
  await p.screenshot({ path: 'test/out/quicklog-desktop.png' });

  // 6. Phone: no overflow with composer or modal
  const ph = await b.newPage({ viewport: { width: 400, height: 900 }, colorScheme: 'dark' }); ph.on('pageerror', (e) => errors.push(e.message));
  await ph.goto(url); await ph.waitForTimeout(400);
  assert.ok((await ph.evaluate(() => document.documentElement.scrollWidth)) <= 400, 'phone rail overflow');
  await ph.click('#quickLogBtn'); await ph.waitForTimeout(200);
  assert.ok((await ph.evaluate(() => document.documentElement.scrollWidth)) <= 400, 'phone modal overflow');
  await ph.screenshot({ path: 'test/out/quicklog-phone.png' });

  assert.deepStrictEqual(errors, []);
  console.log('QUICKLOG OK'); await b.close();
})().catch((e) => { console.error(e); process.exit(1); });

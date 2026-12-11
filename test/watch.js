// A Gmail list row can change in place while the side panel is closed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const ext = path.resolve('extension');
  const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium',
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
  try {
    const key = '18d7a1b2c3d4e5f6';
    const fixture = fs.readFileSync('test/gmail2.html', 'utf8')
      .replace("h.startsWith('#search')", "h === '#inbox'");
    await ctx.route('https://mail.google.com/**', (r) => r.fulfill({ contentType: 'text/html', body: fixture }));
    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
    const base = sw.url().replace(/background\.js$/, '');
    const g = await ctx.newPage();
    await g.goto('https://mail.google.com/mail/u/0/#all/' + key);
    const panel = await ctx.newPage();
    await panel.goto(base + 'sidepanel.html');
    await panel.locator('[data-act=newMap]').click();
    await panel.locator('#tabMap').click();
    const toggle = panel.getByLabel('Watch this map', { exact: true });
    assert.equal(await toggle.isChecked(), false);
    await panel.locator('#strictIn').check();
    const viewer = await ctx.newPage();
    await viewer.goto(base + 'viewer.html');
    const fullWatch = viewer.getByRole('checkbox', { name: 'Watch this map', exact: true });
    await fullWatch.waitFor();
    assert.equal(await fullWatch.isChecked(), false);
    await fullWatch.check();
    await panel.locator('#watchMap:checked').waitFor();
    await viewer.reload();
    await viewer.locator('#watchMap:checked').waitFor();
    const state = () => sw.evaluate(async (key) => {
      const db = await MM.load();
      const t = db.threads[key];
      return { watch: db.maps[0].watchRows, messages: t.messages,
        item: db.items.length ? MM.itemState(db, db.items[0]).state : null };
    }, key);
    await sw.evaluate((key) => MM.update((db) => MM.addItem(db, { mapId: db.maps[0].id, type: 'commitment',
      text: 'Await the signed order', evidence: { threadKey: key, date: db.threads[key].lastDate } })), key);
    await panel.close();
    await g.evaluate(() => { location.hash = '#inbox'; });
    const count = g.locator('span.bx0').first();
    await count.waitFor();
    async function until(check) {
      for (let i = 0; i < 75; i++) {
        const s = await state();
        if (check(s)) return s;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw Error('Observed state did not match: ' + JSON.stringify(await state()));
    }
    const before = await until((s) => s.watch?.[key]?.count === 11);
    assert.deepEqual(Object.keys(before.watch), [key]);
    assert.equal(before.watch[key].pending, false);
    assert.equal(before.item, 'waiting');

    await g.evaluate(() => {
      document.title = 'Contact dan@test.com - other@test.com - Gmail';
      document.querySelector('span.bx0').firstChild.data = '(12)';
    });
    await g.waitForTimeout(850);
    assert.deepEqual((await state()).watch, before.watch);

    await g.evaluate(() => {
      document.title = 'Inbox - dan@test.com - Gmail';
      document.querySelector('td.xW span').title = 'Thu, Nov 26, 2026, 1:00 PM';
    });
    const flagged = await until((s) => s.watch[key]?.pending);
    assert.equal(flagged.watch[key].count, 12);
    assert.deepEqual(flagged.messages, before.messages);
    assert.equal(flagged.item, 'waiting');
    await viewer.getByRole('heading', { name: 'New activity · 1' }).waitFor();
    const [opened] = await Promise.all([
      ctx.waitForEvent('page'),
      viewer.getByRole('link', { name: 'Open thread', exact: true }).click(),
    ]);
    await opened.locator('h2.hP').waitFor();
    await g.waitForTimeout(800);
    assert.equal((await state()).watch[key].pending, true, 'stale thread render must keep flag');

    await opened.evaluate(() => {
      document.querySelector('[role=list]').insertAdjacentHTML('beforeend',
        '<div role="listitem"><div data-legacy-message-id="reply1"><span class="gD" email="vendor@example.com">Vendor</span>' +
        '<span class="g3" title="Thu, Nov 26, 2026, 1:00 PM"></span><div class="a3s">Here is the signed order.</div></div></div>');
    });
    const captured = await until((s) => !s.watch[key].pending && s.item === 'review' && s.messages.filter((m) => m.id === 'reply1').length === 1);
    assert.equal(captured.messages.find((m) => m.id === 'reply1').snippet, undefined);
    await viewer.getByRole('heading', { name: 'New activity · 1' }).waitFor({ state: 'detached' });
    await opened.close();

    // Replaying the same list snapshot must not recreate the flag.
    await g.evaluate(() => {
      LIST[0][4] = 'Thu, Nov 26, 2026, 1:00 PM'; LIST[0][6] = 12;
      render();
    });
    await count.waitFor();
    await g.waitForTimeout(800);
    assert.equal((await state()).watch[key].pending, false);
    // A count change that only edits the text node must still be seen.
    await g.evaluate(() => { document.querySelector('span.bx0').firstChild.data = '(13)'; });
    await until((s) => s.watch[key]?.count === 13 && s.watch[key].pending);
    const panel2 = await ctx.newPage();
    await panel2.goto(base + 'sidepanel.html');
    await panel2.locator('#tabMap').click();
    await panel2.getByLabel('Watch this map', { exact: true }).uncheck();
    await until((s) => !s.watch);
    await viewer.locator('#watchMap:not(:checked)').waitFor();
    await count.evaluate((el) => { el.textContent = '13'; });
    await g.waitForTimeout(800);
    assert.equal((await state()).watch, undefined);
    console.log('WATCH OK');
  } finally {
    await ctx.close();
  }
})().catch((err) => { console.error(err); process.exitCode = 1; });

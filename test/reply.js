// Exact-message replies through the installed extension, with all Gmail requests served locally.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const threadKey = '18d7a1b2c3d4e5f6';
const account = 'dan@test.example';
const messageId = '1234567890abcd02';
const url = 'https://mail.google.com/mail/u/1/#all/' + threadKey;
// Use ?authuser=<email> so sign-in order can't send a reply to the wrong account and Workspace accounts don't 404
const mailboxUrl = 'https://mail.google.com/mail/?authuser=' + account + '#all/' + threadKey;
const people = ['buyer@test.example', 'vendor@test.example', 'shipper@test.example'];
const messages = people.map((from, index) => ({
  id: '1234567890abcd0' + (index + 1), from, date: '2026-11-2' + index + 'T08:00:00Z'
}));

function fixture(mode) {
  const rows = messages.map(({ id, from }) => {
    const target = id === messageId;
    const key = target && mode === 'missing' ? 'deadbeef' : id;
    const menu = target && mode === 'menu';
    const collapsed = target && mode === 'collapsed';
    const direct = target && mode === 'spoof' ? '' : '<button aria-label="Reply">Reply</button>';
    return `<article role="listitem"><div data-legacy-message-id="${key}" data-from="${from}">
      <span class="gD" email="${from}">${from}</span>
      ${collapsed ? '<button aria-label="Expand message" aria-expanded="false">Expand message</button>' : ''}
      <div class="header" ${collapsed ? 'hidden' : ''}>
        ${menu ? '<button aria-label="Reply all">Reply all</button><button aria-label="More" aria-controls="options">More</button>' : direct}
        <div class="a3s"><button aria-label="Reply" id="decoy-${key}">Reply</button></div>
      </div></div></article>`;
  });
  if (mode === 'ambiguous') rows.push(rows[1]);
  return `<!doctype html><title>Contact ${account} - ${mode === 'wrong-account' ? 'other@test.example' : account} - Gmail</title>
    <main role="main"><h2 class="hP" data-legacy-thread-id="${mode === 'wrong-thread' ? 'deadbeef' : threadKey}">Shipping</h2>
    ${rows.join('')}</main>
    <div hidden role="menu" id="options"><button role="menuitem">Reply</button></div>
    ${mode === 'existing-editor' ? '<div role="textbox" contenteditable="true">Unfinished draft</div>' : ''}
    <script>
    window.actions = [];
    let menuOwner;
    document.addEventListener('click', event => {
      const el = event.target;
      const msg = el.closest('[data-from]');
      if (el.matches('[aria-expanded="false"]')) {
        msg.querySelector('.header').hidden = false;
        el.remove();
      } else if (el.matches('[aria-label=More]')) {
        menuOwner = msg;
        document.querySelector('#options').hidden = false;
      } else if (el.closest('.a3s')) {
        actions.push('email-body');
      } else if (el.matches('[aria-label="Reply all"]')) {
        actions.push('reply-all');
      } else if (el.matches('[aria-label=Reply], [role=menuitem]')) {
        const target = msg || menuOwner;
        actions.push(target.dataset.legacyMessageId);
        const row = target.closest('article');
        row.insertAdjacentHTML('beforeend', '<div role="textbox" contenteditable="true" data-recipient="' + target.dataset.from + '"></div>');
      }
    });
    </script>`;
}

(async () => {
  const ext = path.resolve('extension');
  const ctx = await chromium.launchPersistentContext('', { channel: 'chromium', headless: true,
    args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
  try {
    let mode = 'direct';
    await ctx.route('https://mail.google.com/**', route => route.fulfill({ contentType: 'text/html', body: fixture(mode) }));
    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
    const viewerUrl = sw.url().replace('background.js', 'viewer.html');
    const mapId = await sw.evaluate(async t => {
      await chrome.storage.local.set({ mailmap_prefs_v1: { strict: true } });
      return MM.update(db => {
        const m = MM.createMapFromThread(db, t, 'Reply test');
        MM.addItem(db, { mapId: m.id, type: 'commitment', text: 'Confirm ETA',
          evidence: { threadKey: t.key, messageId: t.messages[1].id } });
        return m.id;
      });
    }, { key: threadKey, account, url, source: 'gmail', subject: 'Shipping', participants: [], messages });
    const viewer = await ctx.newPage();
    await viewer.goto(viewerUrl + '?view=timeline#' + mapId);
    await viewer.locator('.lane').first().click();
    const button = viewer.locator(`[data-mid="${messageId}"] [data-act=replyInGmail]`);
    await button.waitFor({ state: 'attached' });
    await viewer.evaluate(() => chrome.tabs.onCreated.addListener(tab => {
      window.requestedReplyUrl = tab.pendingUrl || tab.url;
    }));
    const original = await sw.evaluate(async () => (await MM.load()).items);
    for (mode of ['direct', 'menu', 'collapsed', 'wrong-account']) {
      const before = ctx.pages().length;
      // Resolve and double-click the attached control in one browser task. Storage
      // events can replace the drawer between Playwright resolving a handle and using it.
      const [gmail] = await Promise.all([ctx.waitForEvent('page'), viewer.evaluate(id => {
        const current = document.querySelector(`[data-mid="${id}"] [data-act=replyInGmail]`);
        if (!current || current.disabled) throw new Error('Reply button unavailable');
        current.click(); current.click();
      }, messageId)]);
      // Chromium may start an extension-created tab before Playwright attaches its route.
      // DNS is disabled. Repeat the requested navigation on the attached tab to serve the fixture.
      assert.equal(await viewer.evaluate(() => window.requestedReplyUrl), mailboxUrl);
      if (!(await gmail.locator('main article').count())) await gmail.goto(mailboxUrl);
      if (mode === 'wrong-account') {
        await viewer.getByRole('status').filter({ hasText: 'Check the mailbox' }).last().waitFor();
        assert.equal(await gmail.locator('[role=textbox]').count(), 0);
        assert.deepEqual(await gmail.evaluate(() => actions), []);
      } else {
        try { await gmail.locator('[role=textbox]').waitFor({ timeout: 12000 }); } catch (error) {
          console.error(mode, await gmail.evaluate(() => ({ actions: window.actions, fixtureLoaded: !!document.querySelector('main article') })),
            await viewer.locator('#toastRegion').innerText());
          throw error;
        }
        assert.equal(await gmail.locator('[role=textbox]').getAttribute('data-recipient'), people[1]);
        assert.deepEqual(await gmail.evaluate(() => actions), [messageId]);
      }
      await viewer.waitForFunction(id => document.querySelector(`[data-mid="${id}"] [data-act=replyInGmail]`)?.disabled === false, messageId);
      assert.equal(ctx.pages().length, before + 1);
      await gmail.close();
    }
    assert.deepEqual(await sw.evaluate(async () => (await MM.load()).items), original);

    for (mode of ['wrong-thread', 'ambiguous', 'missing', 'spoof', 'existing-editor']) {
      const gmail = await ctx.newPage();
      await gmail.goto(url);
      const result = await viewer.evaluate(async ({ account, threadKey, messageId }) => {
        const [tab] = await chrome.tabs.query({ url: 'https://mail.google.com/*' });
        return chrome.tabs.sendMessage(tab.id, { type: 'mm:openReply', account, threadKey, messageId, deadline: Date.now() + 400 });
      }, { account, threadKey, messageId });
      assert.deepEqual(result, { ok: false }, mode);
      assert.deepEqual(await gmail.evaluate(() => actions), [], mode);
      if (mode === 'existing-editor') assert.equal(await gmail.locator('[role=textbox]').innerText(), 'Unfinished draft');
      await gmail.close();
    }
    // A standalone copy with genuine Gmail IDs still offers navigation only.
    const snapshot = await sw.evaluate(() => MM.load());
    Object.assign(snapshot.threads[threadKey], { source: 'gmail', account, messages });
    const standalone = await ctx.newPage();
    await standalone.goto('file://' + path.resolve('dist/artifact/mailmap.html') + '?view=timeline');
    await standalone.evaluate(db => MM.save(db), snapshot);
    await standalone.reload();
    await standalone.locator('.lane').first().click();
    assert.equal(await standalone.locator('[data-act=replyInGmail]').count(), 0);
    await standalone.getByRole('link', { name: 'Open in Gmail ↗', exact: true }).first().waitFor();
    await standalone.close();

    for (const edit of [{ source: 'mbox' }, { source: 'sample' }, { account: null }, { preview: true },
      { messages: [{ id: 'c:list:' + threadKey }] }]) {
      await sw.evaluate(({ threadKey, account, messages }) => MM.update(db => {
        MM.upsertThread(db, { key: threadKey, source: 'gmail', account, messages });
      }), { threadKey, account, messages });
      await button.waitFor({ state: 'attached' });
      await sw.evaluate(({ threadKey, edit }) => MM.update(db => Object.assign(db.threads[threadKey], edit)), { threadKey, edit });
      await viewer.waitForFunction(() => !document.querySelector('[data-act=replyInGmail]'));
      assert.equal(await viewer.getByRole('link', { name: 'Open in Gmail ↗', exact: true }).count() > 0, true);
    }
    console.log('PASS exact-message reply, reply-all default, collapsed message, duplicate clicks, account isolation, fallbacks and strict mode');
  } finally { await ctx.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

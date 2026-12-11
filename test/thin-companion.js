// Playwright end-to-end tests for thin in-inbox companions (Wave 3 / T7):
// Part A: Thin Gmail Chrome Extension companion card + deep-link to Standalone Order Companion Hub.
// Part B: Microsoft Office.js Outlook Add-in taskpane + NAA/ItemChanged + account isolation + PRD-strict + auth_revoked.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.png': 'image/png',
};

function startStaticServer(rootDir) {
  const root = path.resolve(rootDir);
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
      const rel = reqPath.replace(/^\/+/, '');
      const full = path.resolve(root, rel);
      if (full !== root && !full.startsWith(root + path.sep)) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      fs.readFile(full, (err, buf) => {
        if (err) {
          res.writeHead(404).end('Not Found');
          return;
        }
        const ext = path.extname(full).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(buf);
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

(async () => {
  const extension = path.resolve('extension');
  const { server, port } = await startStaticServer('.');
  const ctx = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 820 },
    args: [
      `--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1`,
      '--disable-extensions-except=' + extension,
      '--load-extension=' + extension,
    ],
  });

  try {
    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
    const extId = sw.url().split('/')[2];
    const errors = [];

    // Part A: Thin Gmail Chrome Extension Companion
    await ctx.route('https://mail.google.com/**', (r) => r.fulfill({
      contentType: 'text/html',
      body: fs.readFileSync('test/gmail.html', 'utf8'),
    }));

    const gPage = await ctx.newPage();
    gPage.on('pageerror', (e) => errors.push('gmail: ' + e.message));
    await gPage.goto('https://mail.google.com/mail/u/0/#inbox/18d7a1b2c3d4e5f6');
    await gPage.waitForTimeout(800);
    const gTabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://mail.google.com/*' }))[0].id);

    const seededMapId = await sw.evaluate(async () => {
      let mapId = '';
      await MM.update((db) => {
        Object.assign(db, MM.emptyDb(), { settings: Object.assign(MM.emptyDb().settings, { sampleDismissed: true }) });
        const acct = 'dan@test.com';
        const m = MM.createMap(db, 'PO-7701 Enclosure <img src=x onerror="window.__xss=1">', { domains: [], keywords: ['PO-7701'] });
        m.account = acct;
        mapId = m.id;
        MM.addThreadToMap(db, {
          key: '18d7a1b2c3d4e5f6',
          account: acct,
          subject: 'Re: Falcon launch kit quote',
          url: 'https://mail.google.com/mail/u/dan@test.com/#all/18d7a1b2c3d4e5f6',
          participants: [{ email: 'lee@printhouse.co', name: 'Lee Chen' }, { email: acct, name: 'Dan' }],
          messages: [
            { id: '18d7a1b2c3d40001', messageId: '<g1@printhouse.co>', from: 'lee@printhouse.co', date: '2026-11-17T09:02:00Z', snippet: 'Tolerance +-0.05 mm' },
            { id: '18d7a1b2c3d40002', messageId: '<g2@acme.com>', from: 'ana@acme.com', date: '2026-11-19T16:40:00Z', snippet: 'Tolerance +-0.15 mm' },
          ],
        }, m.id, 'live');
        db.orderAudit[m.id] = {
          schema: 'mailmap-order-audit/1',
          account: acct,
          coverage: 'Readable attachments: 1 of 2 (1 ocr_needed)',
          alerts: [{
            id: acct + '|tolerance_conflict|1',
            type: 'tolerance_conflict',
            severity: 'high',
            status: 'open',
            source: 'rules',
            values: ['±0.05mm <script>window.__xss=2</script>', '±0.15mm'],
            sides: [
              { threadKey: '18d7a1b2c3d4e5f6', messageId: '18d7a1b2c3d40001', quote: 'Tolerance ±0.05 mm', date: '2026-11-17', filename: 'spec.pdf' },
              { threadKey: '18d7a1b2c3d4e5f6', messageId: '18d7a1b2c3d40002', quote: 'Revised ±0.15 mm', date: '2026-11-19' },
            ],
          }],
          drafts: [{
            id: acct + '|drift|1',
            kind: 'drift',
            status: 'draft',
            to: ['lee@printhouse.co'],
            subject: 'Re: PO-7701 tolerance',
            body: 'Please confirm ±0.05mm vs ±0.15mm.',
            threadKey: '18d7a1b2c3d4e5f6',
            inReplyTo: '18d7a1b2c3d40001',
            evidence: [],
          }],
        };
        db.settings.lastMapId = m.id;
      });
      return mapId;
    });

    const sp = await ctx.newPage();
    sp.on('pageerror', (e) => errors.push('sidepanel: ' + e.message));
    await sp.setViewportSize({ width: 380, height: 900 });
    await sp.goto(`chrome-extension://${extId}/sidepanel.html`);
    await sp.evaluate((tid) => {
      chrome.tabs.query = async () => [{ id: tid, url: 'https://mail.google.com/mail/u/0/#inbox/18d7a1b2c3d4e5f6' }];
      return window.__mmRefresh();
    }, gTabId);

    const card = sp.locator('#orderCompanionCard');
    await card.waitFor();
    const cardTxt = await card.innerText();
    assert.match(cardTxt, /Order Companion · PO-7701 Enclosure/i);
    assert.match(cardTxt, /1 open risk/);
    assert.match(cardTxt, /Tolerance conflict/);
    assert.match(cardTxt, /1 ocr_needed/);
    assert.match(cardTxt, /1 suggested draft/);
    assert.strictEqual(await sp.evaluate(() => window.__xss), undefined);
    const spScrollW = await sp.evaluate(() => document.documentElement.scrollWidth);
    assert(spScrollW <= 380, `Sidepanel card overflow at 380px: ${spScrollW}`);

    // PRD-strict hides risk values and drafts in #orderCompanionCard
    await sp.evaluate(() => MM.setPrefs({ strict: true }));
    await card.getByText(/PRD-strict mode hides risk quotes/).waitFor();
    assert(!/Tolerance conflict/.test(await card.innerText()));
    await sp.evaluate(() => MM.setPrefs({ strict: false }));
    await card.getByText(/Tolerance conflict/).waitFor();

    // One-click deep-link from sidepanel opens Standalone Hub focused on the matched order and thread
    const [hubPage] = await Promise.all([
      ctx.waitForEvent('page'),
      sp.click('[data-act="openHubOrder"]'),
    ]);
    hubPage.on('pageerror', (e) => errors.push('hub: ' + e.message));
    await hubPage.waitForSelector('.risk');
    const hubUrl = hubPage.url();
    assert(hubUrl.includes('viewer.html?view=brief&thread=18d7a1b2c3d4e5f6'), 'unexpected hub deep-link URL: ' + hubUrl);
    assert(hubUrl.endsWith('#' + encodeURIComponent(seededMapId)), 'missing map fragment on hub URL: ' + hubUrl);
    assert.match(await hubPage.locator('#rail').innerText(), /Falcon launch kit quote/);

    // Part B: Microsoft Office.js Outlook Add-in Taskpane
    const tp = await ctx.newPage();
    tp.on('pageerror', (e) => errors.push('taskpane: ' + e.message));
    await tp.setViewportSize({ width: 320, height: 700 });
    await tp.addInitScript(() => {
      window.__officeHandlers = {};
      window.Office = {
        EventType: { ItemChanged: 'itemChanged' },
        onReady(cb) { Promise.resolve().then(() => cb({ host: 'Outlook' })); },
        context: {
          mailbox: {
            userProfile: { emailAddress: 'ana.ruiz@northbend-mfg.example' },
            item: {
              itemId: 'itm_rfq_1',
              conversationId: 'conv_rfq_2502',
              internetMessageId: '<msg1@northbend-mfg.example>',
            },
            addHandlerAsync(type, fn) { window.__officeHandlers[type] = fn; },
          },
        },
      };
    });

    await tp.goto(`http://127.0.0.1:${port}/outlook-addin/taskpane.html`);
    const syntheticDb = {
      settings: { lastMapId: 'map_out_1' },
      maps: [{ id: 'map_out_1', name: 'RFQ-2502 Bracket <img src=x onerror="window.__xss=3">', account: 'ana.ruiz@northbend-mfg.example' }],
      threads: {
        'outlook:conv_rfq_2502': {
          key: 'outlook:conv_rfq_2502',
          conversationId: 'conv_rfq_2502',
          account: 'ana.ruiz@northbend-mfg.example',
          subject: 'RFQ-2502 Finish',
          mapIds: ['map_out_1'],
          messages: [{ id: 'om1', messageId: '<msg1@northbend-mfg.example>' }],
        },
      },
      orderAudit: {
        map_out_1: {
          coverage: 'Readable attachments: 1 of 2 (1 ocr_needed)',
          alerts: [{
            id: 'oa1',
            type: 'finish_conflict',
            severity: 'high',
            status: 'open',
            values: ['matte <script>window.__xss=4</script>', 'semi-gloss'],
          }],
          drafts: [{ id: 'od1', kind: 'drift', status: 'draft', subject: 'Confirm finish' }],
        },
      },
    };

    const stMatched = await tp.evaluate((db) => MMOutlookTaskpane.configure({
      db,
      strict: false,
      hubBaseUrl: 'https://hub.mailmap.example/viewer.html',
      syncStatus: 'ready',
    }), syntheticDb);
    assert.strictEqual(stMatched.supportsSend, false);
    assert.strictEqual(stMatched.uiState, 'matched');
    assert.strictEqual(await tp.locator('#tpMain').getAttribute('data-tp-state'), 'matched');
    assert.match(await tp.locator('#tpMain').innerText(), /Finish conflict/);
    assert.match(await tp.locator('.tp-cov.warn').innerText(), /1 ocr_needed/);
    assert.match(await tp.locator('#srAnnounce').innerText(), /Order matched: RFQ-2502/);
    assert.strictEqual(
      await tp.locator('#tpOpenHubLink').getAttribute('href'),
      'https://hub.mailmap.example/viewer.html?view=brief&thread=outlook%3Aconv_rfq_2502#map_out_1'
    );
    assert.strictEqual(await tp.evaluate(() => window.__xss), undefined);
    const tpScrollW = await tp.evaluate(() => document.documentElement.scrollWidth);
    assert(tpScrollW <= 325, `Outlook taskpane overflow at 320px: ${tpScrollW}`);

    // ItemChanged to unmapped conversation
    await tp.evaluate(() => {
      window.Office.context.mailbox.item = { itemId: 'itm_2', conversationId: 'conv_unknown', internetMessageId: '<u@example>' };
      window.__officeHandlers.itemChanged();
    });
    assert.strictEqual(await tp.locator('#tpMain').getAttribute('data-tp-state'), 'unmapped');

    // Cross-account isolation on shared conversation ID
    await tp.evaluate(() => {
      window.Office.context.mailbox.userProfile.emailAddress = 'bob@other.example';
      window.Office.context.mailbox.item = { itemId: 'itm_rfq_1', conversationId: 'conv_rfq_2502', internetMessageId: '<msg1@northbend-mfg.example>' };
      window.__officeHandlers.itemChanged();
    });
    assert.strictEqual(await tp.locator('#tpMain').getAttribute('data-tp-state'), 'account_mismatch');
    assert(!/RFQ-2502/.test(await tp.locator('#tpMain').innerText()), 'Cross-account order name must not leak');

    // PRD-strict hides quotes and values
    await tp.evaluate(() => {
      window.Office.context.mailbox.userProfile.emailAddress = 'ana.ruiz@northbend-mfg.example';
      MMOutlookTaskpane.configure({ strict: true });
    });
    assert.strictEqual(await tp.locator('#tpMain').getAttribute('data-tp-state'), 'strict');
    assert.match(await tp.locator('#tpMain').innerText(), /PRD-strict mode hides risk quotes/);
    assert(!/Finish conflict/.test(await tp.locator('#tpMain').innerText()));

    // auth_revoked sync error state + token sanitization + Retry recovery + stale error clearing
    await tp.evaluate(() => {
      MMOutlookTaskpane.configure({ strict: false, syncStatus: 'error', errorCode: 'auth_revoked', errorMessage: 'Session revoked Bearer ya29.secret_outlook_token' });
    });
    assert.strictEqual(await tp.locator('#tpMain').getAttribute('data-tp-state'), 'error');
    const errTxt = await tp.locator('#tpMain').innerText();
    const srErrTxt = await tp.locator('#srAnnounce').innerText();
    assert.match(errTxt, /Mailbox access revoked/);
    assert.match(errTxt, /auth_revoked/);
    assert(!errTxt.includes('secret_outlook_token'), 'OAuth secret must be redacted from taskpane error UI');
    assert(!srErrTxt.includes('secret_outlook_token'), 'OAuth secret must be redacted from srAnnounce');

    await tp.click('#tpRetryBtn');
    assert.strictEqual(await tp.locator('#tpMain').getAttribute('data-tp-state'), 'matched');

    await tp.evaluate(() => {
      MMOutlookTaskpane.configure({ syncStatus: 'error', errorCode: 'rate_limited', errorMessage: '429' });
    });
    assert.strictEqual(await tp.locator('#tpMain').getAttribute('data-tp-state'), 'error');
    const stRecovered = await tp.evaluate(() => MMOutlookTaskpane.configure({ syncStatus: 'ready' }));
    assert.strictEqual(await tp.locator('#tpMain').getAttribute('data-tp-state'), 'matched');
    assert.strictEqual(stRecovered.errorCode, '');

    assert.deepStrictEqual(errors, [], 'zero uncaught pageerrors expected: ' + errors.join('; '));
    console.log('THIN COMPANION OK');
  } finally {
    await ctx.close();
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((err) => { console.error(err); process.exitCode = 1; });

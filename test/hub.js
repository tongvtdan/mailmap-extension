// Playwright tests for the Standalone Order Companion Workspace Hub (Wave 3 / T6).
// Exercises Backfill/Demo demotion, Sync Hub states, multi-account isolation, side-by-side tolerance diffs,
// XSS escaping, persistent triage, draft staging safety, #srAnnounce, and narrow mobile layout.
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const extension = path.resolve('extension');
  const ctx = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 820 },
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-extensions-except=' + extension,
      '--load-extension=' + extension,
    ],
  });
  try {
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto(worker.url().replace('background.js', 'viewer.html'));
    await page.waitForSelector('#hubSyncBtn');

    // 1. Backfill / Demo demotion check
    assert.strictEqual(await page.locator('.backfill-group #orderBtn').count(), 1);
    assert.strictEqual(await page.locator('.backfill-group #mboxBtn').count(), 1);
    const orderBtnClass = await page.locator('#orderBtn').getAttribute('class') || '';
    assert(!orderBtnClass.split(/\s+/).includes('primary'), '#orderBtn must not carry primary class');
    assert.match(await page.locator('.backfill-label').innerText(), /Backfill \/ Demo/i);

    // 2. Import multi-account data with hostile XSS strings, tolerance_conflict, and ocr_needed coverage
    const acctA = 'ana.ruiz@northbend-mfg.example';
    const acctB = 'ops@second-factory.example';
    await page.evaluate(async ({ acctA, acctB }) => {
      await MM.update((db) => {
        Object.assign(db, MM.emptyDb(), { settings: Object.assign(MM.emptyDb().settings, { sampleDismissed: true }) });
        const mA = MM.createMap(db, 'PO-9901 <img src=x onerror="window.__xss=1">', { domains: [], keywords: [] });
        mA.account = acctA;
        const mB = MM.createMap(db, 'PO-9901 Second Account', { domains: [], keywords: [] });
        mB.account = acctB;
        MM.addThreadToMap(db, {
          key: 'th_a1',
          account: acctA,
          subject: 'PO-9901 Drawing <script>window.__xss=2</script>',
          participants: [{ email: acctA }, { email: 'vendor@finish.example' }],
          messages: [{ id: 'ma1', messageId: '<ma1@a.example>', from: 'vendor@finish.example', date: '2026-12-01T10:00:00Z', snippet: 'Tolerance +-0.15 mm' }],
        }, mA.id, 'live');
        MM.addThreadToMap(db, {
          key: 'th_b1',
          account: acctB,
          subject: 'Second account order thread',
          participants: [{ email: acctB }],
          messages: [{ id: 'mb1', messageId: '<mb1@b.example>', from: acctB, date: '2026-12-01T10:00:00Z', snippet: 'Second acct' }],
        }, mB.id, 'live');
        db.orderAudit[mA.id] = {
          schema: 'mailmap-order-audit/1',
          account: acctA,
          coverage: 'Readable attachments: 1 of 2 (1 ocr_needed)',
          alerts: [
            {
              id: acctA + '|tolerance_conflict|1',
              account: acctA,
              type: 'tolerance_conflict',
              severity: 'high',
              status: 'open',
              source: 'rules',
              values: ['±0.05mm', '±0.15mm'],
              sides: [
                { threadKey: 'th_a1', messageId: '<ma1@a.example>', attachmentId: 'att1', filename: 'spec<img src=x onerror=window.__xss=3>.pdf', date: '2026-12-01', quote: 'Tolerance ±0.05 mm <img src=x onerror=window.__xss=4>' },
                { threadKey: 'th_a1', messageId: '<ma1@a.example>', attachmentId: null, filename: null, date: '2026-12-02', quote: 'Revised tolerance +-0.15 mm' },
              ],
              evidence: [],
            },
          ],
          drafts: [
            {
              id: acctA + '|drift|1',
              account: acctA,
              kind: 'drift',
              sourceId: acctA + '|tolerance_conflict|1',
              status: 'draft',
              to: ['vendor@finish.example'],
              subject: 'Re: PO-9901 Tolerance',
              body: 'Please confirm +-0.05 mm vs +-0.15 mm.',
              threadKey: 'th_a1',
              inReplyTo: '<ma1@a.example>',
              evidence: [],
            },
          ],
          attachments: [],
        };
        db.settings.lastMapId = mA.id;
      });
    }, { acctA, acctB });
    await page.reload();
    await page.waitForSelector('.risk');

    // Verify XSS did not execute and side-by-side labels + coverage warning render
    assert.strictEqual(await page.evaluate(() => window.__xss), undefined);
    assert.match(await page.locator('.risk-head').first().innerText(), /Tolerance conflict/);
    const sideTags = await page.locator('.risk-side-tag').allInnerTexts();
    assert.deepStrictEqual(sideTags, ['STATEMENT A', 'STATEMENT B']);
    const covEl = page.locator('.audit-cov.warn');
    assert.match(await covEl.innerText(), /Readable attachments: 1 of 2 \(1 ocr_needed\)/);

    // 3. Multi-account switcher filtering
    await page.waitForSelector('#hubAccountSelect:not([hidden])');
    await page.selectOption('#hubAccountSelect', acctB);
    assert.strictEqual(await page.locator('#mapList .map-item').count(), 1);
    assert.match(await page.locator('#mapList .map-item').first().innerText(), /PO-9901 Second Account/);
    await page.selectOption('#hubAccountSelect', acctA);
    assert.strictEqual(await page.locator('#mapList .map-item').count(), 1);
    assert.match(await page.locator('#mapList .map-item').first().innerText(), /PO-9901/);

    // 4. All 5 Sync Hub UI states + #srAnnounce
    assert.match(await page.locator('#hubSyncBtn').innerText(), /Sync: Offline/);
    await page.evaluate(() => MMHub.setSyncState({ status: 'busy', provider: 'gmail', message: 'Fetching deltas' }));
    assert.match(await page.locator('#hubSyncBtn').innerText(), /Sync: Syncing/);
    assert.match(await page.locator('#srAnnounce').innerText(), /Sync status: busy/);

    await page.evaluate(({ acctA }) => MMHub.setSyncState({ status: 'ready', provider: 'gmail', account: acctA, lastSyncAt: '2026-12-06T03:00:00Z', message: 'Up to date' }), { acctA });
    assert.match(await page.locator('#hubSyncBtn').innerText(), /Sync: Live \(gmail\)/);
    await page.click('#hubSyncBtn');
    await page.waitForSelector('#syncHubDlg[open]');
    assert.match(await page.locator('#syncHubBody').innerText(), /Live order sync connected/);
    await page.click('#syncHubClose');

    await page.evaluate(() => MMHub.setSyncState({ status: 'error', errorCode: 'rate_limited', message: 'Retry after 30s' }));
    assert.match(await page.locator('#hubSyncBtn').innerText(), /Sync: rate_limited/);

    await page.evaluate(() => MMHub.setSyncState({ status: 'error', errorCode: 'auth_revoked', message: 'Reconnect account' }));
    assert.match(await page.locator('#hubSyncBtn').innerText(), /Sync: auth_revoked/);

    // Transition error -> ready clears stale errorCode, and stagedDrafts cannot be clobbered
    await page.evaluate(({ acctA }) => MMHub.setSyncState({ status: 'ready', provider: 'gmail', account: acctA, message: 'Recovered', stagedDrafts: null }), { acctA });
    await page.click('#hubSyncBtn');
    await page.waitForSelector('#syncHubDlg[open]');
    const recoveredBody = await page.locator('#syncHubBody').innerText();
    assert(!/auth_revoked/.test(recoveredBody), 'stale errorCode must be cleared after transitioning to ready');
    assert.match(recoveredBody, /Recovered/);
    await page.click('#syncHubClose');

    await page.evaluate(() => MM.setPrefs({ strict: true }));
    await page.getByText(/Paused \(Strict\)/).waitFor();
    await page.getByText(/Hidden in PRD-strict mode/).waitFor();
    await page.evaluate(() => MM.setPrefs({ strict: false }));
    await page.waitForSelector('.risk');

    // 5. Persistent triage across reload + Draft staging safety
    await page.getByRole('button', { name: 'Acknowledge', exact: true }).click();
    await page.getByText('Acknowledged', { exact: true }).waitFor();
    await page.reload();
    await page.getByText('Acknowledged', { exact: true }).waitFor();
    await page.click('.draft [data-act="draftDismiss"]');
    await page.waitForSelector('[data-act="auditRestore"][data-kind="draft"]');
    await page.click('[data-act="auditRestore"][data-kind="draft"]');
    await page.waitForSelector('.draft [data-act="draftCopy"]');

    // Unsafe stagers (supportsSend: true or sendDraft method) are refused cleanly
    await page.evaluate(() => {
      window.__stagedCalls = 0;
      MMHub.registerDraftStager({ name: 'bad', supportsSend: true, async deliver() { window.__stagedCalls++; return { ok: true }; } });
    });
    await page.getByRole('button', { name: 'Stage in Drafts' }).click();
    await page.getByText(/Unsafe draft adapter rejected/).waitFor();
    assert.strictEqual(await page.evaluate(() => window.__stagedCalls), 0);

    await page.evaluate(() => {
      MMHub.registerDraftStager({ name: 'bad-method', supportsSend: false, sendDraft() {}, async deliver() { window.__stagedCalls++; return { ok: true }; } });
    });
    await page.getByRole('button', { name: 'Stage in Drafts' }).click();
    assert.strictEqual(await page.evaluate(() => window.__stagedCalls), 0);

    // Safe stager (supportsSend: false) enforces account isolation then succeeds on matching account
    await page.evaluate(({ acctB }) => {
      MMHub.setSyncState({ status: 'ready', provider: 'gmail', account: acctB, message: 'Other account active' });
      MMHub.registerDraftStager({
        name: 'gmail-draft',
        supportsSend: false,
        async deliver(d) { window.__stagedCalls++; return { ok: true, externalDraftId: 'gm_ext_42', bodyLen: d.body.length }; },
      });
    }, { acctB });
    await page.getByRole('button', { name: 'Stage in Drafts' }).click();
    await page.getByText(/Account mismatch/).waitFor();
    assert.strictEqual(await page.evaluate(() => window.__stagedCalls), 0);

    await page.evaluate(({ acctA }) => {
      MMHub.setSyncState({ status: 'ready', provider: 'gmail', account: acctA, message: 'Matching account active' });
    }, { acctA });
    await page.getByRole('button', { name: 'Stage in Drafts' }).click();
    await page.getByText('Staged in Drafts', { exact: true }).waitFor();
    assert.strictEqual(await page.evaluate(() => window.__stagedCalls), 1);

    // 6. Narrow phone viewport zero horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(100);
    const scrollW = await page.evaluate(() => document.documentElement.scrollWidth);
    assert(scrollW <= 395, `Expected no horizontal overflow at 390px, got ${scrollW}`);

    assert.deepStrictEqual(errors, [], 'zero uncaught pageerrors expected: ' + errors.join('; '));
    console.log('HUB OK');
  } finally {
    await ctx.close();
  }
})().catch((err) => { console.error(err); process.exitCode = 1; });

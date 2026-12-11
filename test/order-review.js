// Exercise the coordinator journey through the installed extension. All mail and model responses are synthetic.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const extension = path.resolve('extension');
  const ctx = await chromium.launchPersistentContext('', { channel: 'chromium', headless: true,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND', '--disable-extensions-except=' + extension, '--load-extension=' + extension] });
  try {
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(worker.url().replace('background.js', 'viewer.html'));
    const acct = 'ana.ruiz@northbend-mfg.example';
    const fx = 'test/fixtures/rfq-2502';
    const files = [fx + '/rfq-2502.mbox', ...fs.readdirSync(fx + '/eml').map(name => fx + '/eml/' + name)];
    async function preview(account, input) {
      await page.click('#orderBtn');
      await page.fill('#orderAccount', account);
      await page.setInputFiles('#orderFiles', input);
      await page.click('#orderSubmit');
      await page.locator('#orderGroups fieldset').waitFor();
    }
    await preview(acct, files);
    assert.match(await page.locator('#orderGroups').innerText(), /RFQ-2502/i);
    await page.click('#orderSubmit');
    const risk = page.locator('.risk').filter({ hasText: 'semi-gloss' }).first();
    await risk.waitFor();
    const source = risk.locator('[data-act="thread"]').last();
    const sourceId = await source.getAttribute('data-message');
    await source.click();
    assert.equal(await page.locator('details.evidence-focus[open]').getAttribute('data-mid'), sourceId);
    assert.match(await risk.innerText(), /matte/);
    assert.match(await risk.innerText(), /\.pdf/i);
    assert.ok(await page.locator('#auditDrafts textarea').count());
    await risk.locator('[data-act="reviewRisk"]').click();
    await risk.getByText('Turn on AI first', { exact: false }).waitFor();
    console.log('Local provider availability:', await page.evaluate(() => MMAI.nanoStatus()));
    await page.evaluate(async () => {
      await MMAI.saveSettings({ enabled: true, provider: 'claude', keys: { claude: 'synthetic-test' } });
      chrome.permissions.contains = async () => true;
      window.fetch = async (url, opts) => {
        if (url !== 'https://api.anthropic.com/v1/messages') throw new Error('Unexpected endpoint');
        window.modelRequest = opts.body;
        return new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({
          checks: [{ a: 'A1', verdict: 'confirmed', reason: 'The quoted finishes differ.' }]
        }) }] }));
      };
    });
    await risk.locator('[data-act="reviewRisk"]').click();
    await risk.getByText(/Claude assessment: Likely conflict/).waitFor();
    const request = await page.evaluate(() => window.modelRequest);
    assert.match(request, /semi-gloss/);
    assert.match(request, /matte/);
    await page.evaluate(() => { window.fetch = async () => { throw new Error('Provider unavailable'); }; });
    await risk.locator('[data-act="reviewRisk"]').click();
    await risk.getByText(/Could not reach api.anthropic.com/).waitFor();
    await risk.getByRole('button', { name: 'Acknowledge', exact: true }).click();
    await risk.getByText('Acknowledged', { exact: true }).waitFor();
    await page.reload();
    await risk.getByText('Acknowledged', { exact: true }).waitFor();
    await preview('second@mailbox.example', files);
    await page.click('#orderSubmit');
    await page.getByText(/A thread already belongs/).waitFor();
    await page.click('#orderClose');
    const simple = { name: 'clean.eml', mimeType: 'message/rfc822', buffer: Buffer.from(
      'From: maker@factory.example\nTo: owner@order.example\nSubject: PO-6001 approved\nMessage-ID: <single@order.example>\n\nApproved finish: matte.\n') };
    await preview('owner@order.example', simple);
    await page.click('#orderSubmit');
    await page.getByText('No open risks in the available evidence.').waitFor();
    await page.getByText('No attachments supplied.', { exact: false }).waitFor();
    const missing = { name: 'limited.eml', mimeType: 'message/rfc822', buffer: Buffer.from([
      'From: maker@factory.example', 'To: owner@order.example', 'Subject: PO-6002 sample',
      'Message-ID: <limited@order.example>', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary=part',
      '', '--part', 'Content-Type: text/plain', '', 'See drawing.', '--part', 'Content-Type: application/pdf',
      'Content-Disposition: attachment; filename="drawing.pdf"', '', '%PDF-1.4', '%%EOF', '--part--', ''
    ].join('\r\n')) };
    await preview('owner@order.example', missing);
    assert.match(await page.locator('#orderStatus').innerText(), /no text for drawing.pdf/);
    await page.click('#orderSubmit');
    await page.getByText(/Readable attachments: 0 of 1/).waitFor();
    await page.evaluate(() => MM.setPrefs({ strict: true }));
    await page.click('#orderBtn');
    assert.equal(await page.locator('#orderDialog').isVisible(), false);
    assert.deepEqual(errors, []);
    console.log('ORDER REVIEW OK');
  } finally { await ctx.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

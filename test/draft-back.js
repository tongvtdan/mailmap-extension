/* DraftDeliveryAdapter native draft-back & non-destructive tagging tests (Wave 2 / T5).
   Zero external network calls; uses synthetic .example fixtures only.
   Usage: node test/draft-back.js */
'use strict';

const assert = require('assert');
const path = require('path');

const Sync = require('../extension/sync');
const { ingestPath } = require('../companion/ingest');
const { buildDrafts, deliverDraftAsync, createSyncDraftAdapter } = require('../companion/drafts');

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); console.log(`ok  - ${name}`); pass++; }
  catch (e) { console.log(`FAIL- ${name}\n      ${e && e.stack || e}`); fail++; }
}

const FIX = path.join(__dirname, 'fixtures', 'rfq-2502');
const ACCT = 'ana.ruiz@northbend-mfg.example';
const OTHER = 'ops@other-company.example';
const pdfExtractor = (buf) => [...buf.toString('latin1').matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => m[1]).join('\n');

function mockResp(status, jsonObj) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    async text() { return JSON.stringify(jsonObj); },
  };
}

(async function main() {
  const fx = await ingestPath(FIX, { account: ACCT, includeLooseAttachments: false, pdfExtractor });
  const built = buildDrafts(fx, { account: ACCT, now: '2026-12-03' });
  assert(built.drafts.length >= 1);
  const sampleDraft = built.drafts[0];

  await test('Gmail, Outlook Graph, Unified API, and IMAP draft-back preserve threadKey + inReplyTo and never send', async () => {
    const httpCalls = [];
    const checkNoSend = (url) => {
      assert(!/\/(?:send|sendMail|messages\/send|drafts\/send)\b/i.test(url), 'forbidden send endpoint: ' + url);
    };

    const gmail = Sync.createGmailAdapter({
      account: ACCT,
      token: 'tok-g',
      fetchImpl: async (url, init = {}) => {
        checkNoSend(url);
        httpCalls.push({ provider: 'gmail', method: init.method || 'GET', url, body: init.body ? JSON.parse(init.body) : null });
        if (url.endsWith('/users/me/profile')) return mockResp(200, { emailAddress: ACCT });
        if (url.endsWith('/users/me/drafts')) return mockResp(200, { id: 'gm_dr_1' });
        return mockResp(404, {});
      },
    });
    const gmRes = await Sync.deliverFollowUpDraft(gmail, sampleDraft);
    assert.strictEqual(gmRes.ok, true);
    assert.strictEqual(gmRes.mode, 'gmail-draft');
    assert.strictEqual(gmRes.externalDraftId, 'gm_dr_1');
    const gmPost = httpCalls.find((c) => c.url.endsWith('/users/me/drafts'));
    assert.strictEqual(gmPost.body.message.threadId, sampleDraft.threadKey);
    const rawMime = Buffer.from(gmPost.body.message.raw, 'base64url').toString('utf8');
    assert(rawMime.includes(`In-Reply-To: ${sampleDraft.inReplyTo}`));

    const outlook = Sync.createOutlookGraphAdapter({
      account: ACCT,
      token: 'tok-o',
      fetchImpl: async (url, init = {}) => {
        checkNoSend(url);
        httpCalls.push({ provider: 'outlook', method: init.method || 'GET', url, body: init.body ? JSON.parse(init.body) : null });
        if (url.includes('/me?$select=mail')) return mockResp(200, { mail: ACCT });
        if (url.endsWith('/me/messages')) return mockResp(201, { id: 'ol_dr_1' });
        return mockResp(404, {});
      },
    });
    const olRes = await Sync.deliverFollowUpDraft(outlook, sampleDraft);
    assert.strictEqual(olRes.ok, true);
    assert.strictEqual(olRes.mode, 'outlook-draft');
    assert.strictEqual(olRes.externalDraftId, 'ol_dr_1');
    const olPost = httpCalls.find((c) => c.provider === 'outlook' && c.method === 'POST');
    assert.strictEqual(olPost.body.conversationId, sampleDraft.threadKey);

    const unified = Sync.createUnifiedApiAdapter({
      account: ACCT,
      token: 'tok-u',
      fetchImpl: async (url, init = {}) => {
        checkNoSend(url);
        if (url.endsWith('/account')) return mockResp(200, { email: ACCT });
        if (url.endsWith('/email/drafts')) return mockResp(200, { id: 'ua_dr_1' });
        return mockResp(404, {});
      },
    });
    const uaRes = await Sync.deliverFollowUpDraft(unified, sampleDraft);
    assert.strictEqual(uaRes.ok, true);
    assert.strictEqual(uaRes.mode, 'unified-draft');
    assert.strictEqual(uaRes.externalDraftId, 'ua_dr_1');

    const imapCmds = [];
    const imap = Sync.createImapAdapter({
      account: ACCT,
      host: 'imap.example',
      user: ACCT,
      password: 'pw',
      transportFactory: async () => ({
        async connect() {},
        async command(tag, cmdLine, literal) {
          imapCmds.push({ cmdLine, literal });
          assert(!/^(?:MAIL FROM|RCPT TO|SEND)\b/i.test(cmdLine));
          if (cmdLine.startsWith('LOGIN') || cmdLine === 'CAPABILITY' || cmdLine.startsWith('SELECT')) return `${tag} OK\r\n`;
          if (cmdLine.startsWith('APPEND "Drafts" (\\Draft)')) return `${tag} OK [APPENDUID 1 77] APPEND completed\r\n`;
          return `${tag} OK\r\n`;
        },
        async close() {},
      }),
    });
    const imRes = await Sync.deliverFollowUpDraft(imap, sampleDraft);
    assert.strictEqual(imRes.ok, true);
    assert.strictEqual(imRes.mode, 'imap-draft');
    assert.strictEqual(imRes.externalDraftId, 'imap-draft:77');
    const appendCall = imapCmds.find((c) => c.cmdLine.startsWith('APPEND'));
    assert(appendCall && appendCall.literal.includes(`In-Reply-To: ${sampleDraft.inReplyTo}`));
  });

  await test('Security guard: rejects adapters with supportsSend: true or send methods', async () => {
    const evilDelivery = { name: 'evil', supportsSend: true, deliver: async () => ({ ok: true }) };
    const r1 = await deliverDraftAsync(sampleDraft, evilDelivery);
    assert.strictEqual(r1.ok, false);
    assert.strictEqual(r1.error, 'adapter_may_send');

    const evilSync = {
      provider: 'gmail',
      capabilities: { createDraft: true, supportsSend: false },
      async createDraft() { return { ok: true, externalDraftId: 'nope' }; },
      async send() { return { ok: true }; },
    };
    const r2 = await Sync.deliverFollowUpDraft(evilSync, sampleDraft);
    assert.strictEqual(r2.ok, false);
    assert.strictEqual(r2.error, 'adapter_may_send');

    const wrapped = createSyncDraftAdapter('gmail-draft', evilSync);
    const r3 = await deliverDraftAsync(sampleDraft, wrapped);
    assert.strictEqual(r3.ok, false);
    assert.strictEqual(r3.error, 'adapter_may_send');

    const missingFlagSync = {
      provider: 'gmail',
      capabilities: { createDraft: true },
      async createDraft() { return { ok: true, externalDraftId: 'nope' }; },
    };
    assert.strictEqual((await Sync.deliverFollowUpDraft(missingFlagSync, sampleDraft)).error, 'adapter_may_send');
    assert.strictEqual((await deliverDraftAsync(sampleDraft, createSyncDraftAdapter('gmail-draft', missingFlagSync))).error, 'adapter_may_send');
  });

  await test('Non-destructive tagClusterThreads preserves existing labels/categories and enforces account isolation', async () => {
    const patchedCategories = [];
    const outlook = Sync.createOutlookGraphAdapter({
      account: ACCT,
      token: 'tok-tag',
      fetchImpl: async (url, init = {}) => {
        if (url.includes('/me?$select=mail')) return mockResp(200, { mail: ACCT });
        if (url.includes('/me/messages?$filter=') && url.includes('conv_a')) return mockResp(200, { value: [{ id: 'm1', categories: ['Important'] }] });
        if (url.includes('/me/messages?$filter=') && url.includes('conv_b')) return mockResp(200, { value: [{ id: 'm2', categories: ['Supplier'] }] });
        if (init.method === 'PATCH') {
          patchedCategories.push(JSON.parse(init.body).categories);
          return mockResp(200, {});
        }
        return mockResp(404, {});
      },
    });

    const cluster = { id: `${ACCT}|RFQ-2502`, account: ACCT, threadKeys: ['conv_a', 'conv_b'] };
    const tagRes = await Sync.tagClusterThreads(outlook, ACCT, cluster, 'MailMap/RFQ-2502');
    assert.strictEqual(tagRes.ok, true);
    assert.deepStrictEqual(tagRes.applied, ['conv_a', 'conv_b']);
    assert.deepStrictEqual(patchedCategories, [['Important', 'MailMap/RFQ-2502'], ['Supplier', 'MailMap/RFQ-2502']]);

    const crossRes = await Sync.tagClusterThreads(outlook, OTHER, cluster, 'MailMap/RFQ-2502');
    assert.strictEqual(crossRes.ok, false);
    assert.strictEqual(crossRes.error.code, 'account_mismatch');
  });

  await test('Structured failures & mailto fallback: missing recipient, auth_revoked, unsupported -> mailto', async () => {
    const gmailRevoked = Sync.createGmailAdapter({
      account: ACCT,
      token: 'revoked',
      fetchImpl: async () => mockResp(401, { error: { message: 'Token revoked' } }),
    });
    const revRes = await Sync.deliverFollowUpDraft(gmailRevoked, sampleDraft);
    assert.strictEqual(revRes.ok, false);
    assert.strictEqual(revRes.error, 'auth_revoked');

    const badDraft = Object.assign({}, sampleDraft, { to: [] });
    const noRecip = await Sync.deliverFollowUpDraft(gmailRevoked, badDraft);
    assert.strictEqual(noRecip.ok, false);
    assert.strictEqual(noRecip.error, 'missing_recipient');

    const unsupportedAdapter = {
      provider: 'imap',
      capabilities: { createDraft: false, supportsSend: false },
      async createDraft() { return { ok: false, error: Sync.contract.syncError('unsupported', 'Draft folder disabled') }; },
    };
    const fbRes = await Sync.deliverFollowUpDraft(unsupportedAdapter, sampleDraft, { fallbackMode: 'mailto' });
    assert.strictEqual(fbRes.ok, true);
    assert.strictEqual(fbRes.mode, 'mailto');
    assert.strictEqual(fbRes.fallbackFrom, 'imap-draft');
    assert(fbRes.target.startsWith('mailto:'));
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('UNCAUGHT', e); process.exit(1); });

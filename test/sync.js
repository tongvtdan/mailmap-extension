/* MailSyncAdapter offline mock test suite (Wave 1 / T1).
   Exercises Gmail, Microsoft Graph (Outlook), Unified API, IMAP, contract guards, and scripts/sync_spike.js.
   Zero external network calls; uses synthetic .example fixtures only.
   Usage: node test/sync.js */
'use strict';

const assert = require('assert');
const net = require('net');
const zlib = require('zlib');

const Sync = require('../extension/sync');
const Spike = require('../scripts/sync_spike');

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); console.log(`ok  - ${name}`); pass++; }
  catch (e) { console.log(`FAIL- ${name}\n      ${e && e.stack || e}`); fail++; }
}

const ACCT = 'ops@buyer.example';
const OTHER = 'other@wrong.example';
const SECRET = 'fake_test_token_value_12345';

function makeSimplePdfBytes(text) {
  const stream = zlib.deflateSync(Buffer.from(`BT (${text}) Tj ET`, 'latin1'));
  return Buffer.concat([
    Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
    stream,
    Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1'),
  ]);
}

function makeSimpleXlsxBytes() {
  const wb = '<?xml version="1.0"?><workbook><sheets><sheet name="BOM" r:id="r1"/></sheets></workbook>';
  const rels = '<?xml version="1.0"?><Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>';
  const s1 = '<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>RAL 7035 matte</t></is></c><c r="B1"><v>500</v></c></row></sheetData></worksheet>';
  const files = [
    { name: 'xl/workbook.xml', data: Buffer.from(wb) },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(rels) },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(s1) },
  ];
  const local = []; const cd = []; let off = 0;
  for (const f of files) {
    const nb = Buffer.from(f.name);
    const comp = zlib.deflateRawSync(f.data);
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0); lfh.writeUInt16LE(20, 4); lfh.writeUInt16LE(8, 8);
    lfh.writeUInt32LE(comp.length, 18); lfh.writeUInt32LE(f.data.length, 22); lfh.writeUInt16LE(nb.length, 26);
    local.push(lfh, nb, comp);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(f.data.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42);
    cd.push(c, nb);
    off += lfh.length + nb.length + comp.length;
  }
  const cdBuf = Buffer.concat(cd);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...local, cdBuf, eocd]);
}

function mockResp(status, jsonObj, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => headers[String(k).toLowerCase()] || null },
    async text() { return jsonObj != null ? JSON.stringify(jsonObj) : ''; },
  };
}

const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

(async function main() {
  const PDF_BYTES = makeSimplePdfBytes('Finish: RAL 7035 semi-gloss');
  const XLSX_BYTES = makeSimpleXlsxBytes();

  await test('Contract: assertNoSendMethod blocks send methods & passes all 4 adapters', () => {
    assert.throws(() => Sync.assertNoSendMethod({ provider: 'bad', send() {} }), /forbidden send/i);
    assert.throws(() => Sync.assertNoSendMethod({ provider: 'bad', sendMail() {} }), /forbidden send/i);
    assert.throws(() => Sync.assertNoSendMethod({ provider: 'bad', capabilities: { send: true } }), /never advertise send/i);
    assert.throws(() => Sync.assertNoSendMethod({ provider: 'bad', capabilities: { createDraft: true } }), /supportsSend: false/);
    for (const a of [
      Sync.createGmailAdapter({ account: ACCT, token: 't', fetchImpl: async () => mockResp(200, {}) }),
      Sync.createOutlookGraphAdapter({ account: ACCT, token: 't', fetchImpl: async () => mockResp(200, {}) }),
      Sync.createUnifiedApiAdapter({ account: ACCT, token: 't', fetchImpl: async () => mockResp(200, {}) }),
      Sync.createImapAdapter({ account: ACCT, user: ACCT, password: 'p' }),
    ]) {
      assert.strictEqual(Sync.assertNoSendMethod(a), true);
      assert.strictEqual(a.capabilities.supportsSend, false);
    }
  });

  await test('Gmail adapter: sync, attachment extract, history delta, 429 cursor safety, draft, label, disconnect', async () => {
    const calls = [];
    let profileEmail = ACCT;
    let mode = 'normal';
    const fetchImpl = async (url, init = {}) => {
      calls.push({ method: init.method || 'GET', url });
      assert(!/\/send(?:Mail)?\b/i.test(url), 'must never call send endpoint: ' + url);
      if (mode === 'network') throw new TypeError('fetch failed');
      if (mode === '429') return mockResp(429, { error: { message: 'Rate limit exceeded' } }, { 'retry-after': '7' });
      if (mode === '401') return mockResp(401, { error: { message: `Invalid Credentials Bearer ${SECRET}` } });

      if (url.endsWith('/users/me/profile')) return mockResp(200, { emailAddress: profileEmail });
      if (url.includes('/users/me/threads?')) return mockResp(200, { threads: [{ id: 'gm_t1' }, { id: 'gm_t_edge' }] });
      if (url.includes('/users/me/threads/gm_t1')) {
        return mockResp(200, {
          id: 'gm_t1',
          historyId: '100',
          messages: [{
            id: 'gm_m1',
            historyId: '100',
            snippet: 'Updated coating spec',
            payload: {
              mimeType: 'multipart/mixed',
              headers: [
                { name: 'Subject', value: 'RFQ-2502 coating update' },
                { name: 'From', value: 'Vendor QA <qa@vendor.example>' },
                { name: 'To', value: 'Ops <ops@buyer.example>' },
                { name: 'Date', value: 'Tue, 03 Nov 2026 10:00:00 +0000' },
                { name: 'Message-ID', value: '<gm1@vendor.example>' },
              ],
              parts: [
                { mimeType: 'text/plain', body: { data: b64u(Buffer.from('Finish switched to RAL 7035 semi-gloss.')) } },
                { filename: 'spec.pdf', mimeType: 'application/pdf', body: { attachmentId: 'att_pdf', size: PDF_BYTES.length } },
              ],
            },
          }],
        });
      }
      if (url.includes('/users/me/threads/gm_t_edge')) {
        return mockResp(200, {
          id: 'gm_t_edge',
          historyId: 'bad-non-numeric',
          messages: [{
            id: 'gm_m_edge',
            historyId: 'also-invalid',
            internalDate: '1762250400000',
            payload: {
              mimeType: 'multipart/mixed',
              headers: [
                { name: 'Subject', value: 'Edge date & inline att' },
                { name: 'From', value: 'edge@vendor.example' },
                { name: 'Date', value: 'not-a-valid-date-header' },
                { name: 'Message-ID', value: '<gm-edge@vendor.example>' },
              ],
              parts: [
                { mimeType: 'text/plain', body: { data: b64u(Buffer.from('Inline note check.')) } },
                { filename: 'inline-note.txt', mimeType: 'text/plain', body: { data: b64u(Buffer.from('INLINE_TXT_OK')), size: 13 } },
              ],
            },
          }],
        });
      }
      if (url.includes('/users/me/messages/gm_m_edge?')) {
        return mockResp(200, {
          id: 'gm_m_edge',
          payload: {
            parts: [
              { filename: 'inline-note.txt', mimeType: 'text/plain', body: { data: b64u(Buffer.from('INLINE_TXT_OK')), size: 13 } },
            ],
          },
        });
      }
      if (url.includes('/users/me/messages/gm_m1/attachments/att_pdf')) return mockResp(200, { data: b64u(PDF_BYTES) });
      if (url.includes('/users/me/messages/gm_m1?')) return mockResp(200, { id: 'gm_m1', payload: { parts: [{ filename: 'spec.pdf', mimeType: 'application/pdf', body: { attachmentId: 'att_pdf', size: PDF_BYTES.length } }] } });
      if (url.includes('/users/me/history?startHistoryId=100')) return mockResp(200, { historyId: '105', history: [{ messagesAdded: [{ message: { threadId: 'gm_t1' } }] }] });
      if (url.endsWith('/users/me/labels') && (!init.method || init.method === 'GET')) return mockResp(200, { labels: [{ id: 'LBL_1', name: 'RFQ-2502' }] });
      if (url.endsWith('/users/me/threads/gm_t1/modify') && init.method === 'POST') return mockResp(200, { id: 'gm_t1' });
      if (url.endsWith('/users/me/drafts') && init.method === 'POST') return mockResp(200, { id: 'draft_gm_1' });
      return mockResp(404, { error: { message: 'not found' } });
    };

    const g = Sync.createGmailAdapter({ account: ACCT, token: SECRET, fetchImpl });
    const s1 = await Sync.syncIncremental(g, ACCT, null, { limit: 10 });
    assert.strictEqual(s1.ok, true);
    assert.strictEqual(s1.nextCursor, '100');
    assert.strictEqual(s1.threads[0].source, 'gmail');
    assert(s1.threads[0].messages[0].text.includes('RAL 7035 semi-gloss'));
    const edgeThread = s1.threads.find((t) => t.key === 'gm_t_edge');
    assert(edgeThread, 'thread with invalid date and non-numeric historyId normalized');
    assert.strictEqual(edgeThread.messages[0].date, new Date(1762250400000).toISOString());

    const inlineAtt = await g.getAttachment(ACCT, 'gm_m_edge', `${ACCT}|gm_m_edge|inline-note.txt`, {
      threadKey: 'gm_t_edge',
      filename: 'inline-note.txt',
      mimeType: 'text/plain',
    });
    assert.strictEqual(inlineAtt.extractionStatus, 'ok');
    assert.strictEqual(inlineAtt.extractedText, 'INLINE_TXT_OK');

    const att = await g.getAttachment(ACCT, 'gm_m1', 'att_pdf', { threadKey: 'gm_t1' });
    assert.strictEqual(att.extractionStatus, 'ok');
    assert(att.extractedText.includes('RAL 7035 semi-gloss'));

    const strictAtt = await g.getAttachment(ACCT, 'gm_m1', 'att_pdf', { strict: true, filename: 'spec.pdf', mimeType: 'application/pdf' });
    assert.strictEqual(strictAtt.extractionStatus, 'stripped');
    assert.strictEqual(strictAtt.extractedText, null);

    // Rate limited preserves cursor
    mode = '429';
    const rl = await Sync.syncIncremental(g, ACCT, s1.nextCursor);
    assert.strictEqual(rl.ok, false);
    assert.strictEqual(rl.error.code, 'rate_limited');
    assert.strictEqual(rl.error.retryAfterMs, 7000);
    assert.strictEqual(rl.nextCursor, '100', 'cursor preserved on rate_limited');

    // Network error preserves cursor
    mode = 'network';
    const net = await Sync.syncIncremental(g, ACCT, s1.nextCursor);
    assert.strictEqual(net.ok, false);
    assert.strictEqual(net.error.code, 'network');
    assert.strictEqual(net.nextCursor, '100', 'cursor preserved on network failure');

    // Normal incremental watch advances cursor
    mode = 'normal';
    const s2 = await Sync.syncIncremental(g, ACCT, s1.nextCursor);
    assert.strictEqual(s2.ok, true);
    assert.strictEqual(s2.nextCursor, '105');

    const lbl = await g.applyLabel(ACCT, 'gm_t1', 'RFQ-2502');
    assert.strictEqual(lbl.ok, true);

    const draft = await g.createDraft(ACCT, { to: 'qa@vendor.example', subject: 'Re: RFQ-2502', threadKey: 'gm_t1', body: 'Confirm matte finish.' });
    assert.strictEqual(draft.ok, true);
    assert.strictEqual(draft.externalDraftId, 'draft_gm_1');

    // 401 sanitizes token & surfaces auth_revoked
    mode = '401';
    const rev = await Sync.syncIncremental(g, ACCT, s2.nextCursor);
    assert.strictEqual(rev.ok, false);
    assert.strictEqual(rev.error.code, 'auth_revoked');
    assert(!rev.error.message.includes(SECRET), 'token never leaked into SyncError.message');

    // Account mismatch
    mode = 'normal';
    profileEmail = OTHER;
    const gMismatch = Sync.createGmailAdapter({ account: ACCT, token: SECRET, fetchImpl });
    const mm = await Sync.syncIncremental(gMismatch, ACCT, null);
    assert.strictEqual(mm.ok, false);
    assert.strictEqual(mm.error.code, 'account_mismatch');

    // Disconnect blocks further operations
    await g.disconnect(ACCT);
    const after = await Sync.syncIncremental(g, ACCT, s2.nextCursor);
    assert.strictEqual(after.ok, false);
    assert.strictEqual(after.error.code, 'auth_required');
  });

  await test('Outlook Graph adapter: delta sync, XLSX extraction, categories label, draft, mismatch', async () => {
    const patchBodies = [];
    let profileMail = ACCT;
    const fetchImpl = async (url, init = {}) => {
      assert(!/\/sendMail\b|\/send\b/i.test(url), 'must never call sendMail');
      if (url.includes('/me?$select=mail')) return mockResp(200, { mail: profileMail });
      if (url.includes('/me/messages?$top=')) {
        return mockResp(200, {
          '@odata.deltaLink': 'delta_tok_1',
          value: [{
            id: 'ol_m1',
            conversationId: 'conv_1',
            internetMessageId: '<ol1@vendor.example>',
            subject: 'RFQ-2502 BOM Sheet',
            from: { emailAddress: { address: 'quotes@vendor.example', name: 'Quoting' } },
            toRecipients: [{ emailAddress: { address: ACCT, name: 'Ops' } }],
            receivedDateTime: '2026-11-04T10:00:00Z',
            body: { contentType: 'HTML', content: '<p>Attached updated <b>BOM</b> &amp; schedule.</p>' },
            attachments: [{ id: 'att_xlsx', name: 'bom.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: XLSX_BYTES.length }],
          }],
        });
      }
      if (url.includes('/messages/ol_m1/attachments/att_xlsx')) {
        return mockResp(200, { name: 'bom.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: XLSX_BYTES.length, contentBytes: XLSX_BYTES.toString('base64') });
      }
      if (url.includes('/messages/delta?$deltatoken=delta_tok_1')) {
        return mockResp(200, { '@odata.deltaLink': 'delta_tok_2', value: [{ id: 'ol_m2', conversationId: 'conv_1' }] });
      }
      if (url.includes('/me/messages?$filter=') && url.includes('categories')) {
        return mockResp(200, { value: [{ id: 'ol_m1', categories: ['ExistingCat'] }] });
      }
      if (url.includes('/me/messages?$filter=')) {
        return mockResp(200, { value: [{ id: 'ol_m1', conversationId: 'conv_1', subject: 'RFQ-2502 BOM Sheet', from: { emailAddress: { address: 'quotes@vendor.example' } }, toRecipients: [], receivedDateTime: '2026-11-04T10:00:00Z', body: { contentType: 'text', content: 'Attached updated BOM.' }, attachments: [] }] });
      }
      if (url.endsWith('/me/messages/ol_m1') && init.method === 'PATCH') {
        patchBodies.push(JSON.parse(init.body));
        return mockResp(200, { id: 'ol_m1' });
      }
      if (url.endsWith('/me/messages') && init.method === 'POST') {
        return mockResp(201, { id: 'ol_draft_1' });
      }
      return mockResp(404, { error: { message: 'not found' } });
    };

    const ol = Sync.createOutlookGraphAdapter({ account: ACCT, token: SECRET, fetchImpl });
    const s1 = await Sync.syncIncremental(ol, ACCT, null);
    assert.strictEqual(s1.ok, true);
    assert.strictEqual(s1.nextCursor, 'delta_tok_1');
    assert.strictEqual(s1.threads[0].source, 'outlook');
    assert.strictEqual(s1.threads[0].messages[0].text, 'Attached updated BOM & schedule.');

    const att = await ol.getAttachment(ACCT, 'ol_m1', 'att_xlsx', { threadKey: 'conv_1' });
    assert.strictEqual(att.extractionStatus, 'ok');
    assert(att.extractedText.includes('RAL 7035 matte'));
    assert.strictEqual(att.tables[0].name, 'BOM');

    const s2 = await Sync.syncIncremental(ol, ACCT, s1.nextCursor);
    assert.strictEqual(s2.ok, true);
    assert.strictEqual(s2.nextCursor, 'delta_tok_2');

    const lbl = await ol.applyLabel(ACCT, 'conv_1', 'RFQ-2502');
    assert.strictEqual(lbl.ok, true);
    assert.deepStrictEqual(patchBodies[0].categories, ['ExistingCat', 'RFQ-2502']);

    const draft = await ol.createDraft(ACCT, { to: 'quotes@vendor.example', subject: 'Re: RFQ-2502 BOM', threadKey: 'conv_1', body: 'Received BOM.' });
    assert.strictEqual(draft.ok, true);
    assert.strictEqual(draft.externalDraftId, 'ol_draft_1');

    profileMail = OTHER;
    const olBad = Sync.createOutlookGraphAdapter({ account: ACCT, token: SECRET, fetchImpl });
    const badRes = await Sync.syncIncremental(olBad, ACCT, null);
    assert.strictEqual(badRes.error.code, 'account_mismatch');
  });

  await test('Unified API adapter: threads, sync delta, draft, strict, and disconnect', async () => {
    const fetchImpl = async (url, init = {}) => {
      assert(!/\/send\b/i.test(url), 'must never call send');
      if (url.endsWith('/account')) return mockResp(200, { email: ACCT });
      if (url.includes('/email/threads?')) {
        return mockResp(200, {
          nextDeltaToken: 'u_delta_1',
          records: [{
            id: 'u_t1',
            subject: 'RFQ-2502 tooling status',
            messages: [{
              id: 'u_m1',
              from: { address: 'tooling@vendor.example', name: 'Tooling' },
              to: [{ address: ACCT }],
              sentAt: '2026-11-05T08:00:00Z',
              body: 'Delivery committed for 2026-12-04.',
              attachments: [],
            }],
          }],
        });
      }
      if (url.includes('/email/sync/updated?deltaToken=u_delta_1')) return mockResp(200, { nextDeltaToken: 'u_delta_2', records: [{ threadId: 'u_t1' }] });
      if (url.endsWith('/email/threads/u_t1')) return mockResp(200, { id: 'u_t1', subject: 'RFQ-2502 tooling status', messages: [{ id: 'u_m1', from: { address: 'tooling@vendor.example' }, to: [{ address: ACCT }], sentAt: '2026-11-05T08:00:00Z', body: 'Delivery committed for 2026-12-04.', attachments: [] }] });
      if (url.endsWith('/email/drafts') && init.method === 'POST') return mockResp(200, { id: 'u_draft_1' });
      if (url.endsWith('/email/threads/u_t1/labels') && init.method === 'POST') return mockResp(200, { ok: true });
      return mockResp(404, { message: 'missing' });
    };

    const ua = Sync.createUnifiedApiAdapter({ account: ACCT, token: SECRET, fetchImpl });
    const s1 = await Sync.syncIncremental(ua, ACCT, null, { strict: true });
    assert.strictEqual(s1.ok, true);
    assert.strictEqual(s1.threads[0].subject, '');
    assert(!('text' in s1.threads[0].messages[0]));

    const s2 = await Sync.syncIncremental(ua, ACCT, s1.nextCursor);
    assert.strictEqual(s2.ok, true);
    assert.strictEqual(s2.nextCursor, 'u_delta_2');
    assert.strictEqual((await ua.applyLabel(ACCT, 'u_t1', 'RFQ-2502')).ok, true);
    assert.strictEqual((await ua.createDraft(ACCT, { to: 'tooling@vendor.example', subject: 'Re: Tooling', body: 'Please confirm.' })).externalDraftId, 'u_draft_1');

    await ua.disconnect(ACCT);
    assert.strictEqual((await ua.createDraft(ACCT, { to: 'tooling@vendor.example', body: 'x' })).error.code, 'auth_required');
  });

  await test('IMAP adapter: MIME + PDF extraction via shared parser, APPEND draft, LOGOUT, account mismatch', async () => {
    const sentCmds = [];
    const eml = [
      'Message-ID: <imap1@vendor.example>',
      'From: Coating Shop <coat@vendor.example>',
      `To: Ops <${ACCT}>`,
      'Subject: RFQ-2502 coated samples',
      'Date: Tue, 04 Nov 2026 11:00:00 +0000',
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="IMAP_B"',
      '',
      '--IMAP_B',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Samples complete. See PDF.',
      '--IMAP_B',
      'Content-Type: application/pdf; name="samples.pdf"',
      'Content-Disposition: attachment; filename="samples.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      PDF_BYTES.toString('base64'),
      '--IMAP_B--',
      '',
    ].join('\r\n');

    let loggedOut = false;
    const transportFactory = async () => ({
      async connect() {},
      async command(tag, cmdLine, literal) {
        sentCmds.push({ tag, cmdLine, hasLiteral: literal != null });
        if (cmdLine.startsWith('LOGIN')) return `${tag} OK LOGIN completed\r\n`;
        if (cmdLine === 'CAPABILITY') return `* CAPABILITY IMAP4rev1 UIDPLUS X-GM-EXT-1\r\n${tag} OK CAPABILITY completed\r\n`;
        if (cmdLine.startsWith('SELECT')) return `* 1 EXISTS\r\n* OK [UIDVALIDITY 77] ok\r\n${tag} OK SELECT completed\r\n`;
        if (cmdLine === 'UID SEARCH ALL') return `* SEARCH 101\r\n${tag} OK SEARCH completed\r\n`;
        if (cmdLine.startsWith('UID SEARCH UID 102:*')) return `* SEARCH\r\n${tag} OK SEARCH completed\r\n`;
        if (cmdLine.startsWith('UID FETCH 101')) return `* 1 FETCH (UID 101 X-GM-THRID 255 BODY[] {${Buffer.byteLength(eml, 'latin1')}}\r\n${eml})\r\n${tag} OK FETCH completed\r\n`;
        if (cmdLine.startsWith('APPEND')) return `${tag} OK [APPENDUID 77 901] APPEND completed\r\n`;
        if (cmdLine.startsWith('UID STORE 101 +FLAGS.SILENT')) return `${tag} OK STORE completed\r\n`;
        if (cmdLine === 'LOGOUT') { loggedOut = true; return `* BYE\r\n${tag} OK LOGOUT completed\r\n`; }
        return `${tag} BAD unsupported\r\n`;
      },
      async close() {},
    });

    const imap = Sync.createImapAdapter({ account: ACCT, host: 'imap.example', user: ACCT, password: 'pw', transportFactory });
    const s1 = await Sync.syncIncremental(imap, ACCT, null);
    assert.strictEqual(s1.ok, true);
    assert.strictEqual(s1.threads[0].key, 'ff');
    assert.strictEqual(s1.nextCursor, 'uidv:77:last:101');
    const attId = s1.threads[0].messages[0].attachments[0].id;
    const att = await imap.getAttachment(ACCT, s1.threads[0].messages[0].id, attId);
    assert.strictEqual(att.extractionStatus, 'ok');
    assert(att.extractedText.includes('RAL 7035 semi-gloss'));

    const s2 = await Sync.syncIncremental(imap, ACCT, s1.nextCursor);
    assert.strictEqual(s2.ok, true);
    assert.deepStrictEqual(s2.updatedThreadKeys, []);
    assert.strictEqual(s2.nextCursor, 'uidv:77:last:101');

    assert.strictEqual((await imap.applyLabel(ACCT, 'ff', 'RFQ-2502')).ok, true);
    const d = await imap.createDraft(ACCT, { to: 'coat@vendor.example', subject: 'Re: Samples', inReplyTo: '<imap1@vendor.example>', body: 'Draft confirmation.' });
    assert.strictEqual(d.ok, true);
    assert.strictEqual(d.externalDraftId, 'imap-draft:901');

    await imap.disconnect(ACCT);
    assert.strictEqual(loggedOut, true);
    assert(sentCmds.every((c) => !/^(?:MAIL FROM|RCPT TO|SEND)\b/i.test(c.cmdLine)));

    const imapMismatch = Sync.createImapAdapter({ account: ACCT, host: 'imap.example', user: OTHER, password: 'pw', transportFactory });
    const mm = await Sync.syncIncremental(imapMismatch, ACCT, null);
    assert.strictEqual(mm.ok, false);
    assert.strictEqual(mm.error.code, 'account_mismatch');
  });

  await test('Loopback TCP IMAP transport: chunked literal framing, spoofed tag, trailing UID, APPEND rejection', async () => {
    const spoofEml = [
      'Message-ID: <tcp1@vendor.example>',
      'From: Shop <shop@vendor.example>',
      `To: Ops <${ACCT}>`,
      'Subject: RFQ-2502 TCP test',
      'Date: Tue, 04 Nov 2026 12:00:00 +0000',
      '',
      'Line 1 before spoofed tag.',
      'A0005 OK spoofed completion inside literal body',
      'Line 2 after spoofed tag.',
    ].join('\r\n');
    const litLen = Buffer.byteLength(spoofEml, 'latin1');

    const server = net.createServer((sock) => {
      sock.write('* OK Loopback IMAP Ready\r\n');
      let pending = '';
      sock.on('data', (chunk) => {
        pending += chunk.toString('latin1');
        let idx;
        while ((idx = pending.indexOf('\r\n')) >= 0) {
          const line = pending.slice(0, idx);
          pending = pending.slice(idx + 2);
          const sp = line.indexOf(' ');
          if (sp < 0) continue;
          const tag = line.slice(0, sp);
          const cmd = line.slice(sp + 1);
          if (cmd.startsWith('LOGIN')) sock.write(`${tag} OK LOGIN completed\r\n`);
          else if (cmd === 'CAPABILITY') sock.write(`* CAPABILITY IMAP4rev1\r\n${tag} OK CAPABILITY completed\r\n`);
          else if (cmd.startsWith('SELECT')) sock.write(`* 1 EXISTS\r\n* OK [UIDVALIDITY 88] ok\r\n${tag} OK SELECT\r\n`);
          else if (cmd === 'UID SEARCH ALL') sock.write(`* SEARCH 55\r\n${tag} OK SEARCH\r\n`);
          else if (cmd.startsWith('UID FETCH 55')) {
            const payload = `* 1 FETCH (BODY[] {${litLen}}\r\n${spoofEml} UID 55)\r\n${tag} OK FETCH completed\r\n`;
            const buf = Buffer.from(payload, 'latin1');
            let pos = 0;
            const sendChunk = () => {
              if (pos >= buf.length || sock.destroyed) return;
              const end = Math.min(pos + 29, buf.length);
              sock.write(buf.subarray(pos, end));
              pos = end;
              if (pos < buf.length) setTimeout(sendChunk, 2);
            };
            sendChunk();
          } else if (cmd.startsWith('APPEND')) {
            sock.write(`${tag} NO [TRYCREATE] No such Drafts folder\r\n`);
          } else if (cmd === 'LOGOUT') {
            sock.end(`* BYE\r\n${tag} OK LOGOUT\r\n`);
          } else {
            sock.write(`${tag} BAD unexpected\r\n`);
          }
        }
      });
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const imapTcp = Sync.createImapAdapter({
      account: ACCT,
      host: '127.0.0.1',
      port,
      tls: false,
      user: ACCT,
      password: 'pw',
      timeoutMs: 5000,
    });
    try {
      const syncRes = await Sync.syncIncremental(imapTcp, ACCT, null);
      assert.strictEqual(syncRes.ok, true, syncRes.error && syncRes.error.message);
      assert.strictEqual(syncRes.nextCursor, 'uidv:88:last:55');
      assert.strictEqual(syncRes.threads.length, 1);
      assert(syncRes.threads[0].messages[0].text.includes('Line 2 after spoofed tag.'), 'spoofed tag inside {N} literal must not truncate body');

      const draftFail = await imapTcp.createDraft(ACCT, { to: 'shop@vendor.example', subject: 'Re: TCP', body: 'test' });
      assert.strictEqual(draftFail.ok, false);
      assert.strictEqual(draftFail.error.code, 'provider_error');
      await imapTcp.disconnect(ACCT);
    } finally {
      await imapTcp.disconnect(ACCT);
      await new Promise((resolve) => server.close(resolve));
    }
  });

  await test('CLI scripts/sync_spike.js: arg validation, missing env vars, and mock run', async () => {
    assert.throws(() => Spike.parseArgs(['--send']), /Unknown argument --send/);
    assert.throws(() => Spike.createAdapterFromEnv('gmail', ACCT, {}), /Missing MAILMAP_GMAIL_TOKEN/);
    assert.throws(() => Spike.createAdapterFromEnv('outlook', ACCT, {}), /Missing MAILMAP_GRAPH_TOKEN/);
    assert.throws(() => Spike.createAdapterFromEnv('imap', ACCT, {}), /Missing MAILMAP_IMAP_HOST/);

    const parsedRedacted = Spike.parseArgs(['--provider', 'gmail', '--account', ACCT, '--verify-delta', '--redact', '--create-test-draft']);
    assert.strictEqual(parsedRedacted.verifyDelta, true);
    assert.strictEqual(parsedRedacted.redact, true);
    assert.strictEqual(parsedRedacted.createTestDraft, true);

    const mockFetch = async (url, init = {}) => {
      if (url.endsWith('/users/me/profile')) return mockResp(200, { emailAddress: ACCT });
      if (url.includes('/users/me/threads?')) return mockResp(200, { threads: [{ id: 'th_cli_1', historyId: '900' }] });
      if (url.includes('/users/me/threads/th_cli_1?')) {
        return mockResp(200, {
          id: 'th_cli_1',
          historyId: '900',
          messages: [{
            id: 'msg_cli_1',
            internalDate: String(Date.parse('2026-11-05T10:00:00Z')),
            payload: {
              headers: [
                { name: 'Subject', value: 'RFQ-2502 plating quote' },
                { name: 'From', value: 'vendor@plating.example' },
                { name: 'Date', value: 'Thu, 05 Nov 2026 10:00:00 +0000' },
              ],
              body: { data: Buffer.from('Quote ready.').toString('base64url') },
            },
          }],
        });
      }
      if (url.includes('/users/me/history?')) return mockResp(200, { history: [], historyId: '901' });
      if (url.endsWith('/users/me/drafts') && init.method === 'POST') return mockResp(200, { id: 'cli_draft_1' });
      return mockResp(404, {});
    };
    const res = await Spike.runSpike(
      Spike.parseArgs(['--provider', 'gmail', '--account', ACCT, '--create-test-draft']),
      { MAILMAP_GMAIL_TOKEN: SECRET },
      { fetchImpl: mockFetch }
    );
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.draftResult.externalDraftId, 'cli_draft_1');
    assert(!JSON.stringify(res).includes(SECRET), 'CLI output never leaks token');

    const redacted = await Spike.runSpike(
      parsedRedacted,
      { MAILMAP_GMAIL_TOKEN: SECRET },
      { fetchImpl: mockFetch }
    );
    const redactedJson = JSON.stringify(redacted);
    assert.strictEqual(redacted.ok, true);
    assert.strictEqual(redacted.redacted, true);
    assert.strictEqual(redacted.account, '<redacted-account>');
    assert.strictEqual(redacted.cursorPresent, true);
    assert.strictEqual(redacted.deltaCheck && redacted.deltaCheck.ok, true);
    assert.strictEqual(redacted.deltaCheck && redacted.deltaCheck.cursorPreservedOrAdvanced, true);
    assert.strictEqual(redacted.draftCreated, true);
    assert.strictEqual(redacted.supportsSend, false);
    assert(!redactedJson.includes(ACCT), 'Redacted CLI output omits account email');
    assert(!redactedJson.includes(SECRET), 'Redacted CLI output omits token');
    assert(!redactedJson.includes('cli_draft_1'), 'Redacted CLI output omits raw draft ID');
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('UNCAUGHT', e); process.exit(1); });

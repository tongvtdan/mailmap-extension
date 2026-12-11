/* Stage 1 live incremental sync -> zero-token noise filter & auto-clustering tests (Wave 2 / T3).
   Zero external network calls; uses synthetic .example fixtures only.
   Usage: node test/stage1.js */
'use strict';

const assert = require('assert');
const zlib = require('zlib');

const Sync = require('../extension/sync');
const { loadScanner } = require('../companion/cluster');

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); console.log(`ok  - ${name}`); pass++; }
  catch (e) { console.log(`FAIL- ${name}\n      ${e && e.stack || e}`); fail++; }
}

const ACCT_A = 'ana.ruiz@northbend.example';
const ACCT_B = 'ops@second-buyer.example';

function mockResp(status, jsonObj, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => headers[String(k).toLowerCase()] || null },
    async text() { return jsonObj != null ? JSON.stringify(jsonObj) : ''; },
  };
}

const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function makePdf(text) {
  const s = zlib.deflateSync(Buffer.from(`BT (${text}) Tj ET`, 'latin1'));
  return Buffer.concat([
    Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${s.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
    s,
    Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1'),
  ]);
}

function makeXlsx(text) {
  const wb = '<?xml version="1.0"?><workbook><sheets><sheet name="BOM" r:id="r1"/></sheets></workbook>';
  const rels = '<?xml version="1.0"?><Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>';
  const s1 = `<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${text}</t></is></c></row></sheetData></worksheet>`;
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

function gmThread({ id, historyId, subject, from, to, date, text, att }) {
  const parts = [{ mimeType: 'text/plain', body: { data: b64u(Buffer.from(text)) } }];
  if (att) parts.push({ filename: att.filename, mimeType: att.mimeType, body: { attachmentId: att.attachmentId, size: att.bytes.length } });
  return {
    id,
    historyId,
    messages: [{
      id: `${id}_m1`,
      historyId,
      snippet: text.slice(0, 80),
      payload: {
        mimeType: 'multipart/mixed',
        headers: [
          { name: 'Subject', value: subject },
          { name: 'From', value: from },
          { name: 'To', value: to },
          { name: 'Date', value: date },
          { name: 'Message-ID', value: `<${id}@mail.example>` },
        ],
        parts,
      },
    }],
  };
}

(async function main() {
  const pdfSpec = makePdf('Part BRK-2231-A Finish RAL 7035 matte 50 pcs');
  const xlsxBom = makeXlsx('Part PO-881001 AL6061-T6 500 pcs');

  await test('MMScan.isNoiseThread excludes newsletters without blocking manufacturing anchors', () => {
    const { MMScan } = loadScanner();
    assert.strictEqual(typeof MMScan.isNoiseThread, 'function');
    const noiseRes = MMScan.isNoiseThread({
      subject: 'Weekly Tooling Digest',
      participants: [{ email: 'newsletter@tooling.example' }],
      messages: [{ from: 'newsletter@tooling.example', text: 'Click unsubscribe to manage preferences.' }],
    }, [ACCT_A]);
    assert.strictEqual(noiseRes.noise, true);
    assert.strictEqual(noiseRes.reason, 'newsletter_or_bulk');

    // Even if body says unsubscribe, presence of part number keeps it out of noise
    assert.strictEqual(MMScan.isNoiseThread({
      subject: 'Re: Quote BRK-2231-A',
      participants: [{ email: 'no-reply@vendor.example' }],
      messages: [{ from: 'no-reply@vendor.example', text: 'Updated PDF for BRK-2231-A. Unsubscribe at bottom.' }],
    }, [ACCT_A]).noise, false);
  });

  await test('Stage 1 live Gmail stream: concurrent orders, newsletter exclusion, incremental watch, error safety', async () => {
    const state = Sync.createStage1State();
    let mode = 'init';
    const attBytesMap = {
      att_pdf_brk: pdfSpec,
      att_xlsx_po: xlsxBom,
    };
    const tInit = {
      t_news: gmThread({ id: 't_news', historyId: '10', subject: 'Weekly tooling digest - Q4 promo', from: 'digest@media.example', to: ACCT_A, date: '2026-11-01T08:00:00Z', text: 'New blog post and special offer. Click to unsubscribe.' }),
      t_brk1: gmThread({ id: 't_brk1', historyId: '11', subject: 'RFQ BRK-2231-A precision bracket', from: 'buyer@customer.example', to: ACCT_A, date: '2026-11-02T09:00:00Z', text: 'Please quote BRK-2231-A SUS304 50 pcs.' }),
      t_brk2: gmThread({ id: 't_brk2', historyId: '12', subject: 'Coating spec doc uploaded', from: 'qa@coater.example', to: ACCT_A, date: '2026-11-03T10:00:00Z', text: 'See attached PDF specification.', att: { attachmentId: 'att_pdf_brk', filename: 'spec.pdf', mimeType: 'application/pdf', bytes: pdfSpec } }),
      t_po1: gmThread({ id: 't_po1', historyId: '13', subject: 'PO-881001 machining order', from: 'buyer2@oem.example', to: ACCT_A, date: '2026-11-04T10:00:00Z', text: 'Released PO-881001 for AL6061-T6 500 pcs.' }),
      t_po2: gmThread({ id: 't_po2', historyId: '14', subject: 'Workbook for Nov run', from: 'planner@oem.example', to: ACCT_A, date: '2026-11-04T11:00:00Z', text: 'Updated BOM workbook attached.', att: { attachmentId: 'att_xlsx_po', filename: 'bom.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: xlsxBom } }),
    };
    const tDelta = {
      t_po3: gmThread({ id: 't_po3', historyId: '20', subject: 'Anodize sub-vendor PO-881001', from: 'anodize@finish.example', to: ACCT_A, date: '2026-11-05T12:00:00Z', text: 'PO-881001 anodizing AL6061-T6 500 pcs ready Nov 20.' }),
    };

    const fetchImpl = async (url) => {
      if (url.endsWith('/users/me/profile')) return mockResp(200, { emailAddress: ACCT_A });
      if (mode === '429') return mockResp(429, { error: { message: 'Rate limit' } }, { 'retry-after': '4' });
      if (mode === 'net') throw new TypeError('network down');
      if (url.includes('/users/me/threads?')) return mockResp(200, { threads: Object.keys(tInit).map((id) => ({ id })) });
      for (const [id, obj] of Object.entries(Object.assign({}, tInit, tDelta))) {
        if (url.includes(`/users/me/threads/${id}?`)) return mockResp(200, obj);
      }
      if (url.includes('/users/me/history?startHistoryId=14')) {
        return mockResp(200, { historyId: '20', history: [{ messagesAdded: [{ message: { threadId: 't_po3' } }] }] });
      }
      const mAtt = url.match(/\/attachments\/([^/?]+)/);
      if (mAtt && attBytesMap[mAtt[1]]) return mockResp(200, { data: b64u(attBytesMap[mAtt[1]]) });
      return mockResp(404, {});
    };

    const gmail = Sync.createGmailAdapter({ account: ACCT_A, token: 'tok-a', fetchImpl });
    const r1 = await Sync.syncAndCluster(gmail, ACCT_A, state, { limit: 20 });
    assert.strictEqual(r1.ok, true);
    assert.strictEqual(r1.aiCalls, 0);
    assert.strictEqual(r1.nextCursor, '14');
    assert.deepStrictEqual(r1.excluded.map((x) => x.key), ['t_news']);
    assert.strictEqual(r1.clusters.length, 2, 'two concurrent orders cluster separately');
    assert(r1.clusters.every((c) => c.status === 'proposed' && c.account === ACCT_A));
    assert(r1.clusters.some((c) => c.label === 'BRK-2231-A' && c.threadKeys.includes('t_brk2')), 'attachment-only PDF part number links t_brk2');
    assert(r1.clusters.some((c) => c.label === 'PO-881001' && c.threadKeys.includes('t_po2')), 'attachment-only XLSX part number links t_po2');
    assert.strictEqual(r1.attachmentCoverage.summary, 'Readable attachments: 2 of 2');

    // Transient 429 & network errors must preserve cursor '14' and prior clusters
    mode = '429';
    const rl = await Sync.syncAndCluster(gmail, ACCT_A, state);
    assert.strictEqual(rl.ok, false);
    assert.strictEqual(rl.error.code, 'rate_limited');
    assert.strictEqual(rl.nextCursor, '14');
    assert.strictEqual(state.accounts[ACCT_A].cursor, '14');
    assert.strictEqual(rl.clusters.length, 2);

    mode = 'net';
    const net = await Sync.syncAndCluster(gmail, ACCT_A, state);
    assert.strictEqual(net.ok, false);
    assert.strictEqual(net.error.code, 'network');
    assert.strictEqual(net.nextCursor, '14');

    // Incremental watch adds sub-vendor thread t_po3 to PO-881001 cluster
    mode = 'delta';
    const r2 = await Sync.syncAndCluster(gmail, ACCT_A, state);
    assert.strictEqual(r2.ok, true);
    assert.strictEqual(r2.aiCalls, 0);
    assert.strictEqual(r2.nextCursor, '20');
    const poCluster = r2.clusters.find((c) => c.label === 'PO-881001');
    assert.deepStrictEqual(poCluster.threadKeys.sort(), ['t_po1', 't_po2', 't_po3']);
  });

  await test('Account isolation & IMAP live sync: identical order numbers never merge across accounts', async () => {
    const state = Sync.createStage1State();
    const makeImapMock = (acct) => {
      const eml1 = [
        'Message-ID: <m1@v.example>',
        'From: vendor@v.example',
        `To: ${acct}`,
        'Subject: Order BRK-2231-A quote',
        'Date: Tue, 03 Nov 2026 10:00:00 +0000',
        '',
        'Quote for BRK-2231-A 50 pcs.',
      ].join('\r\n');
      const eml2 = [
        'Message-ID: <m2@v.example>',
        'From: vendor@v.example',
        `To: ${acct}`,
        'Subject: Order BRK-2231-A schedule',
        'Date: Wed, 04 Nov 2026 10:00:00 +0000',
        '',
        'BRK-2231-A 50 pcs ships Nov 20.',
      ].join('\r\n');
      return Sync.createImapAdapter({
        account: acct,
        host: 'imap.example',
        user: acct,
        password: 'pw',
        transportFactory: async () => ({
          async connect() {},
          async command(tag, cmd) {
            if (cmd.startsWith('LOGIN')) return `${tag} OK LOGIN\r\n`;
            if (cmd === 'CAPABILITY') return `* CAPABILITY IMAP4rev1\r\n${tag} OK CAP\r\n`;
            if (cmd.startsWith('SELECT')) return `* 2 EXISTS\r\n* OK [UIDVALIDITY 9] ok\r\n${tag} OK SELECT\r\n`;
            if (cmd === 'UID SEARCH ALL') return `* SEARCH 1 2\r\n${tag} OK SEARCH\r\n`;
            if (cmd.startsWith('UID FETCH 1,2')) {
              return `* 1 FETCH (UID 1 BODY[] {${Buffer.byteLength(eml1, 'latin1')}}\r\n${eml1})\r\n`
                + `* 2 FETCH (UID 2 BODY[] {${Buffer.byteLength(eml2, 'latin1')}}\r\n${eml2})\r\n${tag} OK FETCH\r\n`;
            }
            return `${tag} OK\r\n`;
          },
          async close() {},
        }),
      });
    };

    const resA = await Sync.syncAndCluster(makeImapMock(ACCT_A), ACCT_A, state);
    const resB = await Sync.syncAndCluster(makeImapMock(ACCT_B), ACCT_B, state);
    assert.strictEqual(resA.ok, true);
    assert.strictEqual(resB.ok, true);
    assert.strictEqual(resA.clusters[0].account, ACCT_A);
    assert.strictEqual(resB.clusters[0].account, ACCT_B);
    assert(resA.clusters.every((c) => c.account === ACCT_A));
    assert(resB.clusters.every((c) => c.account === ACCT_B));
    assert.strictEqual(resA.clusters[0].threadKeys.length, 2);
    assert.strictEqual(resB.clusters[0].threadKeys.length, 2);
  });

  await test('PRD-strict mode: zero getAttachment calls, stripped metadata only, zero leaked text', async () => {
    let getAttachmentCalls = 0;
    const fakeAdapter = {
      provider: 'gmail',
      capabilities: { createDraft: true, applyLabel: true, watchChanges: true, attachments: true, supportsSend: false },
      async listThreads(acct) {
        return {
          nextCursor: 'c_strict',
          threads: [{
            key: 't_s1',
            account: acct,
            source: 'gmail',
            subject: 'Secret PO-881001',
            firstDate: '2026-11-01T00:00:00Z',
            lastDate: '2026-11-01T00:00:00Z',
            participants: [{ email: 'v@vendor.example', name: 'V' }],
            messages: [{
              id: 'm_s1',
              messageId: '<ms1@v.example>',
              from: 'v@vendor.example',
              fromName: 'V',
              to: [{ email: acct, name: '' }],
              date: '2026-11-01T00:00:00Z',
              snippet: 'Sensitive pricing',
              text: 'Confidential price $999',
              attachments: [{ id: `${acct}|m_s1|att1`, attachmentId: 'att1', filename: 'quote.pdf', mimeType: 'application/pdf', sizeBytes: 512, extractionStatus: 'pending' }],
            }],
          }],
        };
      },
      async getAttachment() { getAttachmentCalls++; throw new Error('must not run in strict mode'); },
      async getThread() { throw new Error('unused'); },
      async createDraft() { return { ok: true }; },
      async applyLabel() { return { ok: true }; },
      async watchChanges() { return { updatedThreadKeys: [], nextCursor: 'c_strict' }; },
      async disconnect() { return { ok: true }; },
    };

    const state = Sync.createStage1State();
    const res = await Sync.syncAndCluster(fakeAdapter, ACCT_A, state, { strict: true });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.aiCalls, 0);
    assert.strictEqual(getAttachmentCalls, 0);
    const saved = state.accounts[ACCT_A].threads.t_s1;
    assert.strictEqual(saved.subject, '');
    assert(!('text' in saved.messages[0]) && !('snippet' in saved.messages[0]));
    assert.strictEqual(state.accounts[ACCT_A].attachments[`${ACCT_A}|m_s1|att1`].extractionStatus, 'stripped');
    assert.strictEqual(state.accounts[ACCT_A].attachments[`${ACCT_A}|m_s1|att1`].extractedText, null);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('UNCAUGHT', e); process.exit(1); });

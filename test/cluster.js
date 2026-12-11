// Unit tests for companion/cluster.js on the synthetic RFQ-2502 fixture (R3). Pure Node, offline.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { ingest, ingestPath } = require('../companion/ingest');
const { proposeClusters, loadScanner } = require('../companion/cluster');

const FIX = path.join(__dirname, 'fixtures', 'rfq-2502');
const ACCT_A = 'ana.ruiz@northbend-mfg.example';
const ACCT_B = 'ops@second-mailbox.example';
const pdfExtractor = (buf) => [...buf.toString('latin1').matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => m[1]).join('\n');
const exp = JSON.parse(fs.readFileSync(path.join(FIX, 'expected.json'), 'utf8'));

let pass = 0; let fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('ok  -', name); } catch (e) { fail++; console.log('FAIL-', name, '\n     ', e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n      ') : e); }
}
const eml = (id, subject, body, extra) => Object.entries(Object.assign({ 'Message-ID': `<${id}@t.example>`, From: 'Lee <lee@vendor.example>', To: 'ops@second-mailbox.example', Subject: subject, Date: 'Tue, 03 Nov 2026 10:00:00 +0000' }, extra || {}))
  .map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n\r\n' + body + '\r\n';
const keysFor = (r, ids) => ids.map((id) => r.threads.find((t) => t.messages[0].messageId === [...exp.orderThreads, ...exp.noiseThreads].find((e) => e.id === id).rootMessageId).key);

(async () => {
  const fx = await ingestPath(FIX, { account: ACCT_A, includeLooseAttachments: false, pdfExtractor });

  await test('fixture: all RFQ-2502 threads form one proposed cluster; noise excluded', () => {
    const r = proposeClusters(fx);
    assert.strictEqual(r.clusters.length, 1, JSON.stringify(r.clusters.map((c) => c.threadKeys)));
    const c = r.clusters[0];
    assert.strictEqual(c.status, 'proposed');
    assert.strictEqual(c.account, ACCT_A);
    assert.deepStrictEqual([...c.threadKeys].sort(), keysFor(fx, exp.expectedCluster.threadIds).sort());
    assert.deepStrictEqual(r.unclustered.map((u) => u.key).sort(), keysFor(fx, exp.expectedCluster.excludedThreadIds).sort());
    assert(c.anchors.ids.includes('RFQ-2502') && c.anchors.ids.includes('MM-BRK-2502'));
    assert.strictEqual(c.label, 'RFQ-2502');
    for (const want of ['RAL 7035', 'matte', 'semi-gloss']) assert(c.anchors.finishes.includes(want), 'finish ' + want);
    assert(c.anchors.revs.includes('REV C'));
    // every member has at least one evidence link with readable reasons
    for (const k of c.threadKeys) assert(c.evidence.some((e) => (e.a === k || e.b === k) && e.reasons.some((x) => /^Both mention /.test(x))), 'no evidence for ' + k);
  });

  await test('attachment-only part number surfaces in link scoring and clustering', async () => {
    const csv = Buffer.from('part_number,qty\nZX-90210,40\n').toString('base64');
    const withAtt = eml('att', 'Paint quote', 'Hi, see the attached sheet.', { 'Content-Type': 'multipart/mixed; boundary="Q"' })
      .replace('Hi, see the attached sheet.', `--Q\r\nContent-Type: text/plain\r\n\r\nHi, see the attached sheet.\r\n--Q\r\nContent-Type: text/csv; name="parts.csv"\r\nContent-Disposition: attachment; filename="parts.csv"\r\nContent-Transfer-Encoding: base64\r\n\r\n${csv}\r\n--Q--`);
    const r = await ingest([
      { name: 'att.eml', data: withAtt },
      { name: 'po.eml', data: eml('po', 'PO for ZX-90210 brackets', 'Order for 40 pcs placed.') },
    ], { account: ACCT_B });
    assert.strictEqual(r.errors.length, 0, JSON.stringify(r.errors));
    const c = proposeClusters(r);
    assert.strictEqual(c.clusters.length, 1);
    assert(c.clusters[0].evidence[0].reasons.includes('Both mention ZX-90210'));
    // without attachment text the same threads share nothing and stay apart
    const noAtt = proposeClusters({ threads: r.threads, attachments: [] });
    assert.strictEqual(noAtt.clusters.length, 0);
  });

  await test('cross-account duplicates are never merged', async () => {
    const mbox = fs.readFileSync(path.join(FIX, 'rfq-2502.mbox'));
    const r = await ingest([
      { name: 'a.mbox', data: mbox, account: ACCT_A },
      ...exp.files.eml.map((f) => ({ name: f, data: fs.readFileSync(path.join(FIX, f)), account: ACCT_A })),
      { name: 'b.mbox', data: mbox, account: ACCT_B },
      { name: 'b-lone.eml', data: eml('lone', 'Status of RFQ-2502?', 'Any update on RFQ-2502 MM-BRK-2502?', { From: 'Lee <lee@vendor.example>' }), account: 'third@other.example' },
    ], { pdfExtractor });
    const c = proposeClusters(r);
    const acctOf = new Map(r.threads.map((t) => [t.account + '\u0000' + t.key, t.account]));
    for (const cl of c.clusters) for (const k of cl.threadKeys) assert(acctOf.has(cl.account + '\u0000' + k), `cluster ${cl.id} has key ${k} not in its account`);
    const a = c.clusters.filter((x) => x.account === ACCT_A); const b = c.clusters.filter((x) => x.account === ACCT_B);
    assert.strictEqual(a.length, 1); assert.strictEqual(b.length, 1);
    assert.strictEqual(a[0].threadKeys.length, 10);
    assert.strictEqual(b[0].threadKeys.length, 5, 'account B holds only its mbox copy of T01-T05');
    assert.notStrictEqual(a[0].id, b[0].id);
    assert(!c.clusters.some((x) => x.account === 'third@other.example'), 'a single thread in a third account must not join another account');
    assert(c.unclustered.some((u) => u.account === 'third@other.example'));
  });

  await test('suggestions only: inputs untouched, deterministic output', () => {
    const before = JSON.stringify(fx);
    const r1 = proposeClusters(fx);
    const r2 = proposeClusters({ threads: fx.threads.slice().reverse(), attachments: fx.attachments.slice().reverse() });
    assert.strictEqual(JSON.stringify(fx), before, 'proposeClusters must not mutate its input');
    assert.strictEqual(JSON.stringify(r1), JSON.stringify(r2));
    assert(r1.clusters.every((c) => c.status === 'proposed' && !('confirmed' in c)));
  });

  await test('PRD-strict ingest still clusters from metadata and keeps noise out', async () => {
    const strict = await ingestPath(FIX, { account: ACCT_A, strict: true });
    const r = proposeClusters(strict);
    const noise = new Set(keysFor(strict, exp.expectedCluster.excludedThreadIds));
    assert(r.clusters.every((c) => c.threadKeys.every((k) => !noise.has(k))));
    assert.strictEqual(r.clusters.length, 1);
    assert(r.clusters[0].threadKeys.length >= 8, 'subjects alone should still tie most order threads');
  });

  await test('bad input is tolerated', () => {
    assert.deepStrictEqual(proposeClusters(null), { clusters: [], unclustered: [] });
    assert.deepStrictEqual(proposeClusters({ threads: [null, { key: 'x' }, { account: 'a@b.example' }] }), { clusters: [], unclustered: [] });
    assert(loadScanner().MMScan.terms('RAL 7035').finishes.includes('RAL 7035'));
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('UNCAUGHT', e); process.exit(1); });

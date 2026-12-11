// Unit tests for companion/ingest.js and the synthetic RFQ-2502 fixture (R1, R2). Pure Node, offline.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const { ingest, ingestPath } = require('../companion/ingest');

const FIX = path.join(__dirname, 'fixtures', 'rfq-2502');
const ACCT_A = 'ana.ruiz@northbend-mfg.example';
const ACCT_B = 'ops@second-mailbox.example';
// Mocked pluggable PDF extractor: reads uncompressed `(text) Tj` operators.
const pdfExtractor = (buf) => [...buf.toString('latin1').matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => m[1]).join('\n');

let pass = 0; let fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('ok  -', name); } catch (e) { fail++; console.log('FAIL-', name, '\n     ', e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n      ') : e); }
}
const eml = (h, body) => Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n\r\n' + body + '\r\n';
const b64 = (s) => Buffer.from(s).toString('base64').replace(/(.{76})/g, '$1\n');
function mime(headers, parts) {
  const b = 'XB';
  return eml(Object.assign({}, headers, { 'Content-Type': `multipart/mixed; boundary="${b}"` }),
    parts.map((p) => `--${b}\r\n${Object.entries(p.h).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n${p.body}\r\n`).join('') + `--${b}--`);
}
const H = (id, extra) => Object.assign({ 'Message-ID': `<${id}@x.example>`, From: 'Lee <lee@vendor.example>', To: 'ana@shop.example', Subject: 'Order 77', Date: 'Tue, 03 Nov 2026 10:00:00 +0000' }, extra || {});

(async () => {
  const exp = JSON.parse(fs.readFileSync(path.join(FIX, 'expected.json'), 'utf8'));
  const fx = await ingestPath(FIX, { account: ACCT_A, includeLooseAttachments: false, pdfExtractor });
  const byRoot = (rootId) => fx.threads.find((t) => t.messages[0].messageId === rootId);

  await test('fixture: only synthetic .example addresses and domains (no PII)', () => {
    const files = [];
    const walk = (p) => fs.statSync(p).isDirectory() ? fs.readdirSync(p).forEach((f) => walk(path.join(p, f))) : files.push(p);
    walk(FIX);
    for (const f of files) {
      const s = fs.readFileSync(f, 'latin1');
      for (const m of s.match(/[\w.+-]+@[\w.-]+/g) || []) {
        if (/^\d+@xxx$/.test(m)) continue; // mbox "From " separator placeholder
        assert(/\.example$/.test(m) || /@local\.invalid$/.test(m), `${path.relative(FIX, f)}: non-.example address ${m}`);
      }
      assert(!/https?:\/\//i.test(s), `${path.relative(FIX, f)}: contains a URL`);
    }
    assert(fx.threads.every((t) => t.participants.every((p) => /\.example$/.test(p.email))));
  });

  await test('fixture: expected.json shape and parse counts (10 order + 2 noise threads)', () => {
    assert(exp.synthetic === true && exp.account === ACCT_A);
    assert.strictEqual(exp.orderThreads.length, 10);
    assert.strictEqual(exp.noiseThreads.length, 2);
    assert.strictEqual(fx.errors.length, 0, JSON.stringify(fx.errors));
    assert.strictEqual(fx.threads.length, 12);
    for (const e of exp.orderThreads.concat(exp.noiseThreads)) {
      const t = byRoot(e.rootMessageId);
      assert(t, 'missing thread ' + e.id);
      assert.strictEqual(t.messages.length, e.messageCount, e.id);
      assert.strictEqual(t.subject, e.subject, e.id);
      assert.strictEqual(t.source, e.source, e.id);
      assert.strictEqual(t.account, ACCT_A);
      if (e.gmThreadId) assert.strictEqual(t.key, BigInt(e.gmThreadId).toString(16), e.id);
      assert.deepStrictEqual(t.messages.flatMap((m) => m.attachments.map((a) => a.filename)), e.attachments, e.id);
    }
    const order = exp.orderThreads.map((e) => byRoot(e.rootMessageId));
    assert(order.every((t) => /RFQ-2502|PO-2502-4471|MM-BRK-2502/.test(t.subject + t.messages.map((m) => m.text).join(' '))));
    assert(exp.noiseThreads.every((e) => !/RFQ-2502|MM-BRK-2502/.test(byRoot(e.rootMessageId).messages.map((m) => m.text).join(' '))));
  });

  await test('fixture: attachments match standalone copies and sha256 manifest', () => {
    for (const a of exp.attachments) {
      const file = fs.readFileSync(path.join(FIX, 'attachments', a.filename));
      assert.strictEqual(crypto.createHash('sha256').update(file).digest('hex'), a.sha256, a.filename);
      const got = fx.attachments.find((x) => x.filename === a.filename);
      assert(got && got.sizeBytes === a.bytes && got.extractionStatus === 'ok', a.filename);
      assert.strictEqual(got.threadKey, byRoot(exp.orderThreads.find((t) => t.id === a.threadId).rootMessageId).key);
    }
  });

  await test('fixture: finish conflict, schedule slip, open questions quotes are reproducibly parsed', () => {
    const types = exp.driftAlerts.map((d) => d.type);
    assert(types.includes('finish_conflict') && types.includes('schedule_slip'));
    const fin = exp.driftAlerts.find((d) => d.type === 'finish_conflict');
    assert.deepStrictEqual(fin.values, ['RAL 7035 matte', 'RAL 7035 semi-gloss']);
    const slip = exp.driftAlerts.find((d) => d.type === 'schedule_slip');
    assert.deepStrictEqual(slip.values, ['2026-11-19', '2026-11-10']);
    const sides = exp.driftAlerts.flatMap((d) => d.sides).concat(exp.openQuestions);
    for (const s of sides) {
      const t = byRoot(exp.orderThreads.find((x) => x.id === s.threadId).rootMessageId);
      const m = t.messages.find((x) => x.messageId === s.messageId);
      assert(m, 'message ' + s.messageId);
      if (s.date) assert.strictEqual(m.date.slice(0, 10), s.date);
      const src = s.attachment ? fx.attachments.find((a) => a.messageId === m.messageId && a.filename === s.attachment).extractedText : m.text;
      assert(src.includes(s.quote), `quote not found: ${s.quote}`);
    }
    assert.deepStrictEqual(exp.expectedCluster.threadIds, exp.orderThreads.map((t) => t.id));
    assert.deepStrictEqual(exp.expectedCluster.excludedThreadIds, exp.noiseThreads.map((t) => t.id));
  });

  await test('fixture: loose attachment files ingest as standalone Attachment objects', async () => {
    const r = await ingestPath(path.join(FIX, 'attachments'), { account: ACCT_A, pdfExtractor });
    assert.strictEqual(r.threads.length, 0);
    assert.strictEqual(r.attachments.length, 4);
    assert(r.attachments.every((a) => a.threadKey === null && a.extractionStatus === 'ok' && a.extractedText));
    assert(r.attachments.find((a) => a.filename === 'PO-2502-4471.csv').extractedText.includes('RAL 7035 matte'));
  });

  await test('account isolation: identical mail in two accounts never merges', async () => {
    const mbox = fs.readFileSync(path.join(FIX, 'rfq-2502.mbox'));
    const reply = eml(H('b-reply', { 'In-Reply-To': '<t06m1@northbend-mfg.example>', References: '<t06m1@northbend-mfg.example>', Subject: 'Re: Sub-vendor switch' }), 'cross-account reply');
    const r = await ingest([
      { name: 'a.mbox', data: mbox, account: ACCT_A },
      { name: 'T06-01.eml', data: fs.readFileSync(path.join(FIX, 'eml', 'T06-01.eml')), account: ACCT_A },
      { name: 'b.mbox', data: mbox, account: ACCT_B },
      { name: 'b-reply.eml', data: reply, account: ACCT_B },
    ], { pdfExtractor });
    assert.strictEqual(r.errors.length, 0);
    const a = r.threads.filter((t) => t.account === ACCT_A); const b = r.threads.filter((t) => t.account === ACCT_B);
    assert.strictEqual(a.length, 8); assert.strictEqual(b.length, 8);
    assert.deepStrictEqual(a.filter((t) => t.source === 'mbox').map((t) => t.key), b.filter((t) => t.source === 'mbox').map((t) => t.key));
    const t06a = a.find((t) => t.key === 'ref:<t06m1@northbend-mfg.example>');
    const t06b = b.find((t) => t.key === 'ref:<t06m1@northbend-mfg.example>');
    assert.strictEqual(t06a.messages.length, 1, 'account B reply must not join account A thread');
    assert.strictEqual(t06b.messages.length, 1);
    assert(r.attachments.every((x) => x.id.startsWith(x.account + '|')));
    assert.strictEqual(new Set(r.attachments.map((x) => x.id)).size, r.attachments.length);
  });

  await test('determinism: input order does not change output', async () => {
    const inputs = [{ name: 'rfq-2502.mbox', data: fs.readFileSync(path.join(FIX, 'rfq-2502.mbox')) }]
      .concat(exp.files.eml.map((f) => ({ name: f, data: fs.readFileSync(path.join(FIX, f)) })));
    const r1 = await ingest(inputs, { account: ACCT_A, pdfExtractor });
    const r2 = await ingest(inputs.slice().reverse(), { account: ACCT_A, pdfExtractor });
    assert.strictEqual(JSON.stringify(r1), JSON.stringify(r2));
    assert.strictEqual(r1.threads.length, 12);
  });

  await test('threading: a root without a Gmail thread id joins its reply that has one', async () => {
    const m = (id, extra) => eml(H(id, extra), 'b');
    const r = await ingest([
      { name: 'child.eml', data: m('child', { 'X-GM-THRID': '255', 'In-Reply-To': '<root@x.example>', References: '<root@x.example>' }) },
      { name: 'root.eml', data: m('root') },
    ], { account: ACCT_A });
    assert.deepStrictEqual(r.threads.map((t) => [t.key, t.messages.length]), [['ff', 2]]);
  });

  await test('eml: encoded-word subject, quoted-printable and HTML-only bodies', async () => {
    const r = await ingest([
      { name: 'qp.eml', data: eml(H('qp', { Subject: '=?UTF-8?B?Q2Fmw6kgb3JkZXI=?=', 'Content-Type': 'text/plain; charset=utf-8', 'Content-Transfer-Encoding': 'quoted-printable' }), 'Caf=C3=A9 order ships 2026-11-20 =\r\nconfirmed.\r\n> quoted old line') },
      { name: 'html.eml', data: eml(H('html', { 'Content-Type': 'text/html' }), '<p>Ship <b>RAL&nbsp;7035</b></p><script>bad()</script>') },
    ], { account: ACCT_A });
    assert.strictEqual(r.errors.length, 0);
    const qp = r.threads.find((t) => t.key === 'ref:<qp@x.example>');
    assert.strictEqual(qp.subject, 'Café order');
    assert(qp.messages[0].text.includes('Café order ships 2026-11-20 confirmed.'));
    assert(!qp.messages[0].snippet.includes('quoted old line'));
    const html = r.threads.find((t) => t.key === 'ref:<html@x.example>');
    assert(/Ship\s+RAL 7035/.test(html.messages[0].text) && !html.messages[0].text.includes('bad()'));
  });

  await test('failures: malformed, encrypted, oversized, undecodable inputs return structured errors', async () => {
    const good = eml(H('ok1'), 'fine body');
    const noFrom = 'Subject: hi\r\nDate: Tue, 03 Nov 2026 10:00:00 +0000\r\n\r\nno sender';
    const mboxMixed = `From x@xxx Tue Nov 03 10:00:00 +0000 2026\n${noFrom}\n\nFrom y@xxx Tue Nov 03 10:00:00 +0000 2026\n${eml(H('ok2'), 'second ok')}`;
    const encPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Filter /Standard >>\nendobj\ntrailer\n<< /Encrypt 1 0 R >>\n%%EOF');
    let extractorCalls = 0;
    const r = await ingest([
      { name: 'ok.eml', data: good },
      { name: 'garbage.eml', data: 'this is not an email at all' },
      { name: 'nofrom.eml', data: noFrom },
      { name: 'mixed.mbox', data: mboxMixed },
      { name: 'notmbox.mbox', data: 'no separators here' },
      { name: 'big.eml', data: Buffer.alloc(20000, 65) },
      { name: 'sealed.eml', data: eml(H('enc', { 'Content-Type': 'multipart/encrypted; protocol="application/pgp-encrypted"; boundary="E"' }), '--E\r\nContent-Type: application/octet-stream\r\n\r\n-----BEGIN PGP MESSAGE-----\r\n--E--') },
      { name: 'atts.eml', data: mime(H('atts'), [
        { h: { 'Content-Type': 'text/plain' }, body: 'see attachments' },
        { h: { 'Content-Type': 'application/pdf; name="locked.pdf"', 'Content-Disposition': 'attachment; filename="locked.pdf"', 'Content-Transfer-Encoding': 'base64' }, body: encPdf.toString('base64') },
        { h: { 'Content-Type': 'text/csv; name="bad.csv"', 'Content-Disposition': 'attachment; filename="bad.csv"', 'Content-Transfer-Encoding': 'base64' }, body: '@@@not-base64@@@' },
        { h: { 'Content-Type': 'text/plain; name="huge.txt"', 'Content-Disposition': 'attachment; filename="huge.txt"', 'Content-Transfer-Encoding': 'base64' }, body: b64('x'.repeat(3000)) },
        { h: { 'Content-Type': 'application/pdf; name="boom.pdf"', 'Content-Disposition': 'attachment; filename="boom.pdf"', 'Content-Transfer-Encoding': 'base64' }, body: b64('%PDF-1.4 boom') },
        { h: { 'Content-Type': 'image/png; name="pic.png"', 'Content-Disposition': 'attachment; filename="pic.png"', 'Content-Transfer-Encoding': 'base64' }, body: b64('png') },
      ]) },
      { name: 'photo.jpg', data: 'x' },
      { name: 'null.eml', data: null },
    ], { account: ACCT_A, maxInputBytes: 16384, maxAttachmentBytes: 2048,
      pdfExtractor: (buf) => { extractorCalls++; if (/boom/.test(buf.toString())) throw new Error('parser crashed'); return 'x'; } });
    const codes = r.errors.map((e) => e.code);
    for (const c of ['malformed_message', 'malformed_mbox', 'oversized_input', 'encrypted_message', 'encrypted_attachment', 'decode_failed', 'oversized_attachment', 'pdf_extract_failed', 'unsupported_type', 'invalid_input'])
      assert(codes.includes(c), 'missing error code ' + c + ' in ' + codes.join(','));
    assert(r.errors.every((e) => typeof e.message === 'string' && e.severity && 'input' in e && 'account' in e));
    assert.strictEqual(r.errors.filter((e) => e.code === 'malformed_message').length, 3);
    const noAcct = await ingest([{ name: 'noacct.eml', data: good }], {});
    assert.deepStrictEqual(noAcct.errors.map((e) => e.code), ['missing_account']);
    assert.strictEqual(noAcct.threads.length, 0);
    // nothing from failed inputs leaks in; valid messages survive
    const keys = r.threads.map((t) => t.key).sort();
    assert.deepStrictEqual(keys, ['ref:<atts@x.example>', 'ref:<enc@x.example>', 'ref:<ok1@x.example>', 'ref:<ok2@x.example>']);
    const sealed = r.threads.find((t) => t.key === 'ref:<enc@x.example>').messages[0];
    assert(sealed.encrypted && sealed.text === '' && !sealed.text.includes('PGP'));
    const st = Object.fromEntries(r.attachments.map((a) => [a.filename, a.extractionStatus]));
    assert.deepStrictEqual(st, { 'locked.pdf': 'encrypted', 'bad.csv': 'unsupported', 'huge.txt': 'oversized', 'boom.pdf': 'unsupported', 'pic.png': 'unsupported' });
    assert(r.attachments.every((a) => a.extractedText === null));
    assert.strictEqual(extractorCalls, 1, 'encrypted PDF must not reach the extractor');
    const noPdf = await ingest([{ name: 'a.pdf', data: '%PDF-1.4 hi' }], { account: ACCT_A });
    assert.strictEqual(noPdf.attachments[0].extractionStatus, 'unsupported');
    assert.strictEqual(noPdf.errors[0].code, 'pdf_extractor_missing');
    const empty = await ingest(undefined, { account: ACCT_A });
    assert.strictEqual(empty.errors[0].code, 'invalid_input');
    const missing = await ingestPath(path.join(FIX, 'does-not-exist'), { account: ACCT_A });
    assert.strictEqual(missing.errors[0].code, 'not_found');
  });

  await test('PRD-strict: zero body text, snippets, or attachment contents remain', async () => {
    let calls = 0;
    const r = await ingestPath(FIX, { account: ACCT_A, strict: true, pdfExtractor: (b) => { calls++; return pdfExtractor(b); } });
    assert.strictEqual(calls, 0, 'PDF extractor must not run in strict mode');
    assert.strictEqual(r.threads.length, 12);
    for (const t of r.threads) for (const m of t.messages) {
      assert(!('text' in m) && !('snippet' in m), 'body/snippet leaked');
      assert(m.attachments.every((a) => a.extractionStatus === 'stripped'));
    }
    assert(r.attachments.length === 8 && r.attachments.every((a) => a.extractedText === null && a.extractionStatus === 'stripped'));
    const json = JSON.stringify(r);
    for (const needle of ['Return date for your coated parts', 'semi-gloss', 'Can you confirm this is acceptable', 'po_number,line', 'Please quote RFQ-2502', 'flatness_mm'])
      assert(!json.includes(needle), 'strict output contains body/attachment text: ' + needle);
    assert(json.includes('Coating vendor delay for RFQ-2502'), 'subjects stay as metadata');
  });

  await test('extension/mbox.js stays untouched and still loads in a browser-like sandbox', () => {
    const vm = require('vm');
    const ctx = { self: {}, TextDecoder, Uint8Array, BigInt, atob: (s) => Buffer.from(s, 'base64').toString('binary') };
    ctx.self = ctx;
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'extension', 'mbox.js'), 'utf8'), ctx);
    assert(ctx.MMmbox && typeof ctx.MMmbox.parseFile === 'function');
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('UNCAUGHT', e); process.exit(1); });

// Unit tests for companion/drafts.js (R5): follow-up drafts and non-sending delivery adapters. Pure Node, offline.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const http = require('http');
const https = require('https');
const net = require('net');
const { ingest, ingestPath } = require('../companion/ingest');
const { detectDrift } = require('../companion/drift');
const { buildDrafts, deliverDraft, ADAPTERS, exactQuote } = require('../companion/drafts');

// Any network attempt during these tests is a failure.
let netCalls = 0;
const trap = (name) => () => { netCalls++; throw new Error('network call attempted: ' + name); };
global.fetch = trap('fetch'); http.request = trap('http.request'); https.request = trap('https.request');
http.get = trap('http.get'); https.get = trap('https.get'); net.connect = trap('net.connect'); net.createConnection = trap('net.createConnection');

const FIX = path.join(__dirname, 'fixtures', 'rfq-2502');
const ACCT_A = 'ana.ruiz@northbend-mfg.example';
const ACCT_B = 'ops@second-mailbox.example';
const NOW = '2026-12-03';
const pdfExtractor = (buf) => [...buf.toString('latin1').matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => m[1]).join('\n');
const exp = JSON.parse(fs.readFileSync(path.join(FIX, 'expected.json'), 'utf8'));

let pass = 0; let fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('ok  -', name); } catch (e) { fail++; console.log('FAIL-', name, '\n     ', e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n      ') : e); }
}
let n = 0;
const eml = (subject, body, opts) => {
  const o = Object.assign({ from: 'Ops <ops@second-mailbox.example>', to: 'Lee <lee@vendor.example>', date: 'Tue, 03 Nov 2026 10:00:00 +0000' }, opts);
  const id = o.id || 'd' + (++n);
  return { name: id + '.eml', account: o.account, data: [`Message-ID: <${id}@t.example>`, `From: ${o.from}`].concat(o.to ? [`To: ${o.to}`] : [])
    .concat([`Subject: ${subject}`, `Date: ${o.date}`]).concat(o.reply ? [`In-Reply-To: <${o.reply}@t.example>`, `References: <${o.reply}@t.example>`] : []).join('\r\n') + '\r\n\r\n' + body + '\r\n' };
};

(async () => {
  const fx = await ingestPath(FIX, { account: ACCT_A, includeLooseAttachments: false, pdfExtractor });
  const rootOf = (tid) => [...exp.orderThreads, ...exp.noiseThreads].find((e) => e.id === tid).rootMessageId;
  const keyOf = (tid) => fx.threads.find((t) => t.messages[0].messageId === rootOf(tid)).key;
  const textOf = (ev) => {
    const t = fx.threads.find((x) => x.key === ev.threadKey); const m = t.messages.find((x) => x.messageId === ev.messageId);
    return ev.attachmentId ? fx.attachments.find((a) => a.id === ev.attachmentId).extractedText : m.text;
  };
  const before = JSON.stringify(fx);
  const r = buildDrafts(fx, { now: NOW });

  await test('fixture: one draft per open drift alert, open question and overdue commitment', () => {
    assert.strictEqual(r.failures.length, 0, JSON.stringify(r.failures));
    const alerts = detectDrift(fx).alerts;
    assert.deepStrictEqual(r.drafts.filter((d) => d.kind === 'drift').map((d) => d.sourceId).sort(), alerts.map((a) => a.id).sort());
    assert.deepStrictEqual(r.drafts.filter((d) => d.kind === 'question').map((d) => [d.sourceId, d.to.join()]),
      exp.openQuestions.map((q) => [q.messageId, q.awaiting]));
    const od = r.drafts.filter((d) => d.kind === 'overdue');
    assert.strictEqual(od.length, 1, JSON.stringify(od.map((d) => d.sourceId)));
    assert.strictEqual(od[0].threadKey, keyOf('T09'));
    assert.deepStrictEqual(od[0].to, ['dispatch@swiftfreight.example']);
    assert.strictEqual(r.drafts.length, alerts.length + exp.openQuestions.length + 1);
  });

  await test('every draft is editable, cites exact quotes and a real source thread', () => {
    for (const d of r.drafts) {
      assert.strictEqual(d.status, 'draft');
      assert.strictEqual(d.account, ACCT_A);
      assert(d.to.length && d.to.every((e) => /@/.test(e) && !e.endsWith('@northbend-mfg.example')), d.id + ' recipient ' + d.to);
      assert(/^Re: /.test(d.subject) && typeof d.body === 'string' && d.body.length > 40);
      const t = fx.threads.find((x) => x.key === d.threadKey);
      assert(t, d.id + ' thread');
      assert(t.messages.some((m) => m.messageId === d.inReplyTo), d.id + ' inReplyTo');
      assert(d.evidence.length >= 1);
      for (const ev of d.evidence) {
        assert(textOf(ev).includes(ev.quote), `${d.id}: quote not in source: ${ev.quote}`);
        assert(d.body.includes(ev.quote), `${d.id}: body does not show ${ev.quote}`);
      }
      assert.deepStrictEqual(d.delivery, { adapters: ['mailto', 'json', 'copy'], status: 'not_delivered' });
    }
  });

  await test('RFQ-2502 chases: QC rework/split-shipment confirmation and coating-vendor follow-up', () => {
    const t08 = r.drafts.find((d) => d.kind === 'question' && d.threadKey === keyOf('T08'));
    assert(t08, 'T08 question draft');
    assert.deepStrictEqual(t08.to, ['priya.nair@harborline.example']);
    assert(t08.body.includes('Can you confirm this is acceptable?') && /split shipment: 114 pcs/.test(t08.body), t08.body);
    assert.strictEqual(t08.inReplyTo, '<t08m2@northbend-mfg.example>');
    const risk = r.drafts.find((d) => d.sourceId.includes('schedule_risk'));
    assert.deepStrictEqual(risk.to, ['priya.nair@harborline.example'], 'rework risk goes to the customer, not internal QC');
    assert(risk.body.includes('Rework would finish by 2026-12-11') && risk.body.includes('Delivery commitment is 2026-12-04'));
    const vendor = r.drafts.filter((d) => d.threadKey === keyOf('T05'));
    assert.deepStrictEqual(vendor.map((d) => d.kind).sort(), ['drift', 'drift', 'question']);
    assert(vendor.every((d) => d.to.join() === 'sales@kestrelcoat.example' && d.body.startsWith('Hi Marcus,')));
    const finish = vendor.find((d) => d.sourceId.includes('finish_conflict'));
    assert(finish.body.includes('RAL 7035 matte') && finish.body.includes('Finish: RAL 7035 semi-gloss') && finish.body.includes('coating-spec-KC-7035-B.pdf'));
    assert(finish.evidence.some((e) => e.attachmentId && e.filename === 'coating-spec-KC-7035-B.pdf'));
    assert(vendor.find((d) => d.kind === 'question').body.includes('Can you expedite or release the parts to us?'));
    assert(r.drafts.every((d) => d.body.endsWith('Thanks,\nAna Ruiz')));
  });

  await test('mailto, json and copy adapters format only; never send; no network', () => {
    for (const a of Object.values(ADAPTERS)) assert.strictEqual(a.supportsSend, false, a.name);
    const d = r.drafts.find((x) => x.kind === 'question' && x.threadKey === keyOf('T08'));
    const m = deliverDraft(d, 'mailto');
    assert.strictEqual(m.ok, true); assert.strictEqual(m.mode, 'mailto');
    assert(m.target.startsWith('mailto:priya.nair@harborline.example?subject='), m.target.slice(0, 80));
    const u = new URL(m.target);
    assert.strictEqual(u.searchParams.get('subject'), d.subject);
    assert.strictEqual(u.searchParams.get('body'), d.body.replace(/\n/g, '\r\n'));
    assert(!/[\s"<>]/.test(m.target), 'mailto must be fully percent-encoded');
    const j = deliverDraft(d, 'json');
    assert.strictEqual(j.ok, true);
    const parsed = JSON.parse(j.target);
    assert.deepStrictEqual(parsed.evidence, d.evidence); assert.strictEqual(parsed.threadKey, d.threadKey); assert.strictEqual(parsed.body, d.body);
    assert(!('delivery' in parsed));
    const c = deliverDraft(d, 'copy');
    assert(c.ok && c.target.startsWith('To: priya.nair@harborline.example\nSubject: Re: ') && c.target.endsWith(d.body));
    assert.strictEqual(d.delivery.status, 'not_delivered', 'adapters do not mark a draft as sent');
    const src = fs.readFileSync(path.join(__dirname, '..', 'companion', 'drafts.js'), 'utf8');
    assert(!/require\(['"](https?|net|tls|dgram|child_process)['"]\)|\bfetch\(|XMLHttpRequest|chrome\.|gmail\.|\.send\(/.test(src), 'drafts.js must not reach the network or send');
    assert.strictEqual(netCalls, 0);
  });

  await test('pluggable adapters: custom adapter accepted; sending or throwing adapters contained', () => {
    const d = r.drafts[0]; const seen = [];
    const custom = { name: 'outlook-draft', supportsSend: false, deliver: (dr, ctx) => { seen.push([dr.id, ctx.user]); return { ok: true, mode: 'outlook-draft', target: 'local:' + dr.id }; } };
    assert.deepStrictEqual(deliverDraft(d, custom, { user: 'u' }), { ok: true, mode: 'outlook-draft', target: 'local:' + d.id });
    assert.deepStrictEqual(seen, [[d.id, 'u']]);
    let called = false;
    const sender = { name: 'smtp', supportsSend: true, deliver: () => { called = true; return { ok: true, mode: 'smtp' }; } };
    assert.deepStrictEqual(deliverDraft(d, sender), { ok: false, mode: 'smtp', error: 'adapter_may_send' });
    assert(!called, 'an adapter that may send is never invoked');
    assert.deepStrictEqual(deliverDraft(d, { name: 'x', supportsSend: false, deliver: () => { throw new Error('boom'); } }), { ok: false, mode: 'x', error: 'boom' });
    assert.strictEqual(deliverDraft(d, 'gmail-send').error, 'unknown_adapter');
    assert.strictEqual(deliverDraft(d, { name: 'y', supportsSend: false, deliver: () => 'sent' }).error, 'bad_adapter_result');
  });

  await test('missing recipient or thread data returns a structured non-fatal failure', async () => {
    for (const name of ['mailto', 'json', 'copy']) {
      assert.deepStrictEqual(deliverDraft(Object.assign({}, r.drafts[0], { to: [] }), name), { ok: false, mode: name, error: 'missing_recipient' });
      assert.deepStrictEqual(deliverDraft(Object.assign({}, r.drafts[0], { threadKey: null }), name), { ok: false, mode: name, error: 'missing_thread' });
      assert.deepStrictEqual(deliverDraft(null, name), { ok: false, mode: name, error: 'invalid_draft' });
    }
    // an alert whose thread is not in the data, and one whose message has no usable counterparty
    const ghost = { id: 'ghost', account: ACCT_A, type: 'finish_conflict', status: 'open', sides: [{ threadKey: 'nope', messageId: '<x@y.example>', quote: 'RAL 9005 gloss' }, { threadKey: 'nope2', messageId: '<z@y.example>', quote: 'RAL 9005 matte' }] };
    const g = buildDrafts(fx, { alerts: [ghost], now: NOW });
    assert.deepStrictEqual(g.failures, [{ ok: false, kind: 'drift', sourceId: 'ghost', code: 'missing_thread', message: "Alert ghost cites a thread that is not in this account's data" }]);
    assert.strictEqual(g.drafts.filter((d) => d.kind === 'drift').length, 0);
    assert(g.drafts.some((d) => d.kind === 'question'), 'other drafts still built');
    const lone = await ingest([eml('Spec check', 'Can you confirm the RAL 9005 finish is acceptable?', { to: null })], { account: ACCT_B });
    const lr = buildDrafts(lone, { now: NOW });
    assert.strictEqual(lr.drafts.length, 0);
    assert.strictEqual(lr.failures.length, 1);
    assert.strictEqual(lr.failures[0].code, 'missing_recipient');
    assert.strictEqual(lr.failures[0].ok, false);
    const t = lone.threads[0];
    const orphan = { id: 'orphan', account: ACCT_B, type: 'finish_conflict', status: 'open', sides: [{ threadKey: t.key, messageId: '<missing@t.example>', quote: 'x' }, { threadKey: t.key, messageId: t.messages[0].messageId, quote: 'y' }] };
    assert.strictEqual(buildDrafts(lone, { alerts: [orphan] }).failures.find((f) => f.sourceId === 'orphan').code, 'missing_message');
    assert.deepStrictEqual(buildDrafts(null), { drafts: [], failures: [{ ok: false, kind: 'input', sourceId: null, code: 'missing_account', message: 'No threads in input' }] });
  });

  await test('resolved alerts, answered questions and no clock produce no drafts', async () => {
    const alerts = detectDrift(fx).alerts;
    const res = buildDrafts(fx, { now: NOW, resolved: alerts.map((a) => a.id) });
    assert.strictEqual(res.drafts.filter((d) => d.kind === 'drift').length, 0);
    const closed = buildDrafts(fx, { now: NOW, alerts: alerts.map((a) => Object.assign({}, a, { status: 'dismissed' })) });
    assert.strictEqual(closed.drafts.filter((d) => d.kind === 'drift').length, 0);
    assert.strictEqual(buildDrafts(fx).drafts.filter((d) => d.kind === 'overdue').length, 0, 'overdue needs opts.now');
    assert(!r.drafts.some((d) => d.threadKey === keyOf('T06')), 'T06 question was answered by Ridge');
    assert(!r.drafts.some((d) => d.threadKey === keyOf('T04')), 'T04 request was confirmed by the supplier');
    const answered = await ingest([
      eml('Paint', 'Can you confirm the RAL 9005 finish is acceptable?', { id: 'q1' }),
      eml('Re: Paint', 'Yes, confirmed.', { id: 'q2', reply: 'q1', from: 'Lee <lee@vendor.example>', to: ACCT_B, date: 'Wed, 04 Nov 2026 10:00:00 +0000' }),
    ], { account: ACCT_B });
    assert.deepStrictEqual(buildDrafts(answered, { now: NOW }), { drafts: [], failures: [] });
  });

  await test('PRD-strict, account isolation, determinism and no input mutation', async () => {
    assert.deepStrictEqual(buildDrafts(fx, { strict: true, now: NOW }), { drafts: [], failures: [], skipped: 'strict' });
    const strictIn = await ingestPath(FIX, { account: ACCT_A, strict: true });
    assert.strictEqual(buildDrafts(strictIn, { now: NOW }).drafts.filter((d) => d.kind !== 'drift').length, 0, 'metadata-only ingest yields no quotes');
    assert.strictEqual(JSON.stringify(fx), before, 'buildDrafts must not mutate its input');
    assert.strictEqual(JSON.stringify(buildDrafts(fx, { now: NOW })), JSON.stringify(r));
    const rev = buildDrafts({ threads: fx.threads.slice().reverse(), attachments: fx.attachments.slice().reverse() }, { now: NOW });
    assert.strictEqual(JSON.stringify(rev.drafts.map((d) => d.id)), JSON.stringify(r.drafts.map((d) => d.id)));
    const other = await ingest([eml('Paint', 'Can you confirm the RAL 9005 finish is acceptable?')], { account: ACCT_B });
    const mixed = { threads: fx.threads.concat(other.threads), attachments: fx.attachments };
    assert.strictEqual(buildDrafts(mixed, { now: NOW }).failures[0].code, 'missing_account');
    const b = buildDrafts(mixed, { now: NOW, account: ACCT_B });
    assert.strictEqual(b.drafts.length, 1);
    assert(b.drafts.every((d) => d.account === ACCT_B && d.to.join() === 'lee@vendor.example'));
    const a = buildDrafts(mixed, { now: NOW, account: ACCT_A });
    assert.strictEqual(JSON.stringify(a), JSON.stringify(r), 'account A drafts unchanged by account B data');
    assert.strictEqual(exactQuote('a  b\nc', 'a b c'), 'a  b\nc');
    assert.strictEqual(netCalls, 0);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('UNCAUGHT', e); process.exit(1); });

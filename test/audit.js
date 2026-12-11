// Tests for scripts/audit_order.js (R6): offline CLI producing MailMap JSON + Markdown audit report.
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
const assert = require('assert');
const http = require('http');
const https = require('https');
const net = require('net');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'scripts', 'audit_order.js');
const FIX = path.join(__dirname, 'fixtures', 'rfq-2502');
const ACCT = 'ana.ruiz@northbend-mfg.example';
const exp = JSON.parse(fs.readFileSync(path.join(FIX, 'expected.json'), 'utf8'));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-audit-'));

let netCalls = 0;
const trap = (name) => () => { netCalls++; throw new Error('network call attempted: ' + name); };
global.fetch = trap('fetch'); http.request = trap('http.request'); https.request = trap('https.request');
http.get = trap('http.get'); https.get = trap('https.get'); net.connect = trap('net.connect'); net.createConnection = trap('net.createConnection');
const { audit, parseArgs, pdfText, inferAccount } = require('../scripts/audit_order');

let pass = 0; let fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('ok  -', name); } catch (e) { fail++; console.log('FAIL-', name, '\n     ', e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n      ') : e); }
}
const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8', env: Object.assign({}, process.env, { NODE_OPTIONS: '' }) });
const out = (name) => path.join(TMP, name);
const read = (dir) => ({ json: JSON.parse(fs.readFileSync(path.join(dir, 'mailmap-audit.json'), 'utf8')), raw: fs.readFileSync(path.join(dir, 'mailmap-audit.json'), 'utf8'), md: fs.readFileSync(path.join(dir, 'audit-report.md'), 'utf8') });
const loadMM = () => { const ctx = { console, localStorage: undefined }; ctx.self = ctx; vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(ROOT, 'extension', 'core.js'), 'utf8'), ctx); return ctx.MM; };
const plain = (x) => JSON.parse(JSON.stringify(x));

(async () => {
  const r = run('--input', FIX, '--out', out('full'), '--now', '2026-12-03');
  const full = r.status === 0 ? read(out('full')) : null;

  await test('fixture run exits 0 and writes both files', () => {
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stderr, '');
    assert(r.stdout.includes(`Account ${ACCT} (inferred`), r.stdout);
    assert(/12 threads, 1 proposed cluster\(s\), 3 risk alert\(s\), 6 draft\(s\), 0 warning\(s\)/.test(r.stdout), r.stdout);
  });

  await test('MailMap JSON loads through core.js normalize and mergeImport unchanged', () => {
    const MM = loadMM(); const j = full.json;
    const n = plain(MM.normalize(j));
    for (const k of ['version', 'maps', 'threads', 'items', 'links', 'dismissed', 'settings']) assert.deepStrictEqual(n[k], j[k], k);
    assert.strictEqual(j.maps.length, 1);
    const map = j.maps[0];
    assert.strictEqual(map.name, 'RFQ-2502'); assert.strictEqual(map.account, ACCT);
    assert.strictEqual(Object.keys(j.threads).length, exp.expectedCluster.threadIds.length);
    for (const t of Object.values(j.threads)) {
      assert.deepStrictEqual(t.mapIds, [map.id]); assert.strictEqual(t.addedHow[map.id], 'audit'); assert.strictEqual(t.account, ACCT);
      assert(t.messages.length && t.messages.every((m) => m.id && m.from && Number.isFinite(Date.parse(m.date)) && typeof m.snippet === 'string'));
    }
    assert.deepStrictEqual(j.items, [], 'no confirmed items'); assert.deepStrictEqual(j.links, [], 'no confirmed links');
    const db = MM.emptyDb(); MM.mergeImport(db, JSON.parse(full.raw));
    assert.strictEqual(db.maps.length, 1); assert.strictEqual(db.maps[0].account, ACCT);
    assert.strictEqual(Object.keys(db.threads).length, 10);
    const t8 = Object.values(db.threads).find((t) => /QC flatness/.test(t.subject));
    assert(t8.messages.some((m) => (m.cands || []).some((c) => c.text === 'Can you confirm this is acceptable?')), 'scanner candidates survive import as unconfirmed suggestions');
    assert(!full.raw.includes(ROOT) && !full.raw.includes(os.tmpdir()), 'no local paths in the export');
  });

  await test('orderAudit block: proposed cluster, alerts and drafts with exact evidence', () => {
    const a = full.json.orderAudit;
    assert.strictEqual(a.schema, 'mailmap-order-audit/1'); assert.strictEqual(a.status, 'suggestions'); assert.strictEqual(a.account, ACCT); assert.strictEqual(a.strict, false);
    assert.strictEqual(a.input, 'rfq-2502');
    assert.strictEqual(a.clusters.length, 1); assert.strictEqual(a.clusters[0].status, 'proposed'); assert.strictEqual(a.clusters[0].mapId, full.json.maps[0].id);
    assert.deepStrictEqual(a.clusters[0].threadKeys.slice().sort(), Object.keys(full.json.threads).sort());
    assert.strictEqual(a.unclustered.length, 2);
    assert.deepStrictEqual(a.alerts.map((x) => x.type).sort(), exp.driftAlerts.map((x) => x.type).sort());
    assert.deepStrictEqual(a.drafts.map((d) => d.kind), ['drift', 'drift', 'drift', 'question', 'question', 'overdue']);
    assert(a.drafts.every((d) => d.status === 'draft' && d.delivery.status === 'not_delivered'));
    assert.deepStrictEqual(a.draftFailures, []);
    const pdf = a.attachments.find((x) => x.filename === 'coating-spec-KC-7035-B.pdf');
    assert.strictEqual(pdf.extractionStatus, 'ok', 'built-in PDF text reader handles the fixture spec');
  });

  await test('Markdown report lists cluster threads, risks with both quotes, and drafts', () => {
    const md = full.md;
    assert(md.startsWith('# AI Order Audit\n'));
    for (const h of ['## Summary', '## Order cluster: RFQ-2502', '## Threads outside any cluster', '## Spec-Drift & Schedule Risks', '## Suggested Follow-Up Drafts', '## Attachments', '## Warnings']) assert(md.includes(h), h);
    for (const t of Object.values(full.json.threads)) assert(md.includes(t.subject), t.subject);
    for (const s of ['Weekly tooling digest', 'RFQ-2519 hinge pins quote request']) assert(md.split('## Threads outside any cluster')[1].includes(s));
    for (const q of ['RAL 7035 matte on all 120 pcs', 'Finish: RAL 7035 semi-gloss', 'Return date for your coated parts is now 2026-11-19', 'Rework would finish by 2026-12-11', 'Delivery commitment is 2026-12-04']) assert(md.includes(q), q);
    assert.strictEqual((md.match(/^### Draft \d+: /gm) || []).length, 6);
    assert(md.includes('Drafts are never sent.'));
    assert(md.includes('Can you confirm this is acceptable?') && md.includes('Hi Marcus,'));
    assert(md.includes('coating-spec-KC-7035-B.pdf'));
  });

  await test('deterministic for the same --now; --account override is honoured', () => {
    const again = run('--input', FIX, '--out', out('again'), '--now', '2026-12-03', '--account', ACCT.toUpperCase());
    assert.strictEqual(again.status, 0, again.stderr);
    assert(!again.stdout.includes('inferred'));
    const b = read(out('again'));
    assert.strictEqual(b.raw, full.raw); assert.strictEqual(b.md, full.md);
  });

  await test('--strict writes metadata only and skips drift and drafts', () => {
    const s = run('--input', FIX, '--out', out('strict'), '--now', '2026-12-03', '--strict');
    assert.strictEqual(s.status, 0, s.stderr);
    assert(s.stdout.includes('PRD-strict metadata-only'));
    const { json, raw, md } = read(out('strict'));
    for (const t of Object.values(json.threads)) for (const m of t.messages) assert(!('snippet' in m) && !('cands' in m) && !('refs' in m));
    assert.deepStrictEqual(json.orderAudit.alerts, []); assert.deepStrictEqual(json.orderAudit.drafts, []);
    assert(json.orderAudit.attachments.every((x) => x.extractionStatus === 'stripped'));
    assert(json.orderAudit.unclustered.every((u) => !('subject' in u)));
    for (const body of ['Rework would finish', 'semi-gloss', 'Can you confirm this is acceptable', 'Return date for your coated parts']) {
      assert(!raw.includes(body), 'json leaks ' + body); assert(!md.includes(body), 'report leaks ' + body);
    }
    assert(md.includes('**PRD-strict mode:**') && md.includes('Skipped in PRD-strict mode'));
    assert.strictEqual(json.orderAudit.clusters.length, 1);
  });

  await test('invalid input exits non-zero with a clear diagnostic', () => {
    const cases = [
      [[], 2, '--input is required'],
      [['--input', FIX], 2, '--out is required'],
      [['--input', path.join(TMP, 'nope'), '--out', out('x')], 2, 'Input not found'],
      [['--input', path.join(FIX, 'expected.json'), '--out', out('x')], 2, 'Input must be a folder, .mbox or .eml file'],
      [['--input', FIX, '--out', out('x'), '--now', '03/12/2026'], 2, '--now must be YYYY-MM-DD'],
      [['--input', FIX, '--out', out('x'), '--account', 'not-an-email'], 2, '--account must be an email address'],
      [['--input', FIX, '--out', out('x'), '--send'], 2, 'Unknown argument --send'],
      [['--input', FIX, '--out'], 2, '--out needs a value'],
    ];
    fs.mkdirSync(out('empty')); cases.push([['--input', out('empty'), '--out', out('x')], 1, 'No readable mail']);
    fs.writeFileSync(out('afile'), 'x'); cases.push([['--input', FIX, '--out', out('afile'), '--now', '2026-12-03'], 1, 'Cannot write output']);
    for (const [args, code, msg] of cases) {
      const res = run(...args);
      assert.strictEqual(res.status, code, args.join(' ') + ' -> ' + res.status + ' ' + res.stderr);
      assert(res.stderr.startsWith('audit_order: ') && res.stderr.includes(msg), args.join(' ') + ': ' + res.stderr);
      assert.strictEqual(res.stdout, '');
    }
    assert(!fs.existsSync(out('x')), 'no output on failure');
    assert.strictEqual(run('--help').status, 0);
    assert.deepStrictEqual(parseArgs(['--input=a', '--out=b', '--strict']), { strict: true, includeLoose: false, input: 'a', out: 'b' });
  });

  await test('report escapes hostile subjects; single .eml input works', async () => {
    const dir = out('hostile'); fs.mkdirSync(dir);
    const e = (id, subject, body, extra) => [`Message-ID: <${id}@x.example>`, 'From: Lee <lee@vendor.example>', 'To: Ops <ops@buyer.example>', `Subject: ${subject}`, 'Date: Tue, 03 Nov 2026 10:00:00 +0000'].concat(extra || []).join('\r\n') + '\r\n\r\n' + body + '\r\n';
    fs.writeFileSync(path.join(dir, 'a.eml'), e('h1', 'PO ZX-90210 <img src=x onerror=alert(1)> | ` # [x](javascript:alert(1))', 'Order ZX-90210 in RAL 9005 matte, 40 pcs.'));
    fs.writeFileSync(path.join(dir, 'b.eml'), e('h2', 'Re: ZX-90210 paint', 'Paint spec for ZX-90210: RAL 9005 gloss, 40 pcs.\n~~~\nend'));
    const res = await audit({ input: dir, out: out('hostile-out'), now: '2026-12-03', account: 'ops@buyer.example' });
    assert.strictEqual(res.code, 0, res.message);
    const md = fs.readFileSync(res.mdPath, 'utf8');
    assert(!/(^|[^\\])<img/m.test(md) && md.includes('\\<img src=x onerror=alert(1)\\>'), 'angle brackets escaped');
    assert(!/[^\\]\[x\]\(javascript/.test(md), 'link syntax escaped');
    assert(md.includes('\\|'), 'table pipes escaped');
    const one = await audit({ input: path.join(dir, 'a.eml'), out: out('one'), now: '2026-12-03' });
    assert.strictEqual(one.code, 0, one.message); assert.strictEqual(one.threads, 1); assert.strictEqual(one.clusters, 0);
    assert.strictEqual(netCalls, 0);
  });

  await test('built-in PDF reader: plain, Flate, TJ arrays, encrypted, scanned', () => {
    const pdf = (stream, dict) => Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${stream.length}${dict || ''} >>\nstream\n`, 'latin1');
    const plainPdf = Buffer.concat([pdf('x'), Buffer.from('BT (Finish: RAL 7035 \\(semi\\) gloss) Tj [(Qty ) -20 (120)] TJ ET\nendstream\nendobj\n%%EOF', 'latin1')]);
    assert.strictEqual(pdfText(plainPdf), 'Finish: RAL 7035 (semi) gloss\nQty 120');
    const z = zlib.deflateSync(Buffer.from('BT (Rev C drawing) Tj ET', 'latin1'));
    assert.strictEqual(pdfText(Buffer.concat([pdf('x', ' /Filter /FlateDecode'), z, Buffer.from('\nendstream\nendobj\n', 'latin1')])), 'Rev C drawing');
    assert.deepStrictEqual(pdfText(Buffer.from('%PDF-1.4\ntrailer << /Encrypt 5 0 R >>', 'latin1')), { encrypted: true });
    assert.strictEqual(pdfText(Buffer.concat([pdf('x', ' /Filter /DCTDecode'), Buffer.from('\xff\xd8binary\nendstream\n', 'latin1')])), null);
    assert.strictEqual(inferAccount({ threads: [] }), null);
  });

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('UNCAUGHT', e); process.exit(1); });

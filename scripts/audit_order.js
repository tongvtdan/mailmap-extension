#!/usr/bin/env node
/* AI Order Audit: local, offline CLI runner (R6).
   Ingests .mbox/.eml files (plus their attachments) from a folder or a single file, proposes order
   clusters, detects spec drift and schedule risks, builds follow-up drafts, and writes:
     <out>/mailmap-audit.json   MailMap JSON export (loads through extension/core.js normalize/mergeImport)
     <out>/audit-report.md      human-readable AI Order Audit report
   Nothing here makes a network call or sends mail. Every cluster, alert and draft is a suggestion.

   Usage: node scripts/audit_order.js --input <folder|file.mbox|file.eml> --out <dir>
            [--account <email>] [--now YYYY-MM-DD] [--strict] [--include-loose-attachments]
   Exit codes: 0 audit written, 1 no usable mail or write failure, 2 bad arguments or input path. */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { ingestPath } = require('../companion/ingest');
const { proposeClusters } = require('../companion/cluster');
const { detectDrift } = require('../companion/drift');
const { buildDrafts } = require('../companion/drafts');

const TOOL = 'audit_order';
const SCHEMA = 'mailmap-order-audit/1';
const USAGE = 'Usage: node scripts/audit_order.js --input <folder|file.mbox|file.eml> --out <dir> [--account <email>] [--now YYYY-MM-DD] [--strict] [--include-loose-attachments]';

class UsageError extends Error {}

function parseArgs(argv) {
  const o = { strict: false, includeLoose: false };
  const val = (i, flag) => { const v = argv[i + 1]; if (v == null || v.startsWith('--')) throw new UsageError(`${flag} needs a value`); return v; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const eq = a.match(/^(--[a-z-]+)=(.*)$/);
    const flag = eq ? eq[1] : a;
    const take = () => (eq ? eq[2] : val(i++, flag));
    if (flag === '--input') o.input = take();
    else if (flag === '--out') o.out = take();
    else if (flag === '--account') o.account = take();
    else if (flag === '--now') o.now = take();
    else if (flag === '--strict') o.strict = true;
    else if (flag === '--include-loose-attachments') o.includeLoose = true;
    else if (flag === '--help' || flag === '-h') o.help = true;
    else throw new UsageError(`Unknown argument ${a}`);
  }
  if (o.help) return o;
  if (!o.input) throw new UsageError('--input is required');
  if (!o.out) throw new UsageError('--out is required');
  if (o.account && !/^[^\s@<>]+@[^\s@<>]+$/.test(o.account)) throw new UsageError(`--account must be an email address, got ${o.account}`);
  if (o.now && !(/^\d{4}-\d{2}-\d{2}$/.test(o.now) && Number.isFinite(Date.parse(o.now)))) throw new UsageError(`--now must be YYYY-MM-DD, got ${o.now}`);
  return o;
}

/* Minimal offline PDF text layer reader: string operands of Tj/TJ/'/" in plain or Flate content streams.
   Scanned or otherwise unreadable PDFs come back unsupported, and encrypted PDFs are reported as such. */
function pdfText(buf) {
  const r = require('../extension/order/pdf').extractPdfSync(buf);
  return r.status === 'encrypted' ? { encrypted: true } : r.text;
}

/* The mailbox owner is the address that takes part in the most threads. */
function inferAccount(r) {
  const n = new Map();
  for (const t of r.threads) {
    const seen = new Set();
    for (const m of t.messages) for (const e of [m.from].concat(m.to || [])) if (e) seen.add(String(e).toLowerCase());
    for (const e of seen) n.set(e, (n.get(e) || 0) + 1);
  }
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || null;
}

function loadCore() {
  const ctx = { console, localStorage: undefined }; ctx.self = ctx; vm.createContext(ctx);
  for (const f of ['core.js', 'dates.js', 'extract.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'extension', f), 'utf8'), ctx, { filename: f });
  return { MM: ctx.MM, MMExtract: ctx.MMExtract };
}

const sha = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
const { buildExport } = require('../extension/order/export');

/* ---------- Markdown report ---------- */
const md = (s) => String(s == null ? '' : s).replace(/\r?\n/g, ' ').replace(/([\\`*_{}[\]<>|#!~])/g, '\\$1');
function fenced(text) {
  const runs = String(text).match(/~{3,}/g) || [];
  const fence = '~'.repeat(Math.max(3, ...runs.map((x) => x.length + 1)));
  return fence + 'text\n' + text + '\n' + fence;
}

function report(o, r, exp, alerts, drafts) {
  const a = exp.db.orderAudit; const L = [];
  const subj = (k) => { const t = r.threads.find((x) => x.key === k); return t ? (o.strict ? '(subject withheld in strict mode)' : t.subject) : k; };
  L.push('# AI Order Audit', '');
  L.push(`Generated ${md(a.generatedAt)} by \`${TOOL}\` for account ${md(o.account)} from input ${md(a.input)}. Reference date for overdue checks: ${md(o.now)}.`, '');
  L.push(o.strict
    ? '**PRD-strict mode:** this audit used metadata only. No message text, snippets or attachment text were read into the export, and drift detection and follow-up drafts were skipped.'
    : 'Everything below is a suggestion. Nothing has been confirmed, linked or sent; review each item in MailMap before acting on it.', '');
  L.push('## Summary', '', '| Item | Count |', '| --- | --- |');
  L.push(`| Threads ingested | ${r.threads.length} |`, `| Proposed order clusters | ${a.clusters.length} |`, `| Threads outside any cluster | ${a.unclustered.length} |`,
    `| Attachments | ${r.attachments.length} |`, `| Spec-drift and schedule risks | ${o.strict ? 'skipped (strict)' : alerts.length} |`,
    `| Follow-up drafts | ${o.strict ? 'skipped (strict)' : drafts.drafts.length} |`, `| Warnings | ${r.errors.length} |`, '');
  for (const c of a.clusters) {
    L.push(`## Order cluster: ${md(c.label)}`, '');
    L.push(`Status: proposed. Map ID \`${c.mapId}\`. Anchors: ${md(c.anchors.ids.join(', ')) || 'none'}${c.anchors.revs.length ? '; revisions ' + md(c.anchors.revs.join(', ')) : ''}${c.anchors.finishes.length ? '; finishes ' + md(c.anchors.finishes.join(', ')) : ''}.`, '');
    L.push('| Thread | Subject | First message | Messages | Attachments |', '| --- | --- | --- | --- | --- |');
    for (const k of c.threadKeys) {
      const t = r.threads.find((x) => x.key === k);
      const att = t.messages.flatMap((m) => m.attachments || []).map((x) => x.filename);
      L.push(`| ${md(k)} | ${md(subj(k))} | ${md((t.firstDate || '').slice(0, 10))} | ${t.messages.length} | ${md(att.join(', ')) || '-'} |`);
    }
    L.push('', 'Why these threads belong together (strongest link per thread):', '');
    for (const e of c.evidence) L.push(`- ${md(e.a)} and ${md(e.b)} (score ${e.score}): ${md(e.reasons.join('; '))}`);
    L.push('');
  }
  if (a.unclustered.length) {
    L.push('## Threads outside any cluster', '');
    for (const u of a.unclustered) L.push(`- ${md(u.key)}: ${md(subj(u.key))}`);
    L.push('');
  }
  L.push('## Spec-Drift & Schedule Risks', '');
  if (o.strict) L.push('Skipped in PRD-strict mode (needs message text).', '');
  else if (!alerts.length) L.push('No spec drift or schedule risk found.', '');
  for (const al of alerts) {
    L.push(`### ${md(al.type.replace(/_/g, ' '))} (${md(al.severity)}): ${md(al.values[0])} vs ${md(al.values[1])}`, '', md(al.summary), '');
    for (const s of al.sides) {
      L.push(`> ${md(s.quote)}`, '');
      L.push(`Source: thread ${md(s.threadKey)}, message ${md(s.messageId)}${s.filename ? ', attachment ' + md(s.filename) : ''}, ${md(s.date)}.`, '');
    }
  }
  L.push('## Suggested Follow-Up Drafts', '');
  if (o.strict) L.push('Skipped in PRD-strict mode.', '');
  else if (!drafts.drafts.length) L.push('No follow-up needed.', '');
  else L.push('Drafts are never sent. Copy one into your mail client, or open it as a `mailto:` link, and edit it before sending.', '');
  drafts.drafts.forEach((d, i) => {
    L.push(`### Draft ${i + 1}: ${md(d.kind)} to ${md(d.to.join(', '))}`, '');
    L.push(`Subject: ${md(d.subject)}. Reply to message ${md(d.inReplyTo)} in thread ${md(d.threadKey)}.`, '');
    L.push(fenced(d.body), '');
    L.push('Evidence:', '');
    for (const e of d.evidence) L.push(`- ${md(e.quote)} (thread ${md(e.threadKey)}, message ${md(e.messageId)}${e.filename ? ', ' + md(e.filename) : ''}, ${md(e.date)})`);
    L.push('');
  });
  if (drafts.failures.length) {
    L.push('Drafts that could not be built:', '');
    for (const f of drafts.failures) L.push(`- ${md(f.kind)} ${md(f.sourceId)}: ${md(f.code)}: ${md(f.message)}`);
    L.push('');
  }
  L.push('## Attachments', '');
  if (!r.attachments.length) L.push('None.', '');
  else {
    L.push('| File | Type | Bytes | Text extraction |', '| --- | --- | --- | --- |');
    for (const x of r.attachments) L.push(`| ${md(x.filename)} | ${md(x.mimeType)} | ${x.sizeBytes} | ${md(x.extractionStatus)} |`);
    L.push('');
  }
  L.push('## Warnings', '');
  if (!r.errors.length) L.push('None.', '');
  for (const e of r.errors) L.push(`- ${md(e.severity)} ${md(e.code)} (${md(e.input)}): ${md(e.message)}`);
  if (r.errors.length) L.push('');
  return L.join('\n');
}

async function audit(opts) {
  const o = Object.assign({}, opts);
  const input = path.resolve(o.input);
  let st; try { st = fs.statSync(input); } catch (e) { throw new UsageError(`Input not found: ${o.input}`); }
  if (!st.isDirectory() && !/\.(mbox|eml)$/i.test(input)) throw new UsageError(`Input must be a folder, .mbox or .eml file: ${o.input}`);
  const Attachments = require('../extension/order/attachments');
  const ingestOpts = { strict: o.strict, includeLooseAttachments: o.includeLoose, pdfExtractor: pdfText, attachmentExtractor: Attachments.extract };
  if (!o.account) {
    const probe = await ingestPath(input, Object.assign({}, ingestOpts, { account: 'probe@audit.invalid', strict: true }));
    o.account = inferAccount(probe);
    if (!o.account) return { code: 1, message: `No readable mail in ${o.input}` };
    o.accountInferred = true;
  }
  o.account = o.account.toLowerCase();
  o.now = o.now || new Date().toISOString().slice(0, 10);
  const r = await ingestPath(input, Object.assign({}, ingestOpts, { account: o.account }));
  if (!r.threads.length) return { code: 1, message: `No readable mail in ${o.input}` + (r.errors.length ? ': ' + r.errors.map((e) => e.code).join(', ') : '') };
  const { clusters } = proposeClusters(r);
  const alerts = o.strict ? [] : detectDrift(r, { account: o.account }).alerts;
  const drafts = o.strict ? { drafts: [], failures: [] } : buildDrafts(r, { account: o.account, alerts, now: o.now });
  const generatedAt = o.now + 'T00:00:00.000Z';
  const exp = buildExport(o, r, clusters, alerts, drafts, generatedAt, { ...loadCore(), mapIdFor: id => 'map_audit_' + sha(id), inputName: path.basename(input) });
  const reportMd = report(o, r, exp, alerts, drafts);
  const jsonPath = path.join(path.resolve(o.out), 'mailmap-audit.json');
  const mdPath = path.join(path.resolve(o.out), 'audit-report.md');
  try {
    fs.mkdirSync(path.resolve(o.out), { recursive: true });
    fs.writeFileSync(jsonPath, JSON.stringify(exp.db, null, 2) + '\n');
    fs.writeFileSync(mdPath, reportMd + '\n');
  } catch (e) { return { code: 1, message: `Cannot write output to ${o.out}: ${e.message}` }; }
  return { code: 0, jsonPath, mdPath, account: o.account, accountInferred: !!o.accountInferred, threads: r.threads.length, clusters: clusters.length, alerts: alerts.length, drafts: drafts.drafts.length, warnings: r.errors.length, db: exp.db };
}

async function main(argv) {
  let o;
  try { o = parseArgs(argv); } catch (e) { if (e instanceof UsageError) { console.error('audit_order: ' + e.message + '\n' + USAGE); return 2; } throw e; }
  if (o.help) { console.log(USAGE); return 0; }
  try {
    const res = await audit(o);
    if (res.code) { console.error('audit_order: ' + res.message); return res.code; }
    console.log(`Account ${res.account}${res.accountInferred ? ' (inferred; pass --account to override)' : ''}${o.strict ? ', PRD-strict metadata-only' : ''}`);
    console.log(`${res.threads} threads, ${res.clusters} proposed cluster(s), ${res.alerts} risk alert(s), ${res.drafts} draft(s), ${res.warnings} warning(s)`);
    console.log('Wrote ' + res.jsonPath + '\nWrote ' + res.mdPath);
    return 0;
  } catch (e) {
    if (e instanceof UsageError) { console.error('audit_order: ' + e.message + '\n' + USAGE); return 2; }
    console.error('audit_order: unexpected failure: ' + (e && e.message || e)); return 1;
  }
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; });

module.exports = { audit, main, parseArgs, pdfText, inferAccount, SCHEMA };

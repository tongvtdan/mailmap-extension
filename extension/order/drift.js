(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMOrderDrift = factory();
})(globalThis, function () {
'use strict';

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');
const DATE_SRC = '(\\d{4}-\\d{2}-\\d{2}|\\d{4}年\\d{1,2}月\\d{1,2}日?|\\d{1,2}\\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\\.?\\s+\\d{4}|(?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\\.?\\s+\\d{1,2},?\\s+\\d{4}|ngày\\s+\\d{1,2}\\s+tháng\\s+\\d{1,2}(?:\\s+năm|,?\\s*)\\d{4})';
function isoDate(s) {
  let m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31 ? s : null;
  m = String(s).match(/^(\d{4})年(\d{1,2})月(\d{1,2})日?$/);
  if (m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = String(s).match(/^ngày\s+(\d{1,2})\s+tháng\s+(\d{1,2})(?:\s+năm|,?\s*)(\d{4})$/i);
  if (m && +m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  m = String(s).match(/^(\d{1,2})\s+([a-z]+)\.?\s+(\d{4})$/i);
  if (m && MONTHS[m[2].slice(0, 3).toLowerCase()]) return `${m[3]}-${pad(MONTHS[m[2].slice(0, 3).toLowerCase()])}-${pad(m[1])}`;
  m = String(s).match(/^([a-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/i);
  if (m && MONTHS[m[1].slice(0, 3).toLowerCase()]) return `${m[3]}-${pad(MONTHS[m[1].slice(0, 3).toLowerCase()])}-${pad(m[2])}`;
  return null;
}

const GLOSS = '(semi[\\s-]?gloss|semi[\\s-]?matte?|high[\\s-]?gloss|gloss|matte?|satin|textured)';
const MULTI_GLOSS = '(semi[\\s-]?gloss|semi[\\s-]?matte?|high[\\s-]?gloss|bán\\s+bóng|bóng\\s+mờ|nhám\\s+mờ|sơn\\s+mờ|sơn\\s+bóng|半光|半哑|半亚|哑光|亚光|磨砂|亮光|高光)';
const MULTI_GLOSS_MAP = {
  'bán bóng': 'semi-gloss',
  'bóng mờ': 'semi-gloss',
  '半光': 'semi-gloss',
  '半哑': 'semi-gloss',
  '半亚': 'semi-gloss',
  'nhám mờ': 'matte',
  'sơn mờ': 'matte',
  '哑光': 'matte',
  '亚光': 'matte',
  '磨砂': 'matte',
  'sơn bóng': 'gloss',
  '亮光': 'gloss',
  '高光': 'gloss',
};
const normGloss = (g) => {
  const c = String(g || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (MULTI_GLOSS_MAP[c]) return MULTI_GLOSS_MAP[c];
  return c.replace(/\s+/g, '-').replace(/^matt$/, 'matte').replace(/^semi-matt$/, 'semi-matte');
};

/* Split text into sentence-ish segments with their offsets, so quotes stay exact substrings. */
function segments(text, splitComma) {
  const out = []; const re = splitComma ? /[^\n.;,。；，]+(?:\.(?=\d)[^\n.;,。；，]*)*/g : /[^\n.;!?。；！？]+(?:\.(?=\d)[^\n.;!?。；！？]*)*/g; let m;
  while ((m = re.exec(text))) { const s = m[0].trim(); if (s) out.push(s); }
  return out;
}

/* Every text source in scope: message bodies and attachment text. */
function sources(input, opts) {
  const keys = opts.threadKeys ? new Set(opts.threadKeys) : null;
  const atts = new Map((input.attachments || []).filter(Boolean).map((a) => [a.account + '\u0000' + a.id, a]));
  const out = [];
  for (const t of input.threads || []) {
    if (!t || !t.account || (keys && !keys.has(t.key))) continue;
    if (opts.account && t.account !== opts.account) continue;
    const parties = new Set((t.participants || []).map((p) => String(p.email || '').split('@')[1]).filter((d) => d && d !== String(t.account).split('@')[1]));
    for (const m of t.messages || []) {
      const base = { account: t.account, threadKey: t.key, messageId: m.messageId || m.id, date: m.date ? m.date.slice(0, 10) : null, ts: m.date || '', parties, from: m.from };
      if (typeof m.text === 'string' && m.text) out.push(Object.assign({ attachmentId: null, filename: null, text: m.text }, base));
      for (const r of m.attachments || []) {
        const a = atts.get(t.account + '\u0000' + r.id);
        if (a && typeof a.extractedText === 'string' && a.extractedText) out.push(Object.assign({ attachmentId: a.id, filename: a.filename, text: a.extractedText }, base));
      }
    }
  }
  return out;
}
const side = (src, quote) => ({ threadKey: src.threadKey, messageId: src.messageId, attachmentId: src.attachmentId, filename: src.filename, date: src.date, quote });
const order = (a, b) => (a.src.ts || '').localeCompare(b.src.ts || '') || a.src.threadKey.localeCompare(b.src.threadKey) || String(a.src.attachmentId).localeCompare(String(b.src.attachmentId)) || a.quote.localeCompare(b.quote);

/* ---------- statements ---------- */

function finishStatements(src) {
  const out = [];
  for (const seg of segments(src.text, true)) {
    const enRe = new RegExp('\\bRAL\\s?(\\d{4})\\s+' + GLOSS + '\\b|\\b' + GLOSS + '\\s+(?:finish\\s+)?(?:in\\s+)?RAL\\s?(\\d{4})\\b', 'gi');
    let m;
    while ((m = enRe.exec(seg))) out.push({ src, key: 'RAL ' + (m[1] || m[4]), value: 'RAL ' + (m[1] || m[4]) + ' ' + normGloss(m[2] || m[3]), quote: seg });
    const mlRe = new RegExp('\\bRAL\\s?(\\d{4})(?:\\s*[:\\-]\\s*|\\s+)?' + MULTI_GLOSS + '|' + MULTI_GLOSS + '\\s*(?:色|finish|in|bề mặt)?\\s*RAL\\s?(\\d{4})\\b', 'gi');
    while ((m = mlRe.exec(seg))) {
      const ral = m[1] || m[4];
      const val = 'RAL ' + ral + ' ' + normGloss(m[2] || m[3]);
      if (!out.some((x) => x.quote === seg && x.value === val)) out.push({ src, key: 'RAL ' + ral, value: val, quote: seg });
    }
  }
  return out;
}

const TOL_CTX_RE = /\b(?:tolerance|flatness|runout|concentricity|perpendicularity|dim(?:ension)?)\b|dung\s+sai|公差/i;
const NON_DIM_TAIL_RE = /^(?:\s*(?:days?|weeks?|months?|hrs?|hours?|mins?|pcs|pieces|%|percent)\b)/i;
function toleranceStatements(src) {
  const out = [];
  for (const seg of segments(src.text, true)) {
    const hasCtx = TOL_CTX_RE.test(seg);
    const re = /(?:±|\+\/-|\+-)\s*(\d+(?:\.\d+)?)\s*(mm|cm|um|µm|mil|in|inch)?(?=$|[^A-Za-z0-9])/gi;
    let m;
    while ((m = re.exec(seg))) {
      const unit = (m[2] || '').toLowerCase();
      if (!unit && !hasCtx) continue;
      const tail = seg.slice(m.index + m[0].length);
      if (!unit && NON_DIM_TAIL_RE.test(tail)) continue;
      const num = parseFloat(m[1]);
      if (!Number.isFinite(num)) continue;
      const normUnit = unit === 'um' ? 'µm' : unit === 'inch' ? 'in' : unit;
      out.push({ src, key: 'tolerance', value: `±${num}${normUnit}`, quote: seg });
    }
  }
  return out;
}

const revRank = (r) => (/^\d+$/.test(r) ? 1000 + Number(r) : r.split('').reduce((n, c) => n * 40 + (/\d/.test(c) ? Number(c) + 1 : c.charCodeAt(0) - 54), 0));
function revisionStatements(src) {
  const out = [];
  for (const seg of segments(src.text, true)) {
    const re = /\b(?:[Rr]ev(?:ision)?|REV(?:ISION)?)\.?\s*([A-Z]{1,2}\d{0,2}|\d{1,2})\b/g; let m;
    if (/\b(?:was|previous(?:ly)?|old|superseded|instead of|from)\s+(?:[Rr]ev|REV)/.test(seg)) continue; // "was rev B" is history, not a claim
    while ((m = re.exec(seg))) out.push({ src, key: 'rev', value: 'REV ' + m[1], rank: revRank(m[1]), quote: seg });
  }
  return out;
}

function quantityStatements(src) {
  const out = [];
  for (const seg of segments(src.text, true)) {
    const re = /(?:\b(?:quantity|qty|số\s+lượng|SL)\b|数量)\s*[:=]?\s*(\d[\d,]*)\b/gi; let m;
    while ((m = re.exec(seg))) out.push({ src, key: 'qty', value: m[1].replace(/,/g, ''), quote: seg });
  }
  // CSV and pipe-rendered XLSX attachments with a qty/quantity/số lượng/数量 column
  if (src.attachmentId && /\.(?:csv|xlsx)$/i.test(src.filename || '')) {
    const isXlsx = /\.xlsx$/i.test(src.filename || '');
    const splitCols = (l) => (isXlsx ? l.split(/\s*\|\s*/) : l.split(',')).map((c) => c.trim());
    const lines = src.text.split(/\r?\n/).filter((l) => l.trim() && !/^\[Sheet:/.test(l.trim()));
    for (let idx = 0; idx < lines.length; idx++) {
      const head = splitCols(lines[idx]).map((h) => h.toLowerCase());
      const qi = head.findIndex((h) => /^(?:qty|quantity|số lượng|数量)$/.test(h));
      if (qi >= 0 && head.some((h) => /^(?:po_number|part_number|part no|item|line|mã hàng|料号)$/.test(h))) {
        for (const line of lines.slice(idx + 1)) {
          if (/^\[Sheet:/.test(line.trim())) break;
          const v = splitCols(line)[qi] || '';
          if (/^\d+$/.test(v)) out.push({ src, key: 'qty', value: v, quote: line });
        }
        break;
      }
    }
  }
  return out;
}

const FORECAST = new RegExp('(?:\\b(is now|now|moved to|delayed to|pushed (?:back )?to|revised to|rescheduled (?:for|to)|ship date|would (?:finish|be ready|ship) by|will (?:finish|be ready|ship) by|(?:can|will) (?:only )?(?:return|ship|deliver)(?: it| them| the parts)? (?:on|by)|ready by|ships? on|dời sang|lùi sang|chuyển sang)|(?:推迟至|延期至|预计交期))\\s*(?:is|vào|là|:|：)?\\s*' + DATE_SRC, 'i');
const REQUIRE = new RegExp('(?:\\b(need(?:ed)?(?: \\w+){0,3} by|required(?: \\w+){0,3} by|no later than|deadline(?: is)?|commitment is|due(?: date is)?|(?:confirm|return|deliver(?:y)?|ship(?:ment)?)(?: \\w+){0,3} by|hạn giao|cam kết giao|yêu cầu giao trước)|(?:交期要求|最晚交期|承诺交期))\\s*(?:is|trước|là|:|：)?\\s*' + DATE_SRC, 'i');
const TOPICS = [['return', /\breturn|coat/i], ['delivery', /\bdeliver|ship|commitment|dispatch|giao|交期|发货/i], ['material', /\bmaterial|plate|sheet|bar\b|vật liệu|材料/i], ['rework', /\brework|làm lại|返工/i]];
const topicOf = (seg) => (TOPICS.find(([, re]) => re.test(seg)) || ['general'])[0];
function dateStatements(src) {
  const out = [];
  for (const seg of segments(src.text, false)) {
    let m = seg.match(FORECAST);
    if (m) { const d = isoDate(m[2].trim()); if (d) out.push({ src, kind: 'forecast', topic: topicOf(seg), date: d, quote: seg }); continue; }
    m = seg.match(REQUIRE);
    if (m) { const d = isoDate(m[2].trim()); if (d) out.push({ src, kind: 'require', topic: topicOf(seg), date: d, quote: seg }); }
  }
  return out;
}

/* ---------- detectors ---------- */

function conflictsByValue(stmts, type, label, account) {
  const byKey = new Map();
  for (const s of stmts) { if (!byKey.has(s.key)) byKey.set(s.key, new Map()); const v = byKey.get(s.key); if (!v.has(s.value)) v.set(s.value, []); v.get(s.value).push(s); }
  const out = [];
  for (const [key, vals] of [...byKey.entries()].sort()) {
    if (vals.size < 2) continue;
    const ranked = [...vals.entries()].map(([v, ss]) => [v, ss.sort(order)]).sort((a, b) => order(a[1][0], b[1][0]));
    const [[va, sa], [vb, sb]] = ranked; // the two earliest-stated values
    out.push({
      id: `${account}|${type}|${key}|${va}~${vb}`, account, type, severity: 'high', status: 'open', source: 'rules',
      values: [va, vb], summary: `${label}: "${va}" vs "${vb}"`,
      sides: [side(sa[0].src, sa[0].quote), side(sb[0].src, sb[0].quote)],
      evidence: ranked.flatMap(([, ss]) => ss).map((s) => Object.assign(side(s.src, s.quote), { value: s.value })),
    });
  }
  return out;
}

function staleRevisions(stmts, account) {
  // a revision older than one already stated earlier is drift; moving forward (rev B -> rev C) is a normal update
  const sorted = stmts.slice().sort(order); let best = null; const out = []; const seen = new Set();
  for (const s of sorted) {
    if (!best || s.rank > best.rank) { best = s; continue; }
    if (s.rank < best.rank && best.src.date && s.src.date && s.src.date > best.src.date && !seen.has(s.value + '|' + best.value)) {
      seen.add(s.value + '|' + best.value);
      out.push({ id: `${account}|revision_conflict|${best.value}~${s.value}`, account, type: 'revision_conflict', severity: 'high', status: 'open', source: 'rules',
        values: [best.value, s.value], summary: `Stale revision: ${s.value} cited after ${best.value}`,
        sides: [side(best.src, best.quote), side(s.src, s.quote)], evidence: [best, s].map((x) => Object.assign(side(x.src, x.quote), { value: x.value })) });
    }
  }
  return out;
}

function scheduleAlerts(stmts, account) {
  const out = []; const seen = new Set();
  const req = stmts.filter((s) => s.kind === 'require').sort(order);
  const fc = stmts.filter((s) => s.kind === 'forecast').sort(order);
  const shares = (a, b) => a.src.threadKey === b.src.threadKey || [...a.src.parties].some((d) => b.src.parties.has(d));
  for (const f of fc) {
    for (const r of req) {
      if (r.topic !== f.topic || !shares(r, f) || !(f.date > r.date) || (r.src.date && f.src.date && f.src.date < r.src.date)) continue;
      const id = `${account}|schedule_slip|${f.topic}|${f.date}~${r.date}`; if (seen.has(id)) continue; seen.add(id);
      out.push({ id, account, type: 'schedule_slip', severity: 'high', status: 'open', source: 'rules', values: [f.date, r.date],
        summary: `${f.topic[0].toUpperCase() + f.topic.slice(1)} date ${f.date} is later than required ${r.date}`,
        sides: [side(f.src, f.quote), side(r.src, r.quote)], evidence: [side(f.src, f.quote), side(r.src, r.quote)] });
    }
  }
  // final delivery commitment = latest delivery requirement in scope; any later forecast endangers it
  // (ties: the most recent restatement, e.g. the PO, wins over the original RFQ wording)
  const commits = req.filter((r) => r.topic === 'delivery').sort((a, b) => b.date.localeCompare(a.date) || order(b, a));
  const commit = commits[0];
  if (commit) {
    const restated = commits.filter((r) => r.date === commit.date).map((r) => side(r.src, r.quote));
    for (const f of fc) {
      if (!(f.date > commit.date)) continue;
      const id = `${account}|schedule_risk|${f.date}~${commit.date}|${f.src.messageId}`; if (seen.has(id)) continue; seen.add(id);
      out.push({ id, account, type: 'schedule_risk', severity: 'medium', status: 'open', source: 'rules', values: [f.date, commit.date],
        summary: `${f.topic[0].toUpperCase() + f.topic.slice(1)} date ${f.date} is after the delivery commitment ${commit.date}`,
        sides: [side(f.src, f.quote), side(commit.src, commit.quote)], evidence: [side(f.src, f.quote)].concat(restated) });
    }
  }
  return out;
}

/**
 * detectDrift({ threads, attachments }, opts) -> { alerts: SpecDriftAlert[], skipped?: 'strict' }
 * opts: { strict, threadKeys (e.g. one proposed cluster), account }
 * Statements are only compared within one account. Under PRD-strict nothing is read.
 */
function detectDrift(input, opts) {
  const o = opts || {};
  if (o.strict) return { alerts: [], skipped: 'strict' };
  const all = sources(input || {}, o);
  const byAcct = new Map();
  for (const s of all) { if (!byAcct.has(s.account)) byAcct.set(s.account, []); byAcct.get(s.account).push(s); }
  const alerts = [];
  for (const account of [...byAcct.keys()].sort()) {
    const srcs = byAcct.get(account);
    alerts.push(...conflictsByValue(srcs.flatMap(finishStatements), 'finish_conflict', 'Finish conflict', account));
    alerts.push(...staleRevisions(srcs.flatMap(revisionStatements), account));
    alerts.push(...conflictsByValue(srcs.flatMap(quantityStatements), 'quantity_conflict', 'Quantity conflict', account));
    alerts.push(...conflictsByValue(srcs.flatMap(toleranceStatements), 'tolerance_conflict', 'Tolerance conflict', account));
    alerts.push(...scheduleAlerts(srcs.flatMap(dateStatements), account));
  }
  const rank = { finish_conflict: 0, revision_conflict: 1, quantity_conflict: 2, schedule_slip: 3, schedule_risk: 4, tolerance_conflict: 5 };
  alerts.sort((a, b) => a.account.localeCompare(b.account) || rank[a.type] - rank[b.type] || a.id.localeCompare(b.id));
  return { alerts };
}

/* Text sources an opt-in AI verifier may see, keyed S1..Sn (for extension/ai.js verifyDrift). Empty under strict. */
function aiSources(input, alerts, opts) {
  if (opts && opts.strict) return [];
  const want = new Set(); for (const a of alerts || []) for (const s of a.evidence || a.sides || []) want.add(s.messageId + '|' + s.attachmentId);
  return sources(input || {}, opts || {}).filter((s) => want.has(s.messageId + '|' + s.attachmentId))
    .map((s, i) => ({ id: 'S' + (i + 1), threadKey: s.threadKey, messageId: s.messageId, attachmentId: s.attachmentId, filename: s.filename, date: s.date, text: s.text }));
}

/* Scoped Stage 2 AI reader sources limited strictly to one Stage 1 order cluster and account. */
function stage2Sources(input, cluster, opts) {
  if ((opts && opts.strict) || !cluster) return [];
  const account = cluster.account || (opts && opts.account);
  const threadKeys = cluster.threadKeys || (opts && opts.threadKeys);
  if (!account || !Array.isArray(threadKeys) || !threadKeys.length) return [];
  return sources(input || {}, { account, threadKeys })
    .slice()
    .sort((a, b) => (a.ts || '').localeCompare(b.ts || '') || a.threadKey.localeCompare(b.threadKey) || String(a.attachmentId).localeCompare(String(b.attachmentId)))
    .map((s, i) => ({ id: 'S' + (i + 1), threadKey: s.threadKey, messageId: s.messageId, attachmentId: s.attachmentId, filename: s.filename, date: s.date, text: s.text }));
}

return { detectDrift, aiSources, stage2Sources, isoDate };
});

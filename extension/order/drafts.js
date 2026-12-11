(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.MMOrderDrafts = factory(() => root.MMExtract, root.MMOrderDrift.detectDrift);
})(globalThis, function (loadExtractor, detectDrift) {
'use strict';

const lc = (s) => String(s || '').toLowerCase();
const domainOf = (e) => lc(e).split('@')[1] || '';
const day = (d) => (d ? String(d).slice(0, 10) : null);
const reSubject = (s) => (/^re:/i.test(s || '') ? s : 'Re: ' + (s || '(no subject)'));
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* Exact source substring for a whitespace-normalized sentence (extract.js collapses spaces). */
function exactQuote(text, sentence) {
  if (!text || !sentence) return null;
  if (text.includes(sentence)) return sentence;
  const m = text.match(new RegExp(sentence.trim().split(/\s+/).map(escRe).join('\\s+')));
  return m ? m[0] : null;
}

function index(input, account) {
  const threads = new Map(); const messages = new Map(); const names = new Map();
  for (const t of (input && input.threads) || []) {
    if (!t || !t.key || (account && t.account !== account)) continue;
    threads.set(t.account + '\u0000' + t.key, t);
    for (const m of t.messages || []) {
      messages.set(t.account + '\u0000' + m.messageId, { thread: t, message: m });
      if (m.from && m.fromName && !names.has(lc(m.from))) names.set(lc(m.from), m.fromName);
    }
  }
  return { threads, messages, names };
}

/* The other party for a message: its sender, or (when the owner wrote it) its external recipients. */
function partyOf(message, account) {
  if (!message) return [];
  const own = domainOf(account);
  if (message.from && lc(message.from) !== lc(account)) {
    if (domainOf(message.from) !== own) return [lc(message.from)];
  }
  const to = (message.to || []).map(lc).filter((e) => e && e !== lc(account));
  const ext = to.filter((e) => domainOf(e) !== own);
  if (ext.length) return ext;
  if (message.from && lc(message.from) !== lc(account)) return [lc(message.from)];
  return to;
}

function greeting(to, names) {
  const n = to.length === 1 ? names.get(to[0]) : null;
  return n ? `Hi ${n.split(/\s+/)[0]},` : 'Hi,';
}
function signoff(account, names) { return 'Thanks,\n' + (names.get(lc(account)) || account); }
const cite = (e) => `"${e.quote}" (${[e.date, e.filename].filter(Boolean).join(', ')})`;

function makeDraft(o, idx) {
  const lines = [greeting(o.to, idx.names), '', ...o.lines, '', signoff(o.account, idx.names)];
  return {
    id: `${o.account}|${o.kind}|${o.sourceId}`,
    account: o.account, kind: o.kind, sourceId: o.sourceId, status: 'draft',
    to: o.to, subject: reSubject(o.thread.subject), body: lines.join('\n'),
    threadKey: o.thread.key, inReplyTo: o.message.messageId,
    evidence: o.evidence,
    delivery: { adapters: Object.keys(ADAPTERS), status: 'not_delivered' },
  };
}
const fail = (kind, sourceId, code, message) => ({ ok: false, kind, sourceId, code, message });

const DRIFT_TEXT = {
  finish_conflict: (a, b) => [`We have two different finishes on record for this order: ${cite(a)} and ${cite(b)}.`, 'Could you confirm which finish applies before any further parts are coated?'],
  revision_conflict: (a, b) => [`Our records show two drawing revisions: ${cite(a)} and ${cite(b)}.`, 'Could you confirm you are working to the latest revision?'],
  quantity_conflict: (a, b) => [`The quantities on record do not match: ${cite(a)} and ${cite(b)}.`, 'Could you confirm the correct quantity?'],
  schedule_slip: (a, b) => [`The date has moved. Earlier: ${cite(b)}. Now: ${cite(a)}.`, 'Could you confirm the latest date and whether any of it can be expedited?'],
  schedule_risk: (a, b) => [`A heads-up on timing: ${cite(a)}, which is later than ${cite(b)}.`, 'Could we agree how to handle the gap?'],
};

function driftDraft(alert, idx, account) {
  const sid = alert.id;
  const sides = (alert.sides || []).map((s) => ({ side: s, hit: idx.messages.get(account + '\u0000' + s.messageId), thread: idx.threads.get(account + '\u0000' + s.threadKey) }));
  if (!sides.length || sides.some((s) => !s.thread || !s.side.threadKey)) return fail('drift', sid, 'missing_thread', `Alert ${sid} cites a thread that is not in this account's data`);
  if (sides.some((s) => !s.hit)) return fail('drift', sid, 'missing_message', `Alert ${sid} cites a message that is not in this account's data`);
  // chase the party behind the most recent side, preferring an external counterparty
  const own = domainOf(account);
  const ranked = sides.map((s) => ({ s, to: partyOf(s.hit.message, account) })).filter((x) => x.to.length)
    .sort((x, y) => (x.to.some((e) => domainOf(e) !== own) ? 0 : 1) - (y.to.some((e) => domainOf(e) !== own) ? 0 : 1) || String(y.s.hit.message.date).localeCompare(String(x.s.hit.message.date)));
  if (!ranked.length) return fail('drift', sid, 'missing_recipient', `No recipient found for alert ${sid}`);
  const pick = ranked[0];
  const ev = sides.map(({ side }) => ({ quote: side.quote, threadKey: side.threadKey, messageId: side.messageId, attachmentId: side.attachmentId || null, filename: side.filename || null, date: side.date || null }));
  const text = (DRIFT_TEXT[alert.type] || ((a, b) => [`These statements disagree: ${cite(a)} and ${cite(b)}.`, 'Could you confirm which is correct?']))(ev[0], ev[1]);
  return makeDraft({ account, kind: 'drift', sourceId: sid, to: pick.to, thread: pick.s.thread, message: lastMessage(pick.s.thread), lines: text, evidence: ev }, idx);
}

const lastMessage = (t) => (t.messages || []).slice().sort((a, b) => String(a.date).localeCompare(String(b.date))).pop();
const repliedAfter = (thread, message, who) => (thread.messages || []).some((m) => String(m.date) > String(message.date) && who.includes(lc(m.from)));
const evOf = (thread, m, quote) => ({ quote, threadKey: thread.key, messageId: m.messageId, attachmentId: null, filename: null, date: day(m.date) });
const REQUEST = /\b(please|kindly|need|can you|could you|confirm)\b/i;

/* Questions the owner asked and the other party has not answered yet; commitments past due. */
function scanThreads(idx, account, now, covered) {
  const X = loadExtractor();
  const questions = []; const overdue = [];
  for (const t of idx.threads.values()) {
    for (const m of t.messages || []) {
      if (!m.text || covered.has(m.messageId)) continue;
      const mine = lc(m.from) === lc(account);
      const to = partyOf(m, account);
      let prev = null;
      for (const c of X.extract(m.text, m.date, { fromName: m.fromName }) || []) {
        const quote = exactQuote(m.text, c.text);
        if (!quote) continue;
        const context = prev; prev = quote;
        if (c.type === 'question' && mine) {
          if (to.length && repliedAfter(t, m, to)) continue;
          questions.push({ t, m, quote, context, to });
        } else if (c.type === 'commitment' && c.due && now && c.due < now) {
          // a counterparty's promise, or a request the owner made of a counterparty
          const who = mine ? (REQUEST.test(c.text) ? to : []) : [lc(m.from)].filter((e) => domainOf(e) !== domainOf(account));
          if (!who.length || repliedAfter(t, m, who)) continue;
          overdue.push({ t, m, quote, to: who, due: c.due });
        }
      }
    }
  }
  return { questions, overdue };
}

/**
 * buildDrafts(input, opts) -> { drafts: FollowUpDraft[], failures: DraftFailure[], skipped? }
 * input: companion/ingest.js output (optionally narrowed to one cluster).
 * opts: { account (required when input holds several accounts), alerts (default: detectDrift(input)),
 *         resolved: alert ids the user already closed, now: 'YYYY-MM-DD' (overdue check is skipped
 *         without it, so output never depends on the wall clock), strict }
 * Never throws for missing recipient/thread data; those cases come back as DraftFailures.
 */
function buildDrafts(input, opts) {
  const o = opts || {};
  if (o.strict) return { drafts: [], failures: [], skipped: 'strict' };
  const accounts = [...new Set(((input && input.threads) || []).filter((t) => t && t.account).map((t) => t.account))];
  const account = o.account || (accounts.length === 1 ? accounts[0] : null);
  if (!account) return { drafts: [], failures: [fail('input', null, 'missing_account', accounts.length ? 'Several accounts in input; pass opts.account' : 'No threads in input')] };
  const idx = index(input, account);
  const resolved = new Set(o.resolved || []);
  const alerts = (o.alerts || detectDrift(input, { account }).alerts || []).filter((a) => a && a.status === 'open' && !resolved.has(a.id) && (!a.account || a.account === account));
  const out = []; const failures = []; const covered = new Set();
  const push = (r) => (r.ok === false ? failures : out).push(r);
  for (const a of alerts) { push(driftDraft(a, idx, account)); for (const s of a.sides || []) covered.add(s.messageId); }
  const now = o.now ? day(o.now) : null;
  const { questions, overdue } = scanThreads(idx, account, now, covered);
  for (const q of questions) {
    const sid = q.m.messageId;
    if (!q.to.length) { push(fail('question', sid, 'missing_recipient', `No recipient for the open question in ${sid}`)); continue; }
    covered.add(sid);
    const ctx = q.context ? [`For context, I wrote: "${q.context}"`] : [];
    push(makeDraft({ account, kind: 'question', sourceId: sid, to: q.to, thread: q.t, message: q.m,
      evidence: [evOf(q.t, q.m, q.quote)].concat(q.context ? [evOf(q.t, q.m, q.context)] : []),
      lines: [`Following up on my message of ${day(q.m.date)}, which is still open: "${q.quote}"`, ...ctx, 'Could you let me know?'] }, idx));
  }
  for (const d of overdue) {
    if (covered.has(d.m.messageId)) continue;
    push(makeDraft({ account, kind: 'overdue', sourceId: d.m.messageId + '|' + d.due, to: d.to, thread: d.t, message: lastMessage(d.t), evidence: [evOf(d.t, d.m, d.quote)],
      lines: [`On ${day(d.m.date)} we had: "${d.quote}"`, `That date (${d.due}) has passed and I have not seen an update. Could you confirm the status?`] }, idx));
  }
  const order = { drift: 0, question: 1, overdue: 2 };
  out.sort((x, y) => order[x.kind] - order[y.kind] || x.id.localeCompare(y.id));
  failures.sort((x, y) => String(x.sourceId).localeCompare(String(y.sourceId)));
  return { drafts: out, failures };
}

/* ---------- delivery adapters: format only, never send ---------- */
function checkDraft(draft, mode) {
  if (!draft || typeof draft !== 'object') return { ok: false, mode, error: 'invalid_draft' };
  if (!Array.isArray(draft.to) || !draft.to.filter(Boolean).length) return { ok: false, mode, error: 'missing_recipient' };
  if (!draft.threadKey) return { ok: false, mode, error: 'missing_thread' };
  return null;
}
const crlf = (s) => String(s || '').replace(/\r?\n/g, '\r\n');

const ADAPTERS = {
  mailto: {
    name: 'mailto', supportsSend: false,
    deliver(draft) {
      const bad = checkDraft(draft, 'mailto'); if (bad) return bad;
      const q = [['subject', draft.subject], ['body', crlf(draft.body)]].concat(draft.cc && draft.cc.length ? [['cc', draft.cc.join(',')]] : []);
      return { ok: true, mode: 'mailto', target: 'mailto:' + draft.to.map((e) => encodeURIComponent(e).replace(/%40/g, '@')).join(',') + '?' + q.map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&') };
    },
  },
  json: {
    name: 'json', supportsSend: false,
    deliver(draft) {
      const bad = checkDraft(draft, 'json'); if (bad) return bad;
      const keep = ['id', 'account', 'kind', 'sourceId', 'status', 'to', 'cc', 'subject', 'body', 'threadKey', 'inReplyTo', 'evidence'];
      return { ok: true, mode: 'json', target: JSON.stringify(Object.fromEntries(keep.filter((k) => draft[k] !== undefined).map((k) => [k, draft[k]])), null, 2) };
    },
  },
  copy: {
    name: 'copy', supportsSend: false,
    deliver(draft) {
      const bad = checkDraft(draft, 'copy'); if (bad) return bad;
      return { ok: true, mode: 'copy', target: `To: ${draft.to.join(', ')}\nSubject: ${draft.subject}\n\n${draft.body}` };
    },
  },
};

const FORBIDDEN_SEND_RE = /^(?:send|sendMail|sendMessage|sendDraft|submitDraft)$/i;
function hasForbiddenSend(adapter) {
  if (!adapter || typeof adapter !== 'object') return false;
  if (adapter.capabilities && (adapter.capabilities.send === true || adapter.capabilities.supportsSend === true)) return true;
  for (let o = adapter; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
    for (const k of Object.getOwnPropertyNames(o)) {
      if (FORBIDDEN_SEND_RE.test(k) && typeof adapter[k] === 'function') return true;
    }
  }
  return false;
}

/* Wrap a MailSyncAdapter (supportsSend: false) as an async DraftDeliveryAdapter. */
function createSyncDraftAdapter(mode, syncAdapter, opts) {
  const o = opts || {};
  return {
    name: mode || 'sync-draft',
    supportsSend: false,
    async deliver(draft, context) {
      const bad = checkDraft(draft, mode);
      if (bad) return bad;
      if (!syncAdapter || typeof syncAdapter.createDraft !== 'function') {
        return { ok: false, mode, error: 'unknown_adapter' };
      }
      if (hasForbiddenSend(syncAdapter) || !syncAdapter.capabilities || syncAdapter.capabilities.supportsSend !== false) {
        return { ok: false, mode, error: 'adapter_may_send' };
      }
      const acct = String(draft.account || (context && context.account) || '').trim().toLowerCase();
      const ctxAcct = context && context.account ? String(context.account).trim().toLowerCase() : acct;
      if (!acct) return { ok: false, mode, error: 'missing_account' };
      if (ctxAcct && acct !== ctxAcct) return { ok: false, mode, error: 'account_mismatch' };
      const r = await syncAdapter.createDraft(acct, {
        to: draft.to,
        cc: draft.cc,
        subject: draft.subject,
        body: draft.body,
        threadKey: draft.threadKey,
        inReplyTo: draft.inReplyTo,
        references: draft.inReplyTo,
      });
      if (r && r.ok) {
        return { ok: true, mode, target: r.externalDraftId || '', externalDraftId: r.externalDraftId || '' };
      }
      const code = (r && r.error && r.error.code) || 'provider_error';
      if (code === 'unsupported' && o.fallbackMode && ADAPTERS[o.fallbackMode]) {
        const fb = deliverDraft(draft, o.fallbackMode, context);
        if (fb && fb.ok) return Object.assign({}, fb, { fallbackFrom: mode, warning: r.error });
      }
      return {
        ok: false,
        mode,
        error: code,
        message: (r && r.error && r.error.message) || 'Draft creation failed',
        syncError: (r && r.error) || null,
      };
    },
  };
}

/* Accepts only adapters that declare supportsSend: false. Returns a structured result; never throws. */
function deliverDraft(draft, adapter, context) {
  const a = typeof adapter === 'string' ? ADAPTERS[adapter] : adapter;
  if (!a || typeof a.deliver !== 'function') return { ok: false, mode: String(adapter && adapter.name || adapter), error: 'unknown_adapter' };
  if (a.supportsSend !== false || hasForbiddenSend(a)) return { ok: false, mode: a.name, error: 'adapter_may_send' };
  try {
    const r = a.deliver(draft, context || {});
    return r && typeof r.ok === 'boolean' ? r : { ok: false, mode: a.name, error: 'bad_adapter_result' };
  } catch (e) { return { ok: false, mode: a.name, error: String(e && e.message || e) }; }
}

async function deliverDraftAsync(draft, adapter, context) {
  const a = typeof adapter === 'string' ? ADAPTERS[adapter] : adapter;
  if (!a || typeof a.deliver !== 'function') return { ok: false, mode: String(adapter && adapter.name || adapter), error: 'unknown_adapter' };
  if (a.supportsSend !== false || hasForbiddenSend(a)) return { ok: false, mode: a.name, error: 'adapter_may_send' };
  try {
    const r = await a.deliver(draft, context || {});
    return r && typeof r.ok === 'boolean' ? r : { ok: false, mode: a.name, error: 'bad_adapter_result' };
  } catch (e) { return { ok: false, mode: a.name, error: String(e && e.message || e) }; }
}

return { buildDrafts, deliverDraft, deliverDraftAsync, createSyncDraftAdapter, ADAPTERS, exactQuote };
});

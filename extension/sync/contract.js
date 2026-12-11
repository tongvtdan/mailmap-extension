(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../order/ingest'), require('../order/attachments'));
  } else {
    root.MMSyncContract = factory(root.MMOrderIngest, root.MMOrderAttachments);
  }
})(globalThis, function (Ingest, Attachments) {
'use strict';

const SYNC_ERROR_CODES = Object.freeze([
  'auth_required',
  'auth_revoked',
  'rate_limited',
  'not_found',
  'account_mismatch',
  'unsupported',
  'network',
  'provider_error',
]);

const CODE_SET = new Set(SYNC_ERROR_CODES);

function sanitizeMessage(msg) {
  return String(msg || 'Sync error')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[redacted]')
    .replace(/((?:token|secret|password|authorization|xoauth2)[=:\s]+)[^\s,;]+/gi, '$1[redacted]')
    .slice(0, 240);
}

function syncError(code, message, extra = {}) {
  const safeCode = CODE_SET.has(code) ? code : 'provider_error';
  const out = { code: safeCode, message: sanitizeMessage(message) };
  if (Number.isFinite(extra.retryAfterMs) && extra.retryAfterMs >= 0) {
    out.retryAfterMs = Math.round(extra.retryAfterMs);
  }
  return out;
}

class SyncException extends Error {
  constructor(code, message, extra = {}) {
    const err = syncError(code, message, extra);
    super(err.message);
    this.name = 'SyncError';
    this.code = err.code;
    this.syncError = err;
    if (err.retryAfterMs != null) this.retryAfterMs = err.retryAfterMs;
  }
}

function toSyncError(err) {
  if (!err) return syncError('provider_error', 'Unknown sync failure');
  if (err.syncError && CODE_SET.has(err.syncError.code)) return err.syncError;
  if (CODE_SET.has(err.code)) return syncError(err.code, err.message, { retryAfterMs: err.retryAfterMs });
  if (err.name === 'TypeError' || /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|fetch failed|network/i.test(String(err.message || ''))) {
    return syncError('network', err.message || 'Network failure');
  }
  return syncError('provider_error', err.message || String(err));
}

function assertNoSendMethod(adapter) {
  if (!adapter || typeof adapter !== 'object') {
    throw new TypeError('MailSyncAdapter must be an object');
  }
  const seen = new Set();
  for (let obj = adapter; obj && obj !== Object.prototype; obj = Object.getPrototypeOf(obj)) {
    for (const key of Object.getOwnPropertyNames(obj)) {
      if (seen.has(key)) continue;
      seen.add(key);
      if (/^(send|sendMail|sendMessage|sendDraft|submitDraft)$/i.test(key) && typeof adapter[key] === 'function') {
        throw new Error(`Adapter ${adapter.provider || 'unknown'} exposes forbidden send method "${key}"`);
      }
    }
  }
  if (adapter.capabilities && (adapter.capabilities.send === true || adapter.capabilities.supportsSend === true)) {
    throw new Error(`Adapter ${adapter.provider || 'unknown'} must never advertise send capabilities`);
  }
  if (!adapter.capabilities || adapter.capabilities.supportsSend !== false) {
    throw new Error(`Adapter ${adapter.provider || 'unknown'} must declare capabilities.supportsSend: false`);
  }
  return true;
}

function normEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function verifyAccount(expectedAccount, actualEmail) {
  const exp = normEmail(expectedAccount);
  const act = normEmail(actualEmail);
  if (!exp) return { ok: false, error: syncError('auth_required', 'Target account is required') };
  if (!act || exp !== act) {
    return { ok: false, error: syncError('account_mismatch', 'Authenticated mailbox does not match requested account') };
  }
  return { ok: true };
}

function parseRetryAfterMs(headers) {
  if (!headers) return undefined;
  const raw = typeof headers.get === 'function'
    ? (headers.get('retry-after') || headers.get('Retry-After'))
    : (headers['retry-after'] || headers['Retry-After']);
  if (!raw) return undefined;
  const sec = Number(raw);
  if (Number.isFinite(sec) && sec >= 0) return Math.round(sec * 1000);
  const dt = Date.parse(String(raw));
  if (Number.isFinite(dt)) return Math.max(0, dt - Date.now());
  return undefined;
}

function mapHttpStatusToSyncError(status, detail, headers) {
  const retryAfterMs = parseRetryAfterMs(headers);
  if (status === 401) return syncError('auth_revoked', detail || 'Authentication expired or revoked (HTTP 401)');
  if (status === 403) {
    if (/rateLimitExceeded|userRateLimitExceeded|quotaExceeded|throttl/i.test(String(detail || ''))) {
      return syncError('rate_limited', detail || 'Provider rate limit exceeded (HTTP 403)', { retryAfterMs });
    }
    return syncError('auth_revoked', detail || 'Access denied or scope revoked (HTTP 403)');
  }
  if (status === 404) return syncError('not_found', detail || 'Requested mail resource not found (HTTP 404)');
  if (status === 429) return syncError('rate_limited', detail || 'Provider rate limit exceeded (HTTP 429)', { retryAfterMs });
  if (status >= 500) return syncError('provider_error', detail || `Provider server error (HTTP ${status})`, { retryAfterMs });
  return syncError('provider_error', detail || `Provider request failed (HTTP ${status})`);
}

async function fetchJsonOrThrow(fetchImpl, url, init) {
  if (typeof fetchImpl !== 'function') {
    throw new SyncException('unsupported', 'No fetch implementation configured');
  }
  let res;
  try {
    res = await fetchImpl(url, init);
  } catch (e) {
    throw new SyncException('network', `Network request failed: ${e && e.message || e}`);
  }
  const text = typeof res.text === 'function' ? await res.text() : '';
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch (e) { data = { rawText: text.slice(0, 200) }; }
  }
  if (!res.ok) {
    const errMsg = (data && data.error && (data.error.message || data.error.code || data.error))
      || (data && data.message)
      || `HTTP ${res.status}`;
    const mapped = mapHttpStatusToSyncError(res.status, String(errMsg), res.headers);
    throw new SyncException(mapped.code, mapped.message, { retryAfterMs: mapped.retryAfterMs });
  }
  return { status: res.status, data, headers: res.headers };
}

function u8ToBase64(u8) {
  if (typeof Buffer === 'function') return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64');
  let bin = '';
  for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
  return btoa(bin);
}

function utf8ToU8(str) {
  if (typeof TextEncoder === 'function') return new TextEncoder().encode(String(str || ''));
  const s = unescape(encodeURIComponent(String(str || '')));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function u8ToUtf8(u8) {
  if (typeof TextDecoder === 'function') return new TextDecoder('utf-8', { fatal: false }).decode(u8);
  let s = '';
  for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
  try { return decodeURIComponent(escape(s)); } catch (e) { return s; }
}

function base64UrlEncodeUtf8(str) {
  return u8ToBase64(utf8ToU8(str)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64ToU8(b64) {
  const norm = String(b64 || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  if (!norm) return new Uint8Array(0);
  const pad = norm.length % 4 === 0 ? norm : norm + '='.repeat(4 - (norm.length % 4));
  if (typeof Buffer === 'function') {
    const buf = Buffer.from(pad, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function parseAddressList(str) {
  if (Ingest && typeof Ingest.parseAddrs === 'function') return Ingest.parseAddrs(str || '');
  const list = [];
  for (const part of String(str || '').split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)) {
    const m = part.match(/<([^>\s]+@[^>\s]+)>/);
    const e = (m ? m[1] : (part.match(/[^\s,;<>"]+@[^\s,;<>"]+/) || [])[0] || '').trim().toLowerCase();
    if (!e) continue;
    const name = m ? part.slice(0, m.index).replace(/^[\s"']+|[\s"']+$/g, '') : '';
    list.push({ email: e, name });
  }
  return list;
}

function stripAttachmentForStrict(att) {
  return {
    id: att.id,
    account: att.account,
    threadKey: att.threadKey,
    messageId: att.messageId,
    filename: att.filename,
    mimeType: att.mimeType,
    sizeBytes: att.sizeBytes || 0,
    extractedText: null,
    extractionStatus: 'stripped',
  };
}

function stripThreadForStrict(thread) {
  const messages = (thread.messages || []).map((m) => ({
    id: m.id,
    messageId: m.messageId,
    from: m.from || '',
    fromName: m.fromName || '',
    to: Array.isArray(m.to) ? m.to.slice() : [],
    date: m.date,
    attachments: (m.attachments || []).map((a) => ({
      id: a.id,
      filename: a.filename,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes || 0,
      extractionStatus: 'stripped',
    })),
  }));
  return {
    key: thread.key,
    account: thread.account,
    source: thread.source,
    subject: '',
    firstDate: thread.firstDate,
    lastDate: thread.lastDate,
    participants: (thread.participants || []).map((p) => ({ email: p.email, name: p.name || '' })),
    messages,
  };
}

function normalizeThread(raw, opts = {}) {
  const msgs = (raw.messages || []).slice().sort((a, b) => Date.parse(a.date || 0) - Date.parse(b.date || 0));
  const seen = new Map();
  for (const m of msgs) {
    if (m.from && !seen.has(m.from)) seen.set(m.from, { email: m.from, name: m.fromName || '' });
    for (const addr of (m.to || [])) {
      const e = typeof addr === 'string' ? addr : addr.email;
      const name = typeof addr === 'string' ? '' : (addr.name || '');
      if (e && !seen.has(e)) seen.set(e, { email: e, name });
    }
  }
  const thread = {
    key: raw.key,
    account: normEmail(raw.account),
    source: raw.source,
    subject: String(raw.subject || '(no subject)').replace(/\s+/g, ' ').trim(),
    firstDate: msgs.length ? msgs[0].date : (raw.firstDate || null),
    lastDate: msgs.length ? msgs[msgs.length - 1].date : (raw.lastDate || null),
    participants: [...seen.values()],
    messages: msgs,
  };
  return opts.strict ? stripThreadForStrict(thread) : thread;
}

function cleanHeaderValue(v) {
  return String(v || '').replace(/[\r\n]+/g, ' ').trim();
}

function buildRfc2822Draft(draft, fromAccount) {
  const toList = (Array.isArray(draft.to) ? draft.to : [draft.to]).filter(Boolean).map(cleanHeaderValue).filter(Boolean);
  if (!toList.length) throw new SyncException('unsupported', 'Draft recipient (to) is required');
  const lines = [
    `From: ${cleanHeaderValue(fromAccount || draft.from || '')}`,
    `To: ${toList.join(', ')}`,
  ];
  if (Array.isArray(draft.cc) && draft.cc.length) {
    lines.push(`Cc: ${draft.cc.map(cleanHeaderValue).filter(Boolean).join(', ')}`);
  }
  lines.push(`Subject: ${cleanHeaderValue(draft.subject || 'Follow-up')}`);
  lines.push('MIME-Version: 1.0');
  lines.push('Content-Type: text/plain; charset=UTF-8');
  if (draft.inReplyTo) lines.push(`In-Reply-To: ${cleanHeaderValue(draft.inReplyTo)}`);
  if (draft.references) lines.push(`References: ${cleanHeaderValue(draft.references)}`);
  lines.push('', String(draft.body || draft.text || '').replace(/\r?\n/g, '\r\n'));
  return lines.join('\r\n');
}

function htmlToPlainText(html) {
  if (Ingest && typeof Ingest.decodeWords === 'function') {
    return String(html || '')
      .replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<(?:br|\/p|\/div|\/tr|\/li)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  return String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function snippetFromText(text) {
  const lines = String(text || '').split(/\r?\n/).filter((l) => !/^>/.test(l.trim()));
  return lines.join(' ').replace(/\s+/g, ' ').trim().slice(0, 240);
}

async function extractAttachmentBytes(bytes, meta, opts = {}) {
  if (opts.strict) return stripAttachmentForStrict(meta);
  if (!Attachments || typeof Attachments.extract !== 'function') {
    return Object.assign({}, meta, { extractedText: null, extractionStatus: 'unsupported' });
  }
  const res = await Attachments.extract(bytes, {
    filename: meta.filename,
    mimeType: meta.mimeType,
    maxBytes: opts.maxAttachmentBytes,
    maxTextChars: opts.maxTextChars,
    strict: false,
    ocrExtractor: opts.ocrExtractor,
  });
  return Object.assign({}, meta, {
    sizeBytes: bytes ? bytes.length : (meta.sizeBytes || 0),
    extractedText: res.extractedText || null,
    extractionStatus: res.extractionStatus || 'unsupported',
    ...(res.tables ? { tables: res.tables } : {}),
    ...(res.error ? { error: res.error } : {}),
  });
}

async function syncIncremental(adapter, account, cursor, opts = {}) {
  assertNoSendMethod(adapter);
  try {
    if (cursor && adapter.capabilities && adapter.capabilities.watchChanges) {
      const watch = await adapter.watchChanges(account, cursor, opts);
      const threads = [];
      for (const k of (watch.updatedThreadKeys || [])) {
        threads.push(await adapter.getThread(account, k, opts));
      }
      return {
        ok: true,
        threads,
        updatedThreadKeys: watch.updatedThreadKeys || [],
        nextCursor: watch.nextCursor || cursor,
      };
    }
    const list = await adapter.listThreads(account, { query: opts.query, limit: opts.limit, strict: opts.strict });
    return {
      ok: true,
      threads: list.threads || [],
      updatedThreadKeys: (list.threads || []).map((t) => t.key),
      nextCursor: list.nextCursor || cursor || null,
    };
  } catch (err) {
    return {
      ok: false,
      threads: [],
      updatedThreadKeys: [],
      nextCursor: cursor || null,
      error: toSyncError(err),
    };
  }
}

return {
  SYNC_ERROR_CODES,
  SyncException,
  syncError,
  toSyncError,
  assertNoSendMethod,
  normEmail,
  verifyAccount,
  mapHttpStatusToSyncError,
  fetchJsonOrThrow,
  base64UrlEncodeUtf8,
  base64ToU8,
  u8ToUtf8,
  parseAddressList,
  stripAttachmentForStrict,
  stripThreadForStrict,
  normalizeThread,
  buildRfc2822Draft,
  htmlToPlainText,
  snippetFromText,
  extractAttachmentBytes,
  syncIncremental,
};
});

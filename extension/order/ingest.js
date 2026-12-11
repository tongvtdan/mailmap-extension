(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMOrderIngest = factory();
})(globalThis, function () {
'use strict';

const basename = name => String(name || '').split('/').pop();
const extension = name => (basename(name).match(/\.[^.]+$/) || [''])[0];
const bytes = value => Uint8Array.from(value, ch => ch.charCodeAt(0));
function binary(data) {
  const chunks = [];
  for (let i = 0; i < data.length; i += 8192) chunks.push(String.fromCharCode(...data.subarray(i, i + 8192)));
  return chunks.join('');
}
const DEFAULTS = {
  maxInputBytes: 64 * 1024 * 1024,
  maxAttachmentBytes: 10 * 1024 * 1024,
  maxTextChars: 200000,
};
const MAIL_EXT = new Set(['.mbox', '.eml']);
const ATTACH_EXT = new Set(['.txt', '.csv', '.pdf', '.xlsx']);

/* ---------- header / MIME helpers (mirrors extension/mbox.js) ---------- */

function utf8(bin) {
  const buf = bytes(bin);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { return String(bin); }
}
function decodeWords(s) {
  return String(s || '').replace(/=\?([^?]+)\?([bqBQ])\?([^?]*)\?=(\s+(?==\?))?/g, (_, cs, enc, txt) => {
    try {
      let decoded;
      if (enc.toUpperCase() === 'B') decoded = bytes(atob(txt));
      else decoded = bytes(txt.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16))));
      return new TextDecoder(cs.toLowerCase().replace(/^utf8$/, 'utf-8')).decode(decoded);
    } catch (e) { return txt; }
  });
}
function parseHeaders(block) {
  const h = Object.create(null);
  let cur = null; let count = 0;
  for (const line of String(block).replace(/\r/g, '').split('\n')) {
    if (/^[ \t]/.test(line) && cur) { h[cur] += ' ' + line.trim(); continue; }
    const m = line.match(/^([A-Za-z0-9][\w-]*):\s*(.*)$/);
    if (!m) { cur = null; continue; }
    cur = m[1].toLowerCase(); count++;
    h[cur] = h[cur] ? h[cur] + ', ' + m[2] : m[2];
  }
  return { h, count };
}
function parseAddrs(s) {
  const out = []; if (!s) return out;
  for (const p of decodeWords(s).match(/("[^"]*"|[^,])+/g) || []) {
    const m = p.match(/<([^>]+)>/); const email = (m ? m[1] : p).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) continue;
    out.push({ email, name: m ? p.replace(/<[^>]+>/, '').replace(/"/g, '').trim() : '' });
  }
  return out;
}
function param(value, name) {
  const m = String(value || '').match(new RegExp('(?:^|;)\\s*' + name + '\\*?=\\s*(?:"([^"]*)"|([^;\\s]*))', 'i'));
  return m ? decodeWords(m[1] != null ? m[1] : m[2]).replace(/^utf-8''/i, '') : '';
}
function qp(s) { return s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))); }
/* Returns a latin1 "binary" string (one char per byte), or null if base64 is invalid. */
function decodeTransfer(h, body) {
  const enc = String(h['content-transfer-encoding'] || '').toLowerCase();
  if (enc.includes('base64')) {
    const clean = body.replace(/[\r\n\t ]/g, '');
    if (/[^A-Za-z0-9+/=]/.test(clean) || /=[^=]/.test(clean)) return null;
    try { return atob(clean); } catch { return null; }
  }
  if (enc.includes('quoted')) return qp(body);
  return body;
}
const SCRIPT_RE = new RegExp('<script[\\s\\S]*?<\\/' + 'script>', 'gi');
const STYLE_RE = new RegExp('<style[\\s\\S]*?<\\/' + 'style>', 'gi');
function stripHtml(s) {
  return String(s || '').replace(SCRIPT_RE, ' ').replace(STYLE_RE, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'").replace(/&amp;/gi, '&');
}
function snippet(text) {
  const keep = [];
  for (const l of String(text || '').replace(/\r/g, '').split('\n')) {
    if (/^\s*>/.test(l)) continue;
    if (/^On .+wrote:\s*$/i.test(l.trim()) || /^-----Original Message-----/i.test(l.trim())) break;
    keep.push(l);
  }
  return keep.join(' ').replace(/\s+/g, ' ').trim().slice(0, 600);
}
const isEncryptedType = (ct) => /multipart\/encrypted|application\/(pgp-encrypted|pkcs7-mime|x-pkcs7-mime)/i.test(ct || '');

/* Walk MIME tree: returns { text, html, parts: [{filename, mimeType, bin|null, encrypted}], encrypted } */
function walkMime(h, body, depth, acc) {
  const ct = h['content-type'] || 'text/plain';
  if (depth > 10) return acc;
  if (isEncryptedType(ct) && !/multipart\/signed/i.test(ct)) { acc.encrypted = true; return acc; }
  const boundary = param(ct, 'boundary');
  if (/^\s*multipart\//i.test(ct) && boundary) {
    const segs = body.split('--' + boundary);
    for (const seg of segs.slice(1)) {
      if (/^--/.test(seg)) break;
      const i = seg.search(/\r?\n\r?\n/); if (i < 0) continue;
      const ph = parseHeaders(seg.slice(0, i)).h;
      const pb = seg.slice(i).replace(/^\r?\n\r?\n/, '').replace(/\r?\n$/, '');
      walkMime(ph, pb, depth + 1, acc);
    }
    return acc;
  }
  const disp = h['content-disposition'] || '';
  const filename = param(disp, 'filename') || param(ct, 'name');
  const mimeType = (ct.split(';')[0] || '').trim().toLowerCase() || 'application/octet-stream';
  if (filename || /^\s*attachment/i.test(disp)) {
    acc.parts.push({ filename: filename || 'attachment', mimeType, bin: decodeTransfer(h, body) });
  } else if (mimeType === 'text/plain' && acc.text == null) {
    const d = decodeTransfer(h, body); acc.text = d == null ? '' : utf8(d);
  } else if (mimeType === 'text/html' && acc.html == null) {
    const d = decodeTransfer(h, body); acc.html = d == null ? '' : stripHtml(utf8(d));
  }
  return acc;
}

/* ---------- attachments ---------- */

function kindOf(filename, mimeType) {
  const ext = extension(filename).toLowerCase();
  const mime = String(mimeType || '').toLowerCase().split(';')[0].trim();
  if (ext === '.pdf' || mime === 'application/pdf') return 'pdf';
  if (ext === '.xlsx' || mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') return 'xlsx';
  if (ext === '.csv' || mime === 'text/csv') return 'csv';
  if (ext === '.txt' || mime === 'text/plain') return 'txt';
  return 'other';
}

async function buildAttachment(base, buf, opts, errors) {
  const a = Object.assign({ extractedText: null, extractionStatus: 'ok' }, base, { sizeBytes: buf ? buf.length : 0 });
  const warn = (code, message, status) => {
    a.extractionStatus = status; a.error = { code, message };
    errors.push({ severity: 'warning', code, message, input: base.input, account: base.account, messageId: base.messageId, attachmentId: a.id });
  };
  if (!buf) { warn('decode_failed', `Attachment ${a.filename} has an undecodable payload`, 'unsupported'); return a; }
  if (buf.length > opts.maxAttachmentBytes) { warn('oversized_attachment', `Attachment ${a.filename} is ${buf.length} bytes (limit ${opts.maxAttachmentBytes})`, 'oversized'); return a; }
  const kind = kindOf(a.filename, a.mimeType);
  if (kind === 'pdf' && /\/Encrypt\b/.test(binary(buf))) { warn('encrypted_attachment', `Attachment ${a.filename} is encrypted`, 'encrypted'); return a; }
  if (opts.strict) { a.extractionStatus = 'stripped'; return a; }
  if (typeof opts.attachmentExtractor === 'function' && kind !== 'other') {
    try {
      const r = await opts.attachmentExtractor(buf, {
        filename: a.filename, mimeType: a.mimeType, maxBytes: opts.maxAttachmentBytes,
        maxTextChars: opts.maxTextChars, maxUncompressedBytes: opts.maxUncompressedBytes,
        strict: false, ocrExtractor: opts.ocrExtractor, inflate: opts.inflate, inflateRaw: opts.inflateRaw,
      });
      if (r && r.extractionStatus === 'ok') {
        a.extractedText = typeof r.extractedText === 'string' ? r.extractedText.slice(0, opts.maxTextChars) : '';
        if (Array.isArray(r.tables) && r.tables.length) a.tables = r.tables;
      } else {
        const status = (r && r.extractionStatus) || 'unsupported';
        const code = (r && r.error && r.error.code) || (status === 'ocr_needed' ? 'ocr_needed' : 'extract_failed');
        const msg = (r && r.error && r.error.message) || `Attachment ${a.filename} extraction returned ${status}`;
        warn(code, msg, status);
      }
    } catch (e) {
      warn('extract_failed', `Attachment extractor failed for ${a.filename}: ${String(e && e.message || e).slice(0, 200)}`, 'unsupported');
    }
    return a;
  }
  if (kind === 'txt' || kind === 'csv') {
    a.extractedText = utf8(binary(buf)).slice(0, opts.maxTextChars);
    return a;
  }
  if (kind === 'xlsx') {
    warn('xlsx_extractor_missing', `No XLSX extractor configured for ${a.filename}`, 'unsupported');
    return a;
  }
  if (kind === 'pdf') {
    if (typeof opts.pdfExtractor !== 'function') { warn('pdf_extractor_missing', `No PDF text extractor configured for ${a.filename}`, 'unsupported'); return a; }
    try {
      const r = await opts.pdfExtractor(buf, { filename: a.filename });
      const text = typeof r === 'string' ? r : r && typeof r.text === 'string' ? r.text : null;
      if (r && r.encrypted) { warn('encrypted_attachment', `Attachment ${a.filename} is encrypted`, 'encrypted'); return a; }
      if (r && r.status === 'ocr_needed') { warn('ocr_needed', (r.error && r.error.message) || `Scanned PDF ${a.filename} requires OCR`, 'ocr_needed'); return a; }
      if (text == null) { warn('pdf_extract_failed', `PDF extractor returned no text for ${a.filename}`, 'unsupported'); return a; }
      a.extractedText = text.slice(0, opts.maxTextChars);
    } catch (e) {
      warn('pdf_extract_failed', `PDF extractor failed for ${a.filename}: ${String(e && e.message || e).slice(0, 200)}`, 'unsupported');
    }
    return a;
  }
  warn('unsupported_type', `Attachment type ${a.mimeType} is not extracted`, 'unsupported');
  return a;
}

/* ---------- messages ---------- */

function splitMbox(bin) {
  const out = []; const lines = bin.split(/\n/); let cur = null; let prevBlank = true;
  for (const raw of lines) {
    const line = raw.replace(/\r$/, '');
    if (prevBlank && /^From \S/.test(line)) { if (cur) out.push(cur.join('\n')); cur = []; prevBlank = false; continue; }
    if (cur) cur.push(line.replace(/^>(>*From )/, '$1'));
    prevBlank = line === '';
  }
  if (cur) out.push(cur.join('\n'));
  return out;
}

function parseRaw(bin) {
  const i = bin.search(/\r?\n\r?\n/);
  const head = i < 0 ? bin : bin.slice(0, i);
  const { h, count } = parseHeaders(utf8(head));
  const body = i < 0 ? '' : bin.slice(i).replace(/^\r?\n\r?\n/, '');
  if (!count) return { error: 'malformed_message', message: 'No RFC 5322 headers found' };
  const from = parseAddrs(h.from)[0];
  if (!from) return { error: 'malformed_message', message: 'Missing or invalid From header' };
  const d = new Date(h.date || '');
  const messageId = (String(h['message-id'] || '').match(/<[^>]+>/) || [''])[0];
  return {
    h, body, from, messageId,
    to: parseAddrs(h.to).concat(parseAddrs(h.cc)),
    date: isNaN(d) ? null : d.toISOString(),
    subject: decodeWords(h.subject || '(no subject)').trim(),
    refs: String(h.references || '').match(/<[^>]+>/g) || [],
    inReplyTo: (String(h['in-reply-to'] || '').match(/<[^>]+>/) || [null])[0],
    thrid: h['x-gm-thrid'] ? String(h['x-gm-thrid']).trim() : null,
    labels: String(h['x-gmail-labels'] || '').split(',').map((s) => s.trim()).filter(Boolean),
  };
}

function toHex(dec) { try { return BigInt(dec).toString(16); } catch (e) { return null; } }
const normSubject = (s) => String(s || '').replace(/^\s*((re|fw|fwd|aw|sv)\s*:\s*)+/i, '').toLowerCase().trim();

/* ---------- public API ---------- */

function normOpts(opts) {
  const o = Object.assign({}, DEFAULTS, opts || {});
  o.strict = !!o.strict;
  return o;
}

/**
 * ingest(inputs, opts) -> Promise<{ threads, attachments, errors }>
 * inputs: [{ name, data: Buffer|string, account?, kind? }]  kind: 'mbox'|'eml'|'attachment' (default from extension)
 * opts:   { account, strict, pdfExtractor(buf, {filename}) -> string|{text,encrypted}, maxInputBytes, maxAttachmentBytes, maxTextChars }
 * Never throws for bad input; every failure becomes a structured { severity, code, message, input, account } entry.
 */
async function ingest(inputs, opts) {
  const o = normOpts(opts);
  const errors = []; const msgs = []; const attachments = [];
  const list = Array.isArray(inputs) ? inputs : [inputs];
  for (const input of list) {
    const name = input && input.name ? String(input.name) : '(unnamed)';
    const account = String((input && input.account) || o.account || '').trim().toLowerCase();
    const fail = (code, message) => errors.push({ severity: 'error', code, message, input: name, account: account || null });
    if (!input || input.data == null) { fail('invalid_input', 'Input has no data'); continue; }
    if (!account) { fail('missing_account', 'Every input needs an account identifier for isolation'); continue; }
    const buf = input.data instanceof Uint8Array ? input.data : new TextEncoder().encode(String(input.data));
    if (buf.length > o.maxInputBytes) { fail('oversized_input', `Input is ${buf.length} bytes (limit ${o.maxInputBytes})`); continue; }
    const ext = extension(name).toLowerCase();
    const kind = input.kind || (MAIL_EXT.has(ext) ? ext.slice(1) : ATTACH_EXT.has(ext) ? 'attachment' : null);
    if (!kind) { fail('unsupported_type', `Unsupported input type ${ext || '(none)'}`); continue; }
    if (kind === 'attachment') {
      const k = kindOf(name);
      const mime = k === 'pdf' ? 'application/pdf'
        : k === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : k === 'csv' ? 'text/csv' : 'text/plain';
      attachments.push(await buildAttachment({ id: `${account}|file:${name}`, account, threadKey: null, messageId: null, filename: basename(name),
        mimeType: mime, input: name }, buf, o, errors));
      continue;
    }
    const bin = binary(buf);
    const raws = kind === 'mbox' ? splitMbox(bin) : [bin];
    if (kind === 'mbox' && !raws.length) { fail('malformed_mbox', 'No "From " message separators found'); continue; }
    // Parse everything for this input first so a fatal input-level problem adds nothing.
    const staged = [];
    raws.forEach((raw, idx) => {
      if (!raw.trim()) return;
      const p = parseRaw(raw);
      if (p.error) { errors.push({ severity: 'error', code: p.error, message: p.message, input: name, account, index: idx }); return; }
      p.account = account; p.source = kind; p.input = name; p.index = idx;
      if (!p.messageId) p.messageId = `<${kind}-${idx}-${basename(name)}@local.invalid>`;
      staged.push(p);
    });
    msgs.push(...staged);
  }

  // Thread keys per account (references resolved only within the same account).
  const byAcct = new Map(); const thridByParent = new Map(); // account\0messageId -> Gmail thread id of a reply to it
  for (const m of msgs) {
    if (!byAcct.has(m.account)) byAcct.set(m.account, new Map());
    byAcct.get(m.account).set(m.messageId, m);
    if (m.thrid) for (const p of [m.refs[0], m.inReplyTo]) if (p && !thridByParent.has(m.account + '\u0000' + p)) thridByParent.set(m.account + '\u0000' + p, m.thrid);
  }
  const keyOf = (m, seen = new Set()) => {
    if (m._key) return m._key;
    let k = null;
    if (m.thrid) k = toHex(m.thrid);
    if (!k) {
      const idx = byAcct.get(m.account); const parentId = m.inReplyTo || m.refs[m.refs.length - 1];
      const root = m.refs[0] || m.inReplyTo;
      seen.add(m.messageId);
      const parent = parentId && idx.get(parentId);
      if (parent && !seen.has(parent.messageId)) k = keyOf(parent, seen);
      else if (root) k = 'ref:' + root;
      else {
        // a root message: adopt the key of any reply that carries a Gmail thread id
        const childThrid = thridByParent.get(m.account + '\u0000' + m.messageId);
        k = (childThrid && toHex(childThrid)) || 'ref:' + m.messageId;
      }
    }
    m._key = k; return k;
  };
  const threads = new Map();
  msgs.sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.messageId.localeCompare(b.messageId));
  for (const m of msgs) {
    const key = keyOf(m);
    const tid = m.account + '\u0000' + key;
    let t = threads.get(tid);
    if (!t) {
      t = { key, account: m.account, source: m.source, subject: m.subject, gmThreadId: m.thrid || null, firstDate: m.date, lastDate: m.date,
        participants: new Map(), labels: new Set(), messages: [] };
      threads.set(tid, t);
    }
    if (t.source !== m.source) t.source = 'mixed';
    if (m.date && (!t.firstDate || m.date < t.firstDate)) t.firstDate = m.date;
    if (m.date && (!t.lastDate || m.date > t.lastDate)) t.lastDate = m.date;
    for (const p of [m.from].concat(m.to)) if (!t.participants.has(p.email)) t.participants.set(p.email, p);
    m.labels.forEach((l) => t.labels.add(l));

    const mime = walkMime(m.h, m.body, 0, { text: null, html: null, parts: [], encrypted: false });
    if (mime.encrypted) errors.push({ severity: 'warning', code: 'encrypted_message', message: 'Message body is encrypted; metadata only', input: m.input, account: m.account, messageId: m.messageId });
    const text = mime.text != null ? mime.text : mime.html || '';
    const refs = [];
    for (let i = 0; i < mime.parts.length; i++) {
      const part = mime.parts[i];
      const a = await buildAttachment({ id: `${m.account}|${m.messageId}|${i}`, account: m.account, threadKey: key, messageId: m.messageId,
        filename: basename(part.filename), mimeType: part.mimeType, input: m.input },
      part.bin == null ? null : bytes(part.bin), o, errors);
      attachments.push(a);
      refs.push({ id: a.id, filename: a.filename, mimeType: a.mimeType, sizeBytes: a.sizeBytes, extractionStatus: a.extractionStatus });
    }
    const msg = { id: m.messageId, messageId: m.messageId, from: m.from.email, fromName: m.from.name, to: m.to.map((x) => x.email),
      date: m.date, subject: m.subject, inReplyTo: m.inReplyTo, attachments: refs };
    if (mime.encrypted) msg.encrypted = true;
    if (!o.strict) { msg.text = text.slice(0, o.maxTextChars); msg.snippet = snippet(text); }
    t.messages.push(msg);
  }
  const out = [...threads.values()].map((t) => Object.assign(t, { participants: [...t.participants.values()], labels: [...t.labels] }))
    .sort((a, b) => a.account.localeCompare(b.account) || (a.firstDate || '').localeCompare(b.firstDate || '') || a.key.localeCompare(b.key));
  for (const a of attachments) delete a.input;
  attachments.sort((a, b) => a.account.localeCompare(b.account) || a.id.localeCompare(b.id));
  return { threads: out, attachments, errors };
}

return { ingest, decodeWords, parseAddrs, splitMbox, DEFAULTS, MAIL_EXT, ATTACH_EXT, binary, bytes };
});

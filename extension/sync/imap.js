(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./contract'), require('../order/ingest'), require('../order/attachments'));
  } else {
    root.MMSyncImap = factory(root.MMSyncContract, root.MMOrderIngest, root.MMOrderAttachments);
  }
})(globalThis, function (C, Ingest, Attachments) {
'use strict';

function encodeXOAuth2(user, token) {
  const s = `user=${user}\x01auth=Bearer ${token}\x01\x01`;
  return typeof Buffer === 'function' ? Buffer.from(s, 'utf8').toString('base64') : btoa(s);
}

function imapQuote(s) {
  return `"${String(s || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function hasTaggedStatus(res, tag, kindRe) {
  const esc = String(tag || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${esc}\\s+${kindRe.source}\\b`, 'm').test(String(res || ''));
}

function scanImapResponse(buf, tag, opts = {}) {
  const tagPrefix = `${tag} `;
  const contPrefix = '+';
  let off = 0;
  while (off < buf.length) {
    const nl = buf.indexOf(0x0a, off);
    if (nl < 0) return null;
    const line = buf.subarray(off, nl).toString('latin1').replace(/\r$/, '');
    if (line.startsWith(tagPrefix)) {
      return { consume: nl + 1, raw: buf.subarray(0, nl + 1).toString('latin1') };
    }
    const lit = /\{(\d+)\}$/.exec(line);
    if (lit) {
      const nextOff = nl + 1 + parseInt(lit[1], 10);
      if (nextOff > buf.length) return null;
      off = nextOff;
      continue;
    }
    if (opts.onContinuation && (line === contPrefix || line.startsWith('+ '))) {
      opts.onContinuation(off, line);
    }
    off = nl + 1;
  }
  return null;
}

function createSocketTransport(opts) {
  if (typeof require !== 'function') {
    throw new C.SyncException('unsupported', 'Direct IMAP TLS transport requires Node.js runtime');
  }
  const tls = require('tls');
  const net = require('net');
  const useTls = opts.tls !== false;
  const port = opts.port || (useTls ? 993 : 143);
  const host = opts.host;
  const timeoutMs = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : 30000;
  if (!host) throw new C.SyncException('network', 'IMAP host is required');

  let sock = null;
  let buffer = Buffer.alloc(0);
  let waiting = null;
  let closed = false;

  function failWaiter(err) {
    if (!waiting) return;
    const w = waiting;
    waiting = null;
    if (w.timer) clearTimeout(w.timer);
    w.reject(err);
  }

  function flushWaiter() {
    if (!waiting) return;
    const w = waiting;
    let out;
    try {
      out = w.extract(buffer);
    } catch (err) {
      failWaiter(err);
      return;
    }
    if (out != null) {
      waiting = null;
      if (w.timer) clearTimeout(w.timer);
      w.resolve(out);
    }
  }

  function waitExtract(extract) {
    return new Promise((resolve, reject) => {
      if (closed) { reject(new C.SyncException('network', 'IMAP connection closed')); return; }
      let timer = null;
      const w = {
        extract,
        resolve,
        reject,
        timer: null,
      };
      try {
        const immediate = extract(buffer);
        if (immediate != null) { resolve(immediate); return; }
      } catch (err) {
        reject(err);
        return;
      }
      timer = setTimeout(() => {
        if (waiting === w) {
          waiting = null;
          if (sock) sock.destroy();
          reject(new C.SyncException('network', 'IMAP socket timeout'));
        }
      }, timeoutMs);
      w.timer = timer;
      waiting = w;
    });
  }

  async function waitLine() {
    return waitExtract((b) => {
      const nl = b.indexOf(0x0a);
      if (nl < 0) return null;
      const consume = nl + 1;
      const line = b.subarray(0, consume).toString('latin1');
      buffer = b.subarray(consume);
      return line;
    });
  }

  return {
    async connect() {
      await new Promise((resolve, reject) => {
        let settled = false;
        const connTimer = setTimeout(() => {
          if (settled) return;
          settled = true;
          if (sock) sock.destroy();
          reject(new C.SyncException('network', 'IMAP connect timeout'));
        }, timeoutMs);
        sock = (useTls ? tls : net).connect({ host, port }, () => {
          if (settled) return;
          settled = true;
          clearTimeout(connTimer);
          resolve();
        });
        sock.setTimeout(timeoutMs, () => {
          failWaiter(new C.SyncException('network', 'IMAP socket timeout'));
          if (sock) sock.destroy();
        });
        sock.on('data', (chunk) => { buffer = Buffer.concat([buffer, chunk]); flushWaiter(); });
        sock.on('error', (err) => {
          clearTimeout(connTimer);
          const syncErr = new C.SyncException('network', err.message);
          if (!settled) { settled = true; reject(syncErr); }
          failWaiter(syncErr);
        });
        const onGone = () => {
          closed = true;
          clearTimeout(connTimer);
          const syncErr = new C.SyncException('network', 'IMAP connection closed');
          if (!settled) { settled = true; reject(syncErr); }
          failWaiter(syncErr);
        };
        sock.on('end', onGone);
        sock.on('close', onGone);
      });
      await waitLine();
    },
    async command(tag, cmdLine, literalBody) {
      if (!sock || closed) throw new C.SyncException('auth_required', 'IMAP transport is not connected');
      if (literalBody != null) {
        const bodyBuf = Buffer.from(literalBody, 'latin1');
        sock.write(`${tag} ${cmdLine} {${bodyBuf.length}}\r\n`);
        for (;;) {
          const line = await waitLine();
          const trimmed = line.replace(/\r?\n$/, '');
          if (trimmed.startsWith(`${tag} `)) return line;
          if (trimmed.startsWith('+')) break;
        }
        sock.write(bodyBuf);
        sock.write('\r\n');
      } else {
        sock.write(`${tag} ${cmdLine}\r\n`);
      }
      const handledCont = new Set();
      const onCont = /^AUTHENTICATE\b/i.test(cmdLine)
        ? (off) => {
            if (!handledCont.has(off) && sock && !closed) {
              handledCont.add(off);
              sock.write('\r\n');
            }
          }
        : null;
      return waitExtract((b) => {
        const match = scanImapResponse(b, tag, { onContinuation: onCont });
        if (!match) return null;
        buffer = b.subarray(match.consume);
        return match.raw;
      });
    },
    async close() {
      closed = true;
      failWaiter(new C.SyncException('auth_required', 'IMAP transport closed'));
      if (sock) { sock.end(); sock.destroy(); sock = null; }
    },
  };
}

function parseFetchEntries(raw) {
  const items = [];
  const src = String(raw || '');
  let pos = 0;
  while (pos < src.length) {
    const start = src.indexOf('* ', pos);
    if (start < 0) break;
    const hdrEnd = src.indexOf('\n', start);
    if (hdrEnd < 0) break;
    const head = src.slice(start, hdrEnd);
    if (!/\bFETCH\b/.test(head)) { pos = hdrEnd + 1; continue; }
    let uid = Number((head.match(/\bUID\s+(\d+)/) || [])[1] || 0);
    let thrId = (head.match(/\bX-GM-THRID\s+(\d+)/) || [])[1] || null;
    const lit = /\{(\d+)\}\r?$/.exec(head.trimEnd());
    if (lit) {
      const len = parseInt(lit[1], 10);
      const bodyStart = hdrEnd + 1;
      const rawEml = src.slice(bodyStart, bodyStart + len);
      const trailEnd = src.indexOf('\n', bodyStart + len);
      const trail = src.slice(bodyStart + len, trailEnd >= 0 ? trailEnd : src.length);
      if (!uid) uid = Number((trail.match(/\bUID\s+(\d+)/) || [])[1] || 0);
      if (!thrId) thrId = (trail.match(/\bX-GM-THRID\s+(\d+)/) || [])[1] || null;
      items.push({ uid, thrId, rawEml });
      pos = trailEnd >= 0 ? trailEnd + 1 : bodyStart + len;
    } else {
      pos = hdrEnd + 1;
    }
  }
  return items;
}

function parseCursor(cursor) {
  if (!cursor) return null;
  const m = String(cursor).match(/^uidv:(\d+):last:(\d+)$/);
  return m ? { uidValidity: m[1], lastUid: Number(m[2]) } : null;
}

function formatCursor(uidValidity, lastUid) {
  return `uidv:${uidValidity}:last:${lastUid}`;
}

function createImapAdapter(config = {}) {
  let password = config.password || null;
  let xoauth2Token = config.xoauth2Token || config.token || null;
  let disconnected = false;
  let tagSeq = 0;
  let transport = null;
  let hasGmExt = false;
  const attachmentCache = new Map();
  const threadUids = new Map();
  const uidByMsgKey = new Map();

  function nextTag() { return `A${String(++tagSeq).padStart(4, '0')}`; }

  function checkCredentialAccount(account) {
    const target = C.normEmail(account || config.account);
    const loginUser = C.normEmail(config.user || config.account);
    const check = C.verifyAccount(target, loginUser);
    if (!check.ok) throw new C.SyncException(check.error.code, check.error.message);
    return { target, loginUser: config.user || target };
  }

  async function ensureSession(account) {
    if (disconnected) throw new C.SyncException('auth_required', 'IMAP adapter is disconnected');
    const { target, loginUser } = checkCredentialAccount(account);
    if (transport) return { target, loginUser };

    const credToken = typeof config.getToken === 'function' ? await config.getToken() : xoauth2Token;
    const credPass = typeof config.getPassword === 'function' ? await config.getPassword() : password;
    if (!credToken && !credPass) throw new C.SyncException('auth_required', 'IMAP credentials or XOAUTH2 token required');

    const t = typeof config.transportFactory === 'function'
      ? await config.transportFactory(config)
      : createSocketTransport(config);
    await t.connect();

    const authCmd = credToken
      ? `AUTHENTICATE XOAUTH2 ${encodeXOAuth2(loginUser, credToken)}`
      : `LOGIN ${imapQuote(loginUser)} ${imapQuote(credPass)}`;
    const authTag = nextTag();
    const authRes = await t.command(authTag, authCmd);
    if (!hasTaggedStatus(authRes, authTag, /OK/)) {
      await t.close();
      if (/AUTHENTICATIONFAILED|\bNO\b/i.test(authRes)) throw new C.SyncException('auth_revoked', 'IMAP authentication rejected');
      throw new C.SyncException('provider_error', 'IMAP login failed');
    }
    const capRes = await t.command(nextTag(), 'CAPABILITY');
    hasGmExt = /\bX-GM-EXT-1\b/i.test(authRes + '\n' + capRes);
    const selTag = nextTag();
    const selRes = await t.command(selTag, `SELECT ${imapQuote(config.mailbox || 'INBOX')}`);
    if (!hasTaggedStatus(selRes, selTag, /OK/)) {
      await t.close();
      throw new C.SyncException('not_found', 'Failed to select IMAP INBOX');
    }
    const uidv = (selRes.match(/\[UIDVALIDITY\s+(\d+)\]/) || [])[1] || '1';
    t._uidValidity = uidv;
    transport = t;
    return { target, loginUser };
  }

  async function fetchUids(uids) {
    const itemsSpec = hasGmExt ? '(UID X-GM-THRID BODY.PEEK[])' : '(UID BODY.PEEK[])';
    let tag = nextTag();
    let res = await transport.command(tag, `UID FETCH ${uids.join(',')} ${itemsSpec}`);
    if (hasGmExt && hasTaggedStatus(res, tag, /BAD/)) {
      hasGmExt = false;
      tag = nextTag();
      res = await transport.command(tag, `UID FETCH ${uids.join(',')} (UID BODY.PEEK[])`);
    }
    if (!hasTaggedStatus(res, tag, /OK/)) throw new C.SyncException('provider_error', 'IMAP UID FETCH failed');
    return parseFetchEntries(res);
  }

  async function ingestImapItems(items, account, opts = {}) {
    if (!Ingest || typeof Ingest.ingest !== 'function') {
      throw new C.SyncException('unsupported', 'MMOrderIngest is required for IMAP MIME parsing');
    }
    const files = items.map((item) => {
      let data = item.rawEml;
      if (item.thrId && !/^X-GM-THRID:/im.test(data)) {
        data = `X-GM-THRID: ${item.thrId}\r\n` + data;
      }
      const midMatch = /^Message-ID:\s*(<[^>]+>|\S+)/im.exec(data);
      if (midMatch) uidByMsgKey.set(midMatch[1].trim(), item.uid);
      return { name: `uid-${item.uid}.eml`, data, kind: 'eml' };
    });
    const r = await Ingest.ingest(files, {
      account,
      strict: !!opts.strict,
      attachmentExtractor: !opts.strict && Attachments ? Attachments.extract : undefined,
      ocrExtractor: opts.ocrExtractor,
      maxAttachmentBytes: opts.maxAttachmentBytes,
      maxTextChars: opts.maxTextChars,
    });
    for (const a of (r.attachments || [])) {
      attachmentCache.set(`${a.messageId}|${a.id}`, a);
      attachmentCache.set(`${a.messageId}|${a.filename}`, a);
    }
    const threads = (r.threads || []).map((t) => {
      const uids = new Set(threadUids.get(t.key) || []);
      for (const m of (t.messages || [])) {
        if (m.messageId && uidByMsgKey.has(m.messageId)) uids.add(uidByMsgKey.get(m.messageId));
      }
      if (uids.size) threadUids.set(t.key, [...uids]);
      return C.normalizeThread({
        key: t.key,
        account,
        source: 'imap',
        subject: t.subject,
        messages: t.messages,
      }, { strict: !!opts.strict });
    });
    return threads;
  }

  async function listThreads(account, opts = {}) {
    const { target } = await ensureSession(account);
    const searchTag = nextTag();
    const searchRes = await transport.command(searchTag, opts.query ? `UID SEARCH SUBJECT ${imapQuote(opts.query)}` : 'UID SEARCH ALL');
    if (!hasTaggedStatus(searchRes, searchTag, /OK/)) throw new C.SyncException('provider_error', 'IMAP UID SEARCH failed');
    const searchLine = (searchRes.match(/^\*\s+SEARCH\s*(.*)$/m) || [])[1] || '';
    const allUids = searchLine.trim().split(/\s+/).map(Number).filter((n) => Number.isFinite(n) && n > 0);
    const limit = opts.limit || 25;
    const uids = allUids.slice(-limit);
    if (!uids.length) {
      return { threads: [], nextCursor: formatCursor(transport._uidValidity, 0) };
    }
    const items = await fetchUids(uids);
    const threads = await ingestImapItems(items, target, opts);
    const maxUid = Math.max(...uids);
    return {
      threads,
      nextCursor: formatCursor(transport._uidValidity, maxUid),
    };
  }

  async function getThread(account, threadKey, opts = {}) {
    const list = await listThreads(account, Object.assign({}, opts, { limit: opts.limit || 100 }));
    const found = list.threads.find((t) => t.key === threadKey);
    if (!found) throw new C.SyncException('not_found', `IMAP thread ${threadKey} not found`);
    return found;
  }

  async function getAttachment(account, messageId, attachmentId, opts = {}) {
    await ensureSession(account);
    const cached = attachmentCache.get(`${messageId}|${attachmentId}`);
    if (!cached) throw new C.SyncException('not_found', `Attachment ${attachmentId} not found in IMAP cache`);
    if (opts.strict) return C.stripAttachmentForStrict(cached);
    return cached;
  }

  async function watchChanges(account, sinceCursor, opts = {}) {
    const { target } = await ensureSession(account);
    const parsed = parseCursor(sinceCursor);
    const uidv = transport._uidValidity;
    const startUid = parsed && parsed.uidValidity === uidv ? parsed.lastUid + 1 : 1;
    const searchTag = nextTag();
    const searchRes = await transport.command(searchTag, `UID SEARCH UID ${startUid}:*`);
    if (hasTaggedStatus(searchRes, searchTag, /(?:NO|BAD)/) && !hasTaggedStatus(searchRes, searchTag, /OK/)) {
      throw new C.SyncException('provider_error', 'IMAP UID SEARCH failed');
    }
    const line = (searchRes.match(/^\*\s+SEARCH\s*(.*)$/m) || [])[1] || '';
    const newUids = line.trim().split(/\s+/).map(Number).filter((n) => Number.isFinite(n) && n >= startUid);
    if (!newUids.length) {
      return { updatedThreadKeys: [], nextCursor: formatCursor(uidv, parsed ? parsed.lastUid : 0) };
    }
    const items = await fetchUids(newUids);
    const threads = await ingestImapItems(items, target, opts);
    return {
      updatedThreadKeys: threads.map((t) => t.key),
      nextCursor: formatCursor(uidv, Math.max(...newUids)),
    };
  }

  async function createDraft(account, followUpDraft) {
    try {
      const { target } = await ensureSession(account);
      const raw = C.buildRfc2822Draft(followUpDraft, target);
      const folder = config.draftsMailbox || 'Drafts';
      const appendTag = nextTag();
      const res = await transport.command(appendTag, `APPEND ${imapQuote(folder)} (\\Draft)`, raw);
      if (!hasTaggedStatus(res, appendTag, /OK/)) {
        return { ok: false, error: C.syncError('provider_error', 'IMAP APPEND draft failed') };
      }
      const appendUid = (res.match(/\[APPENDUID\s+\d+\s+(\d+)\]/) || [])[1] || `${Date.now()}`;
      return { ok: true, externalDraftId: `imap-draft:${appendUid}` };
    } catch (e) {
      return { ok: false, error: C.toSyncError(e) };
    }
  }

  async function applyLabel(account, threadKey, labelName) {
    try {
      await ensureSession(account);
      if (config.supportsKeywords === false) {
        return { ok: false, error: C.syncError('unsupported', 'IMAP server does not support custom keyword flags') };
      }
      const uids = threadUids.get(threadKey);
      if (!uids || !uids.length) {
        return { ok: false, error: C.syncError('not_found', `No UIDs cached for IMAP thread ${threadKey}`) };
      }
      const safeKeyword = String(labelName || '').replace(/[^A-Za-z0-9._-]/g, '_');
      if (!safeKeyword) return { ok: false, error: C.syncError('unsupported', 'Valid IMAP keyword is required') };
      const storeTag = nextTag();
      const res = await transport.command(storeTag, `UID STORE ${uids.join(',')} +FLAGS.SILENT (${safeKeyword})`);
      if (!hasTaggedStatus(res, storeTag, /OK/)) {
        return { ok: false, error: C.syncError('unsupported', 'IMAP server rejected keyword flag update') };
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: C.toSyncError(e) };
    }
  }

  async function disconnect() {
    password = null;
    xoauth2Token = null;
    disconnected = true;
    attachmentCache.clear();
    threadUids.clear();
    uidByMsgKey.clear();
    if (transport) {
      try { await transport.command(nextTag(), 'LOGOUT'); } catch (e) { /* best effort */ }
      try { await transport.close(); } catch (e) { /* best effort */ }
      transport = null;
    }
    return { ok: true };
  }

  const adapter = {
    provider: 'imap',
    capabilities: Object.freeze({ createDraft: true, applyLabel: config.supportsKeywords !== false, watchChanges: true, attachments: true, supportsSend: false }),
    listThreads,
    getThread,
    getAttachment,
    createDraft,
    applyLabel,
    watchChanges,
    disconnect,
  };
  C.assertNoSendMethod(adapter);
  return adapter;
}

return { createImapAdapter, parseFetchEntries };
});

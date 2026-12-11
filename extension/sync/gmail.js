(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./contract'));
  } else {
    root.MMSyncGmail = factory(root.MMSyncContract);
  }
})(globalThis, function (C) {
'use strict';

function extractBodyAndAttachments(payload, acc = { text: '', html: '', attachments: [] }, context = {}) {
  if (!payload) return acc;
  const mime = String(payload.mimeType || '').toLowerCase();
  const body = payload.body || {};
  const filename = payload.filename || '';

  if (body.attachmentId || filename) {
    acc.attachments.push({
      id: `${context.account}|${context.messageId}|${body.attachmentId || filename}`,
      account: context.account,
      threadKey: context.threadKey,
      messageId: context.messageId,
      attachmentId: body.attachmentId || null,
      inlineData: body.data || null,
      filename: filename || 'attachment',
      mimeType: mime || 'application/octet-stream',
      sizeBytes: body.size || 0,
    });
    return acc;
  }

  if (mime === 'text/plain' && body.data) {
    acc.text += (acc.text ? '\n' : '') + C.u8ToUtf8(C.base64ToU8(body.data));
  } else if (mime === 'text/html' && body.data) {
    acc.html += (acc.html ? '\n' : '') + C.u8ToUtf8(C.base64ToU8(body.data));
  }

  for (const part of (payload.parts || [])) {
    extractBodyAndAttachments(part, acc, context);
  }
  return acc;
}

function normalizeGmailThread(raw, account, opts = {}) {
  const acct = C.normEmail(account);
  const rawMsgs = Array.isArray(raw && raw.messages) ? raw.messages : [];
  let subject = '';
  const messages = rawMsgs.map((m) => {
    const hdr = Object.fromEntries(((m.payload && m.payload.headers) || []).map((h) => [String(h.name || '').toLowerCase(), h.value || '']));
    if (!subject && hdr.subject) subject = hdr.subject;
    const fromParsed = C.parseAddressList(hdr.from || '')[0] || { email: '', name: '' };
    const toParsed = C.parseAddressList(hdr.to || '');
    const msgId = hdr['message-id'] || m.id;
    const extracted = extractBodyAndAttachments(m.payload, { text: '', html: '', attachments: [] }, {
      account: acct,
      threadKey: raw.id,
      messageId: m.id,
    });
    const text = (extracted.text || C.htmlToPlainText(extracted.html) || m.snippet || '').trim();
    const parsedDate = hdr.date ? Date.parse(hdr.date) : NaN;
    const internalMs = m.internalDate != null && m.internalDate !== '' ? Number(m.internalDate) : NaN;
    const dateMs = Number.isFinite(parsedDate) ? parsedDate : (Number.isFinite(internalMs) ? internalMs : 0);
    const msg = {
      id: m.id,
      messageId: msgId,
      from: fromParsed.email,
      fromName: fromParsed.name,
      to: toParsed,
      date: new Date(dateMs).toISOString(),
      snippet: C.snippetFromText(m.snippet || text),
      text,
      attachments: extracted.attachments.map((a) => ({
        id: a.id,
        attachmentId: a.attachmentId,
        filename: a.filename,
        mimeType: a.mimeType,
        sizeBytes: a.sizeBytes,
        extractionStatus: opts.strict ? 'stripped' : 'pending',
      })),
    };
    return msg;
  });

  const rawId = raw && raw.historyId && /^\d+$/.test(String(raw.historyId)) ? BigInt(raw.historyId) : 0n;
  const maxHist = rawMsgs.reduce((best, m) => {
    const hs = m && m.historyId != null ? String(m.historyId) : '';
    const h = /^\d+$/.test(hs) ? BigInt(hs) : 0n;
    return h > best ? h : best;
  }, rawId);

  const thread = C.normalizeThread({
    key: raw.id,
    account: acct,
    source: 'gmail',
    subject: subject || '(no subject)',
    messages,
  }, { strict: !!opts.strict });

  return { thread, historyId: maxHist > 0n ? maxHist.toString() : null };
}

function createGmailAdapter(config = {}) {
  let token = config.token || null;
  let disconnected = false;
  let verifiedAccount = null;
  const fetchImpl = config.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  const baseUrl = String(config.baseUrl || 'https://gmail.googleapis.com/gmail/v1').replace(/\/+$/, '');

  async function requireToken() {
    if (disconnected) throw new C.SyncException('auth_required', 'Gmail adapter is disconnected');
    const tok = typeof config.getToken === 'function' ? await config.getToken() : token;
    if (!tok) throw new C.SyncException('auth_required', 'Gmail OAuth token is required');
    return tok;
  }

  async function api(path, opts = {}) {
    const tok = await requireToken();
    const headers = Object.assign({ Authorization: `Bearer ${tok}` }, opts.headers || {});
    if (opts.body != null && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    const res = await C.fetchJsonOrThrow(fetchImpl, `${baseUrl}${path}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body != null ? JSON.stringify(opts.body) : undefined,
    });
    return res.data;
  }

  async function ensureAccount(account) {
    const target = C.normEmail(account || config.account);
    if (!target) throw new C.SyncException('auth_required', 'Target account is required');
    if (verifiedAccount === target) return target;
    const profile = await api('/users/me/profile');
    const check = C.verifyAccount(target, profile && profile.emailAddress);
    if (!check.ok) throw new C.SyncException(check.error.code, check.error.message);
    verifiedAccount = target;
    return target;
  }

  async function listThreads(account, opts = {}) {
    const acct = await ensureAccount(account);
    const params = new URLSearchParams();
    params.set('maxResults', String(opts.limit || 25));
    if (opts.query) params.set('q', String(opts.query));
    if (opts.cursor && !/^\d+$/.test(String(opts.cursor))) params.set('pageToken', String(opts.cursor));
    const list = await api(`/users/me/threads?${params.toString()}`);
    const threads = [];
    let bestHist = null;
    const format = opts.strict ? 'metadata' : 'full';
    for (const item of (list.threads || [])) {
      const full = await api(`/users/me/threads/${encodeURIComponent(item.id)}?format=${format}`);
      const norm = normalizeGmailThread(full, acct, { strict: !!opts.strict });
      threads.push(norm.thread);
      if (norm.historyId && /^\d+$/.test(norm.historyId) && (!bestHist || BigInt(norm.historyId) > BigInt(bestHist))) bestHist = norm.historyId;
    }
    return {
      threads,
      nextCursor: bestHist || (list.nextPageToken ? String(list.nextPageToken) : undefined),
    };
  }

  async function getThread(account, threadKey, opts = {}) {
    const acct = await ensureAccount(account);
    const format = opts.strict ? 'metadata' : 'full';
    const raw = await api(`/users/me/threads/${encodeURIComponent(threadKey)}?format=${format}`);
    return normalizeGmailThread(raw, acct, { strict: !!opts.strict }).thread;
  }

  async function getAttachment(account, messageId, attachmentId, opts = {}) {
    const acct = await ensureAccount(account);
    let filename = opts.filename || 'attachment';
    let mimeType = opts.mimeType || 'application/octet-stream';
    let inlineData = opts.inlineData || null;
    let resolvedAttId = attachmentId && attachmentId !== 'null' ? attachmentId : null;
    if (!opts.filename || !opts.mimeType || !resolvedAttId || String(resolvedAttId).includes('|')) {
      const msg = await api(`/users/me/messages/${encodeURIComponent(messageId)}?format=full`);
      const found = extractBodyAndAttachments(msg.payload, { text: '', html: '', attachments: [] }, { account: acct, messageId });
      const match = found.attachments.find((a) => a.attachmentId === attachmentId || a.id === attachmentId || a.filename === attachmentId);
      if (match) {
        if (!opts.filename) filename = match.filename;
        if (!opts.mimeType) mimeType = match.mimeType;
        if (!inlineData && match.inlineData) inlineData = match.inlineData;
        if (match.attachmentId) resolvedAttId = match.attachmentId;
        else if (!match.inlineData && String(resolvedAttId).includes('|')) resolvedAttId = null;
      }
    }
    const meta = { id: `${acct}|${messageId}|${attachmentId}`, account: acct, threadKey: opts.threadKey || null, messageId, filename, mimeType, sizeBytes: opts.sizeBytes || 0 };
    if (opts.strict) return C.stripAttachmentForStrict(meta);
    let bytes;
    if (inlineData) {
      bytes = C.base64ToU8(inlineData);
    } else if (resolvedAttId && !String(resolvedAttId).includes('|')) {
      const raw = await api(`/users/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(resolvedAttId)}`);
      bytes = C.base64ToU8(raw && raw.data);
    } else {
      throw new C.SyncException('not_found', `Attachment ${attachmentId} has no payload or attachmentId`);
    }
    return C.extractAttachmentBytes(bytes, meta, opts);
  }

  async function watchChanges(account, sinceCursor, opts = {}) {
    await ensureAccount(account);
    if (!sinceCursor) throw new C.SyncException('not_found', 'startHistoryId cursor is required');
    const params = new URLSearchParams();
    params.set('startHistoryId', String(sinceCursor));
    params.append('historyTypes', 'messageAdded');
    params.append('historyTypes', 'labelAdded');
    const res = await api(`/users/me/history?${params.toString()}`);
    const threadKeys = new Set();
    for (const h of (res.history || [])) {
      for (const ma of (h.messagesAdded || [])) if (ma.message && ma.message.threadId) threadKeys.add(ma.message.threadId);
      for (const la of (h.labelsAdded || [])) if (la.message && la.message.threadId) threadKeys.add(la.message.threadId);
      for (const m of (h.messages || [])) if (m.threadId) threadKeys.add(m.threadId);
    }
    const nextCursor = String((res && res.historyId) || sinceCursor);
    return { updatedThreadKeys: [...threadKeys], nextCursor };
  }

  async function createDraft(account, followUpDraft) {
    try {
      const acct = await ensureAccount(account);
      const raw = C.base64UrlEncodeUtf8(C.buildRfc2822Draft(followUpDraft, acct));
      const payload = { message: { raw } };
      if (followUpDraft.threadKey) payload.message.threadId = String(followUpDraft.threadKey);
      const created = await api('/users/me/drafts', { method: 'POST', body: payload });
      return { ok: true, externalDraftId: String(created && created.id || '') };
    } catch (e) {
      return { ok: false, error: C.toSyncError(e) };
    }
  }

  async function applyLabel(account, threadKey, labelName) {
    try {
      await ensureAccount(account);
      const labelsRes = await api('/users/me/labels');
      const existing = ((labelsRes && labelsRes.labels) || []).find((l) => String(l.name || '').toLowerCase() === String(labelName || '').toLowerCase());
      let labelId = existing && existing.id;
      if (!labelId) {
        const created = await api('/users/me/labels', {
          method: 'POST',
          body: { name: labelName, labelListVisibility: 'labelShow', messageListVisibility: 'show' },
        });
        labelId = created && created.id;
      }
      await api(`/users/me/threads/${encodeURIComponent(threadKey)}/modify`, {
        method: 'POST',
        body: { addLabelIds: [labelId] },
      });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: C.toSyncError(e) };
    }
  }

  async function disconnect() {
    token = null;
    verifiedAccount = null;
    disconnected = true;
    return { ok: true };
  }

  const adapter = {
    provider: 'gmail',
    capabilities: Object.freeze({ createDraft: true, applyLabel: true, watchChanges: true, attachments: true, supportsSend: false }),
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

return { createGmailAdapter, normalizeGmailThread };
});

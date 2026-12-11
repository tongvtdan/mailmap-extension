(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./contract'));
  } else {
    root.MMSyncUnified = factory(root.MMSyncContract);
  }
})(globalThis, function (C) {
'use strict';

function normalizeUnifiedMessage(m, account, threadKey, opts = {}) {
  const fromAddr = m.from || {};
  const toList = (m.to || []).map((r) => ({ email: C.normEmail(r.address || r.email), name: r.name || '' })).filter((x) => x.email);
  const rawBody = m.body || C.htmlToPlainText(m.htmlBody || '');
  const text = String(rawBody || m.bodySnippet || '').trim();
  return {
    id: m.id,
    messageId: m.internetMessageId || m.id,
    from: C.normEmail(fromAddr.address || fromAddr.email),
    fromName: fromAddr.name || '',
    to: toList,
    date: m.sentAt || m.receivedAt || m.createdAt || new Date(0).toISOString(),
    snippet: C.snippetFromText(m.bodySnippet || text),
    text,
    attachments: (m.attachments || []).map((a) => ({
      id: `${account}|${m.id}|${a.id}`,
      attachmentId: a.id,
      filename: a.name || a.filename || 'attachment',
      mimeType: a.mimeType || 'application/octet-stream',
      sizeBytes: a.size || 0,
      extractionStatus: opts.strict ? 'stripped' : 'pending',
    })),
  };
}

function createUnifiedApiAdapter(config = {}) {
  let token = config.token || null;
  let disconnected = false;
  let verifiedAccount = null;
  const fetchImpl = config.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  const baseUrl = String(config.baseUrl || 'https://api.aurinko.io/v1').replace(/\/+$/, '');

  async function requireToken() {
    if (disconnected) throw new C.SyncException('auth_required', 'Unified API adapter is disconnected');
    const tok = typeof config.getToken === 'function' ? await config.getToken() : token;
    if (!tok) throw new C.SyncException('auth_required', 'Unified Mail API token is required');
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
    const acctInfo = await api('/account');
    const check = C.verifyAccount(target, acctInfo && (acctInfo.email || acctInfo.emailAddress));
    if (!check.ok) throw new C.SyncException(check.error.code, check.error.message);
    verifiedAccount = target;
    return target;
  }

  async function listThreads(account, opts = {}) {
    const acct = await ensureAccount(account);
    const params = new URLSearchParams();
    params.set('limit', String(opts.limit || 25));
    if (opts.query) params.set('q', String(opts.query));
    if (opts.cursor) params.set('pageToken', String(opts.cursor));
    const res = await api(`/email/threads?${params.toString()}`);
    const threads = ((res && res.records) || []).map((t) => C.normalizeThread({
      key: t.id,
      account: acct,
      source: 'unified-api',
      subject: t.subject || '(no subject)',
      messages: (t.messages || []).map((m) => normalizeUnifiedMessage(m, acct, t.id, opts)),
    }, { strict: !!opts.strict }));
    return {
      threads,
      nextCursor: (res && (res.nextDeltaToken || res.nextPageToken)) || undefined,
    };
  }

  async function getThread(account, threadKey, opts = {}) {
    const acct = await ensureAccount(account);
    const t = await api(`/email/threads/${encodeURIComponent(threadKey)}`);
    return C.normalizeThread({
      key: t.id || threadKey,
      account: acct,
      source: 'unified-api',
      subject: t.subject || '(no subject)',
      messages: (t.messages || []).map((m) => normalizeUnifiedMessage(m, acct, t.id || threadKey, opts)),
    }, { strict: !!opts.strict });
  }

  async function getAttachment(account, messageId, attachmentId, opts = {}) {
    const acct = await ensureAccount(account);
    const att = await api(`/email/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`);
    const meta = {
      id: `${acct}|${messageId}|${attachmentId}`,
      account: acct,
      threadKey: opts.threadKey || null,
      messageId,
      filename: (att && (att.name || att.filename)) || opts.filename || 'attachment',
      mimeType: (att && att.mimeType) || opts.mimeType || 'application/octet-stream',
      sizeBytes: (att && att.size) || opts.sizeBytes || 0,
    };
    if (opts.strict) return C.stripAttachmentForStrict(meta);
    const bytes = C.base64ToU8(att && (att.content || att.data));
    return C.extractAttachmentBytes(bytes, meta, opts);
  }

  async function watchChanges(account, sinceCursor) {
    await ensureAccount(account);
    const params = new URLSearchParams();
    if (sinceCursor) params.set('deltaToken', String(sinceCursor));
    const res = await api(`/email/sync/updated?${params.toString()}`);
    const threadKeys = new Set();
    for (const r of (res && res.records) || []) {
      if (r.threadId) threadKeys.add(r.threadId);
      else if (r.id) threadKeys.add(r.id);
    }
    return {
      updatedThreadKeys: [...threadKeys],
      nextCursor: String((res && (res.nextDeltaToken || res.nextPageToken)) || sinceCursor || ''),
    };
  }

  async function createDraft(account, followUpDraft) {
    try {
      const acct = await ensureAccount(account);
      const toList = (Array.isArray(followUpDraft.to) ? followUpDraft.to : [followUpDraft.to]).filter(Boolean);
      if (!toList.length) throw new C.SyncException('unsupported', 'Draft recipient (to) is required');
      const created = await api('/email/drafts', {
        method: 'POST',
        body: {
          subject: followUpDraft.subject || 'Follow-up',
          body: followUpDraft.body || followUpDraft.text || '',
          from: { address: acct },
          to: toList.map((e) => ({ address: String(e).trim() })),
          threadId: followUpDraft.threadKey || undefined,
        },
      });
      return { ok: true, externalDraftId: String(created && created.id || '') };
    } catch (e) {
      return { ok: false, error: C.toSyncError(e) };
    }
  }

  async function applyLabel(account, threadKey, labelName) {
    try {
      await ensureAccount(account);
      await api(`/email/threads/${encodeURIComponent(threadKey)}/labels`, {
        method: 'POST',
        body: { add: [labelName] },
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
    provider: 'unified-api',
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

return { createUnifiedApiAdapter };
});

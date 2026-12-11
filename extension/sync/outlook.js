(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./contract'));
  } else {
    root.MMSyncOutlook = factory(root.MMSyncContract);
  }
})(globalThis, function (C) {
'use strict';

function normalizeGraphMessage(m, account, threadKey, opts = {}) {
  const fromAddr = (m.from && m.from.emailAddress) || {};
  const toList = ((m.toRecipients || [])).map((r) => ({
    email: C.normEmail(r.emailAddress && r.emailAddress.address),
    name: (r.emailAddress && r.emailAddress.name) || '',
  })).filter((x) => x.email);
  const bodyObj = m.body || {};
  const rawBody = String(bodyObj.contentType || '').toLowerCase() === 'html' ? C.htmlToPlainText(bodyObj.content || '') : String(bodyObj.content || '');
  const text = (rawBody || m.bodyPreview || '').trim();
  const atts = (m.attachments || []).filter((a) => !a.isInline).map((a) => ({
    id: `${account}|${m.id}|${a.id}`,
    attachmentId: a.id,
    filename: a.name || 'attachment',
    mimeType: a.contentType || 'application/octet-stream',
    sizeBytes: a.size || 0,
    extractionStatus: opts.strict ? 'stripped' : 'pending',
  }));
  return {
    id: m.id,
    messageId: m.internetMessageId || m.id,
    from: C.normEmail(fromAddr.address),
    fromName: fromAddr.name || '',
    to: toList,
    date: m.receivedDateTime || m.sentDateTime || m.createdDateTime || new Date(0).toISOString(),
    snippet: C.snippetFromText(m.bodyPreview || text),
    text,
    attachments: atts,
  };
}

function groupMessagesToThreads(messages, account, opts = {}) {
  const byConv = new Map();
  for (const m of messages || []) {
    const conv = m.conversationId || m.id;
    if (!byConv.has(conv)) byConv.set(conv, { subject: m.subject || '', raw: [] });
    const g = byConv.get(conv);
    if (!g.subject && m.subject) g.subject = m.subject;
    g.raw.push(m);
  }
  const out = [];
  for (const [conv, g] of byConv.entries()) {
    out.push(C.normalizeThread({
      key: conv,
      account,
      source: 'outlook',
      subject: g.subject || '(no subject)',
      messages: g.raw.map((m) => normalizeGraphMessage(m, account, conv, opts)),
    }, { strict: !!opts.strict }));
  }
  return out;
}

function createOutlookGraphAdapter(config = {}) {
  let token = config.token || null;
  let disconnected = false;
  let verifiedAccount = null;
  const fetchImpl = config.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  const baseUrl = String(config.baseUrl || 'https://graph.microsoft.com/v1.0').replace(/\/+$/, '');

  async function requireToken() {
    if (disconnected) throw new C.SyncException('auth_required', 'Outlook Graph adapter is disconnected');
    const tok = typeof config.getToken === 'function' ? await config.getToken() : token;
    if (!tok) throw new C.SyncException('auth_required', 'Microsoft Graph token is required');
    return tok;
  }

  async function api(pathOrUrl, opts = {}) {
    const tok = await requireToken();
    const url = /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : `${baseUrl}${pathOrUrl}`;
    const headers = Object.assign({ Authorization: `Bearer ${tok}` }, opts.headers || {});
    if (opts.body != null && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    const res = await C.fetchJsonOrThrow(fetchImpl, url, {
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
    const me = await api('/me?$select=mail,userPrincipalName');
    const check = C.verifyAccount(target, (me && (me.mail || me.userPrincipalName)));
    if (!check.ok) throw new C.SyncException(check.error.code, check.error.message);
    verifiedAccount = target;
    return target;
  }

  async function listThreads(account, opts = {}) {
    const acct = await ensureAccount(account);
    const select = opts.strict
      ? 'id,conversationId,internetMessageId,from,toRecipients,receivedDateTime'
      : 'id,conversationId,internetMessageId,subject,from,toRecipients,receivedDateTime,bodyPreview,body';
    const url = opts.cursor && /^https?:\/\//i.test(opts.cursor)
      ? opts.cursor
      : `/me/messages?$top=${opts.limit || 25}&$select=${select}&$expand=attachments($select=id,name,contentType,size,isInline)`
        + (opts.query ? `&$search="${encodeURIComponent(String(opts.query))}"` : '');
    const data = await api(url);
    const threads = groupMessagesToThreads(data && data.value, acct, opts);
    return {
      threads,
      nextCursor: (data && (data['@odata.deltaLink'] || data['@odata.nextLink'])) || undefined,
    };
  }

  async function getThread(account, threadKey, opts = {}) {
    const acct = await ensureAccount(account);
    const escaped = String(threadKey).replace(/'/g, "''");
    const url = `/me/messages?$filter=${encodeURIComponent(`conversationId eq '${escaped}'`)}&$expand=attachments($select=id,name,contentType,size,isInline)`;
    const data = await api(url);
    const threads = groupMessagesToThreads(data && data.value, acct, opts);
    if (!threads.length) throw new C.SyncException('not_found', `Outlook conversation ${threadKey} not found`);
    return threads[0];
  }

  async function getAttachment(account, messageId, attachmentId, opts = {}) {
    const acct = await ensureAccount(account);
    const att = await api(`/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`);
    const meta = {
      id: `${acct}|${messageId}|${attachmentId}`,
      account: acct,
      threadKey: opts.threadKey || null,
      messageId,
      filename: (att && att.name) || opts.filename || 'attachment',
      mimeType: (att && att.contentType) || opts.mimeType || 'application/octet-stream',
      sizeBytes: (att && att.size) || opts.sizeBytes || 0,
    };
    if (opts.strict) return C.stripAttachmentForStrict(meta);
    const bytes = C.base64ToU8(att && att.contentBytes);
    return C.extractAttachmentBytes(bytes, meta, opts);
  }

  async function watchChanges(account, sinceCursor) {
    await ensureAccount(account);
    const path = sinceCursor && /^https?:\/\//i.test(sinceCursor)
      ? sinceCursor
      : sinceCursor
        ? `/me/mailFolders/Inbox/messages/delta?$deltatoken=${encodeURIComponent(sinceCursor)}`
        : '/me/mailFolders/Inbox/messages/delta?$select=id,conversationId';
    const res = await api(path);
    const convs = new Set();
    for (const m of (res && res.value) || []) {
      if (m.conversationId) convs.add(m.conversationId);
    }
    const nextCursor = String((res && (res['@odata.deltaLink'] || res['@odata.nextLink'])) || sinceCursor || '');
    return { updatedThreadKeys: [...convs], nextCursor };
  }

  async function createDraft(account, followUpDraft) {
    try {
      await ensureAccount(account);
      const toList = (Array.isArray(followUpDraft.to) ? followUpDraft.to : [followUpDraft.to]).filter(Boolean);
      if (!toList.length) throw new C.SyncException('unsupported', 'Draft recipient (to) is required');
      const payload = {
        subject: followUpDraft.subject || 'Follow-up',
        body: { contentType: 'Text', content: followUpDraft.body || followUpDraft.text || '' },
        toRecipients: toList.map((e) => ({ emailAddress: { address: String(e).trim() } })),
      };
      if (followUpDraft.threadKey) payload.conversationId = String(followUpDraft.threadKey);
      const created = await api('/me/messages', { method: 'POST', body: payload });
      return { ok: true, externalDraftId: String(created && created.id || '') };
    } catch (e) {
      return { ok: false, error: C.toSyncError(e) };
    }
  }

  async function applyLabel(account, threadKey, labelName) {
    try {
      await ensureAccount(account);
      const escaped = String(threadKey).replace(/'/g, "''");
      const list = await api(`/me/messages?$filter=${encodeURIComponent(`conversationId eq '${escaped}'`)}&$select=id,categories`);
      const msgs = (list && list.value) || [];
      if (!msgs.length) return { ok: false, error: C.syncError('not_found', `Outlook conversation ${threadKey} not found`) };
      for (const m of msgs) {
        const cats = new Set(Array.isArray(m.categories) ? m.categories : []);
        cats.add(labelName);
        await api(`/me/messages/${encodeURIComponent(m.id)}`, { method: 'PATCH', body: { categories: [...cats] } });
      }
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
    provider: 'outlook',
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

return { createOutlookGraphAdapter, groupMessagesToThreads };
});

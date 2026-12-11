(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMCompanion = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VALID_VIEWS = ['brief', 'timeline', 'mindmap', 'flow', 'connections', 'kanban'];
  const normEmail = (v) => String(v || '').trim().toLowerCase();
  const normMsgId = (v) => String(v || '').trim().toLowerCase().replace(/^<|>$/g, '');

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
      c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'
    ));
  }

  function sanitizeErrorMessage(msg) {
    return String(msg == null ? '' : msg)
      .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[redacted]')
      .replace(/((?:token|secret|password|authorization|xoauth2)[=:\s]+)[^\s,;]+/gi, '$1[redacted]')
      .slice(0, 240);
  }

  function isSafeHubUrl(url) {
    if (typeof url !== 'string' || !url.trim()) return false;
    try {
      const u = new URL(url.trim());
      if (u.protocol === 'https:' || u.protocol === 'chrome-extension:') return true;
      if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]')) return true;
      return false;
    } catch {
      return false;
    }
  }

  function buildHubDeepLink(baseUrl, opts = {}) {
    if (!isSafeHubUrl(baseUrl)) return null;
    try {
      const u = new URL(String(baseUrl).trim());
      const view = VALID_VIEWS.includes(opts.view) ? opts.view : 'brief';
      u.searchParams.set('view', view);
      if (opts.threadKey) u.searchParams.set('thread', String(opts.threadKey).slice(0, 200));
      else u.searchParams.delete('thread');
      if (opts.messageId) u.searchParams.set('msg', String(opts.messageId).slice(0, 300));
      else u.searchParams.delete('msg');
      u.hash = opts.mapId ? '#' + encodeURIComponent(String(opts.mapId).slice(0, 200)) : '';
      return u.toString();
    } catch {
      return null;
    }
  }

  function hasCoverageGap(coverage) {
    const cov = String(coverage || '');
    if (!cov) return false;
    const cm = cov.match(/Readable attachments:\s*(\d+)\s+of\s+(\d+)/i);
    return /\b(?:ocr_needed|encrypted|oversized|unsupported|excluded from risk|0 of)\b/i.test(cov) || !!(cm && Number(cm[1]) < Number(cm[2]));
  }

  /**
   * Resolves order-cluster context by verified threadKey, conversationId, or internetMessageId.
   * Never matches by subject text alone and enforces strict per-account isolation (S01/R7).
   */
  function resolveOrderContext(db, query, opts) {
    const strict = !!(opts && opts.strict);
    if (!db || typeof db !== 'object' || !query || typeof query !== 'object') {
      return { matched: false, reason: 'invalid_input', strict };
    }
    const acct = normEmail(query.account);
    const tKey = String(query.threadKey || '').trim();
    const convId = String(query.conversationId || '').trim();
    const imId = normMsgId(query.internetMessageId);
    if (!tKey && !convId && !imId) return { matched: false, reason: 'unmapped', strict };

    const threadsObj = db.threads && typeof db.threads === 'object' ? db.threads : {};
    const allThreads = Object.keys(threadsObj).map((k) => threadsObj[k]).filter((t) => t && typeof t === 'object');
    const matchesId = (t) => {
      if (tKey && t.key === tKey) return true;
      if (convId && (t.conversationId === convId || t.key === convId || t.key === 'outlook:' + convId)) return true;
      if (imId && Array.isArray(t.messages) && t.messages.some((m) => m && normMsgId(m.messageId) === imId)) return true;
      return false;
    };
    const matches = allThreads.filter(matchesId);
    if (!matches.length) return { matched: false, reason: 'unmapped', strict };

    const maps = Array.isArray(db.maps) ? db.maps : [];
    const mapById = new Map(maps.filter((m) => m && m.id).map((m) => [m.id, m]));
    const ownerOk = (objAcct) => {
      const oa = normEmail(objAcct);
      if (oa && acct) return oa === acct;
      if (oa && !acct) return false;
      return true;
    };
    const sameAcctMatches = matches.filter((t) => ownerOk(t.account));
    if (!sameAcctMatches.length) return { matched: false, reason: 'account_mismatch', strict };

    let chosenThread = null;
    let chosenMap = null;
    let sawForeignMap = false;
    const preferredId = db.settings && db.settings.lastMapId;

    for (const t of sameAcctMatches) {
      const mIds = Array.isArray(t.mapIds) ? t.mapIds : [];
      const linkedMaps = mIds.map((id) => mapById.get(id)).filter(Boolean);
      const validMaps = linkedMaps.filter((m) => ownerOk(m.account));
      if (!validMaps.length && linkedMaps.length) sawForeignMap = true;
      if (validMaps.length) {
        chosenThread = t;
        chosenMap = validMaps.find((m) => m.id === preferredId) || validMaps[0];
        break;
      }
    }

    if (!chosenMap || !chosenThread) {
      return { matched: false, reason: sawForeignMap ? 'account_mismatch' : 'unmapped', strict };
    }

    const threadCount = allThreads.filter((t) => Array.isArray(t.mapIds) && t.mapIds.includes(chosenMap.id)).length;
    const auditMap = db.orderAudit && typeof db.orderAudit === 'object' ? db.orderAudit : {};
    const audit = Object.prototype.hasOwnProperty.call(auditMap, chosenMap.id) ? auditMap[chosenMap.id] : null;
    const allAlerts = audit && Array.isArray(audit.alerts) ? audit.alerts : [];
    const openAlerts = allAlerts.filter((a) => a && a.status !== 'dismissed' && a.status !== 'acknowledged');
    const highRiskCount = openAlerts.filter((a) => a.severity === 'high').length;
    const allDrafts = audit && Array.isArray(audit.drafts) ? audit.drafts : [];
    const activeDrafts = allDrafts.filter((d) => d && d.status !== 'dismissed');
    const resolvedAcct = normEmail(chosenMap.account) || normEmail(chosenThread.account) || acct;

    if (strict) {
      return {
        matched: true,
        reason: 'ok',
        strict: true,
        mapId: chosenMap.id,
        mapName: String(chosenMap.name || ''),
        account: resolvedAcct,
        threadKey: chosenThread.key,
        threadCount,
        hasAudit: !!audit,
        openRiskCount: openAlerts.length,
        highRiskCount,
        draftCount: activeDrafts.length,
        coverage: '',
        hasCoverageGap: false,
        openRisks: [],
        drafts: [],
      };
    }

    const coverage = audit && typeof audit.coverage === 'string' ? audit.coverage : '';
    return {
      matched: true,
      reason: 'ok',
      strict: false,
      mapId: chosenMap.id,
      mapName: String(chosenMap.name || ''),
      account: resolvedAcct,
      threadKey: chosenThread.key,
      threadCount,
      hasAudit: !!audit,
      openRiskCount: openAlerts.length,
      highRiskCount,
      draftCount: activeDrafts.length,
      coverage,
      hasCoverageGap: hasCoverageGap(coverage),
      openRisks: openAlerts.slice(0, 5).map((a) => ({
        id: String(a.id || ''),
        type: String(a.type || 'conflict'),
        severity: String(a.severity || 'medium'),
        values: Array.isArray(a.values) ? a.values.slice(0, 2).map((v) => String(v == null ? '' : v)) : [],
        summary: String(a.summary || ''),
      })),
      drafts: activeDrafts.slice(0, 5).map((d) => ({
        id: String(d.id || ''),
        kind: String(d.kind || 'drift'),
        subject: String(d.subject || ''),
      })),
    };
  }

  return {
    escapeHtml,
    sanitizeErrorMessage,
    isSafeHubUrl,
    buildHubDeepLink,
    hasCoverageGap,
    resolveOrderContext,
  };
});

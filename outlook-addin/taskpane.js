/* MailMap Office.js Outlook Add-in taskpane controller (NAA + Graph, Drafts-only, supportsSend: false). */
(function (root) {
  'use strict';

  const supportsSend = false;
  const BRIDGE = root.MMCompanion;
  const esc = (s) => (BRIDGE ? BRIDGE.escapeHtml(s) : String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'
  )));
  const sanitizeErr = (m) => (BRIDGE && typeof BRIDGE.sanitizeErrorMessage === 'function'
    ? BRIDGE.sanitizeErrorMessage(m)
    : String(m == null ? '' : m)
      .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[redacted]')
      .replace(/((?:token|secret|password|authorization|xoauth2)[=:\s]+)[^\s,;]+/gi, '$1[redacted]')
      .slice(0, 240));
  const RISK_LABELS = {
    finish_conflict: 'Finish conflict',
    revision_conflict: 'Revision conflict',
    quantity_conflict: 'Quantity conflict',
    tolerance_conflict: 'Tolerance conflict',
    price_conflict: 'Price conflict',
    schedule_slip: 'Schedule slip',
    schedule_risk: 'Schedule risk',
  };

  const state = {
    db: { maps: [], threads: {}, items: [], orderAudit: {}, settings: {} },
    strict: false,
    hubBaseUrl: typeof location !== 'undefined' && location.origin ? location.origin + '/extension/viewer.html' : 'https://hub.mailmap.example/extension/viewer.html',
    syncStatus: 'ready',
    errorCode: '',
    errorMessage: '',
    uiState: 'busy',
    officeBound: false,
    lastResult: null,
  };

  const $ = (s) => (typeof document !== 'undefined' ? document.querySelector(s) : null);

  function announce(msg) {
    const el = $('#srAnnounce');
    if (el && msg) el.textContent = msg;
  }

  function readMailboxQuery() {
    const office = root.Office;
    const mb = office && office.context && office.context.mailbox;
    if (!mb || !mb.item) return null;
    const item = mb.item;
    const account = mb.userProfile && mb.userProfile.emailAddress ? String(mb.userProfile.emailAddress).trim() : '';
    return {
      account,
      threadKey: item.conversationId ? 'outlook:' + item.conversationId : (item.itemId ? 'outlook-item:' + item.itemId : ''),
      conversationId: String(item.conversationId || ''),
      internetMessageId: String(item.internetMessageId || ''),
    };
  }

  function badgeInfo() {
    if (state.strict) return { cls: 'warn', text: 'PRD-strict' };
    if (state.uiState === 'busy') return { cls: '', text: 'Loading…' };
    if (state.uiState === 'error') return { cls: 'bad', text: state.errorCode || 'Error' };
    if (state.uiState === 'account_mismatch') return { cls: 'bad', text: 'Account mismatch' };
    if (state.uiState === 'matched') return { cls: 'ok', text: 'Order linked' };
    return { cls: '', text: 'Not in order' };
  }

  function render() {
    const main = $('#tpMain');
    const badge = $('#tpSyncBadge');
    if (badge) {
      const bi = badgeInfo();
      badge.className = 'tp-badge' + (bi.cls ? ' ' + bi.cls : '');
      badge.textContent = bi.text;
      badge.dataset.state = state.uiState;
    }
    if (!main) return;
    main.dataset.tpState = state.uiState;

    if (state.uiState === 'busy') {
      main.innerHTML = `<section class="tp-card"><h2>Checking Outlook message…</h2><div class="tp-meta">Matching active message conversation ID and mailbox account against synced order clusters.</div></section>`;
      return;
    }

    if (state.uiState === 'error') {
      const title = state.errorCode === 'auth_revoked' ? 'Mailbox access revoked'
        : state.errorCode === 'auth_required' ? 'Sign in with Microsoft account'
        : 'Sync paused';
      const errMsg = sanitizeErr(state.errorMessage || 'Reconnect your Outlook mailbox in the Standalone Order Companion Hub. Existing data stays intact.');
      main.innerHTML = `<section class="tp-card">
        <h2>${esc(title)}</h2>
        <div class="tp-meta">${esc(errMsg)}</div>
        ${state.errorCode ? `<div class="tp-faint">Error code: <code>${esc(state.errorCode)}</code></div>` : ''}
        <div class="tp-actions"><button type="button" class="tp-btn" id="tpRetryBtn">Retry</button></div>
      </section>`;
      const retry = $('#tpRetryBtn');
      if (retry) retry.onclick = () => { state.syncStatus = 'ready'; state.errorCode = ''; state.errorMessage = ''; refresh(); };
      return;
    }

    if (state.uiState === 'account_mismatch') {
      main.innerHTML = `<section class="tp-card">
        <h2>Account isolation notice</h2>
        <div class="tp-meta">This conversation ID belongs to a different synced mailbox account. Switch to the owning account in the Standalone Hub to inspect it.</div>
      </section>`;
      return;
    }

    const r = state.lastResult;
    if (state.uiState === 'strict' && (!r || !r.matched)) {
      main.innerHTML = `<section class="tp-card">
        <h2>PRD-strict mode active</h2>
        <div class="tp-meta">Email bodies, attachments, risk quotes, and draft staging stay paused while PRD-strict mode is enabled.</div>
      </section>`;
      return;
    }

    if (!r || !r.matched) {
      const hubHref = BRIDGE ? BRIDGE.buildHubDeepLink(state.hubBaseUrl, { view: 'brief' }) : null;
      main.innerHTML = `<section class="tp-card">
        <h2>Not linked to an order map</h2>
        <div class="tp-meta">This Outlook message is not part of a synced order cluster yet. Order-related RFQ, PO, material, and shipping threads appear here automatically after live sync.</div>
        <div class="tp-actions">${hubHref ? `<a class="tp-btn" href="${esc(hubHref)}" target="_blank" rel="noopener noreferrer">Open Order Hub ↗</a>` : ''}</div>
      </section>`;
      return;
    }

    const hubHref = BRIDGE ? BRIDGE.buildHubDeepLink(state.hubBaseUrl, { mapId: r.mapId, threadKey: r.threadKey, view: 'brief' }) : null;
    const pillCls = r.highRiskCount ? 'high' : r.openRiskCount ? 'medium' : 'ok';
    const riskTxt = r.openRiskCount ? `${r.openRiskCount} open risk${r.openRiskCount === 1 ? '' : 's'}` : 'No open risks';

    const detailHtml = r.strict
      ? '<div class="tp-meta">PRD-strict mode hides risk quotes, attachment names, and follow-up drafts.</div>'
      : `${r.coverage ? `<div class="tp-meta tp-cov${r.hasCoverageGap ? ' warn' : ''}">${esc(r.coverage)}</div>` : ''}
         ${r.openRisks.slice(0, 3).map((x) => `<div class="tp-risk"><span class="tp-pill ${x.severity === 'high' ? 'high' : 'medium'}">${esc(RISK_LABELS[x.type] || 'Conflict')}</span><span>${esc((x.values || []).filter(Boolean).join(' vs '))}</span></div>`).join('')}
         ${r.draftCount ? `<div class="tp-meta">${r.draftCount} staged follow-up draft${r.draftCount === 1 ? '' : 's'} (Drafts only · never auto-sent)</div>` : ''}`;

    main.innerHTML = `<section class="tp-card">
      <div class="tp-row tp-head">
        <h2>${esc(r.mapName)}</h2>
        <span class="tp-pill ${pillCls}">${esc(riskTxt)}</span>
      </div>
      <div class="tp-meta">${r.threadCount} thread${r.threadCount === 1 ? '' : 's'} · ${esc(r.account || '')}</div>
      ${detailHtml}
      <div class="tp-actions">
        ${hubHref ? `<a id="tpOpenHubLink" class="tp-btn primary" href="${esc(hubHref)}" target="_blank" rel="noopener noreferrer">Open in Order Hub ↗</a>` : ''}
      </div>
      <div class="tp-faint">MailMap stages native Drafts only and never sends email.</div>
    </section>`;
  }

  function refresh() {
    bindOfficeEvents();
    if (state.syncStatus === 'error' || state.errorCode) {
      state.uiState = 'error';
      state.lastResult = null;
      render();
      announce('MailMap sync error: ' + sanitizeErr(state.errorCode || state.errorMessage || 'unknown'));
      return getState();
    }
    const query = readMailboxQuery();
    if (!query) {
      state.uiState = state.strict ? 'strict' : 'unmapped';
      state.lastResult = null;
      render();
      announce('No active Outlook message selected.');
      return getState();
    }
    const res = BRIDGE
      ? BRIDGE.resolveOrderContext(state.db, query, { strict: !!state.strict })
      : { matched: false, reason: 'unmapped', strict: !!state.strict };
    state.lastResult = res;
    if (res.matched) state.uiState = state.strict ? 'strict' : 'matched';
    else if (res.reason === 'account_mismatch') state.uiState = 'account_mismatch';
    else state.uiState = state.strict ? 'strict' : 'unmapped';

    render();
    announce(res.matched ? `Order matched: ${res.mapName}` : `Outlook companion status: ${state.uiState}`);
    return getState();
  }

  function configure(next = {}) {
    if (!next || typeof next !== 'object') return getState();
    const has = (k) => Object.prototype.hasOwnProperty.call(next, k);
    if (has('db') && next.db) state.db = next.db;
    if (has('strict')) state.strict = !!next.strict;
    if (has('hubBaseUrl') && typeof next.hubBaseUrl === 'string') state.hubBaseUrl = next.hubBaseUrl;
    if (has('syncStatus')) {
      state.syncStatus = String(next.syncStatus || 'ready');
      if (state.syncStatus !== 'error') {
        if (!has('errorCode')) state.errorCode = '';
        if (!has('errorMessage')) state.errorMessage = '';
      }
    }
    if (has('errorCode')) state.errorCode = String(next.errorCode || '');
    if (has('errorMessage')) state.errorMessage = next.errorMessage ? sanitizeErr(next.errorMessage) : '';
    return refresh();
  }

  function getState() {
    return {
      supportsSend,
      uiState: state.uiState,
      strict: state.strict,
      errorCode: state.errorCode,
      lastResult: state.lastResult,
    };
  }

  function bindOfficeEvents() {
    const office = root.Office;
    if (state.officeBound || !office || !office.context || !office.context.mailbox) return;
    const mb = office.context.mailbox;
    const evt = office.EventType && office.EventType.ItemChanged;
    if (typeof mb.addHandlerAsync === 'function' && evt) {
      state.officeBound = true;
      mb.addHandlerAsync(evt, () => { refresh(); });
    }
  }

  function boot() {
    const startOffice = () => {
      if (root.Office && typeof root.Office.onReady === 'function') {
        root.Office.onReady(() => { bindOfficeEvents(); refresh(); });
      } else {
        refresh();
      }
    };

    if (typeof document !== 'undefined' && typeof location !== 'undefined' && location.protocol === 'https:' && typeof root.Office === 'undefined') {
      const s = document.createElement('script');
      s.src = 'https://appsforoffice.microsoft.com/lib/1/hosted/office.js';
      s.onload = startOffice;
      s.onerror = () => {
        state.syncStatus = 'error';
        state.errorCode = 'network';
        state.errorMessage = 'Could not load Office.js library.';
        refresh();
      };
      document.head.appendChild(s);
    } else {
      startOffice();
    }
  }

  root.MMOutlookTaskpane = Object.freeze({
    supportsSend,
    configure,
    refresh,
    getState,
  });

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
  }
})(typeof self !== 'undefined' ? self : this);

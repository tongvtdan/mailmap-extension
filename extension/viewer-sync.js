/* Standalone Order Companion Hub sync state, Sync Hub dialog, Drafts-only stager, and MMHub API. */
(function (root) {
  'use strict';

  const FORBIDDEN_SEND_KEYS = ['send', 'sendMail', 'sendMessage', 'sendDraft', 'sendEmail', 'submit', 'dispatch', 'postSend'];
  const tr = (k, p) => MMi18n.t(k, p);
  const te = (k, p) => MM.esc(tr(k, p));
  const hasForbiddenSendMethod = (obj) => !!obj && typeof obj === 'object' && FORBIDDEN_SEND_KEYS.some((k) => typeof obj[k] === 'function');

  function syncHubSummary(S) {
    const h = S.syncHub;
    if (S.strict) {
      return {
        key: 'strict',
        cls: 'is-strict',
        pill: tr('Sync: Paused (Strict)'),
        title: tr('PRD-strict mode is enabled'),
        detail: h.message || tr('Body text, attachments, AI reading, and draft staging stay paused while PRD-strict mode is on.'),
      };
    }
    if (h.status === 'busy') {
      return { key: 'busy', cls: 'is-busy', pill: tr('Sync: Syncing…'), title: tr('Syncing mailbox updates'), detail: h.message || tr('Fetching incremental thread and attachment updates…') };
    }
    if (h.status === 'ready') {
      const label = h.provider ? tr('Sync: Live ({provider})', { provider: h.provider }) : tr('Sync: Live');
      return { key: 'ready', cls: 'is-ready', pill: label, title: tr('Live order sync connected'), detail: h.message || tr('Incremental order monitoring active.') };
    }
    if (h.status === 'error') {
      return { key: 'error', cls: 'is-error', pill: tr('Sync: {code}', { code: h.errorCode || tr('Error') }), title: tr('Sync paused ({code})', { code: h.errorCode || tr('error') }), detail: h.message || tr('Check mailbox authorization or rate limits.') };
    }
    return { key: 'empty', cls: '', pill: tr('Sync: Offline'), title: tr('No live mailbox connected'), detail: h.message || tr('Connect Gmail, Outlook, or IMAP live sync, or use Backfill / Demo to inspect exported .eml/.mbox files.') };
  }

  function renderSyncHub(S, { $, esc }) {
    const st = syncHubSummary(S);
    const btn = $('#hubSyncBtn');
    if (btn) {
      btn.textContent = st.pill;
      btn.className = 'small sync-pill' + (st.cls ? ' ' + st.cls : '');
      btn.title = st.title;
      btn.dataset.syncState = st.key;
    }
    const dlg = $('#syncHubDlg');
    const body = $('#syncHubBody');
    if (dlg && body && (dlg.open || dlg.hasAttribute('open'))) {
      const h = S.syncHub;
      body.innerHTML = `<div class="sync-hub-card" data-sync-state="${esc(st.key)}">
        <div class="row"><b>${esc(st.title)}</b><span class="pill">${te(st.key)}</span></div>
        <p class="small">${esc(st.detail)}</p>
        ${h.account ? `<div class="small muted">${te('Account:')} <b>${esc(h.account)}</b>${h.provider ? ' · ' + te('Provider:') + ' ' + esc(h.provider) : ''}</div>` : ''}
        ${h.lastSyncAt ? `<div class="small muted">${te('Last sync:')} ${esc(h.lastSyncAt)}</div>` : ''}
        ${h.errorCode ? `<div class="small">${te('Error code:')} <code>${esc(h.errorCode)}</code></div>` : ''}
        <div class="small faint">${te('MailMap never sends email automatically; follow-up replies save to native Drafts only.')}</div>
      </div>`;
    }
  }

  function openSyncHub(S, deps) {
    const dlg = deps.$('#syncHubDlg');
    if (!dlg) return;
    if (typeof dlg.showModal === 'function') { if (!dlg.open) dlg.showModal(); } else dlg.setAttribute('open', '');
    renderSyncHub(S, deps);
  }

  async function draftStage(S, el, { map, auditEntry, flash, renderCanvas, renderSyncHub: updateSyncUi }) {
    const e = auditEntry();
    const d = e && e.drafts.find((x) => x.id === el.dataset.aid);
    if (!d || S.strict) { flash(tr('PRD-strict mode blocks staging drafts.')); return; }
    const stager = S.draftStager;
    if (!stager) { flash(tr('Connect a live mailbox adapter before staging in Drafts.')); return; }
    if (stager.supportsSend !== false || (stager.capabilities && stager.capabilities.supportsSend !== false) || typeof stager.deliver !== 'function' || hasForbiddenSendMethod(stager)) {
      flash(tr('Unsafe draft adapter rejected (must declare supportsSend: false).'));
      return;
    }
    const targetAcct = String(d.account || (map() && map().account) || '').trim().toLowerCase();
    const syncAcct = String(S.syncHub.account || '').trim().toLowerCase();
    if (syncAcct && targetAcct && syncAcct !== targetAcct) {
      flash(tr('Account mismatch: connected mailbox does not match this order map.'));
      return;
    }
    if (!Array.isArray(d.to) || !d.to.filter(Boolean).length) {
      flash(tr('Cannot stage draft: missing recipient'));
      return;
    }
    const body = Object.prototype.hasOwnProperty.call(S.draftEdits, d.id) ? S.draftEdits[d.id] : d.body;
    const payload = Object.assign({}, d, { body });
    S.auditBusy = d.id;
    renderCanvas();
    try {
      const res = await stager.deliver(payload, { account: d.account || (map() && map().account) || '' });
      if (res && res.ok) {
        S.syncHub.stagedDrafts[d.id] = res.externalDraftId || res.target || 'staged';
        flash(tr('Draft staged in native Drafts folder'));
      } else {
        const code = (res && res.error) || 'provider_error';
        S.syncHub.status = 'error';
        S.syncHub.errorCode = code;
        S.syncHub.message = (res && res.message) || tr('Could not stage draft ({code})', { code });
        updateSyncUi();
        flash(tr('Could not stage draft ({code})', { code }));
      }
    } catch (err) {
      S.syncHub.status = 'error';
      S.syncHub.errorCode = 'provider_error';
      S.syncHub.message = String(err && err.message || err);
      updateSyncUi();
      flash(tr('Could not stage draft: {message}', { message: S.syncHub.message }));
    } finally {
      S.auditBusy = null;
      renderCanvas();
    }
  }

  function createHubApi(S, { announce, render }) {
    return {
      getState: () => ({ accountFilter: S.accountFilter, strict: S.strict, syncHub: Object.assign({}, S.syncHub, { stagedDrafts: Object.assign({}, S.syncHub.stagedDrafts) }) }),
      setSyncState: (patch) => {
        if (!patch || typeof patch !== 'object') return;
        const has = (k) => Object.prototype.hasOwnProperty.call(patch, k);
        const SYNC_STATUSES = ['empty', 'busy', 'ready', 'error'];
        if (has('status') && SYNC_STATUSES.includes(patch.status)) S.syncHub.status = patch.status;
        for (const k of ['provider', 'account', 'lastSyncAt', 'message', 'errorCode']) {
          if (has(k)) S.syncHub[k] = String(patch[k] == null ? '' : patch[k]).slice(0, 300);
        }
        if ((S.syncHub.status === 'ready' || S.syncHub.status === 'empty') && !has('errorCode')) S.syncHub.errorCode = '';
        if (has('status') || has('message')) announce(`Sync status: ${S.syncHub.status}${S.syncHub.message ? '. ' + S.syncHub.message : ''}`);
        render();
      },
      setAccountFilter: (acct) => {
        S.accountFilter = String(acct || '').trim();
        if (S.accountFilter) {
          const match = S.db.maps.find((m) => m.account === S.accountFilter);
          if (match) S.mapId = match.id;
        }
        render();
      },
      registerDraftStager: (stager) => { S.draftStager = stager || null; render(); },
    };
  }

  root.MMViewerSync = {
    syncHubSummary,
    renderSyncHub,
    openSyncHub,
    draftStage,
    createHubApi,
  };
})(typeof self !== 'undefined' ? self : this);

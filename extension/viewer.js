/* MailMap full map viewer: runs as the extension's tab page (reads the
   extension's local data) or as a standalone page (data in this browser). */
(function () {
  'use strict';
  const safeDecode = (s) => { try { return decodeURIComponent(s); } catch (e) { return s; } };
  const $ = (s, r = document) => r.querySelector(s);
  const esc = MM.esc;
  const tr = (k, p) => MMi18n.t(k, p);
  const inExt = typeof chrome !== 'undefined' && !!(chrome.storage && chrome.storage.local && chrome.runtime && chrome.runtime.id);
  const VALID_VIEWS = ['brief', 'timeline', 'mindmap', 'flow', 'connections', 'kanban'];
  const qpView = new URLSearchParams(location.search).get('view');
  let savedView = 'brief'; try { savedView = localStorage.getItem('mailmap_view_v6') || 'brief'; } catch (e) {}
  if (qpView && VALID_VIEWS.includes(qpView)) savedView = qpView;
  let savedSidebarCollapsed = false; try { savedSidebarCollapsed = localStorage.getItem('mailmap_sidebar_collapsed_v1') === '1'; } catch (e) {}
  const S = { view: savedView, db: MM.emptyDb(), mapId: null, rail: 'ledger', filter: 'all', threadKey: null, hl: null, focusMsgId: null, mbox: null,
    fold: new Set(), expandedFlow: new Set(), q: '', zoom: {}, anchor: null, focusSugg: null, ai: { enabled: false }, aiBusy: false, aiErr: '',
    stageFilter: null, editingId: null, railCollapsed: false, sidebarCollapsed: savedSidebarCollapsed, mapQuery: '', confirmDeleteMap: false,
    addingRole: false, theme: 'system',
    vault: { available: false, enabled: false, locked: false, err: '' },
    auditBusy: null, draftEdits: {},
    accountFilter: '', syncHub: { status: 'empty', provider: '', account: '', lastSyncAt: null, message: '', errorCode: '', stagedDrafts: {} }, draftStager: null,
    capType: 'decision', capDraft: '', capOwner: '', capDue: '', logTarget: '', railSel: null, qlType: 'decision', qlSel: null,
    summaryTab: null, summaryQuery: '', summaryOpenFilter: 'all' };

  const isoDay = (offset) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);

  /* ---------- sample ---------- */
  function sampleDb() {
    const db = MM.emptyDb();
    const day = 864e5, t0 = Date.now() - 34 * day;
    const d = (n, h) => new Date(t0 + n * day + (h || 10) * 36e5).toISOString();
    const m = MM.createMap(db, 'Falcon launch (sample)', { domains: ['acme-logistics.com'], keywords: ['falcon'] });
    const P = { ana: { email: 'ana@acme-logistics.com', name: 'Ana Ruiz' }, raj: { email: 'raj@acme-logistics.com', name: 'Raj Patel' }, lee: { email: 'lee@printhouse.co', name: 'Lee Chen' }, kim: { email: 'kim@acme-logistics.com', name: 'Kim Ito' } };
    const mk = (key, subject, ppl, msgs) => MM.addThreadToMap(db, { key, subject, source: 'sample', url: null, participants: ppl,
      messages: msgs.map((x, i) => ({ id: key + '_' + i, from: x[1].email, fromName: x[1].name, date: d(x[0], x[3]), snippet: x[2] })) }, m.id, 'sample');
    mk('s1', 'Falcon kickoff: scope and timeline', [P.ana, P.raj], [[0, P.ana, 'Kicking off Falcon. Target launch is the 15th of next month. Raj owns the integration.'], [1, P.raj, 'Works for me. I will send the API spec by Friday.'], [2, P.ana, 'Great. Let us lock scope to tracking + alerts, no billing in v1.']]);
    mk('s2', 'Re: Falcon API spec v2', [P.raj, P.kim], [[5, P.raj, 'Attached spec v2. Webhooks replace polling.'], [7, P.kim, 'Security review passed with one note on token expiry.'], [9, P.raj, 'Agreed, tokens expire after 24h.']]);
    mk('s3', 'Printed launch kit quote', [P.lee, P.ana], [[11, P.lee, 'Quote for 500 kits is $2,140, delivery 10 business days.'], [14, P.ana, 'Approved at $2,140. Please ship to the Austin office.'], [16, P.lee, 'Confirmed. Proofs by Wednesday.']]);
    mk('s4', 'Falcon pilot customers', [P.kim, P.ana], [[18, P.kim, 'Three pilot customers confirmed. Need onboarding doc.'], [23, P.ana, 'I will draft onboarding doc by next Tuesday.'], [29, P.kim, 'Do we support CSV export in pilot?']]);
    mk('s5', 'Fwd: Falcon launch date', [P.ana, P.raj, P.kim], [[30, P.ana, 'Moving launch by one week to finish webhook retries.'], [33, P.raj, 'Retries merged. On track for the new date.']]);
    const it = (key, idx, type, text, extra) => { const t = db.threads[key]; const msg = t.messages[idx]; MM.addItem(db, Object.assign({ mapId: m.id, type, text, evidence: { threadKey: key, messageId: msg.id, quote: msg.snippet, from: msg.from, date: msg.date, url: null } }, extra || {})); };
    it('s1', 2, 'decision', 'v1 scope is tracking + alerts. No billing.');
    it('s1', 1, 'commitment', 'Raj sends API spec', { owner: 'Raj', due: d(4).slice(0, 10), status: 'done' });
    it('s2', 2, 'decision', 'Auth tokens expire after 24h');
    it('s3', 1, 'decision', 'Approved 500 launch kits at $2,140');
    it('s3', 2, 'commitment', 'Lee sends print proofs', { owner: 'Lee', due: d(19).slice(0, 10) });
    it('s4', 1, 'commitment', 'Ana drafts pilot onboarding doc', { owner: 'Ana', due: d(28).slice(0, 10) });
    it('s4', 2, 'question', 'Is CSV export in the pilot?', { owner: 'Ana' });
    it('s5', 0, 'decision', 'Launch moves one week to finish webhook retries');
    MM.addLink(db, m.id, 's1', 's2', 'follows up'); MM.addLink(db, m.id, 's1', 's5', 'replaces');
    MM.addLink(db, m.id, 's2', 's5', 'blocks');
    db.settings.sample = true;
    return db;
  }

  /* ---------- load ---------- */
  async function load() {
    S.vault = Object.assign({ available: false, enabled: false, locked: false, err: '' }, MM.vault ? await MM.vault.status() : {});
    try {
      S.db = await MM.load();
    } catch (e) {
      if (e && e.code === 'vault_locked') {
        S.vault.enabled = true; S.vault.locked = true; S.db = MM.emptyDb(); S.mapId = null; S.threadKey = null;
        return;
      }
      throw e;
    }
    if (!inExt && !S.db.maps.length && !S.db.settings.sampleDismissed) { S.db = sampleDb(); await MM.save(S.db); }
    const fromHash = safeDecode(location.hash.slice(1));
    if (fromHash && S.db.maps.find((m) => m.id === fromHash)) S.mapId = fromHash;
    if (!S.mapId || !S.db.maps.find((m) => m.id === S.mapId)) S.mapId = S.db.settings.lastMapId && S.db.maps.find((m) => m.id === S.db.settings.lastMapId) ? S.db.settings.lastMapId : (S.db.maps[0] || {}).id || null;
    const qp = new URLSearchParams(location.search);
    const qpThread = qp.get('thread');
    const qpMsg = qp.get('msg');
    if (qpThread && S.mapId) {
      const th = Object.prototype.hasOwnProperty.call(S.db.threads, qpThread) ? S.db.threads[qpThread] : null;
      if (th && Array.isArray(th.mapIds) && th.mapIds.includes(S.mapId)) {
        S.threadKey = qpThread;
        if (qpMsg) S.focusMsgId = qpMsg;
      }
    }
  }
  function applyVaultLock() {
    if (MM.vault) MM.vault.lock();
    closeSummaryModal();
    S.summaryQuery = ''; S.summaryOpenFilter = 'all';
    S.vault.enabled = true; S.vault.locked = true; S.vault.err = '';
    S.db = MM.emptyDb(); S.mapId = null; S.threadKey = null;
    const dlg = $('#viewerSettingsDlg'); if (dlg) { if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open'); }
    render();
  }
  MM.storage.onChange((db) => { S.db = db; render(); }, applyVaultLock);
  if (inExt && typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((m, sender) => {
      if (sender && sender.id === chrome.runtime.id && m && m.type === 'mm:vaultLocked') applyVaultLock();
    });
  }

  const map = () => S.db.maps.find((m) => m.id === S.mapId);
  const itemDate = (i) => (i.evidence && i.evidence.date) || i.createdAt;
  function dueState(i) {
    if (!i.due || i.status === 'done') return '';
    const days = (new Date(i.due + 'T23:59:59') - new Date()) / 864e5;
    return days < 0 ? 'overdue' : days < 3 ? 'soon' : '';
  }

  /* ---------- Toast notifications (popover="manual" separate from #tip) ---------- */
  let lastTriggerEl = null;
  function dismissToast(el) {
    if (!el || !el.parentNode) return;
    if (typeof el.hidePopover === 'function') { try { el.hidePopover(); } catch (e) {} }
    el.remove();
  }
  function announce(msg) {
    if (!msg) return;
    if (typeof document.ariaNotify === 'function') { try { document.ariaNotify(msg); } catch (e) {} }
    const sr = $('#srAnnounce'); if (sr) sr.textContent = msg;
  }

  function flash(t, opts = {}) {
    if (document.querySelector('dialog[open]')) { announce(t); return; }
    const region = $('#toastRegion');
    if (!region) return;
    const el = document.createElement('div');
    el.className = 'toast-item';
    el.setAttribute('popover', 'manual');
    el.setAttribute('role', 'status');
    const span = document.createElement('span');
    span.className = 'grow';
    span.textContent = t;
    el.appendChild(span);
    if (opts.actionLabel && opts.onAction) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = opts.actionLabel;
      btn.addEventListener('click', () => { opts.onAction(); dismissToast(el); });
      el.appendChild(btn);
    }
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'close-x';
    closeBtn.setAttribute('aria-label', tr('Dismiss notification'));
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => {
      const next = el.nextElementSibling || el.previousElementSibling;
      dismissToast(el);
      if (next && next.querySelector('button')) next.querySelector('button').focus();
      else if (lastTriggerEl && document.contains(lastTriggerEl)) lastTriggerEl.focus();
    });
    el.appendChild(closeBtn);
    region.appendChild(el);
    if (typeof el.showPopover === 'function') { try { el.showPopover(); } catch (e) { el.classList.add(':popover-open'); } }
    else el.classList.add(':popover-open');

    const ann = t + (opts.actionLabel ? tr('. Actions available') : '');
    if (typeof document.ariaNotify === 'function') { try { document.ariaNotify(ann); } catch (e) {} }
    else { const sr = $('#srAnnounce'); if (sr) sr.textContent = ann; }

    let timer = null;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!el.matches(':focus-within') && !el.matches(':hover')) dismissToast(el);
        else arm();
      }, opts.duration || 3200);
    };
    el.addEventListener('mouseenter', () => clearTimeout(timer));
    el.addEventListener('mouseleave', arm);
    el.addEventListener('focusin', () => clearTimeout(timer));
    el.addEventListener('focusout', arm);
    arm();
  }

  function wireDialogFallback(dialog) {
    if (!dialog || ('closedBy' in HTMLDialogElement.prototype)) return;
    const outside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e); });
    dialog.addEventListener('pointerup', (e) => { if (pressedOutside && outside(e)) dialog.close(); pressedOutside = false; });
  }

  /* ---------- suggestions: local scanner + (optional) AI ---------- */
  let memo = null;
  function suggestions() {
    if (memo && memo.db === S.db && memo.mapId === S.mapId) return memo.out;
    const out = computeSuggestions(); memo = { db: S.db, mapId: S.mapId, out }; return out;
  }
  function computeSuggestions() {
    const m = map(); if (!m || !self.MMScan) return { links: [], roles: [], threads: [], queries: [], items: [] };
    const db = S.db; const byId = new Map();
    MMScan.suggestLinks(db, m.id).forEach((l) => byId.set(l.id, l));
    const ai = (db.aiSugg || {})[m.id];
    const alive = (l) => db.threads[l.a] && db.threads[l.b] && (db.threads[l.a].mapIds || []).includes(m.id) && (db.threads[l.b].mapIds || []).includes(m.id)
      && !MMScan.isDismissed(db, m.id, l.a, l.b) && !db.links.some((x) => x.mapId === m.id && ((x.a === l.a && x.b === l.b) || (x.a === l.b && x.b === l.a)));
    if (ai) (ai.links || []).filter(alive).forEach((l) => {
      const o = byId.get(l.id);
      if (o) { o.source = 'scan+ai'; o.reasons = o.reasons.concat(l.reasons.filter(Boolean).map((r) => (l.by || ai.by || 'AI') + ': ' + r)); }
      else byId.set(l.id, Object.assign({}, l, { reasons: l.reasons.map((r) => (l.by || ai.by || 'AI') + ': ' + r) }));
    });
    const roles = ai ? (ai.roles || []).filter((r) => db.threads[r.key] && MM.roleOf(db.threads[r.key], m.id, db) !== r.role && !(db.dismissed || []).includes('role|' + m.id + '|' + r.key + '|' + r.role)) : [];
    const queries = MMScan.suggestQueries(db, m.id).concat(ai ? ai.queries || [] : []);
    return { links: [...byId.values()], roles, threads: MMScan.suggestThreads(db, m.id), queries, ai, items: self.MMExtract && !S.strict ? MMExtract.suggestItems(db, m.id) : [] };
  }

  /* ---------- sidebar / responsive drawer / header / banner / slim KPI strip ---------- */
  const navDeps = { inExt, map, suggestions, dueState, itemDate, renderCanvas };
  const isDrawerMode = MMViewerNav.isDrawerMode;
  const syncDrawerMode = () => MMViewerNav.syncDrawerMode(S);
  const openDrawer = () => MMViewerNav.openDrawer();
  const closeDrawer = () => MMViewerNav.closeDrawer();
  const initDrawer = () => MMViewerNav.initDrawer(S, navDeps);
  const renderSidebar = () => MMViewerNav.renderSidebar(S, navDeps);
  const renderHeader = () => MMViewerNav.renderHeader(S, navDeps);
  const renderSummary = () => MMViewerNav.renderSummary(S, navDeps);
  const renderSummaryModal = () => MMViewerNav.renderSummaryModal(S, navDeps);
  const openSummaryModal = (tab) => MMViewerNav.openSummaryModal(S, navDeps, tab);
  const closeSummaryModal = () => MMViewerNav.closeSummaryModal();

  /* ---------- timeline / canvas / zoom ---------- */
  const ZOOMABLE = MMViewerCanvas.ZOOMABLE;
  const canvasDeps = { inExt, map, suggestions, dueState, itemDate, onVaultUnlock: () => A.vaultUnlock() };
  function renderCanvas() { return MMViewerCanvas.renderCanvas(S, canvasDeps); }
  const applyZoom = () => MMViewerCanvas.applyZoom(S);
  const setZoom = (z) => MMViewerCanvas.setZoom(S, z);
  const fit = (onlyShrink) => MMViewerCanvas.fit(S, onlyShrink);

  /* ---------- rail ---------- */
  const railDeps = { inExt, map, suggestions, dueState, itemDate, isoDay, flash };
  const isTaskType = MMViewerRail.isTaskType;
  const logPlaceholder = MMViewerRail.logPlaceholder;
  const logTargetOptions = (m, selected) => MMViewerRail.logTargetOptions(S, m, selected);
  const findEvidenceMsgId = MMViewerRail.findEvidenceMsgId;
  const focusEvidenceMessage = () => MMViewerRail.focusEvidenceMessage(S);
  const replyInGmail = (button) => MMViewerRail.replyInGmail(S, railDeps, button);
  const renderRail = () => MMViewerRail.renderRail(S, railDeps);

  const modalDeps = { map, isoDay, flash, refresh, isTaskType, logTargetOptions, logPlaceholder };
  const renderSettingsModal = () => MMViewerModals.renderSettingsModal(S, modalDeps);

  const renderSyncHub = () => MMViewerSync.renderSyncHub(S, { $, esc });

  function render() {
    renderSidebar(); renderHeader(); renderSummary(); renderCanvas(); renderRail(); renderSyncHub();
    if ($('#viewerSettingsDlg').open) renderSettingsModal();
    if ($('#summaryDlg') && $('#summaryDlg').open) renderSummaryModal();
  }

  /* ---------- mbox import & quick log ---------- */
  const openMbox = () => MMViewerModals.openMbox(S);
  const closeMbox = MMViewerModals.closeMbox;
  const mboxStage = () => MMViewerModals.mboxStage(S);
  const readMbox = (file) => MMViewerModals.readMbox(S, file);

  /* ---------- actions ---------- */
  const selectionInRail = MMViewerModals.selectionInRail;
  const syncComposer = () => MMViewerModals.syncComposer(S);
  const createLoggedItem = (opts) => MMViewerModals.createLoggedItem(S, modalDeps, opts);
  const clearLogError = MMViewerModals.clearLogError;
  const openQuickLog = () => MMViewerModals.openQuickLog(S, modalDeps);
  const closeQuickLog = MMViewerModals.closeQuickLog;
  const submitRailLog = (form) => MMViewerModals.submitRailLog(S, modalDeps, form);
  const submitModalLog = (form) => MMViewerModals.submitModalLog(S, modalDeps, form);

  const auditDeps = { flash, renderCanvas, refresh };

  const A = {
    replyInGmail,
    reviewRisk: (el) => MMViewerAudit.reviewRisk(S, el),
    auditAlert: (el) => MMViewerAudit.auditAlert(S, el, auditDeps),
    draftDismiss: (el) => MMViewerAudit.draftDismiss(S, el, auditDeps),
    auditRestore: (el) => MMViewerAudit.auditRestore(S, el, { flash, refresh }),
    draftCopy: (el) => MMViewerAudit.draftCopy(S, el, { flash }),
    openSyncHub: () => MMViewerSync.openSyncHub(S, { $, esc }),
    draftStage: (el) => MMViewerSync.draftStage(S, el, { map, auditEntry: () => MMViewerAudit.auditEntry(S), flash, renderCanvas, renderSyncHub }),
    async resolveBy(el) { const id = el.closest('[data-id]').dataset.id, mid = el.dataset.mid; await MM.update((db) => { const i = db.items.find((x) => x.id === id); if (!i) return; const t = i.evidence && db.threads[i.evidence.threadKey]; const m = ((t && t.messages) || []).find((x) => x.id === mid) || {};
      i.status = 'done'; i.doneAt = MM.now(); i.resolvedBy = { messageId: mid, from: m.from, date: m.date, at: MM.now() }; }); flash(tr('Resolved, with the reply as evidence')); await refresh(); },
    async stillWaiting(el) { const id = el.closest('[data-id]').dataset.id, d = el.dataset.date; await MM.update((db) => { const i = db.items.find((x) => x.id === id); if (i) i.reviewedAt = d; }); await refresh(); },
    candFilter(el) { S.candFilter = el.dataset.f; renderRail(); },
    candMore() { S.candMore = true; renderRail(); },
    openCand(el) { A.openSugg(el); },
    stageFilter(el) { const r = el.dataset.role; S.stageFilter = S.stageFilter === r ? null : r; renderCanvas(); },
    clearStageFilter() { S.stageFilter = null; renderCanvas(); },
    expandFlow(el) { S.expandedFlow.add(el.dataset.key); renderCanvas(); },
    toggleRail() { S.railCollapsed = !S.railCollapsed; renderRail(); renderCanvas(); },
    toggleSidebar() {
      if (isDrawerMode()) {
        if ($('#mapSidebar').hasAttribute('aria-modal')) closeDrawer();
        else openDrawer();
        return;
      }
      S.sidebarCollapsed = !S.sidebarCollapsed;
      try { localStorage.setItem('mailmap_sidebar_collapsed_v1', S.sidebarCollapsed ? '1' : '0'); } catch (e) {}
      syncDrawerMode();
      renderCanvas();
    },
    selectMap(el) {
      const id = el.dataset.id;
      if (!id || !S.db.maps.find((m) => m.id === id)) return;
      closeSummaryModal();
      S.summaryQuery = ''; S.summaryOpenFilter = 'all';
      S.mapId = id;
      S.threadKey = null; S.hl = null; S.focusMsgId = null; S.addingRole = false; S.stageFilter = null; S.confirmDeleteMap = false;
      S.capDraft = ''; S.capOwner = ''; S.capDue = ''; S.logTarget = ''; S.railSel = null;
      if (inExt) { try { history.replaceState(null, '', '#' + S.mapId); } catch (err) {} }
      if (isDrawerMode()) closeDrawer();
      render();
    },
    async setTheme(el) { S.theme = await MM.theme.save(el.value); renderSettingsModal(); },
    async vaultEnable() {
      const inp = $('#vVaultPass');
      const pass = inp ? inp.value : '';
      if (inp) inp.value = '';
      try {
        await MM.vault.enable(pass);
        S.vault.enabled = true; S.vault.locked = false; S.vault.err = '';
        announce(tr('Encrypted local vault enabled'));
        render();
      } catch (e) {
        S.vault.err = (e && e.message) || tr('Could not enable vault');
        renderSettingsModal();
      }
    },
    vaultLock() {
      applyVaultLock();
      announce(tr('Vault locked'));
      if (inExt && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({ type: 'mm:vaultLocked' }, () => void chrome.runtime.lastError);
      }
    },
    async vaultUnlock() {
      const inp = $('#vaultUnlockPass');
      const pass = inp ? inp.value : '';
      if (inp) inp.value = '';
      try {
        await MM.vault.unlock(pass);
        S.vault.err = '';
        await load();
        render();
        announce(tr('Vault unlocked'));
      } catch (e) {
        S.vault.err = (e && e.message) || tr('Invalid passphrase');
        announce(S.vault.err);
        render();
      }
    },
    async vaultDisable() {
      const inp = $('#vVaultDisablePass');
      const pass = inp ? inp.value : '';
      if (inp) inp.value = '';
      try {
        await MM.vault.disable(pass);
        S.vault.enabled = false; S.vault.locked = false; S.vault.err = '';
        announce(tr('Encrypted local vault disabled'));
        await load();
        render();
      } catch (e) {
        S.vault.err = (e && e.message) || tr('Invalid passphrase');
        renderSettingsModal();
      }
    },
    async pickMapColor(el) { const c = MM.safeColor(el.dataset.c); await MM.update((db) => { const m = db.maps.find((x) => x.id === S.mapId); if (m) m.color = c; }); await refresh(); },
    async renameViewerMap() {
      const inp = $('#vMapName');
      const name = inp ? inp.value.trim() : '';
      if (!name) { flash(tr('Enter a map name')); if (inp) inp.focus(); return; }
      await MM.update((db) => { const m = db.maps.find((x) => x.id === S.mapId); if (m) m.name = name; });
      await refresh(); flash(tr('Map renamed'));
    },
    delViewerMap() { S.confirmDeleteMap = true; renderSettingsModal(); },
    delViewerMapNo() { S.confirmDeleteMap = false; renderSettingsModal(); },
    async delViewerMapYes() {
      const id = S.mapId;
      if (!id) return;
      closeSummaryModal();
      S.summaryQuery = ''; S.summaryOpenFilter = 'all';
      await MM.update((db) => MM.deleteMap(db, id));
      S.mapId = null; S.threadKey = null; S.hl = null; S.focusMsgId = null; S.stageFilter = null; S.confirmDeleteMap = false;
      S.capDraft = ''; S.capOwner = ''; S.capDue = ''; S.logTarget = ''; S.railSel = null;
      const dlg = $('#viewerSettingsDlg'); if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open');
      await load(); render(); flash(tr('Map deleted'));
    },
    async saveViewerRules() {
      const split = (v) => v.split(',').map((s) => s.trim()).filter(Boolean);
      const domains = split($('#vRuleDoms').value), keywords = split($('#vRuleKws').value);
      await MM.update((db) => { const m = db.maps.find((x) => x.id === S.mapId); if (m) m.rules = { domains, keywords }; });
      const dlg = $('#viewerSettingsDlg'); if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open');
      await refresh(); flash(tr('Project settings saved'));
    },
    async acceptItem(el) {
      const id = el.dataset.id; const c = suggestions().items.find((x) => x.id === id); if (!c) return;
      const card = el.closest('.cand'); const type = card ? card.querySelector('.ctype').value : c.type;
      const due = card ? card.querySelector('.cdue').value : c.due; const owner = card ? card.querySelector('.cowner').value.trim() : c.owner;
      await MM.update((db) => MM.addItem(db, { mapId: S.mapId, type, text: c.text, owner, due: type === 'decision' ? '' : due, candId: id, source: c.source,
        evidence: { threadKey: c.threadKey, messageId: c.messageId, quote: c.unverified ? '' : c.text, from: c.from, date: c.date, url: c.url, capturedAt: MM.now() } }));
      flash(tr('{type} added', { type: tr((MM.TYPES[MM.safeType(type)] || MM.TYPES.note).label) })); await refresh();
    },
    async dismissItem(el) {
      const id = el.dataset.id;
      await MM.update((db) => { db.dismissed = db.dismissed || []; if (!db.dismissed.includes(id)) db.dismissed.push(id); });
      await refresh();
      flash(tr('Suggestion dismissed'), { actionLabel: tr('Undo'), onAction: async () => { await MM.update((db) => { db.dismissed = (db.dismissed || []).filter((x) => x !== id); }); await refresh(); } });
    },
    async restoreDismissed(el) {
      const id = el.dataset.id;
      await MM.update((db) => { db.dismissed = (db.dismissed || []).filter((x) => x !== id); });
      await refresh(); flash(tr('Suggestion restored'));
    },
    railTab(el) { S.rail = el.dataset.r; S.threadKey = null; S.focusMsgId = null; renderRail(); },
    fold(el) { const n = el.dataset.node; S.fold.has(n) ? S.fold.delete(n) : S.fold.add(n); renderCanvas(); },
    foldAll() { const m = map(); MM.allRoles(S.db).forEach((r) => S.fold.add('r:' + r.k)); MM.mapThreads(S.db, m.id).forEach((t) => S.fold.add(t.key)); renderCanvas(); },
    unfoldAll() { S.fold.clear(); renderCanvas(); },
    zoomIn() { setZoom((S.zoom[S.view] || 1) * 1.2); },
    zoomOut() { setZoom((S.zoom[S.view] || 1) / 1.2); },
    fit() { fit(false); },
    anchor(el) { S.anchor = el.dataset.key; renderCanvas(); },
    openSugg(el) { S.railCollapsed = false; S.focusSugg = el.dataset.id; S.rail = 'sugg'; S.threadKey = null; renderRail(); const c = document.querySelector(`.rail .sugg[data-id="${CSS.escape(el.dataset.id)}"]`); if (c) c.scrollIntoView({ block: 'center', behavior: 'smooth' }); },
    async acceptSugg(el) {
      const id = el.dataset.id; const l = suggestions().links.find((x) => x.id === id); if (!l) return;
      const card = document.querySelector(`.rail .sugg[data-id="${CSS.escape(id)}"]`); const sel = card && card.querySelector('.slabel');
      const label = sel ? sel.value : l.label; const [a, b] = card && card.dataset.swap ? [l.b, l.a] : [l.a, l.b];
      await MM.update((db) => MM.addLink(db, S.mapId, a, b, label)); flash(tr('Linked')); await refresh();
    },
    swapSugg(el) { const card = el.closest('.sugg'); if (card.dataset.swap) delete card.dataset.swap; else card.dataset.swap = '1'; const links = card.querySelectorAll('.sl'); card.insertBefore(links[1], links[0]); card.insertBefore(links[0], card.querySelector('.why')); },
    async dismissSugg(el) {
      const id = el.dataset.id;
      await MM.update((db) => { db.dismissed = db.dismissed || []; if (!db.dismissed.includes(id)) db.dismissed.push(id); });
      await refresh();
      flash(tr('Link suggestion dismissed'), { actionLabel: tr('Undo'), onAction: async () => { await MM.update((db) => { db.dismissed = (db.dismissed || []).filter((x) => x !== id); }); await refresh(); } });
    },
    async acceptRole(el) { const k = el.dataset.key, r = el.dataset.role, mid = S.mapId; await MM.update((db) => { const t = db.threads[k]; t.roles = t.roles || {}; t.roles[mid] = r; }); await refresh(); },
    async dismissRole(el) { const key = 'role|' + S.mapId + '|' + el.dataset.key + '|' + el.dataset.role; await MM.update((db) => { db.dismissed = db.dismissed || []; db.dismissed.push(key); }); await refresh(); },
    async addSuggThread(el) { const k = el.dataset.key; await MM.update((db) => MM.addThreadToMap(db, db.threads[k], S.mapId, 'suggested')); await refresh(); flash(tr('Added to “{name}”', { name: (map() || {}).name || tr('map') })); },
    async switchSuggThread(el) {
      const k = el.dataset.key; const tSnap = S.db.threads[k] && Object.assign({}, S.db.threads[k]);
      if (!tSnap) return;
      let snap = null; const targetId = S.mapId; const targetName = (map() || {}).name || tr('map');
      await MM.update((db) => { snap = MM.moveThreadToMap(db, tSnap, (db.threads[k] && db.threads[k].mapIds) || [], targetId, 'switched'); });
      await refresh();
      flash(tr('Switched to “{name}”', { name: targetName }), snap ? { actionLabel: tr('Undo'), onAction: async () => { await MM.update((db) => MM.restoreThreadMove(db, tSnap, snap)); await refresh(); } } : {});
    },
    async runQuery(el) {
      const q = el.dataset.q;
      if (inExt) {
        const m = map(); const sampleThread = MM.mapThreads(S.db, S.mapId).find((t) => /\/mail\/(?:u\/[^/]+\/|\?authuser=)/.test(t.url || ''));
        const acct = (m && m.account) || (sampleThread && sampleThread.account);
        const searchHash = '#search/' + encodeURIComponent(q).replace(/%20/g, '+');
        let targetUrl;
        if (acct && /^[^@\s/]+@[^@\s/]+$/.test(acct)) {
          targetUrl = MM.mailboxUrl('https://mail.google.com/mail/u/0/' + searchHash, acct);
        } else {
          const uMatch = sampleThread && sampleThread.url && sampleThread.url.match(/\/mail\/u\/([^/]+)\//);
          const uIdx = uMatch ? uMatch[1] : '0';
          targetUrl = `https://mail.google.com/mail/u/${uIdx}/${searchHash}`;
        }
        await chrome.storage.local.set({ mailmap_pending_search: { q, mapId: S.mapId, at: Date.now() } });
        chrome.tabs.create({ url: targetUrl });
      }
      else { try { await navigator.clipboard.writeText(q); flash(tr('Copied: {q}', { q })); } catch (e) { flash(q); } }
    },
    setupAI() {
      try { if (chrome.sidePanel && chrome.sidePanel.open && S.winId != null) chrome.sidePanel.open({ windowId: S.winId }).catch(() => {}); } catch (e) {}
      chrome.storage.local.set({ mailmap_open_ai: Date.now() });
      flash(tr('Choose an AI provider in the MailMap side panel → ✦ AI tab'));
    },
    topAI() { S.railCollapsed = false; S.rail = 'sugg'; S.threadKey = null; if (!S.ai || !S.ai.enabled || S.strict) { renderRail(); if (!S.strict) A.setupAI(); else flash(tr('PRD-strict mode blocks AI')); return; } renderRail(); return A.askAI(); },
    async askAI() {
      S.aiBusy = true; S.aiErr = ''; renderRail();
      try { const r = await MMAI.suggest(S.db, S.mapId); const mid = S.mapId; await MM.update((db) => { db.aiSugg = db.aiSugg || {}; db.aiSugg[mid] = r; }); flash(tr('{by} suggested {n} links', { by: r.by, n: r.links.length })); }
      catch (e) { S.aiErr = e.message; }
      S.aiBusy = false; await refresh();
    },
    view(el) { S.view = el.dataset.v; try { localStorage.setItem('mailmap_view_v6', S.view); } catch (e) {} renderCanvas(); },
    mbox: openMbox,
    pickMbox: () => $('#mboxFile').click(),
    async clearSample() { S.db = MM.emptyDb(); S.db.settings.sampleDismissed = true; await MM.save(S.db); S.mapId = null; render(); },
    filter(el) { S.filter = el.dataset.f; renderRail(); },
    thread(el) { S.railCollapsed = false; S.threadKey = el.dataset.key; S.focusMsgId = el.dataset.message || null; S.addingRole = false; render(); },
    back() { S.threadKey = null; S.focusMsgId = null; S.addingRole = false; render(); },
    async saveCustomRole() {
      const inp = $('#customRoleIn');
      const colEl = $('#customRoleCol');
      const label = inp ? inp.value.trim() : '';
      if (!label) { flash(tr('Enter a role name')); if (inp) inp.focus(); return; }
      const color = colEl ? colEl.value : '';
      const k = S.threadKey, mid = S.mapId;
      let created = null;
      await MM.update((db) => {
        created = MM.addCustomRole(db, label, color);
        if (created && k && db.threads[k]) {
          db.threads[k].roles = db.threads[k].roles || {};
          db.threads[k].roles[mid] = created.k;
        }
      });
      S.addingRole = false;
      await refresh();
      if (created) flash(tr('Role: {label}', { label: created.label }));
    },
    cancelCustomRole() { S.addingRole = false; renderRail(); const sel = $('#roleIn'); if (sel) sel.focus(); },
    async addSettingsRole() {
      const inp = $('#vSetRoleIn');
      const colEl = $('#vSetRoleCol');
      const label = inp ? inp.value.trim() : '';
      if (!label) { flash(tr('Enter a role name')); if (inp) inp.focus(); return; }
      const color = colEl ? colEl.value : '';
      let created = null;
      await MM.update((db) => { created = MM.addCustomRole(db, label, color); });
      await refresh();
      if (created) flash(tr('Role added: {label}', { label: created.label }));
    },
    async delCustomRole(el) {
      const k = el.dataset.k;
      await MM.update((db) => MM.removeCustomRole(db, k));
      await refresh();
      flash(tr('Custom role removed'));
    },
    jumpMsg(el) {
      const i = S.db.items.find((x) => x.id === el.dataset.id);
      const t = S.threadKey && S.db.threads[S.threadKey];
      if (!i || !t) return;
      S.hl = i.id;
      S.focusMsgId = findEvidenceMsgId(t, i);
      renderRail();
      focusEvidenceMessage();
    },
    focusLoggedItem(el) {
      S.hl = el.dataset.id;
      renderRail();
      const row = [...document.querySelectorAll('.rail .item[data-id]')].find((r) => r.dataset.id === S.hl);
      if (row) row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    },
    async done(el) { const id = el.closest('.item').dataset.id; await MM.update((db) => { const i = db.items.find((x) => x.id === id); if (i) { i.status = i.status === 'done' ? 'open' : 'done'; i.doneAt = i.status === 'done' ? MM.now() : null; } }); await refresh(); },
    editItem(el) { S.editingId = el.closest('.item').dataset.id; renderRail(); },
    cancelEditItem() { S.editingId = null; renderRail(); },
    vPickDue(el) { const d = $('#v_ed_due'); if (d) d.value = el.dataset.d; },
    vPickFu(el) { const f = $('#v_ed_fu'); if (f) f.value = el.dataset.d; },
    async saveEditItem(el) {
      const id = el.closest('.item').dataset.id;
      const patch = { text: $('#v_ed_text').value.trim(), type: $('#v_ed_type').value, status: $('#v_ed_status').value, owner: $('#v_ed_owner').value.trim(), due: $('#v_ed_due').value, followUp: $('#v_ed_fu').value };
      S.editingId = null;
      await MM.update((db) => { const i = db.items.find((x) => x.id === id); if (i) Object.assign(i, patch, { editedAt: MM.now() }); });
      flash(tr('Item saved')); await refresh();
    },
    async delItem(el) {
      const id = el.closest('.item').dataset.id;
      if (S.editingId === id) S.editingId = null;
      let removed = null;
      await MM.update((db) => { removed = db.items.find((x) => x.id === id) || null; db.items = db.items.filter((x) => x.id !== id); });
      await refresh();
      if (removed) flash(tr('Item deleted'), { actionLabel: tr('Undo'), onAction: async () => { await MM.update((db) => { if (!db.items.some((x) => x.id === removed.id)) db.items.push(removed); }); await refresh(); } });
    },
    async log(el) {
      const type = MM.safeType(el.dataset.t);
      const sel = S.threadKey ? selectionInRail() : null;
      const hasDraft = !!($('#railCapText') && $('#railCapText').value.trim());
      if (sel && !hasDraft) {
        const owner = $('#ownerIn') ? $('#ownerIn').value.trim() : S.capOwner;
        const due = $('#dueIn') ? $('#dueIn').value : S.capDue;
        S.capOwner = ''; S.capDue = '';
        await createLoggedItem({ type, text: sel.text, owner, due, targetKey: S.threadKey, selection: sel });
        window.getSelection().removeAllRanges();
        flash(tr('{type} logged', { type: tr((MM.TYPES[type] || MM.TYPES.note).label) }));
        return;
      }
      syncComposer();
      S.capType = type;
      renderRail();
      const b = document.querySelector(`#rail [data-act="log"][data-t="${type}"]`); if (b) b.focus();
    },
    useRailSel() {
      const sel = selectionInRail();
      if (!sel) { flash(tr('Select text inside one of the messages first')); return; }
      S.railSel = sel; S.capDraft = sel.text;
      const ta = $('#railCapText'); if (ta) { ta.value = sel.text; ta.removeAttribute('aria-invalid'); ta.removeAttribute('aria-describedby'); ta.focus(); }
      const err = $('#railLogErr'); if (err) err.hidden = true;
      const h = $('#railSelHint'); if (h) h.textContent = tr('Evidence ready');
    },
    pickRailDue(el) { S.capDue = el.dataset.d; const d = $('#dueIn'); if (d) d.value = el.dataset.d; },
    openQuickLog() { openQuickLog(); },
    closeQuickLog() { closeQuickLog(); },
    qlType(el) {
      S.qlType = MM.safeType(el.dataset.t);
      document.querySelectorAll('#quickLogDlg [data-act="qlType"]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.t === S.qlType)));
      const w = $('#qlMetaWrap'); if (w) w.hidden = !isTaskType(S.qlType);
      const ta = $('#qlText'); if (ta) ta.placeholder = logPlaceholder(S.qlType, !!($('#qlTarget') && $('#qlTarget').value));
      const sb = $('#qlSubmit'); if (sb) sb.textContent = tr('Log {type}', { type: tr((MM.TYPES[S.qlType] || MM.TYPES.note).label).toLowerCase() });
    },
    qlPickDue(el) { const d = $('#qlDue'); if (d) d.value = el.dataset.d; },
    async link() { const b = $('#linkTo').value, label = $('#linkLabel').value, a = S.threadKey; await MM.update((db) => MM.addLink(db, S.mapId, a, b, label)); await refresh(); },
    async unlink(el) { const id = el.dataset.id; await MM.update((db) => { db.links = db.links.filter((l) => l.id !== id); }); await refresh(); },
    async moveThread() {
      const k = S.threadKey; const sel = $('#moveThreadSel'); const toId = sel && sel.value;
      const tSnap = S.db.threads[k] && Object.assign({}, S.db.threads[k]);
      if (!tSnap || !toId) return;
      const fromId = S.mapId; const targetName = (S.db.maps.find((m) => m.id === toId) || {}).name || tr('map');
      let snap = null; S.threadKey = null;
      await MM.update((db) => { snap = MM.moveThreadToMap(db, tSnap, [fromId], toId, 'switched'); });
      await refresh();
      flash(tr('Switched to “{name}”', { name: targetName }), snap ? { actionLabel: tr('Undo'), onAction: async () => { S.threadKey = k; await MM.update((db) => MM.restoreThreadMove(db, tSnap, snap)); await refresh(); } } : {});
    },
    async unmap() {
      const k = S.threadKey; if (!k || !S.db.threads[k]) return;
      const impact = MM.detachImpact(S.db, k, S.mapId);
      if (impact.items.length || impact.links.length) { MMViewerModals.openDetachModal(S, k, modalDeps); return; }
      await A.confirmUnmap({ dataset: { key: k, removeItems: '0' } });
    },
    async confirmUnmap(el) {
      const k = (el && el.dataset && el.dataset.key) || S.threadKey;
      const removeItems = !!(el && el.dataset && el.dataset.removeItems === '1');
      const tSnap = S.db.threads[k] && Object.assign({}, S.db.threads[k]);
      const mapName = (map() || {}).name || tr('map');
      let snap = null;
      MMViewerModals.closeDetachModal();
      if (S.threadKey === k) S.threadKey = null;
      await MM.update((db) => { snap = MM.removeThreadFromMap(db, k, S.mapId, { exclude: true, removeItems }); });
      await refresh();
      const extra = snap && snap.removedItems && snap.removedItems.length ? ' (' + (snap.removedItems.length === 1 ? tr('{n} item removed', { n: 1 }) : tr('{n} items removed', { n: snap.removedItems.length })) + ')' : '';
      if (tSnap && snap) flash(tr('Removed from “{name}”', { name: mapName }) + extra, { actionLabel: tr('Undo'), onAction: async () => { S.threadKey = k; await MM.update((db) => MM.restoreThreadMove(db, tSnap, snap)); await refresh(); } });
    },
    closeDetach() { MMViewerModals.closeDetachModal(); },
    async startRelatedEmail() {
      const m = map(); if (!m) return;
      const t = S.threadKey ? S.db.threads[S.threadKey] : null;
      const subject = ($('#railSrSubject') ? $('#railSrSubject').value : '').trim();
      const to = ($('#railSrTo') ? $('#railSrTo').value : '').trim();
      const linkLabel = $('#railSrLabel') ? $('#railSrLabel').value : 'branched from';
      if (!subject) { flash(tr('Enter a subject for the related email')); return; }
      let intent = null;
      await MM.update((db) => {
        intent = MM.addPendingCompose(db, { mapId: m.id, account: (t && t.account) || m.account || '', subject, to, sourceThreadKey: S.threadKey, linkLabel });
      });
      if (!intent) return;
      const url = MM.composeGmailUrl({ account: intent.account, to: intent.to, subject: intent.subject });
      if (url) window.open(url, '_blank', 'noopener,noreferrer');
      await refresh();
      flash(tr('Gmail compose opened — open the sent thread in Gmail to bind it'));
    },
    mboxAll() { const q = (S.mbox.q || '').toLowerCase(); S.mbox.threads.filter((t) => !q || (t.subject + ' ' + t.participants.map((p) => p.email + ' ' + p.name).join(' ') + ' ' + t.labels.join(' ')).toLowerCase().includes(q)).slice(0, 400).forEach((t) => S.mbox.sel.add(t.key)); mboxStage(); },
    mboxNone() { S.mbox.sel.clear(); mboxStage(); },
    async mboxAdd() {
      let target = $('#mboxTarget').value; const newName = $('#mboxNewName').value.trim();
      const chosen = S.mbox.threads.filter((t) => S.mbox.sel.has(t.key));
      if (!chosen.length) return;
      const strictNow = !!(await MM.prefs()).strict;
      if (strictNow) for (const t of chosen) for (const m of t.messages || []) { delete m.snippet; delete m.cands; delete m.refs; }
      await MM.update((db) => {
        if (db.settings.sample) { Object.assign(db, MM.emptyDb()); db.settings.sampleDismissed = true; }
        if (target === '__new' || !db.maps.find((m) => m.id === target)) target = MM.createMap(db, newName || MM.normSubject(chosen[0].subject).slice(0, 40)).id;
        chosen.forEach((t) => MM.addThreadToMap(db, t, target, 'mbox import'));
        db.settings.lastMapId = target;
      });
      S.mapId = target; S.mbox = null; closeMbox(); await refresh();
    },
    openSummary(el) { openSummaryModal(el.dataset.tab); },
    summaryTab(el) {
      S.summaryTab = el.dataset.tab;
      S.summaryQuery = '';
      S.summaryOpenFilter = 'all';
      renderSummary();
      renderSummaryModal();
      const next = document.querySelector(`#summaryDlg .summary-tabs [data-tab="${CSS.escape(S.summaryTab)}"]`);
      if (next) next.focus();
    },
    summaryOpenFilter(el) { S.summaryOpenFilter = el.dataset.f || 'all'; renderSummaryModal(); },
    summaryOpenThread(el) {
      const key = el.dataset.key;
      if (!key || !S.db.threads[key]) return;
      closeSummaryModal();
      S.railCollapsed = false; S.threadKey = key; S.focusMsgId = null; S.addingRole = false; S.hl = null;
      render();
    },
    summaryOpenItem(el) {
      const i = S.db.items.find((x) => x.id === el.dataset.id);
      closeSummaryModal();
      if (!i) return;
      const tk = i.evidence && i.evidence.threadKey;
      const t = tk && S.db.threads[tk];
      S.railCollapsed = false; S.hl = i.id; S.addingRole = false;
      if (t) {
        S.threadKey = tk; S.focusMsgId = findEvidenceMsgId(t, i);
        render();
        focusEvidenceMessage();
      } else {
        S.threadKey = null; S.focusMsgId = null; S.rail = 'ledger'; S.filter = 'all';
        render();
        const row = document.querySelector(`.rail .item[data-id="${CSS.escape(i.id)}"]`);
        if (row) row.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    },
    summaryToLedger(el) {
      closeSummaryModal();
      S.railCollapsed = false; S.rail = 'ledger'; S.threadKey = null; S.focusMsgId = null;
      S.filter = el.dataset.f || 'all';
      render();
    },
    summaryToSugg() {
      closeSummaryModal();
      S.railCollapsed = false; S.rail = 'sugg'; S.threadKey = null; S.focusMsgId = null;
      render();
    },
    summaryQuickLog() { closeSummaryModal(); openQuickLog(); },
    async summaryToggleDone(el) {
      const id = el.dataset.id;
      let nextStatus = '';
      await MM.update((db) => {
        const i = db.items.find((x) => x.id === id);
        if (!i) return;
        i.status = i.status === 'done' ? 'open' : 'done';
        i.doneAt = i.status === 'done' ? MM.now() : null;
        nextStatus = i.status;
      });
      if (nextStatus) announce(nextStatus === 'done' ? tr('Marked done') : tr('Reopened'));
      await refresh();
    },
  };
  async function refresh() { S.db = await MM.load(); render(); }

  function toggleAllMessages(container, btn) {
    if (!container || !btn) return;
    const expand = btn.getAttribute('aria-expanded') !== 'true';
    for (const d of container.querySelectorAll(':scope > details')) d.open = expand;
    btn.setAttribute('aria-expanded', String(expand));
  }
  document.addEventListener('command', (e) => {
    if (e.command !== '--toggle-all') return;
    toggleAllMessages(e.target, e.source);
  }, { capture: true });
  document.addEventListener('toggle', (e) => {
    if (!e.target.matches || !e.target.matches('.msg-thread > details')) return;
    const container = e.target.parentElement;
    const btn = document.querySelector('[command="--toggle-all"][commandfor="threadMsgs"]');
    if (!container || !btn) return;
    const items = container.querySelectorAll(':scope > details');
    btn.setAttribute('aria-expanded', String(items.length > 0 && Array.prototype.every.call(items, (d) => d.open)));
  }, { capture: true });
  if (!Object.hasOwn(HTMLButtonElement.prototype, 'commandForElement')) {
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[command="--toggle-all"]');
      if (!btn) return;
      const targetId = btn.getAttribute('commandfor');
      const container = targetId ? document.getElementById(targetId) : null;
      toggleAllMessages(container, btn);
    });
  }

  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-act]');
    if (a) {
      if (a.tagName === 'A') e.preventDefault();
      if (a.tagName === 'INPUT' && (a.type === 'checkbox' || a.type === 'radio')) return;
      lastTriggerEl = a;
      const fn = A[a.dataset.act]; if (fn) Promise.resolve(fn(a)).catch((err) => flash(tr('Error: {msg}', { msg: err.message })));
      return;
    }
    const mark = e.target.closest('.mark');
    if (mark) {
      const i = S.db.items.find((x) => x.id === mark.dataset.item); if (!i) return;
      const tk = i.evidence && i.evidence.threadKey;
      const t = tk && S.db.threads[tk];
      S.railCollapsed = false; S.hl = i.id;
      if (t) {
        S.threadKey = tk; S.focusMsgId = findEvidenceMsgId(t, i);
        render();
        focusEvidenceMessage();
      } else {
        S.threadKey = null; S.focusMsgId = null; S.filter = 'all';
        render();
        const row = document.querySelector(`.rail .item[data-id="${CSS.escape(i.id)}"]`);
        if (row) row.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
      return;
    }
    const kc = e.target.closest('.kcard');
    if (kc) {
      const i = S.db.items.find((x) => x.id === kc.dataset.id);
      const tk = i && i.evidence && i.evidence.threadKey;
      const t = tk && S.db.threads[tk];
      S.railCollapsed = false; S.hl = kc.dataset.id;
      if (t) {
        S.threadKey = tk; S.focusMsgId = findEvidenceMsgId(t, i);
        render();
        focusEvidenceMessage();
      } else {
        S.threadKey = null; S.focusMsgId = null; S.filter = 'all';
        render();
        const row = document.querySelector(`.rail .item[data-id="${CSS.escape(kc.dataset.id)}"]`);
        if (row) row.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
      return;
    }
    const lane = e.target.closest('.lane');
    if (lane) { S.railCollapsed = false; S.threadKey = lane.dataset.key; S.focusMsgId = null; S.addingRole = false; if (S.view === 'connections') S.anchor = lane.dataset.key; S.hl = null; render(); }
  });
  /* kanban drag: To do / Open questions <-> Done */
  document.addEventListener('dragstart', (e) => { const c = e.target.closest && e.target.closest('.kcard'); if (c) { e.dataTransfer.setData('text/plain', c.dataset.id); e.dataTransfer.effectAllowed = 'move'; c.classList.add('dragging'); } });
  document.addEventListener('dragend', (e) => { const c = e.target.closest && e.target.closest('.kcard'); if (c) c.classList.remove('dragging'); document.querySelectorAll('.kcol.over').forEach((x) => x.classList.remove('over')); });
  document.addEventListener('dragover', (e) => { const col = e.target.closest && e.target.closest('.kcol'); if (col && ['todo', 'done', 'question'].includes(col.dataset.col)) { e.preventDefault(); col.classList.add('over'); } });
  document.addEventListener('dragleave', (e) => { const col = e.target.closest && e.target.closest('.kcol'); if (col && !col.contains(e.relatedTarget)) col.classList.remove('over'); });
  document.addEventListener('drop', async (e) => {
    const col = e.target.closest && e.target.closest('.kcol'); if (!col) return; e.preventDefault();
    const id = e.dataTransfer.getData('text/plain'); const target = col.dataset.col;
    await MM.update((db) => { const i = db.items.find((x) => x.id === id); if (!i || i.type === 'decision' || i.type === 'note') return;
      if (target === 'done') { i.status = 'done'; i.doneAt = MM.now(); }
      else if (target === 'todo') { i.status = 'open'; i.type = 'commitment'; }
      else if (target === 'question') { i.status = 'open'; i.type = 'question'; } });
    await refresh();
  });
  document.addEventListener('keydown', async (e) => {
    if (e.key === 'Escape' && isDrawerMode() && $('#mapSidebar') && $('#mapSidebar').hasAttribute('aria-modal')) {
      e.preventDefault(); closeDrawer(); return;
    }
    if (e.target && e.target.closest && e.target.closest('.summary-tabs') && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const tabs = [...document.querySelectorAll('#summaryDlg .summary-tabs [role="tab"]')];
      const idx = tabs.indexOf(e.target.closest('[role="tab"]'));
      if (idx >= 0 && tabs.length) {
        e.preventDefault();
        const next = tabs[(idx + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
        if (next) A.summaryTab(next);
        return;
      }
    }
    if (e.target && e.target.closest && e.target.closest('#mapList') && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      const btns = [...document.querySelectorAll('#mapList .map-item')];
      const idx = btns.indexOf(e.target);
      if (idx >= 0) {
        e.preventDefault();
        const next = btns[idx + (e.key === 'ArrowDown' ? 1 : -1)];
        if (next) next.focus();
        return;
      }
    }
    if (e.target && (e.target.id === 'newMapName' || e.target.id === 'newMapDomains')) {
      if (e.key === 'Enter') { e.preventDefault(); $('#newMapSave').click(); return; }
      if (e.key === 'Escape') { e.preventDefault(); $('#newMapCancel').click(); return; }
    }
    if (e.target && e.target.id === 'vMapName' && e.key === 'Enter') {
      e.preventDefault(); A.renameViewerMap().catch((err) => flash(tr('Error: {msg}', { msg: err.message }))); return;
    }
    if (e.target && e.target.id === 'customRoleIn') {
      if (e.key === 'Enter') { e.preventDefault(); A.saveCustomRole().catch((err) => flash(tr('Error: {msg}', { msg: err.message }))); return; }
      if (e.key === 'Escape') { e.preventDefault(); A.cancelCustomRole(); return; }
    }
    if (e.target && e.target.id === 'vSetRoleIn' && e.key === 'Enter') {
      e.preventDefault(); A.addSettingsRole().catch((err) => flash(tr('Error: {msg}', { msg: err.message }))); return;
    }
    const c = e.target.closest && e.target.closest('.kcard'); if (!c || (e.key !== 'Enter' && e.key !== ' ')) return; e.preventDefault();
    await MM.update((db) => { const i = db.items.find((x) => x.id === c.dataset.id); if (i && (i.type === 'commitment' || i.type === 'question')) i.status = i.status === 'done' ? 'open' : 'done'; });
    await refresh();
  });
  document.addEventListener('mousemove', (e) => {
    const tipEl = $('#tip'); const t = e.target.closest && e.target.closest('[data-tip]');
    if (!t) { tipEl.hidden = true; return; }
    tipEl.textContent = t.dataset.tip; tipEl.hidden = false;
    tipEl.style.left = Math.min(window.innerWidth - 330, e.clientX + 12) + 'px'; tipEl.style.top = (e.clientY + 14) + 'px';
  });
  document.addEventListener('input', (e) => { if (e.target.classList && e.target.classList.contains('draft-body')) {
      const id = e.target.dataset.aid; const d = ((MMViewerAudit.auditEntry(S) || {}).drafts || []).find((x) => x.id === id); if (!d) return;
      S.draftEdits[id] = e.target.value;
      const a = e.target.closest('.draft') && e.target.closest('.draft').querySelector('a[data-mailto]'); const mt = MM.draftMailto(d.to, d.subject, e.target.value);
      if (a && mt) a.setAttribute('href', mt);
      return; }
    if (e.target.id === 'mmSearch') { S.q = e.target.value; const pos = e.target.selectionStart; renderCanvas(); const q = $('#mmSearch'); q.focus(); q.setSelectionRange(pos, pos); const first = $('#canvas .lane.match'); if (first && S.q) { const c = $('#canvas'); const r = first.getBoundingClientRect(), cr = c.getBoundingClientRect(); c.scrollLeft += r.left - cr.left - c.clientWidth / 3; window.scrollBy({ top: r.top - window.innerHeight / 2, behavior: 'smooth' }); } return; }
    if (e.target.id === 'summarySearch') {
      S.summaryQuery = e.target.value;
      const pos = e.target.selectionStart;
      renderSummaryModal();
      const q = $('#summarySearch');
      if (q) { q.focus(); if (pos != null) q.setSelectionRange(pos, pos); }
      return;
    }
    if (e.target.id === 'mapSearch') { S.mapQuery = e.target.value; renderSidebar(); return; }
    if (e.target.id === 'mboxQ') { S.mbox.q = e.target.value; const pos = e.target.selectionStart; mboxStage(); const q = $('#mboxQ'); q.focus(); q.setSelectionRange(pos, pos); } });
  document.addEventListener('change', (e) => {
    if (e.target.matches('.tlist input[type=checkbox]')) { const k = e.target.dataset.k; e.target.checked ? S.mbox.sel.add(k) : S.mbox.sel.delete(k); mboxStage(); return; }
    if (e.target.id === 'roleIn') {
      const v = e.target.value, k = S.threadKey, mid = S.mapId;
      if (v === '__custom__') { S.addingRole = true; renderRail(); const inp = $('#customRoleIn'); if (inp) inp.focus(); return; }
      S.addingRole = false;
      MM.update((db) => { const t = db.threads[k]; if (t) { t.roles = t.roles || {}; t.roles[mid] = v; } }).then(refresh);
      return;
    }
    if (e.target.dataset && e.target.dataset.act && A[e.target.dataset.act]) { Promise.resolve(A[e.target.dataset.act](e.target)).catch((err) => flash(tr('Error: {msg}', { msg: err.message }))); }
  });
  $('#watchMap').onchange = async (event) => {
    const m = map();
    if (!inExt || !m) return;
    try { await MM.setMapWatch(m.id, m.account, event.target.checked); }
    catch (err) { flash(tr('Could not update watch setting: {msg}', { msg: err.message })); }
    await refresh();
  };
  $('#mboxBtn').onclick = openMbox;
  $('#mboxClose').onclick = closeMbox;
  $('#quickLogClose').onclick = closeQuickLog;
  document.addEventListener('submit', (e) => {
    const f = e.target;
    if (!f || !f.id) return;
    if (f.id === 'railLogForm') { e.preventDefault(); submitRailLog(f).catch((err) => flash(tr('Error: {msg}', { msg: err.message }))); }
    else if (f.id === 'quickLogForm') { e.preventDefault(); submitModalLog(f).catch((err) => flash(tr('Error: {msg}', { msg: err.message }))); }
  });
  document.addEventListener('input', (e) => {
    const id = e.target.id;
    if (id === 'railCapText') { S.capDraft = e.target.value; clearLogError(e.target, $('#railLogErr')); }
    else if (id === 'qlText') clearLogError(e.target, $('#qlTextErr'));
    else if (id === 'ownerIn') S.capOwner = e.target.value;
    else if (id === 'dueIn') S.capDue = e.target.value;
  });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'railLogTarget') S.logTarget = e.target.value;
    else if (e.target.id === 'dueIn') S.capDue = e.target.value;
    else if (e.target.id === 'qlTarget') { const ta = $('#qlText'); if (ta) ta.placeholder = logPlaceholder(S.qlType, !!e.target.value); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const id = e.target && e.target.id;
    if ((id === 'railCapText' || id === 'qlText') && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault(); const form = e.target.closest('form'); if (form) form.requestSubmit(); return;
    }
    if ((e.key === 'l' || e.key === 'L') && !e.metaKey && !e.ctrlKey && !e.altKey && !document.querySelector('dialog[open]') && map()) {
      const t = e.target; const tag = t && t.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
      e.preventDefault(); A.openQuickLog();
    }
  });
  wireDialogFallback($('#quickLogDlg'));
  const summaryClose = $('#summaryDlgClose');
  if (summaryClose) summaryClose.onclick = closeSummaryModal;
  const summaryDlg = $('#summaryDlg');
  if (summaryDlg) summaryDlg.addEventListener('close', () => { renderSummary(); });
  wireDialogFallback(summaryDlg);
  const detachClose = $('#detachDlgClose');
  if (detachClose) detachClose.onclick = MMViewerModals.closeDetachModal;
  wireDialogFallback($('#detachDlg'));
  const syncHubClose = $('#syncHubClose');
  if (syncHubClose) syncHubClose.onclick = () => { const dlg = $('#syncHubDlg'); if (dlg) { if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open'); } };
  wireDialogFallback($('#syncHubDlg'));
  const hubAcctSel = $('#hubAccountSelect');
  if (hubAcctSel) hubAcctSel.onchange = (e) => {
    S.accountFilter = e.target.value;
    if (S.accountFilter) {
      const match = S.db.maps.find((m) => m.account === S.accountFilter);
      if (match) S.mapId = match.id;
    }
    render();
  };
  $('#settingsBtn').onclick = () => { S.confirmDeleteMap = false; S.vault.err = ''; renderSettingsModal(); const dlg = $('#viewerSettingsDlg'); if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', ''); };
  $('#vSettingsClose').onclick = () => { const dlg = $('#viewerSettingsDlg'); if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open'); };
  wireDialogFallback($('#mboxModal'));
  wireDialogFallback($('#viewerSettingsDlg'));
  $('#mboxFile').onchange = (e) => { const f = e.target.files[0]; if (f) readMbox(f); e.target.value = ''; };
  const orderDialog = MMViewerAudit.wireOrderImportDialog(S, { $, esc, map, flash, refresh });

  $('#jsonBtn').onclick = () => $('#jsonFile').click();
  $('#jsonFile').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { const data = JSON.parse(await f.text()); const strictNow = !!(await MM.prefs()).strict; closeSummaryModal(); S.summaryQuery = ''; S.summaryOpenFilter = 'all'; await MM.update((db) => { if (db.settings.sample) Object.assign(db, MM.emptyDb(), { settings: Object.assign(MM.emptyDb().settings, { sampleDismissed: true }) }); MM.mergeImport(db, data); if (strictNow) MM.stripText(db); }); S.mapId = null; await load(); render(); flash(tr('Imported')); }
    catch (err) { flash(tr('That file is not a MailMap export')); }
    e.target.value = '';
  };
  $('#exportBtn').onclick = async () => {
    if (S.vault.locked) { flash(tr('Unlock the vault before exporting')); return; }
    const json = JSON.stringify(await MM.load(), null, 2);
    if (inExt) {
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      a.download = 'mailmap-export-' + new Date().toISOString().slice(0, 10) + '.json'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } else {
      try { await navigator.clipboard.writeText(json); flash(tr('Export copied. Paste it into a .json file to keep it.')); }
      catch (err) { flash(tr('Copy was blocked by the browser')); }
    }
  };
  $('#newMapBtn').onclick = () => { $('#newMapRow').hidden = false; $('#newMapName').focus(); };
  $('#newMapCancel').onclick = () => { $('#newMapRow').hidden = true; $('#newMapName').value = ''; $('#newMapDomains').value = ''; };
  $('#newMapSave').onclick = async () => {
    const name = $('#newMapName').value.trim(); if (!name) return;
    const domains = $('#newMapDomains').value.split(',').map((s) => s.trim()).filter(Boolean);
    const id = await MM.update((db) => MM.createMap(db, name, { domains, keywords: [] }).id);
    closeSummaryModal();
    S.summaryQuery = ''; S.summaryOpenFilter = 'all';
    S.mapId = id; S.threadKey = null; S.hl = null; S.focusMsgId = null; S.addingRole = false; S.stageFilter = null; S.confirmDeleteMap = false;
    S.capDraft = ''; S.capOwner = ''; S.capDue = ''; S.logTarget = ''; S.railSel = null;
    $('#newMapRow').hidden = true; $('#newMapName').value = ''; $('#newMapDomains').value = '';
    if (inExt) { try { history.replaceState(null, '', '#' + S.mapId); } catch (err) {} }
    if (isDrawerMode()) closeDrawer();
    await refresh();
  };
  /* drag empty canvas space to pan */
  let pan = null;
  $('#canvas').addEventListener('pointerdown', (e) => {
    if (!ZOOMABLE.includes(S.view) || e.button !== 0 || e.target.closest('.lane, .mark, [data-act], a, button, input, select')) return;
    pan = { x: e.clientX, y: e.clientY, sl: $('#canvas').scrollLeft, sy: window.scrollY, moved: false }; $('#canvas').classList.add('panning');
  });
  window.addEventListener('pointermove', (e) => { if (!pan) return; const dx = e.clientX - pan.x, dy = e.clientY - pan.y; if (Math.abs(dx) + Math.abs(dy) > 3) pan.moved = true; $('#canvas').scrollLeft = pan.sl - dx; window.scrollTo(window.scrollX, pan.sy - dy); });
  window.addEventListener('pointerup', () => { if (pan) { $('#canvas').classList.remove('panning'); pan = null; } });
  $('#canvas').addEventListener('wheel', (e) => { if (!ZOOMABLE.includes(S.view) || !(e.ctrlKey || e.metaKey)) return; e.preventDefault(); setZoom((S.zoom[S.view] || 1) * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); }, { passive: false });

  let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(renderCanvas, 120); });
  window.addEventListener('hashchange', () => { const h = safeDecode(location.hash.slice(1)); if (S.db.maps.find((m) => m.id === h)) { S.mapId = h; render(); } });
  /* Interface language: prefs.lang is the single source (shared with the side panel); static markup re-translates here, JS-rendered views on render(). */
  function applyLang(prefs) {
    const lang = MMi18n.setLang(prefs && prefs.lang);
    document.documentElement.lang = lang;
    MMi18n.apply(document);
    const aiTop = $('#aiTop'); if (aiTop) { aiTop.textContent = tr('✦ Ask AI'); aiTop.title = tr('AI suggestions for this map (off by default; choose Claude, Gemini, Gemini Nano or Vertex AI)'); }
    for (const l of ['en', 'vi']) $('#vLang' + (l === 'en' ? 'En' : 'Vi')).setAttribute('aria-pressed', String(lang === l));
  }
  for (const l of ['en', 'vi']) $('#vLang' + (l === 'en' ? 'En' : 'Vi')).onclick = async () => { await MM.setPrefs({ lang: l }); applyLang(await MM.prefs()); render(); };
  MM.theme.onChange((m) => { S.theme = m; MM.theme.apply(m); if ($('#viewerSettingsDlg').open) renderSettingsModal(); });

  globalThis.MMHub = MMViewerSync.createHubApi(S, { announce, render });

  (async () => { S.theme = await MM.theme.load(); MM.theme.apply(S.theme); const prefs0 = await MM.prefs(); applyLang(prefs0); S.strict = !!prefs0.strict; self.__mmStrict = S.strict; initDrawer(); await load(); if (inExt) chrome.storage.onChanged.addListener((c) => { if (c.mailmap_prefs_v1) { applyLang(c.mailmap_prefs_v1.newValue); S.strict = !!(c.mailmap_prefs_v1.newValue || {}).strict; if (S.strict && orderDialog && orderDialog.open) orderDialog.close(); self.__mmStrict = S.strict; memo = null; render(); } }); if (MMAI.available) { S.ai = await MMAI.settings(); try { S.winId = (await chrome.windows.getCurrent()).id; } catch (e) {} const tb = document.createElement('button'); tb.id = 'aiTop'; tb.dataset.act = 'topAI'; tb.textContent = tr('✦ Ask AI'); tb.title = tr('AI suggestions for this map (off by default; choose Claude, Gemini, Gemini Nano or Vertex AI)'); const ex = $('#exportBtn'); ex.parentNode.insertBefore(tb, ex); chrome.storage.onChanged.addListener(async (c) => { if (c.mailmap_ai_v1) { S.ai = await MMAI.settings(); render(); } }); } render(); })();
})();

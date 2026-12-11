/* MailMap side panel */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = MM.esc;
  const tr = MMi18n.t; // plain text (toasts, attributes set via DOM)
  const te = (k, p) => esc(tr(k, p)); // HTML-escaped, for template literals
  const S = { db: MM.emptyDb(), view: 'thread', tabId: null, thread: null, selection: null,
    mapId: null, capType: 'decision', editing: null, confirmDelete: false, confirmDetach: null, draft: '',
    capOwner: '', capDue: '', newMapDraft: '', lastRenderedThreadKey: null, mapSwitchOpen: false, startRelatedOpen: false, theme: 'system',
    vault: { available: false, enabled: false, locked: false, err: '' },
    mmFit: true, mmShowItems: false, mmFold: new Set(), mmOpen: new Set(), addingRoleFor: null };

  /* ---------- data plumbing ---------- */
  async function refreshDb() {
    S.vault = Object.assign({ available: false, enabled: false, locked: false, err: '' }, MM.vault ? await MM.vault.status() : {});
    try {
      S.db = await MM.load();
    } catch (e) {
      if (e && e.code === 'vault_locked') {
        S.vault.enabled = true; S.vault.locked = true; S.db = MM.emptyDb(); S.mapId = null;
        return;
      }
      throw e;
    }
    if (!S.mapId || !S.db.maps.find((m) => m.id === S.mapId)) S.mapId = S.db.settings.lastMapId || (S.db.maps[0] && S.db.maps[0].id) || null;
  }
  function lockSidepanelVault() {
    if (MM.vault) MM.vault.lock();
    S.vault.enabled = true; S.vault.locked = true; S.vault.err = '';
    S.db = MM.emptyDb(); S.mapId = null;
    const dlg = $('#spSettingsDlg'); if (dlg) { if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open'); }
    render();
  }
  MM.storage.onChange((db) => { S.db = db; render(); }, lockSidepanelVault);

  const isGmail = (t) => t && /^https:\/\/mail\.google\.com\//.test(t.url || '');
  // Prefer the active tab; if it isn't Gmail (e.g. you're on the Full map), use the most recent Gmail tab.
  async function activeGmailTab() {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (isGmail(tab)) return tab;
    const all = await chrome.tabs.query({ url: 'https://mail.google.com/*' });
    all.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    return all[0] || null;
  }
  async function inject(tabId) {
    try { await chrome.scripting.executeScript({ target: { tabId }, files: ['i18n.js', 'i18n-vi.js', 'dates.js', 'scan.js', 'extract.js', 'content.js'] }); return true; } catch (e) { S.injectError = e.message; return false; }
  }
  function askTab(tabId) {
    return new Promise((res) => chrome.tabs.sendMessage(tabId, { type: 'mm:get' }, (r) => { void chrome.runtime.lastError; res(r || null); }));
  }
  async function refreshThread() {
    const prevKey = S.thread && S.thread.key;
    const tab = await activeGmailTab();
    S.tabId = tab ? tab.id : null;
    if (!tab) { S.thread = null; S.account = null; S.selection = null; S.status = 'nogmail'; return; }
    let r = await askTab(tab.id);
    if (!r) { await inject(tab.id); await new Promise((ok) => setTimeout(ok, 300)); r = await askTab(tab.id); }
    S.account = r && r.account;
    S.thread = r && r.thread; S.selection = r && r.selection; S.diag = r && r.diag; S.rows = (r && r.rows) || []; S.query = r && r.query;
    S.status = !r ? 'noscript' : S.thread ? 'ok' : S.rows.length ? 'list' : (r.diag && (r.diag.looksLikeThread || r.diag.h2)) ? 'unreadable' : 'inbox';
    const nextKey = S.thread && S.thread.key;
    if (nextKey !== prevKey) {
      S.newMapDraft = ''; S.mapSwitchOpen = false; S.startRelatedOpen = false; S.confirmDetach = null;
      if (nextKey) {
        const st = S.db.threads[nextKey];
        const visIds = new Set(maps().map((m) => m.id));
        const mids = ((st && st.mapIds) || []).filter((id) => visIds.has(id));
        if (mids.length && !mids.includes(S.mapId)) {
          S.mapId = mids.includes(S.db.settings.lastMapId) ? S.db.settings.lastMapId : mids[0];
        }
      }
    }
    if (S.status === 'list' && S.query) { // a search started from Full map → Suggestions: target that map
      const { mailmap_pending_search: ps } = await chrome.storage.local.get('mailmap_pending_search');
      if (ps && Date.now() - ps.at < 15 * 60e3 && ps.q.replace(/\s+/g, ' ').trim() === S.query.replace(/\s+/g, ' ').trim()) { S.listMap = ps.mapId; S.searchFor = ps.mapId; S.listSelFor = null; chrome.storage.local.remove('mailmap_pending_search'); }
    }
  }
  async function grabSelection() {
    if (!S.tabId) return null;
    const r = await askTab(S.tabId);
    if (r && r.thread) S.thread = r.thread;
    return r && r.selection;
  }

  chrome.runtime.onMessage.addListener((m, sender) => {
    if (!sender || sender.id !== chrome.runtime.id || !m) return;
    if (m.type === 'mm:threadChanged' && m.tabId === S.tabId) { S.editing = null; refreshThread().then(render); }
    else if (m.type === 'mm:vaultLocked') { lockSidepanelVault(); }
  });
  chrome.tabs.onActivated.addListener(async () => { await refreshThread(); render(); });
  chrome.tabs.onUpdated.addListener(async (id, info) => { if (info.status === 'complete') { await refreshThread(); render(); } });

  /* ---------- helpers ---------- */
  const mapById = (id) => S.db.maps.find((m) => m.id === id);
  const acct = () => (S.thread && S.thread.account) || S.account;
  const maps = () => MM.mapsFor(S.db, acct());
  const stored = () => S.thread && S.db.threads[S.thread.key];
  const isoDay = (offset) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
  function dueState(i) {
    if (!i.due || i.status === 'done') return '';
    const days = (new Date(i.due + 'T23:59:59') - new Date()) / 864e5;
    return days < 0 ? 'overdue' : days < 3 ? 'soon' : '';
  }

  /* ---------- Toast notifications (popover="manual" + hover/focus pause + Undo) ---------- */
  let lastTriggerEl = null;
  function dismissToast(el) {
    if (!el || !el.parentNode) return;
    if (typeof el.hidePopover === 'function') { try { el.hidePopover(); } catch (e) {} }
    el.remove();
  }
  function toast(t, opts = {}) {
    if (document.querySelector('dialog[open]')) return;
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
    dialog.addEventListener('click', (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside = rect.top <= event.clientY && event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX && event.clientX <= rect.left + rect.width;
      if (!inside) dialog.close();
    });
  }

  const openUrl = (url) => { const safe = MM.safeGmailUrl(url); if (!safe) return; if (S.tabId) chrome.tabs.update(S.tabId, { url: safe }); else chrome.tabs.create({ url: safe }); };

  /* ---------- views ---------- */
  const viewDeps = { mapById, acct, maps, stored, isoDay, dueState, render };
  const threadView = () => MMSidepanelViews.threadView(S, viewDeps);
  const mapView = () => MMSidepanelViews.mapView(S, viewDeps);
  const aiView = () => MMSidepanelViews.aiView(S);
  const refreshMindmapPreview = () => MMSidepanelViews.refreshMindmapPreview(S, viewDeps);
  const renderSettingsModal = () => MMSidepanelViews.renderSettingsModal(S);

  function render() {
    const curKey = S.thread ? S.thread.key : null;
    if (S.lastRenderedThreadKey === curKey) {
      const keepDraft = $('#capText'); if (keepDraft) S.draft = keepDraft.value;
      const keepOwner = $('#capOwner'); if (keepOwner) S.capOwner = keepOwner.value;
      const keepDue = $('#capDue'); if (keepDue) S.capDue = keepDue.value;
      const keepNew = $('#newMap'); if (keepNew) S.newMapDraft = keepNew.value;
    } else {
      S.draft = ''; S.capOwner = ''; S.capDue = ''; S.newMapDraft = ''; S.mapSwitchOpen = false;
    }

    const listMode = !S.thread && S.status === 'list';
    $('#tabThread').textContent = listMode ? tr('Import · {n}', { n: S.rows.length }) : tr('This thread');
    $('#tabThread').setAttribute('aria-selected', S.view === 'thread');
    $('#tabMap').setAttribute('aria-selected', S.view === 'map');
    $('#tabAI').setAttribute('aria-selected', S.view === 'ai');

    const pill = $('#spMapPill');
    if (S.vault.locked) {
      if (pill) pill.hidden = true;
      $('#main').innerHTML = `<section class="card stack" id="spVaultUnlockCard">
        <h3>${te('MailMap vault is locked')}</h3>
        <div class="small muted">${te('Enter your passphrase to unlock local maps and thread context.')}</div>
        <form id="spVaultUnlockForm" class="stack">
          <input id="spVaultUnlockPass" type="password" autocomplete="current-password" placeholder="${te('Enter vault passphrase')}" aria-label="${te('Vault passphrase')}">
          <div class="row"><button type="button" class="primary" data-act="spVaultUnlock">${te('Unlock vault')}</button></div>
          <div id="spVaultUnlockErr" class="field-err" role="alert"${S.vault.err ? '' : ' hidden'}>${esc(S.vault.err)}</div>
        </form>
      </section>`;
      const uf = $('#spVaultUnlockForm');
      if (uf) uf.onsubmit = (e) => { e.preventDefault(); A.spVaultUnlock(); };
      S.lastRenderedThreadKey = curKey;
      if ($('#spSettingsDlg').open) renderSettingsModal();
      return;
    }
    const activeMap = mapById(S.mapId) || maps()[0];
    if (pill && activeMap) {
      pill.hidden = false;
      pill.title = activeMap.name;
      pill.innerHTML = `<span class="dot" style="background:${MM.safeColor(activeMap.color)}"></span><span>${esc(activeMap.name)}</span>`;
    } else if (pill) {
      pill.hidden = true;
    }

    $('#main').innerHTML = S.view === 'thread' ? threadView() : S.view === 'ai' ? aiView() : mapView();
    S.lastRenderedThreadKey = curKey;
    if ($('#spSettingsDlg').open) renderSettingsModal();
  }

  async function addThreadTarget(targetId, how) {
    if (!targetId || !S.thread) return;
    const tSnap = Object.assign({}, S.thread);
    S.mapId = targetId; S.mapSwitchOpen = false; S.newMapDraft = '';
    const inp = $('#newMap'); if (inp) inp.value = '';
    let mapName = '';
    await MM.update((db) => {
      MM.addThreadToMap(db, tSnap, targetId, how);
      const m = db.maps.find((x) => x.id === targetId);
      mapName = m ? m.name : '';
    });
    toast(mapName ? tr('Added to “{name}”', { name: mapName }) : tr('Added'));
  }

  async function switchThreadTarget(targetId, how) {
    if (!targetId || !S.thread) return;
    const st = stored();
    const fromIds = st ? st.mapIds.slice() : [];
    const prevMapId = S.mapId;
    const tSnap = Object.assign({}, S.thread);
    S.mapId = targetId; S.mapSwitchOpen = false; S.newMapDraft = '';
    const inp = $('#newMap'); if (inp) inp.value = '';
    let snap = null, mapName = '';
    await MM.update((db) => {
      snap = MM.moveThreadToMap(db, tSnap, fromIds, targetId, how || 'switched');
      const m = db.maps.find((x) => x.id === targetId);
      mapName = m ? m.name : '';
    });
    toast(mapName ? tr('Switched to “{name}”', { name: mapName }) : tr('Switched'), snap ? {
      actionLabel: tr('Undo'),
      onAction: async () => {
        S.mapId = prevMapId;
        await MM.update((db) => MM.restoreThreadMove(db, tSnap, snap));
      },
    } : {});
  }

  /* ---------- actions ---------- */
  const A = {
    addTo(el) { return addThreadTarget(el.dataset.map, 'suggested'); },
    alsoAddTo(el) { return addThreadTarget(el.dataset.map, 'suggested'); },
    addSel() { return addThreadTarget($('#addSel') && $('#addSel').value, 'manual'); },
    alsoAddSel() { return addThreadTarget($('#addSel') && $('#addSel').value, 'manual'); },
    switchTo(el) { return switchThreadTarget(el.dataset.map, 'switched'); },
    switchSel() { return switchThreadTarget($('#addSel') && $('#addSel').value, 'switched'); },
    async newMap() {
      const inp = $('#newMap');
      const name = inp ? inp.value.trim() : '';
      const st = stored();
      const curMapIds = st ? st.mapIds.slice() : [];
      if (curMapIds.length && !name) { toast(tr('Enter a map name')); if (inp) inp.focus(); return; }
      S.newMapDraft = '';
      if (inp) inp.value = '';
      const tSnap = Object.assign({}, S.thread);
      const prevMapId = S.mapId;
      if (curMapIds.length) {
        S.mapSwitchOpen = false;
        let created = null, snap = null;
        await MM.update((db) => {
          created = MM.createMap(db, name.slice(0, 60), { domains: [], keywords: MM.extractIds(MM.normSubject(tSnap.subject)) });
          if (tSnap.account) created.account = String(tSnap.account).toLowerCase();
          snap = MM.moveThreadToMap(db, tSnap, curMapIds, created.id, 'manual');
          if (snap) snap.deleteCreatedMapId = created.id;
        });
        if (created) S.mapId = created.id;
        toast(created ? tr('Moved to new map “{name}”', { name: created.name }) : tr('Map created'), snap ? {
          actionLabel: tr('Undo'),
          onAction: async () => {
            S.mapId = prevMapId;
            await MM.update((db) => MM.restoreThreadMove(db, tSnap, snap));
          },
        } : {});
        return;
      }
      const m = await MM.update((db) => { const m = MM.createMapFromThread(db, tSnap, name); S.mapId = m.id; return m; });
      S.mapSwitchOpen = false;
      toast(m.rules.keywords.length ? tr('Map created. Threads mentioning {keywords} join it when you open them.', { keywords: m.rules.keywords.join(' / ') }) : tr('Map created'));
    },
    openMapTab(el) { S.mapId = el.dataset.map; S.view = 'map'; render(); },
    async searchRelated(el) {
      const q = $('#relQ').value.trim(); if (!q || !S.tabId) return;
      const tab = await chrome.tabs.get(S.tabId).catch(() => null);
      if (!tab || !isGmail(tab)) { toast(tr('Open Gmail first')); return; }
      S.relQ = q; S.relFor = S.thread.key; S.searchFor = el.dataset.map; S.listMap = el.dataset.map;
      const base = tab.url.split('#')[0];
      await chrome.tabs.update(S.tabId, { url: base + '#search/' + encodeURIComponent(q).replace(/%20/g, '+') });
    },
    async resolveBy(el) { const id = el.closest('.item').dataset.id, mid = el.dataset.mid; await MM.update((db) => { const i = db.items.find((x) => x.id === id); if (!i) return; const t = i.evidence && db.threads[i.evidence.threadKey]; const m = ((t && t.messages) || []).find((x) => x.id === mid) || {};
      i.status = 'done'; i.doneAt = MM.now(); i.resolvedBy = { messageId: mid, from: m.from, date: m.date, at: MM.now() }; }); toast(tr('Resolved, with the reply as evidence')); },
    async stillWaiting(el) { const id = el.closest('.item').dataset.id, d = el.dataset.date; await MM.update((db) => { const i = db.items.find((x) => x.id === id); if (i) i.reviewedAt = d; }); toast(tr('Still waiting')); },
    watchMap(el) { return MM.setMapWatch(el.dataset.map, acct(), el.checked); },
    async setStrict(el) { const on = el.checked; await MM.setPrefs({ strict: on }); if (on) { await MM.update((db) => MM.stripText(db)); await MMAI.saveSettings(Object.assign(await MMAI.settings(), { enabled: false })); S.ai = await MMAI.settings(); } S.prefs = await MM.prefs(); toast(on ? tr('PRD-strict mode: no email text, no AI') : tr('Personal mode: email text read on this computer')); render(); },
    wipe() { S.confirmWipe = true; render(); },
    wipeNo() { S.confirmWipe = false; render(); },
    async wipeYes() { S.confirmWipe = false; await MM.wipeAll();
      // give back the optional network and notification permissions granted for AI and reminders
      try { const opt = chrome.runtime.getManifest(); await chrome.permissions.remove({ origins: opt.optional_host_permissions || [], permissions: opt.optional_permissions || [] }); } catch (e) {}
      try { await chrome.storage.session.clear(); } catch (e) {} for (const a of await chrome.alarms.getAll()) if (a.name.startsWith('mm:fu:')) await chrome.alarms.clear(a.name); chrome.action.setBadgeText({ text: '' }).catch(() => {}); S.mapId = null; S.ai = await MMAI.settings(); S.prefs = await MM.prefs(); S.theme = 'system'; MM.theme.apply('system'); await refreshDb(); toast(tr('All MailMap data deleted from this browser')); render(); },
    async addFound(el) {
      const x = S.found[+el.dataset.i]; const t = S.thread; const mapId = el.dataset.map; if (!x) return;
      await MM.update((db) => { MM.upsertThread(db, t); MM.addItem(db, { mapId, type: x.type, text: x.text, owner: x.owner, due: x.due, candId: x.id, source: x.source,
        evidence: { threadKey: t.key, messageId: x.messageId, quote: x.unverified ? '' : x.text, from: x.from, date: x.date, url: t.url, capturedAt: MM.now() } }); db.settings.lastMapId = mapId; });
      toast(tr('{label} added', { label: tr(x.type === 'commitment' ? (x.kind === 'deadline' ? 'Deadline' : 'Task') : (MM.TYPES[MM.safeType(x.type)] || MM.TYPES.note).label) }));
    },
    async dismissFound(el) {
      const x = S.found[+el.dataset.i]; if (!x) return;
      await MM.update((db) => { db.dismissed = db.dismissed || []; if (!db.dismissed.includes(x.id)) db.dismissed.push(x.id); });
      toast(tr('Suggestion dismissed'), { actionLabel: tr('Undo'), onAction: async () => { await MM.update((db) => { db.dismissed = (db.dismissed || []).filter((d) => d !== x.id); }); } });
    },
    async restoreDismissed(el) {
      const id = el.dataset.id;
      await MM.update((db) => { db.dismissed = (db.dismissed || []).filter((d) => d !== id); });
      toast(tr('Suggestion restored'));
    },
    async aiRead() {
      S.aiBusy = true; S.aiErr = ''; render();
      try {
        const r = await new Promise((ok) => chrome.tabs.sendMessage(S.tabId, { type: 'mm:bodies' }, (x) => { void chrome.runtime.lastError; ok(x); }));
        const t = S.thread;
        if (!t || !r || r.key !== t.key) throw new Error(tr('The thread on screen changed. Open the thread again, then ask.'));
        const res = await MMAI.readThread(t, r.messages);
        await MM.update((db) => { MM.upsertThread(db, t); db.aiItems = db.aiItems || {}; db.aiItems[t.key] = res.items; });
        toast(tr('{by} found {n} items', { by: res.by, n: res.items.length }));
      } catch (e) { S.aiErr = e.message; }
      S.aiBusy = false; render();
    },
    useQuery(el) { $('#relQ').value = el.dataset.q; return A.searchRelated(el); },
    async acceptSugg(el) { const mid = S.mapId; await MM.update((db) => MM.addLink(db, mid, el.dataset.a, el.dataset.b, el.dataset.label)); toast(tr('Linked')); },
    async dismissSugg(el) { const id = el.dataset.id; await MM.update((db) => { db.dismissed = db.dismissed || []; if (!db.dismissed.includes(id)) db.dismissed.push(id); }); },
    async saveAI() {
      const on = $('#aiOn').checked; const cur = await MMAI.settings(); const p = S.aiPick || cur.provider;
      const next = MMAI.normalize(cur); next.enabled = on; next.provider = p;
      const kEl = $('#aiKey'); const v = kEl ? kEl.value.trim() : ''; if (kEl && v && !v.startsWith('••••')) next.keys[p] = v;
      const mEl = $('#aiModel'); if (mEl && mEl.value.trim()) next.models[p] = mEl.value.trim();
      if (p === 'vertex') { next.vertex.project = $('#vxProject').value.trim(); next.vertex.location = $('#vxLoc').value.trim() || 'global'; }
      if (p !== 'nano' && !MMAI.isValidModel(next.models[p])) { toast(tr('Invalid model ID')); return; }
      if (p === 'vertex') {
        if (!MMAI.isValidLocation(next.vertex.location)) { toast(tr('Invalid Vertex AI location')); return; }
        if (!MMAI.isValidProject(next.vertex.project)) { toast(tr('Invalid Google Cloud project ID')); return; }
      }
      if (on && p !== 'nano' && !(await MMAI.requestPermission(next))) { toast(tr('MailMap needs permission to reach {host}', { host: MMAI.originFor(next).slice(8, -2) })); return; }
      if (on && p !== 'nano' && !next.keys[p]) { toast(tr('Paste your key first')); return; }
      if (on && p === 'vertex' && next.keys.vertex.startsWith('ya29.') && !next.vertex.project) { toast(tr('Add your Google Cloud project ID')); return; }
      if (on && p === 'nano') { const st = await MMAI.nanoStatus(); S.nano = st; if (st === 'unavailable' || st === 'unsupported' || st === 'brave') { toast(st === 'brave' ? tr('Gemini Nano is disabled by default in Brave. Pick another provider.') : tr('Gemini Nano is not available here. Pick another provider.')); render(); return; } }
      await MMAI.saveSettings(next); S.ai = await MMAI.settings(); S.aiPick = null; S.aiErr = '';
      toast(on ? tr('AI on: {label}', { label: MMAI.label(S.ai) }) : tr('AI off')); render();
    },
    async clearAI() { const cur = await MMAI.settings(); const p = S.aiPick || cur.provider; cur.keys[p] = ''; if (p === cur.provider) cur.enabled = false; await MMAI.saveSettings(cur); S.ai = await MMAI.settings(); toast(tr('Key removed')); render(); },
    async aiRows() {
      const target = S.listMap; S.aiBusy = true; S.aiErr = ''; render();
      try {
        const r = await MMAI.suggest(S.db, target, S.rows);
        S.aiAdd = { map: target, by: Object.fromEntries(r.add.map((x) => [x.key, x])) };
        await MM.update((db) => { db.aiSugg = db.aiSugg || {}; const prev = db.aiSugg[target] || {}; db.aiSugg[target] = Object.assign({}, prev, { at: r.at, model: r.model, by: r.by, links: r.links, roles: r.roles, queries: r.queries }); });
        toast(tr('{by} picked {n} of {total}', { by: r.by, n: r.add.length, total: S.rows.length }));
      } catch (e) { S.aiErr = e.message; }
      S.aiBusy = false; render();
    },
    selAll() { S.rows.forEach((r) => { S.listSel[r.key] = true; }); render(); },
    selNone() { S.listSel = {}; render(); },
    selAI() { const ai = S.aiAdd && S.aiAdd.map === S.listMap ? S.aiAdd.by : {}; S.rows.forEach((r) => { if (ai[r.key]) S.listSel[r.key] = true; }); render(); },
    async addRows() {
      const account = S.account;
      const target = S.listMap; const pick = S.rows.filter((r) => S.listSel[r.key]);
      await MM.update((db) => {
        for (const r of pick) {
          const aiR = S.aiAdd && S.aiAdd.map === target && S.aiAdd.by[r.key];
          const role = (S.listRole || {})[r.key] || (aiR && aiR.role) || MM.guessRole(r);
          const prev = db.threads[r.key];
          if (prev?.account && account && prev.account !== account) continue;
          const t = prev ? { key: r.key } : { key: r.key, account, subject: r.subject, url: r.url, participants: r.participants,
            messages: [{ id: 'c:list:' + r.key, from: (r.participants[0] || {}).email, fromName: (r.participants[0] || {}).name, date: r.date, snippet: S.prefs && S.prefs.strict ? '' : r.snippet, collapsed: true }] };
          MM.addThreadToMap(db, t, target, S.query ? 'search: ' + S.query.slice(0, 40) : 'list');
          db.threads[r.key].roles[target] = role;
          if (!prev) db.threads[r.key].preview = true;
        }
      });
      S.listSel = {}; S.searchFor = null; toast(tr('{n} added to “{name}”', { n: pick.length, name: (mapById(target) || {}).name }));
    },
    async unmap(el) {
      const mapId = el.dataset.map;
      if (!S.thread || !mapId) return;
      const impact = MM.detachImpact(S.db, S.thread.key, mapId);
      if (impact.items.length || impact.links.length) {
        S.confirmDetach = { mapId, threadKey: S.thread.key };
        render();
        return;
      }
      await A.confirmUnmap({ dataset: { map: mapId, removeItems: '0' } });
    },
    cancelUnmap() {
      S.confirmDetach = null;
      render();
    },
    async confirmUnmap(el) {
      const mapId = el.dataset.map;
      if (!S.thread || !mapId) return;
      const removeItems = el.dataset.removeItems === '1';
      S.confirmDetach = null;
      const tSnap = Object.assign({}, S.thread);
      const prevMapId = S.mapId;
      let snap = null, mapName = '';
      await MM.update((db) => {
        const m = db.maps.find((x) => x.id === mapId);
        mapName = m ? m.name : '';
        snap = MM.removeThreadFromMap(db, tSnap.key, mapId, { exclude: true, removeItems });
        if (S.mapId === mapId) {
          const rest = (db.threads[tSnap.key] && db.threads[tSnap.key].mapIds) || [];
          S.mapId = rest[0] || db.settings.lastMapId || (db.maps[0] && db.maps[0].id) || null;
        }
      });
      const nRem = snap && snap.removedItems ? snap.removedItems.length : 0;
      const extra = nRem ? ' ' + (nRem === 1 ? tr('({n} item removed)', { n: nRem }) : tr('({n} items removed)', { n: nRem })) : '';
      toast(mapName ? tr('Removed from “{name}”', { name: mapName }) + extra : tr('Removed from map'), snap ? {
        actionLabel: tr('Undo'),
        onAction: async () => {
          S.mapId = prevMapId;
          await MM.update((db) => MM.restoreThreadMove(db, tSnap, snap));
        },
      } : {});
    },
    async startRelatedEmail(el) {
      const mapId = (el && el.dataset && el.dataset.map) || S.mapId;
      const subject = ($('#srSubject') ? $('#srSubject').value : '').trim();
      const to = ($('#srTo') ? $('#srTo').value : '').trim();
      const linkLabel = $('#srLabel') ? $('#srLabel').value : 'branched from';
      if (!subject) { toast(tr('Enter a subject for the related email')); return; }
      let intent = null;
      await MM.update((db) => {
        intent = MM.addPendingCompose(db, { mapId, account: acct(), subject, to, sourceThreadKey: S.thread ? S.thread.key : null, linkLabel });
      });
      if (!intent) { toast(tr('Could not record compose intent')); return; }
      S.startRelatedOpen = false;
      const url = MM.composeGmailUrl({ account: intent.account, to: intent.to, subject: intent.subject });
      if (url && typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.create) chrome.tabs.create({ url });
      toast(tr('Gmail compose opened — open the sent thread to bind it'));
    },
    async bindPendingCompose(el) {
      const id = el && el.dataset && el.dataset.id;
      if (!id || !S.thread) return;
      const tSnap = Object.assign({}, S.thread);
      const prevMapId = S.mapId;
      let res = null, mapName = '';
      await MM.update((db) => {
        res = MM.bindPendingCompose(db, id, tSnap);
        const m = res && db.maps.find((x) => x.id === res.intent.mapId);
        mapName = m ? m.name : '';
      });
      if (!res) { toast(tr('Could not bind email')); return; }
      S.mapId = res.intent.mapId;
      toast(mapName ? tr('Bound to “{name}”', { name: mapName }) : tr('Bound to map'), {
        actionLabel: tr('Undo'),
        onAction: async () => {
          S.mapId = prevMapId;
          await MM.update((db) => {
            MM.removeThreadFromMap(db, tSnap.key, res.intent.mapId, { exclude: false });
            if (res.link) db.links = db.links.filter((l) => l.id !== res.link.id);
            db.pendingComposes = db.pendingComposes || [];
            db.pendingComposes.push(res.intent);
          });
        },
      });
    },
    async cancelPendingCompose(el) {
      const id = el && el.dataset && el.dataset.id;
      if (!id) return;
      await MM.update((db) => MM.cancelPendingCompose(db, id));
      toast(tr('Pending compose dismissed'));
    },
    goThread() { S.view = 'thread'; render(); },
    goAI() { S.view = 'ai'; S.aiPick = null; render(); if (S.ai && S.ai.provider === 'nano' && !S.nano) checkNano(); },
    aiPick(el) { S.aiPick = el.value; render(); if (el.value === 'nano') checkNano(); },
    async setTheme(el) { S.theme = await MM.theme.save(el.value); renderSettingsModal(); },
    async nanoDownload() { S.nanoBusy = tr('Downloading Gemini Nano… keep this panel open.'); render();
      try { S.nano = await MMAI.prepareNano((f) => { S.nanoBusy = tr('Downloading Gemini Nano… {pct}%', { pct: Math.round((f || 0) * 100) }); const n = $('#aiCard .stack + .stack .small'); if (n) n.textContent = S.nanoBusy; }); }
      catch (e) { toast(e.message); S.nano = await MMAI.nanoStatus(); }
      S.nanoBusy = ''; render(); },
    openGmail() { chrome.tabs.create({ url: 'https://mail.google.com/mail/u/0/#inbox' }); },
    async reloadGmail() { if (S.tabId) { await chrome.tabs.reload(S.tabId); setTimeout(async () => { await refreshThread(); render(); }, 2500); } },
    async copyDiag() {
      const tab = S.tabId ? await chrome.tabs.get(S.tabId).catch(() => null) : null;
      let tabHost = null; try { if (tab && tab.url) tabHost = new URL(tab.url).host; } catch (e) {}
      const text = 'MailMap diagnostics ' + chrome.runtime.getManifest().version + '\n' + JSON.stringify({ status: S.status, diag: S.diag, injectError: S.injectError, ua: navigator.userAgent, tabHost }, null, 1);
      try { await navigator.clipboard.writeText(text); toast(tr('Diagnostics copied')); } catch (e) { toast(tr('Copy blocked')); }
    },
    capType(el) { S.capType = el.dataset.t; render(); },
    pickCapDue(el) { S.capDue = el.dataset.d; const d = $('#capDue'); if (d) d.value = el.dataset.d; },
    pickDue(el) { const d = $('#ed_due'); if (d) d.value = el.dataset.d; },
    pickFu(el) { const f = $('#ed_fu'); if (f) f.value = el.dataset.d; },
    async pickMapColor(el) { const c = MM.safeColor(el.dataset.c); await MM.update((db) => { const m = db.maps.find((x) => x.id === S.mapId); if (m) m.color = c; }); },
    async useSel() {
      const s = await grabSelection();
      if (!s) { toast(tr('Select some text in the email first')); return; }
      S.selection = s; $('#capText').value = s.text; S.draft = s.text; $('#selHint').textContent = tr('Selection ready as evidence');
    },
    async capture() {
      const text = $('#capText').value.trim(); if (!text) { toast(tr('Write or select the text first')); return; }
      const fresh = await grabSelection();
      const matches = (x) => x && x.text && text.includes(x.text.slice(0, 40));
      const s = matches(fresh) ? fresh : matches(S.selection) ? S.selection : null;
      const st = stored(); const mapId = ($('#capMap') && $('#capMap').value) || st.mapIds[0];
      const owner = $('#capOwner') ? $('#capOwner').value.trim() : ''; const due = $('#capDue') ? $('#capDue').value : '';
      const t = S.thread; const lastMsg = t.messages[t.messages.length - 1] || {};
      S.draft = ''; S.capOwner = ''; S.capDue = ''; S.selection = null;
      if ($('#capText')) $('#capText').value = '';
      if ($('#capOwner')) $('#capOwner').value = '';
      if ($('#capDue')) $('#capDue').value = '';
      await MM.update((db) => {
        MM.upsertThread(db, t);
        MM.addItem(db, { mapId, type: S.capType, text, owner, due,
          evidence: { threadKey: t.key, messageId: (s && s.messageId) || lastMsg.id, quote: s ? s.text : '', from: (s && s.from) || lastMsg.from, date: (s && s.date) || lastMsg.date, url: t.url, capturedAt: MM.now() } });
        db.settings.lastMapId = mapId;
      });
      toast(tr('{label} logged', { label: tr(MM.TYPES[S.capType].label) }));
    },
    edit(el) { S.editing = el.closest('.item').dataset.id; render(); },
    cancelEdit() { S.editing = null; render(); },
    async saveEdit(el) {
      const id = el.closest('.item').dataset.id;
      const patch = { text: $('#ed_text').value.trim(), type: $('#ed_type').value, owner: $('#ed_owner').value.trim(), due: $('#ed_due').value, status: $('#ed_status').value, followUp: $('#ed_fu').value };
      if (patch.followUp) { try { await chrome.permissions.request({ permissions: ['notifications'] }); } catch (e) {} }
      S.editing = null;
      await MM.update((db) => { const i = db.items.find((x) => x.id === id); if (i) Object.assign(i, patch, { editedAt: MM.now() }); });
      toast(tr('Item saved'));
    },
    async delItem(el) {
      const id = el.closest('.item').dataset.id; S.editing = null;
      let removed = null;
      await MM.update((db) => { removed = db.items.find((x) => x.id === id) || null; db.items = db.items.filter((x) => x.id !== id); });
      if (removed) toast(tr('Item deleted'), { actionLabel: tr('Undo'), onAction: async () => { await MM.update((db) => { if (!db.items.some((x) => x.id === removed.id)) db.items.push(removed); }); } });
    },
    async toggleDone(el) { const id = el.closest('.item').dataset.id; await MM.update((db) => { const i = db.items.find((x) => x.id === id); if (i) { i.status = i.status === 'done' ? 'open' : 'done'; i.doneAt = i.status === 'done' ? MM.now() : null; } }); },
    openThread(el) { const t = S.db.threads[el.dataset.key]; if (t) openUrl(MM.mailboxUrl(t.url, t.account)); },
    async link() {
      const b = $('#linkSel').value, label = $('#linkLabel').value; const st = stored();
      const other = S.db.threads[b]; const mapId = st && other ? st.mapIds.find((id) => other.mapIds.includes(id)) : null;
      if (!mapId) return;
      await MM.update((db) => MM.addLink(db, mapId, S.thread.key, b, label));
    },
    async unlink(el) { await MM.update((db) => { db.links = db.links.filter((l) => l.id !== el.dataset.id); }); },
    async saveRules() {
      const split = (v) => v.split(',').map((s) => s.trim()).filter(Boolean);
      const domains = split($('#ruleDomains').value), keywords = split($('#ruleKeywords').value);
      await MM.update((db) => { const m = db.maps.find((x) => x.id === S.mapId); if (m) m.rules = { domains, keywords }; });
      toast(tr('Rules saved. Matching threads join this map when you open them.'));
    },
    async rename() { const n = $('#mapName').value.trim(); if (n) await MM.update((db) => { const m = db.maps.find((x) => x.id === S.mapId); if (m) m.name = n; }); },
    delMap() { S.confirmDelete = true; render(); },
    delMapNo() { S.confirmDelete = false; render(); },
    async delMapYes() { S.confirmDelete = false; const id = S.mapId; S.mapId = null; await MM.update((db) => MM.deleteMap(db, id)); },
    mmFold(el) {
      const node = el.dataset.node;
      if (!node) return;
      if (el.dataset.kind === 'role') S.mmFold.has(node) ? S.mmFold.delete(node) : S.mmFold.add(node);
      else if (S.mmShowItems) S.mmFold.has(node) ? S.mmFold.delete(node) : S.mmFold.add(node);
      else S.mmOpen.has(node) ? S.mmOpen.delete(node) : S.mmOpen.add(node);
      refreshMindmapPreview();
    },
    mmToggleFit() { S.mmFit = !S.mmFit; refreshMindmapPreview(); },
    mmToggleItems() {
      S.mmShowItems = !S.mmShowItems;
      S.mmOpen.clear();
      for (const k of [...S.mmFold]) { if (!k.startsWith('r:')) S.mmFold.delete(k); }
      refreshMindmapPreview();
    },
    openMindmap() { chrome.tabs.create({ url: chrome.runtime.getURL('viewer.html') + '?view=mindmap' + (S.mapId ? '#' + encodeURIComponent(S.mapId) : '') }); },
    openHubOrder(el) {
      const base = chrome.runtime.getURL('viewer.html');
      const url = typeof globalThis.MMCompanion === 'object' && globalThis.MMCompanion
        ? MMCompanion.buildHubDeepLink(base, { mapId: el.dataset.map, threadKey: el.dataset.thread, messageId: el.dataset.msg, view: 'brief' })
        : base + (el.dataset.map ? '#' + encodeURIComponent(el.dataset.map) : '');
      if (url) chrome.tabs.create({ url });
    },
    async spVaultUnlock() {
      const inp = $('#spVaultUnlockPass');
      const pass = inp ? inp.value : '';
      if (inp) inp.value = '';
      try {
        await MM.vault.unlock(pass);
        S.vault.err = '';
        await refreshDb();
        render();
        toast(tr('Vault unlocked'));
      } catch (e) {
        S.vault.err = (e && e.message) || tr('Invalid passphrase');
        render();
      }
    },
    mmFocusItem(el) {
      const id = el.dataset.item;
      const target = [...document.querySelectorAll('.item[data-id]')].find((node) => node.dataset.id === id);
      if (!target) { A.openThread(el); return; }
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.classList.remove('mm-flash');
      void target.offsetWidth;
      target.classList.add('mm-flash');
      setTimeout(() => target.classList.remove('mm-flash'), 1800);
    },
    async saveCustomRole() {
      const inp = $('#spCustomRoleIn');
      const colEl = $('#spCustomRoleCol');
      const label = inp ? inp.value.trim() : '';
      if (!label) { toast(tr('Enter a role name')); if (inp) inp.focus(); return; }
      const color = colEl ? colEl.value : '';
      const target = S.addingRoleFor;
      let created = null;
      await MM.update((db) => {
        created = MM.addCustomRole(db, label, color);
        if (created && target && target.kind === 'map' && S.thread && db.threads[S.thread.key]) {
          const t = db.threads[S.thread.key];
          t.roles = t.roles || {};
          t.roles[target.id] = created.k;
        }
      });
      if (created && target && target.kind === 'list') {
        S.listRole = S.listRole || {};
        S.listRole[target.id] = created.k;
      }
      S.addingRoleFor = null;
      await refreshDb();
      render();
      if (created) toast(tr('Role: {label}', { label: created.label }));
    },
    cancelCustomRole() { S.addingRoleFor = null; render(); },
    async addSettingsRole() {
      const inp = $('#spSetRoleIn');
      const colEl = $('#spSetRoleCol');
      const label = inp ? inp.value.trim() : '';
      if (!label) { toast(tr('Enter a role name')); if (inp) inp.focus(); return; }
      const color = colEl ? colEl.value : '';
      let created = null;
      await MM.update((db) => { created = MM.addCustomRole(db, label, color); });
      await refreshDb();
      render();
      if (created) toast(tr('Role added: {label}', { label: created.label }));
    },
    async delCustomRole(el) {
      const k = el.dataset.k;
      await MM.update((db) => MM.removeCustomRole(db, k));
      await refreshDb();
      render();
      toast(tr('Custom role removed'));
    },
  };

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    if (el.tagName === 'A') e.preventDefault();
    if (el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio')) return;
    lastTriggerEl = el;
    const fn = A[el.dataset.act]; if (fn) Promise.resolve(fn(el)).catch((err) => toast(tr('Error: {message}', { message: err.message })));
  });
  document.addEventListener('toggle', (e) => {
    if (e.target && e.target.id === 'mapManageDetails') S.mapSwitchOpen = e.target.open;
    if (e.target && e.target.id === 'startRelatedDetails') S.startRelatedOpen = e.target.open;
  }, { capture: true });
  document.addEventListener('keydown', (e) => {
    if (e.target && e.target.id === 'newMap' && !e.isComposing) {
      if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !e.target.value.trim() && e.target.dataset.suggest) {
        e.preventDefault();
        e.target.value = e.target.dataset.suggest;
        S.newMapDraft = e.target.value;
        if (typeof e.target.setSelectionRange === 'function') e.target.setSelectionRange(e.target.value.length, e.target.value.length);
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault(); A.newMap().catch((err) => toast(tr('Error: {message}', { message: err.message }))); return;
      }
    }
    if (e.target && e.target.id === 'spCustomRoleIn') {
      if (e.key === 'Enter') { e.preventDefault(); A.saveCustomRole().catch((err) => toast(tr('Error: {message}', { message: err.message }))); return; }
      if (e.key === 'Escape') { e.preventDefault(); A.cancelCustomRole(); return; }
    }
    if (e.target && e.target.id === 'spSetRoleIn' && e.key === 'Enter') {
      e.preventDefault(); A.addSettingsRole().catch((err) => toast(tr('Error: {message}', { message: err.message }))); return;
    }
    const el = e.target.closest && e.target.closest('.mm-preview-stage [data-act]');
    if (!el) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      lastTriggerEl = el;
      const fn = A[el.dataset.act];
      if (fn) Promise.resolve(fn(el)).catch((err) => toast(tr('Error: {message}', { message: err.message })));
    } else if (e.key === ' ') {
      e.preventDefault();
    }
  });
  document.addEventListener('keyup', (e) => {
    if (e.key !== ' ') return;
    const el = e.target.closest && e.target.closest('.mm-preview-stage [data-act]');
    if (!el) return;
    e.preventDefault();
    lastTriggerEl = el;
    const fn = A[el.dataset.act];
    if (fn) Promise.resolve(fn(el)).catch((err) => toast(tr('Error: {message}', { message: err.message })));
  });
  let panState = null;
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const stage = e.target.closest && e.target.closest('#mmPreviewStage');
    if (!stage || e.target.closest('.lane, .fold, .mark')) return;
    if (stage.scrollWidth <= stage.clientWidth && stage.scrollHeight <= stage.clientHeight) return;
    panState = { stage, x: e.clientX, y: e.clientY, sl: stage.scrollLeft, st: stage.scrollTop };
    stage.classList.add('panning');
  });
  document.addEventListener('pointermove', (e) => {
    if (!panState) return;
    panState.stage.scrollLeft = panState.sl - (e.clientX - panState.x);
    panState.stage.scrollTop = panState.st - (e.clientY - panState.y);
  });
  const endPan = () => {
    if (!panState) return;
    panState.stage.classList.remove('panning');
    panState = null;
  };
  document.addEventListener('pointerup', endPan);
  document.addEventListener('pointercancel', endPan);
  document.addEventListener('change', async (e) => {
    if (e.target.classList.contains('roleSel') && e.target.dataset.map) {
      const mid = e.target.dataset.map, v = e.target.value, k = S.thread && S.thread.key;
      if (v === '__custom__') { S.addingRoleFor = { kind: 'map', id: mid }; render(); const inp = $('#spCustomRoleIn'); if (inp) inp.focus(); return; }
      S.addingRoleFor = null;
      if (!k) return;
      await MM.update((db) => { const t = db.threads[k]; if (t) { t.roles = t.roles || {}; t.roles[mid] = v; } });
      return;
    }
    if (e.target.classList.contains('roleSel') && e.target.dataset.k) {
      const rk = e.target.dataset.k, v = e.target.value;
      if (v === '__custom__') { S.addingRoleFor = { kind: 'list', id: rk }; render(); const inp = $('#spCustomRoleIn'); if (inp) inp.focus(); return; }
      S.addingRoleFor = null;
      S.listRole = S.listRole || {}; S.listRole[rk] = v;
      return;
    }
    if (e.target.matches('.lrow input[type=checkbox]')) {
      S.listSel[e.target.dataset.k] = e.target.checked;
      // Update Add button count in place so .rows scroll position is never reset!
      const inMap = (k) => S.db.threads[k] && S.db.threads[k].mapIds.includes(S.listMap);
      const n = S.rows.filter((r) => S.listSel[r.key] && !inMap(r.key)).length;
      const btn = $('#addRowsBtn');
      if (btn) { btn.disabled = !n; btn.textContent = `Add ${n} thread${n === 1 ? '' : 's'} to map`; }
      return;
    }
    if (e.target.id === 'listMap') { S.listMap = e.target.value; S.listSelFor = null; render(); return; }
    if (e.target.id === 'mapSel') { S.mapId = e.target.value; S.confirmDelete = false; S.mmFold.clear(); S.mmOpen.clear(); render(); return; }
    if (e.target.id === 'mapColor') { const c = MM.safeColor(e.target.value); await MM.update((db) => { const m = db.maps.find((x) => x.id === S.mapId); if (m) m.color = c; }); return; }
    if (e.target.dataset && e.target.dataset.act && A[e.target.dataset.act]) { Promise.resolve(A[e.target.dataset.act](e.target)).catch((err) => toast(tr('Error: {message}', { message: err.message }))); }
  });

  /* Interface language: prefs.lang is the single source; static markup is re-translated here, JS-rendered views on render(). */
  function applyLang() {
    const lang = MMi18n.setLang(S.prefs && S.prefs.lang);
    document.documentElement.lang = lang;
    MMi18n.apply(document);
    for (const l of ['en', 'vi']) $('#spLang' + (l === 'en' ? 'En' : 'Vi')).setAttribute('aria-pressed', String(lang === l));
  }
  for (const l of ['en', 'vi']) $('#spLang' + (l === 'en' ? 'En' : 'Vi')).onclick = async () => { await MM.setPrefs({ lang: l }); S.prefs = await MM.prefs(); applyLang(); render(); };
  $('#tabThread').onclick = () => { S.view = 'thread'; render(); };
  $('#tabMap').onclick = () => { S.view = 'map'; render(); };
  $('#tabAI').onclick = () => A.goAI();
  $('#spSettingsBtn').onclick = () => { renderSettingsModal(); const dlg = $('#spSettingsDlg'); if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', ''); };
  $('#spSettingsClose').onclick = () => { const dlg = $('#spSettingsDlg'); if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open'); };
  wireDialogFallback($('#spSettingsDlg'));

  async function checkNano() { S.nano = await MMAI.nanoStatus(); if (S.view === 'ai') render(); }
  const openAIRequested = (v) => v && Date.now() - v < 15000;
  $('#openViewer').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('viewer.html') + (S.mapId ? '#' + S.mapId : '') });
  $('#exportBtn').onclick = async () => {
    if (S.vault.locked) { toast(tr('Unlock the vault before exporting')); return; }
    const db = await MM.load();
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = 'mailmap-export-' + new Date().toISOString().slice(0, 10) + '.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('#importBtn').onclick = () => $('#importFile').click();
  $('#importFile').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { const data = JSON.parse(await f.text()); const strict = !!(await MM.prefs()).strict; await MM.update((db) => { MM.mergeImport(db, data); if (strict) MM.stripText(db); }); toast(tr('Imported')); }
    catch (err) { toast(tr('That file is not a MailMap export')); }
    e.target.value = '';
  };

  window.__mmRefresh = async () => { await refreshThread(); render(); };
  MM.theme.onChange((m) => { S.theme = m; MM.theme.apply(m); if ($('#spSettingsDlg').open) renderSettingsModal(); });
  chrome.storage.onChanged.addListener(async (c) => { if (c.mailmap_ai_v1) { S.ai = await MMAI.settings(); render(); } if (c.mailmap_prefs_v1) { S.prefs = await MM.prefs(); applyLang(); render(); } if (c.mailmap_open_ai && openAIRequested(c.mailmap_open_ai.newValue)) A.goAI(); });
  (async () => { S.theme = await MM.theme.load(); MM.theme.apply(S.theme); S.prefs = await MM.prefs(); applyLang(); S.ai = await MMAI.settings(); await refreshDb(); await refreshThread();
    const r = await chrome.storage.local.get('mailmap_open_ai'); if (openAIRequested(r.mailmap_open_ai)) { S.view = 'ai'; if (S.ai && S.ai.provider === 'nano') checkNano(); }
    render(); })();
})();

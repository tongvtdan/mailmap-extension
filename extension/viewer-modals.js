/* Settings modal, Mbox import modal, and Quick-Log composer/modal helpers. */
(function (root) {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const esc = MM.esc;
  const tr = (k, p) => MMi18n.t(k, p);
  const te = (k, p) => MM.esc(tr(k, p));

  function renderSettingsModal(S, deps) {
    const m = deps.map();
    const sysDark = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const opts = [
      ['system', tr('System (Currently {mode})', { mode: sysDark ? tr('dark') : tr('light') })],
      ['light', tr('Light')],
      ['dark', tr('Dark')]
    ];
    const r = (m && m.rules) || {};
    const curCol = m ? MM.safeColor(m.color) : MM.COLORS[0];
    const customRoles = (S.db.settings && S.db.settings.customRoles) || [];
    $('#vSettingsBody').innerHTML = `<div class="stack">
      <h3>${te('Appearance')}</h3>
      <div class="stack">${opts.map(([k, lbl]) => `<label class="provider-card ${S.theme === k ? 'on' : ''}"><input type="radio" name="vTheme" value="${k}" data-act="setTheme" ${S.theme === k ? 'checked' : ''}><span><b>${esc(lbl)}</b></span></label>`).join('')}</div>
      <div class="stack" style="padding-top:8px;border-top:1px solid var(--line)">
        <h3>${te('Custom project roles')}</h3>
        <div class="small muted">${te('Add your own thread categories (e.g. RFQ to Vendor, Finance, Accounting).')}</div>
        ${customRoles.length ? `<div class="row" style="flex-wrap:wrap">${customRoles.map((cr) => `<span class="chip"><span class="dot" style="background:${MM.safeColor(cr.color)}"></span>${esc(cr.label)}<button type="button" data-act="delCustomRole" data-k="${esc(cr.k)}" aria-label="${te('Remove role {label}', { label: cr.label })}" title="${te('Remove custom role')}">×</button></span>`).join('')}</div>` : '<div class="small faint">' + te('No custom roles yet.') + '</div>'}
        <div class="row"><input id="vSetRoleIn" class="grow" placeholder="${te('New role name')}" maxlength="40" aria-label="${te('New custom role name')}"><input id="vSetRoleCol" type="color" value="${MM.CUSTOM_ROLE_COLORS[customRoles.length % MM.CUSTOM_ROLE_COLORS.length]}" aria-label="${te('New custom role color')}" style="width:32px;height:30px;padding:2px"><button type="button" class="small" data-act="addSettingsRole">${te('Add role')}</button></div>
      </div>
      ${m ? `<div class="stack" style="padding-top:8px;border-top:1px solid var(--line)">
        <h3>${te('Project settings · {name}', { name: m.name })}</h3>
        <div class="row"><input id="vMapName" class="grow" value="${esc(m.name)}" maxlength="120" aria-label="${te('Map name')}"><button type="button" class="small" data-act="renameViewerMap">${te('Rename')}</button></div>
        <div class="swatches">${MM.COLORS.map((c) => `<button type="button" class="swatch ${curCol.toLowerCase() === c.toLowerCase() ? 'on' : ''}" style="background:${c}" data-act="pickMapColor" data-c="${c}" aria-label="${te('Color {c}', { c })}"></button>`).join('')}</div>
        <label class="small muted">${te('Auto-add domains')}<input id="vRuleDoms" style="width:100%;margin-top:3px" value="${esc((r.domains || []).join(', '))}" placeholder="${te('acme.com, vendor.io')}"></label>
        <label class="small muted">${te('Auto-add keywords')}<input id="vRuleKws" style="width:100%;margin-top:3px" value="${esc((r.keywords || []).join(', '))}" placeholder="${te('PO-2231, Falcon')}"></label>
        <div class="row"><button class="primary small" data-act="saveViewerRules">${te('Save project settings')}</button></div>
        ${S.confirmDeleteMap ? `<div class="confirm"><span class="grow small">${MM.mapItems(S.db, m.id).length === 1 ? te('Delete “{name}” and its {n} logged item?', { name: m.name, n: 1 }) : te('Delete “{name}” and its {n} logged items?', { name: m.name, n: MM.mapItems(S.db, m.id).length })}</span><button type="button" class="small danger" data-act="delViewerMapYes">${te('Delete')}</button><button type="button" class="small" data-act="delViewerMapNo">${te('Keep')}</button></div>` : '<div><button type="button" class="ghost danger small" data-act="delViewerMap">' + te('Delete map') + '</button></div>'}
      </div>` : ''}
      ${S.vault.available ? `<div class="stack" style="padding-top:8px;border-top:1px solid var(--line)">
        <div class="row" style="justify-content:space-between"><h3>${te('Encrypted local vault (S05)')}</h3>${S.vault.enabled ? `<span class="pill ${S.vault.locked ? '' : 'ok'}">${S.vault.locked ? te('Encrypted · Locked') : te('Encrypted · Unlocked')}</span>` : ''}</div>
        ${!S.vault.enabled ? `<div class="small muted">${te('AES-256-GCM local encryption; passphrase stays in memory only.')}</div>
          <div class="row"><input id="vVaultPass" type="password" class="grow" autocomplete="new-password" placeholder="${te('Min 8 characters')}" aria-label="${te('New vault passphrase')}"><button type="button" class="small" data-act="vaultEnable">${te('Enable vault encryption')}</button></div>
          <div id="vVaultErr" class="field-err" role="alert"${S.vault.err ? '' : ' hidden'}>${esc(S.vault.err)}</div>`
          : S.vault.locked ? '<div class="small muted">' + te('Unlock the vault using the main passphrase prompt before viewing or editing maps.') + '</div>'
          : `<div class="row"><button type="button" class="small" data-act="vaultLock">${te('Lock vault now')}</button></div>
            <div class="row"><input id="vVaultDisablePass" type="password" class="grow" autocomplete="current-password" placeholder="${te('Passphrase to disable')}" aria-label="${te('Current vault passphrase')}"><button type="button" class="ghost danger small" data-act="vaultDisable">${te('Disable encryption')}</button></div>
            <div id="vVaultErr" class="field-err" role="alert"${S.vault.err ? '' : ' hidden'}>${esc(S.vault.err)}</div>`}
      </div>` : ''}
    </div>`;
  }

  function openMbox(S) {
    const dlg = $('#mboxModal');
    if (typeof dlg.showModal === 'function') { if (!dlg.open) dlg.showModal(); } else dlg.setAttribute('open', '');
    mboxStage(S);
  }

  function closeMbox() {
    const dlg = $('#mboxModal');
    if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open');
  }

  function mboxStage(S) {
    const body = $('#mboxBody');
    if (!S.mbox) {
      body.innerHTML = `<p class="muted">${te('Pick an .mbox file. For Gmail, get one from')} <a href="https://takeout.google.com/" target="_blank" rel="noopener">Google Takeout</a> ${te('(choose Mail, pick a label to keep it small). The file is read in this page only and never uploaded.')}</p>
        <div class="row"><button class="primary" data-act="pickMbox">${te('Choose .mbox file')}</button></div>`;
      return;
    }
    if (S.mbox.loading) { body.innerHTML = `<p>${te('Reading {name}…', { name: S.mbox.name })} <span class="num">${S.mbox.count}</span> ${te('messages')}</p><div class="progress"><i style="width:${Math.round(S.mbox.p * 100)}%"></i></div>`; return; }
    const q = (S.mbox.q || '').toLowerCase();
    const rows = S.mbox.threads.filter((t) => !q || (t.subject + ' ' + t.participants.map((p) => p.email + ' ' + p.name).join(' ') + ' ' + t.labels.join(' ')).toLowerCase().includes(q)).slice(0, 400);
    const sel = S.mbox.sel;
    body.innerHTML = `<p class="small muted num">${te('{n} threads from {name}. Pick the ones that belong to one project.', { n: S.mbox.threads.length, name: S.mbox.name })}</p>
      <div class="row"><input id="mboxQ" class="grow" placeholder="${te('Filter by subject, person, domain or label')}" value="${esc(S.mbox.q || '')}"><button class="small" data-act="mboxAll">${te('Select shown')}</button><button class="small" data-act="mboxNone">${te('Clear')}</button></div>
      <div class="tlist">${rows.map((t) => `<label class="trow"><input type="checkbox" data-k="${esc(t.key)}" ${sel.has(t.key) ? 'checked' : ''}><div><div class="s">${esc(t.subject)}</div><div class="small muted">${esc(t.participants.slice(0, 3).map((p) => p.name || p.email).join(', '))}${t.labels.length ? ' · ' + esc(t.labels.slice(0, 3).join(', ')) : ''}</div></div><span class="small muted num">${t.messages.length} · ${MM.fmtDate(t.lastDate)}</span></label>`).join('') || '<div class="empty small">' + te('No threads match.') + '</div>'}</div>
      <div class="row"><span class="grow small"><b class="num">${sel.size}</b> ${te('selected')}</span>
        <select id="mboxTarget">${S.db.maps.filter((m) => !S.db.settings.sample || !/\(sample\)$/.test(m.name)).map((m) => `<option value="${esc(m.id)}" ${m.id === S.mapId ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}<option value="__new">${te('New map…')}</option></select>
        <input id="mboxNewName" placeholder="${te('New map name')}" style="width:180px">
        <button class="primary" data-act="mboxAdd" ${sel.size ? '' : 'disabled'}>${te('Add to map')}</button></div>`;
  }

  async function readMbox(S, file) {
    S.mbox = { name: file.name, loading: true, p: 0, count: 0 }; mboxStage(S);
    try {
      const threads = await MMmbox.parseFile(file, (p, n) => { S.mbox.p = p; S.mbox.count = n; mboxStage(S); });
      S.mbox = { name: file.name, threads, sel: new Set(), q: '' };
    } catch (e) { S.mbox = null; $('#mboxBody').innerHTML = `<p style="color:var(--bad)">${te('Could not read that file as mbox: {message}', { message: e.message })}</p>`; return; }
    mboxStage(S);
  }

  function selectionInRail() {
    const s = window.getSelection(); const text = s ? s.toString().replace(/\s+/g, ' ').trim() : '';
    if (!text) return null;
    let n = s.anchorNode; if (n && n.nodeType === 3) n = n.parentElement;
    const msgEl = n && n.closest ? n.closest('.msg') : null;
    return msgEl ? { text, mid: msgEl.dataset.mid } : null;
  }

  function syncComposer(S) {
    const ta = $('#railCapText'); if (ta) S.capDraft = ta.value;
    const o = $('#ownerIn'); if (o) S.capOwner = o.value;
    const d = $('#dueIn'); if (d) S.capDue = d.value;
    const tg = $('#railLogTarget'); if (tg) S.logTarget = tg.value;
  }

  async function createLoggedItem(S, deps, { type, text, owner, due, targetKey, selection }) {
    type = MM.safeType(type); text = String(text || '').trim();
    if (!text || !S.mapId) return null;
    const task = deps.isTaskType(type);
    const th = targetKey && Object.prototype.hasOwnProperty.call(S.db.threads, targetKey) ? S.db.threads[targetKey] : null;
    const t = th && (th.mapIds || []).includes(S.mapId) ? th : null;
    const item = { mapId: S.mapId, type, text, owner: task ? String(owner || '').trim() : '', due: task ? (due || '') : '' };
    if (t) {
      const msgs = t.messages || [];
      const lastMsg = msgs[msgs.length - 1] || {};
      const selMsg = selection && selection.mid ? msgs.find((x) => x.id === selection.mid) : null;
      const matches = !!(selMsg && selection.text && text.includes(selection.text.slice(0, 40)));
      const msg = (matches && selMsg) || lastMsg;
      item.evidence = { threadKey: t.key, messageId: msg.id, quote: matches ? selection.text : '', from: msg.from || '', date: msg.date || t.lastDate || MM.now(), url: t.url || null, capturedAt: MM.now() };
    }
    let created = null; const mid = S.mapId;
    await MM.update((db) => { created = MM.addItem(db, item); db.settings.lastMapId = mid; });
    S.hl = created.id;
    if (S.filter !== 'all' && !(S.filter === 'open' ? task : type === S.filter)) S.filter = 'all';
    await deps.refresh();
    return created;
  }

  function showLogError(ta, err, msg) {
    ta.setAttribute('aria-invalid', 'true'); ta.setAttribute('aria-describedby', err.id);
    err.textContent = msg; err.hidden = false; ta.focus();
  }

  function clearLogError(ta, err) {
    if (ta) { ta.removeAttribute('aria-invalid'); ta.removeAttribute('aria-describedby'); }
    if (err) err.hidden = true;
  }

  function openQuickLog(S, deps) {
    const m = deps.map(); if (!m) return;
    S.qlSel = S.threadKey ? selectionInRail() : null;
    S.qlType = MM.safeType(S.capType);
    const target = S.threadKey && S.db.threads[S.threadKey] ? S.threadKey : '';
    const task = deps.isTaskType(S.qlType);
    $('#quickLogBody').innerHTML = `<form id="quickLogForm" class="stack" novalidate>
      <div class="ql-field"><label for="qlTarget">${te('Log to')}</label><select id="qlTarget" name="target">${deps.logTargetOptions(m, target)}</select></div>
      <div class="ql-field"><span class="field-lbl" id="qlTypeLbl">${te('Type')}</span><div class="seg ql-type-seg" role="group" aria-labelledby="qlTypeLbl">${Object.entries(MM.TYPES).map(([k, v]) => `<button type="button" data-act="qlType" data-t="${esc(k)}" aria-pressed="${S.qlType === k}">${te(v.label)}</button>`).join('')}</div></div>
      <div class="ql-field"><label for="qlText">${te('Details')}</label><textarea id="qlText" name="text" rows="3" required placeholder="${esc(deps.logPlaceholder(S.qlType, !!target))}">${esc(S.qlSel ? S.qlSel.text : '')}</textarea><div id="qlTextErr" class="field-err" role="alert" hidden></div>${S.qlSel ? '<div class="small faint">' + te('Selected message text will be attached as evidence') + '</div>' : ''}</div>
      <div id="qlMetaWrap" class="stack" ${task ? '' : 'hidden'}>
        <div class="ql-field"><label for="qlOwner">${te('Owner')}</label><input id="qlOwner" name="owner" placeholder="${te('Owner')}"></div>
        <div class="ql-field"><label for="qlDue">${te('Due date')}</label><input id="qlDue" name="due" type="date"></div>
        <div class="qdate-row"><button type="button" class="chip-pick" data-act="qlPickDue" data-d="${deps.isoDay(1)}">${te('Tomorrow')}</button><button type="button" class="chip-pick" data-act="qlPickDue" data-d="${deps.isoDay(3)}">${te('In 3 days')}</button><button type="button" class="chip-pick" data-act="qlPickDue" data-d="${deps.isoDay(7)}">${te('Next week')}</button></div>
      </div>
      <div class="row"><button type="submit" class="primary" id="qlSubmit">${te('Log {type}', { type: tr((MM.TYPES[S.qlType] || MM.TYPES.note).label).toLowerCase() })}</button><button type="button" class="ghost" data-act="closeQuickLog">${te('Cancel')}</button><span class="grow"></span><span class="small faint">Ctrl/⌘+Enter</span></div>
    </form>`;
    const dlg = $('#quickLogDlg');
    if (typeof dlg.showModal === 'function') { if (!dlg.open) dlg.showModal(); } else dlg.setAttribute('open', '');
    const ta = $('#qlText'); if (ta) ta.focus();
  }

  function closeQuickLog() {
    const dlg = $('#quickLogDlg');
    if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open');
  }

  /** Render and open the P02 detach evidence-impact review dialog for threadKey. */
  function openDetachModal(S, threadKey, deps) {
    const m = deps.map();
    const t = S.db.threads[threadKey];
    const body = $('#detachDlgBody');
    const dlg = $('#detachDlg');
    if (!m || !t || !body || !dlg) return;
    const impact = MM.detachImpact(S.db, threadKey, m.id);
    const items = impact.items;
    const links = impact.links;
    const listHtml = items.length ? `<div class="stack" style="gap:6px">
      <div class="small muted"><strong>${items.length === 1 ? te('{n} logged item cites this thread as evidence:', { n: 1 }) : te('{n} logged items cite this thread as evidence:', { n: items.length })}</strong></div>
      <ul style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:4px">${items.slice(0, 6).map((i) => {
        const meta = MM.TYPES[i.type] || MM.TYPES.note;
        return `<li class="small"><span aria-hidden="true">${meta.glyph}</span> ${esc(i.text)}</li>`;
      }).join('')}${items.length > 6 ? `<li class="small muted">${te('+{n} more', { n: items.length - 6 })}</li>` : ''}</ul>
    </div>` : '';
    const linkHtml = links.length ? `<div class="small muted">${links.length === 1 ? te('{n} thread link in this map will be removed.', { n: 1 }) : te('{n} thread links in this map will be removed.', { n: links.length })}</div>` : '';
    body.innerHTML = `<div class="stack">
      <p style="margin:0">${te('Remove')} <strong>${t.subject ? esc(t.subject) : te('(no subject)')}</strong> ${te('from')} <strong>${esc(m.name)}</strong>?</p>
      ${listHtml}
      ${linkHtml}
      <div class="row" style="flex-wrap:wrap;margin-top:4px">
        <button type="button" class="primary" data-act="confirmUnmap" data-key="${esc(threadKey)}" data-remove-items="0">${items.length ? te('Detach & keep items') : te('Detach thread')}</button>
        ${items.length ? `<button type="button" class="danger" data-act="confirmUnmap" data-key="${esc(threadKey)}" data-remove-items="1">${items.length === 1 ? te('Detach & remove {n} item', { n: 1 }) : te('Detach & remove {n} items', { n: items.length })}</button>` : ''}
        <button type="button" class="ghost" data-act="closeDetach">${te('Cancel')}</button>
      </div>
    </div>`;
    if (typeof dlg.showModal === 'function') { if (!dlg.open) dlg.showModal(); } else dlg.setAttribute('open', '');
  }

  function closeDetachModal() {
    const dlg = $('#detachDlg');
    if (dlg) { if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open'); }
  }

  async function submitRailLog(S, deps, form) {
    syncComposer(S);
    const ta = $('#railCapText'), err = $('#railLogErr');
    const text = ta.value.trim();
    if (!text) { showLogError(ta, err, tr('Write what you want to log first.')); return; }
    const btn = form.querySelector('button[type="submit"]'); if (btn) btn.disabled = true;
    const type = MM.safeType(S.capType);
    const sel = S.railSel;
    const owner = S.capOwner, due = S.capDue, targetKey = S.logTarget;
    S.capDraft = ''; S.capOwner = ''; S.capDue = ''; S.railSel = null;
    try { await createLoggedItem(S, deps, { type, text, owner, due, targetKey, selection: sel }); }
    finally { if (btn) btn.disabled = false; }
    deps.flash(tr('{label} logged', { label: tr((MM.TYPES[type] || MM.TYPES.note).label) }));
  }

  async function submitModalLog(S, deps, form) {
    const ta = $('#qlText'), err = $('#qlTextErr');
    const text = ta.value.trim();
    if (!text) { showLogError(ta, err, tr('Write what you want to log first.')); return; }
    const btn = $('#qlSubmit'); if (btn) btn.disabled = true;
    const type = MM.safeType(S.qlType);
    const owner = $('#qlOwner') ? $('#qlOwner').value : '', due = $('#qlDue') ? $('#qlDue').value : '';
    const targetKey = $('#qlTarget') ? $('#qlTarget').value : '';
    const sel = S.qlSel; S.qlSel = null;
    S.capType = type;
    closeQuickLog();
    await createLoggedItem(S, deps, { type, text, owner, due, targetKey, selection: sel });
    deps.flash(tr('{label} logged', { label: tr((MM.TYPES[type] || MM.TYPES.note).label) }));
  }

  root.MMViewerModals = {
    renderSettingsModal,
    openMbox,
    closeMbox,
    mboxStage,
    readMbox,
    selectionInRail,
    syncComposer,
    createLoggedItem,
    showLogError,
    clearLogError,
    openQuickLog,
    closeQuickLog,
    openDetachModal,
    closeDetachModal,
    submitRailLog,
    submitModalLog,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);

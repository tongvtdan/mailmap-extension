/* Sidepanel views: thread/list/found cards, map view + mindmap preview, AI settings tab, and Settings modal. */
(function (root) {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const esc = MM.esc;
  const tr = MMi18n.t; // plain text
  const te = (k, p) => esc(tr(k, p)); // HTML-escaped, for template literals
  const rdText = (rd) => (rd.summaryKey ? tr(rd.summaryKey, rd.summaryParams) : rd.summary);
  const qLabel = (x) => (x.labelKey ? tr(x.labelKey) : x.label);
  const qWhy = (x) => (x.whyKey ? tr(x.whyKey, x.whyParams) : x.why);
  const nanoTxt = (k) => ({
    available: tr('✓ Ready on this computer.'),
    downloadable: tr('Supported here. The model (a few GB) downloads the first time; press “Download model”.'),
    downloading: tr('Downloading the model…'),
    unavailable: tr('✕ Not available on this computer (hardware, disk space or Chrome settings). Pick another provider.'),
    unsupported: tr('✕ This Chrome has no built-in Gemini Nano. Needs desktop Chrome 138 or later.'),
    brave: tr('✕ Brave disables Chrome\'s built-in Gemini Nano by default. Pick Claude, Gemini API, or Vertex AI instead.'),
  })[k];

  function itemHTML(S, deps, i, opts = {}) {
    const type = MM.safeType(i.type);
    const ty = MM.TYPES[type] || MM.TYPES.note;
    const t = i.evidence && S.db.threads[i.evidence.threadKey];
    if (S.editing === i.id) {
      return `<div class="item" data-id="${esc(i.id)}"><span class="glyph g-${type}">${ty.glyph}</span><div class="txt edit-stack">
        <textarea id="ed_text">${esc(i.text)}</textarea>
        <div class="row">
          <label class="f grow">${te('Type')}<select id="ed_type">${Object.entries(MM.TYPES).map(([k, v]) => `<option value="${esc(k)}" ${k === type ? 'selected' : ''}>${esc(tr(v.label))}</option>`).join('')}</select></label>
          <label class="f grow">${te('Status')}<select id="ed_status"><option value="open" ${i.status !== 'done' ? 'selected' : ''}>${te('Open')}</option><option value="done" ${i.status === 'done' ? 'selected' : ''}>${te('Done')}</option></select></label>
        </div>
        <label class="f">${te('Owner')}<input id="ed_owner" value="${esc(i.owner || '')}" placeholder="${te('who')}"></label>
        <label class="f">${te('Due date')}
          <div class="qdate-row">
            <button type="button" class="chip-pick" data-act="pickDue" data-d="${deps.isoDay(1)}">${te('Tomorrow')}</button>
            <button type="button" class="chip-pick" data-act="pickDue" data-d="${deps.isoDay(3)}">${te('In 3 days')}</button>
            <button type="button" class="chip-pick" data-act="pickDue" data-d="${deps.isoDay(7)}">${te('Next week')}</button>
            <input id="ed_due" type="date" value="${esc(i.due || '')}">
          </div>
        </label>
        <label class="f">${te('Follow up reminder')}
          <div class="qdate-row">
            <button type="button" class="chip-pick" data-act="pickFu" data-d="${deps.isoDay(1)}T09:00">${te('Tomorrow 9am')}</button>
            <button type="button" class="chip-pick" data-act="pickFu" data-d="${deps.isoDay(2)}T09:00">${te('In 2 days')}</button>
            <input id="ed_fu" type="datetime-local" value="${esc(i.followUp || '')}">
          </div>
        </label>
        <div class="row"><button class="primary small" data-act="saveEdit">${te('Save')}</button><button class="small" data-act="cancelEdit">${te('Cancel')}</button><span class="grow"></span><button class="ghost danger small" data-act="delItem">${te('Delete')}</button></div>
      </div><span></span></div>`;
    }
    const ds = deps.dueState(i);
    const meta = [
      i.owner ? esc(i.owner) : '',
      i.due ? `<span class="pill ${ds}">${ds === 'overdue' ? te('Overdue') + ' · ' : te('Due') + ' '}${MM.fmtDate(i.due + 'T12:00:00')}</span>` : '',
      i.evidence && i.evidence.date ? MM.fmtDate(i.evidence.date) : '',
      opts.showThread && t ? `<a href="#" data-act="openThread" data-key="${esc(t.key)}">${esc(MM.normSubject(t.subject)).slice(0, 48)}</a>` : '',
    ].filter(Boolean).join(' · ');
    const check = type === 'commitment'
      ? `<input type="checkbox" title="${te('Mark done')}" data-act="toggleDone" ${i.status === 'done' ? 'checked' : ''}>` : '';
    const quote = i.evidence && i.evidence.quote && i.evidence.quote !== i.text ? `<div class="quote">“${esc(i.evidence.quote.slice(0, 220))}”</div>` : '';
    const st = MM.itemState(S.db, i);
    const rd = MM.itemReadiness(S.db, i);
    const rdPill = rd.state === 'blocked' ? `<span class="pill overdue" title="${esc(rdText(rd))}">${te('Blocked')}</span>` : rd.state === 'ready' ? `<span class="pill ok" title="${esc(rdText(rd))}">${te('Ready')}</span>` : '';
    const fu = i.followUp && i.status !== 'done' ? `<span class="pill ${new Date(i.followUp) <= new Date() ? 'overdue' : ''}">⏰ ${MM.fmtDate(i.followUp, true)}</span>` : '';
    const review = st.state === 'review' ? `<div class="review"><div class="small"><b>${te('New reply')}</b> ${te('from {name}', { name: st.candidate.fromName || st.candidate.from })} · ${MM.fmtDate(st.candidate.date)}: ${esc((st.candidate.snippet || '').slice(0, 120))}</div>
      <div class="row"><button class="small primary" data-act="resolveBy" data-mid="${esc(st.candidate.id)}">${te('Resolved by this reply')}</button><button class="small" data-act="stillWaiting" data-date="${esc(st.candidate.date)}">${te('Still waiting')}</button></div></div>` : '';
    return `<div class="item ${i.status === 'done' ? 'done' : ''}" data-id="${esc(i.id)}"><span class="glyph g-${type}" title="${esc(tr(ty.label))}">${ty.glyph}</span>
      <div class="txt"><div class="main">${esc(i.text)}</div>${quote}<div class="meta">${[meta, fu, st.state === 'waiting' ? '<span class="pill">' + te('Waiting') + '</span>' : st.state === 'review' ? '<span class="pill soon">' + te('Needs review') + '</span>' : '', rdPill].filter(Boolean).join(' · ')}</div>${review}</div>
      <span class="row">${check}<button class="ghost small" data-act="edit" title="${te('Edit')}">${te('Edit')}</button></span></div>`;
  }

  const roleSelect = (S, id, val, attrs) => `<select id="${esc(id)}" class="roleSel" ${attrs || ''}>${MM.allRoles(S.db).map((r) => `<option value="${esc(r.k)}" ${r.k === val ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}<option value="__custom__">${te('+ Add custom role…')}</option></select>`;

  const customRoleFormHTML = (S, inId = 'spCustomRoleIn', colId = 'spCustomRoleCol', saveAct = 'saveCustomRole', cancelAct = 'cancelCustomRole') => {
    const customRoles = (S.db.settings && S.db.settings.customRoles) || [];
    const nextCol = MM.CUSTOM_ROLE_COLORS[customRoles.length % MM.CUSTOM_ROLE_COLORS.length];
    return `<div class="row" style="margin-top:4px"><input id="${esc(inId)}" class="grow" placeholder="${te('e.g. RFQ to Vendor, Finance, Accounting')}" maxlength="40" aria-label="${te('New role name')}"><input id="${esc(colId)}" type="color" value="${nextCol}" aria-label="${te('New role color')}" title="${te('Role color')}" style="width:32px;height:30px;padding:2px"><button type="button" class="primary small" data-act="${esc(saveAct)}">${te('Add')}</button>${cancelAct ? `<button type="button" class="ghost small" data-act="${esc(cancelAct)}">${te('Cancel')}</button>` : ''}</div>`;
  };

  /* ✦ Ask button: always visible (unless PRD-strict), so AI is easy to find. Not set up yet → opens the ✦ AI tab. */
  function aiButton(S, act, what, sends) {
    if (S.prefs && S.prefs.strict) return `<div class="row small"><button class="small ai-btn" disabled title="${te('PRD-strict mode blocks AI')}">${te('✦ Ask AI {what}', { what })}</button><span class="faint">${te('off in PRD-strict mode')}</span></div>`;
    const on = S.ai && S.ai.enabled; const name = on ? MMAI.label(S.ai) : 'AI'; const local = on && S.ai.provider === 'nano';
    if (!on) return `<div class="row small"><button class="small ai-btn" data-act="goAI">${te('✦ Ask AI {what}', { what })}</button><span class="faint">${te('set up first · off by default')}</span></div>`;
    return `<div class="row small"><button class="small ai-btn" data-act="${esc(act)}" ${S.aiBusy ? 'disabled' : ''}>${S.aiBusy ? te('Asking {name}…', { name }) : te('✦ Ask {name} {what}', { name, what })}</button><span class="faint">${local ? te('stays on this computer') : te('sends {what} to {name}', { what: sends, name })}</span></div>${S.aiErr ? `<div class="small" style="color:var(--bad)">${esc(S.aiErr)}</div>` : ''}`;
  }

  /* Find the rest of the project: Gmail search by PO / RFQ numbers or the clean subject. */
  function relatedCard(S, deps, t, mapIds) {
    const target = mapIds.includes(S.db.settings.lastMapId) ? S.db.settings.lastMapId : mapIds[0];
    const q = S.relQ != null && S.relFor === t.key ? S.relQ : MM.relatedQuery(t.subject);
    const ids = MM.extractIds(MM.normSubject(t.subject));
    return `<section class="card"><h3>${te('Find related emails')}</h3>
      <div class="small muted">${ids.length ? te('Search Gmail for other threads in this project by reference number. Add material, sub-vendor or shipping threads too: search for them, tick them, add.') : te('Search Gmail for other threads in this project by subject. Add material, sub-vendor or shipping threads too: search for them, tick them, add.')}</div>
      <div class="row"><input id="relQ" class="grow" value="${esc(q)}" data-key="${esc(t.key)}"><button class="primary" data-act="searchRelated" data-map="${esc(target)}">${te('Search Gmail')}</button></div>
      ${(() => { const qs = MMScan.suggestQueries(S.db, target).concat((((S.db.aiSugg || {})[target] || {}).queries) || []).filter((x) => x.q !== q).slice(0, 6);
        return qs.length ? `<div class="small muted">${te('Smart searches from this map')}</div><div class="qchips">${qs.map((x) => `<button class="chipbtn" data-act="useQuery" data-q="${esc(x.q)}" data-map="${esc(target)}" title="${esc(qWhy(x) + ': ' + x.q)}">${x.source === 'ai' ? '✦ ' : ''}${esc(qLabel(x))}</button>`).join('')}</div>` : ''; })()}
      ${ids.length ? `<div class="small faint">${te('Auto-add keywords on this map: {list}', { list: (((deps.mapById(target) || {}).rules || {}).keywords || []).join(', ') || tr('none') })}</div>` : ''}
    </section>`;
  }

  /* Gmail list or search results: pick threads to add. */
  function listView(S, deps) {
    const mps = MM.mapsFor(S.db, deps.acct());
    if (!mps.length) return `<div class="empty stack" style="align-items:center"><strong>${te('Open one email conversation')}</strong>${te('Open an email and create a map from it first. Then search Gmail here and add the other threads of the project.')}</div>`;
    const target = S.listMap && deps.mapById(S.listMap) ? S.listMap : (S.db.settings.lastMapId && deps.mapById(S.db.settings.lastMapId) ? S.db.settings.lastMapId : mps[0].id);
    S.listMap = target;
    const inMap = (k) => S.db.threads[k] && S.db.threads[k].mapIds.includes(target);
    S.listSel = S.listSel || {};
    const key = ((S.diag && S.diag.hash) || '') + (S.query || '') + target;
    if (S.listSelFor !== key && S.listSelFor !== key + '|scored') {
      S.listSelFor = key; S.listSel = {};
      if (S.searchFor === target) S.rows.forEach((r) => { if (!inMap(r.key)) S.listSel[r.key] = true; });
    }
    const prof = MMScan.mapProfile(S.db, target); const ai = S.aiAdd && S.aiAdd.map === target ? S.aiAdd.by : {};
    const scored = S.rows.map((r) => Object.assign({ r }, MMScan.scoreAgainst(prof, r, S.db.settings.selfEmails)));
    if (S.listSelFor !== key + '|scored') { S.listSelFor = key + '|scored'; scored.forEach((x) => { if (x.score >= 5 && !inMap(x.r.key)) S.listSel[x.r.key] = true; }); }
    scored.sort((a, b) => (inMap(a.r.key) - inMap(b.r.key)) || ((ai[b.r.key] ? 10 : 0) + b.score) - ((ai[a.r.key] ? 10 : 0) + a.score));
    const n = S.rows.filter((r) => S.listSel[r.key] && !inMap(r.key)).length;
    return `<section class="card">
      <h3>${S.query ? te('Search results') : te('Threads on this page')} · ${S.rows.length}</h3>
      ${S.query ? `<div class="small muted">${te('Gmail search:')} <b>${esc(S.query)}</b></div>` : '<div class="small muted">' + te('Search Gmail (or open a label) to find the project\'s other threads, then tick and add them.') + '</div>'}
      <div class="row"><label class="small muted" for="listMap">${te('Add to')}</label><select id="listMap" class="grow">${mps.map((m) => `<option value="${esc(m.id)}" ${m.id === target ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></div>
      <div class="row small"><button class="small ghost" data-act="selAll">${te('Select all')}</button><button class="small ghost" data-act="selNone">${te('Clear')}</button>${Object.keys(ai).length ? '<button class="small ghost" data-act="selAI">' + te('Select AI picks') + '</button>' : ''}</div>
      ${aiButton(S, 'aiRows', tr('which belong'), tr('these subjects and previews'))}
      <div class="rows">${scored.map(({ r, score, reasons }) => {
        const already = inMap(r.key); const why = ai[r.key] ? '✦ ' + ai[r.key].reason : reasons.length ? reasons.slice(0, 2).join(' · ') : '';
        const otherTh = !already && S.db.threads[r.key];
        const visIds = new Set(mps.map((m) => m.id));
        const otherNames = otherTh ? (otherTh.mapIds || []).filter((id) => visIds.has(id)).map((id) => (deps.mapById(id) || {}).name).filter(Boolean) : [];
        const whereText = already ? ' · ' + te('in this map') : otherNames.length ? ' · ' + te('in “{names}”', { names: otherNames.slice(0, 2).join(', ') + (otherNames.length > 2 ? '…' : '') }) : '';
        return `<div class="lrow ${already ? 'in' : ''}">
          <label class="lrow-main"><input type="checkbox" data-k="${esc(r.key)}" ${already ? 'checked disabled' : S.listSel[r.key] ? 'checked' : ''}>
            <div class="grow"><div class="s">${esc(r.subject)}</div><div class="small muted">${esc(r.participants.slice(0, 2).map((p) => p.name || p.email).join(', '))}${r.count > 1 ? ' · ' + r.count : ''} · ${MM.fmtDate(r.date)}${whereText}</div>${!already && why ? `<div class="small match ${score >= 5 || ai[r.key] ? 'strong' : ''}">${esc(why)}</div>` : ''}</div>
          </label>
          ${already ? '' : roleSelect(S, 'lr_' + r.key, (S.listRole || {})[r.key] || (ai[r.key] && ai[r.key].role) || MM.guessRole(r), 'data-k="' + esc(r.key) + '"')}
        </div>`;
      }).join('')}</div>
      ${S.addingRoleFor && S.addingRoleFor.kind === 'list' && S.rows.some((r) => r.key === S.addingRoleFor.id) ? customRoleFormHTML(S) : ''}
      <div class="row"><button class="primary" id="addRowsBtn" data-act="addRows" ${n ? '' : 'disabled'}>${n === 1 ? te('Add {n} thread to map', { n }) : te('Add {n} threads to map', { n })}</button></div>
      <div class="small faint">${te('Open any added thread later to pull in all its messages. Only the subject, people, date and a preview are stored now.')}</div>
    </section>`;
  }

  /* Decisions, tasks, deadlines and questions read from this thread's messages: one click to add. */
  function foundCard(S, deps, t, capMaps) {
    const mapId = capMaps.includes(S.db.settings.lastMapId) ? S.db.settings.lastMapId : capMaps[0];
    const live = Object.assign({}, t, { messages: t.messages.map((m) => { const st = deps.stored(); const o = st && (st.messages || []).find((x) => x.id === m.id); return m.cands || !o ? m : Object.assign({}, m, { cands: o.cands }); }) });
    const c = MMExtract.forThread(S.db, mapId, live);
    const label = (x) => { const ty = MM.safeType(x.type); return ty === 'commitment' ? (x.kind === 'deadline' ? tr('Deadline') : tr('Task')) : tr(MM.TYPES[ty].label); };
    S.found = c;
    const allLiveIds = (live.messages || []).flatMap((m) => (m.cands || []).map((x) => x.id));
    const dismissedHere = (S.db.dismissed || []).filter((id) => allLiveIds.includes(id));
    return `<section class="card"><h3>${te('Found in this email · {n}', { n: c.length })}</h3>
      <div class="small muted">${te('Read from the messages on this computer. Add the ones that matter.')}${t.messages.some((m) => m.collapsed) ? ' ' + te('Expand all messages (⤢ in Gmail) to read more.') : ''}</div>
      ${c.slice(0, 12).map((x, i) => { const ty = MM.safeType(x.type); return `<div class="sugg cand"><div class="row" style="align-items:flex-start;gap:6px"><span class="glyph g-${ty}">${MM.TYPES[ty].glyph}</span><div class="grow">${esc(x.text)}</div></div>
        <div class="small muted">${[esc(label(x)), x.due ? te('due {date}', { date: MM.fmtDate(x.due + 'T12:00:00') }) : '', esc(x.fromName || ''), MM.fmtDate(x.date), x.source === 'ai' ? '✦ ' + esc(x.by || 'AI') : '', x.unverified ? '<span class="pill">' + te('unverified quote') + '</span>' : ''].filter(Boolean).join(' · ')}</div>
        <div class="row"><button class="small primary" data-act="addFound" data-i="${i}" data-map="${esc(mapId)}">${te('Add {label}', { label: label(x).toLowerCase() })}</button><button class="small ghost" data-act="dismissFound" data-i="${i}">${te('Not Apply')}</button></div></div>`; }).join('') || '<div class="small muted">' + te('Nothing found yet.') + '</div>'}
      ${dismissedHere.length ? `<details class="mm-details"><summary>${te('Dismissed suggestions ({n})', { n: dismissedHere.length })}</summary><div class="stack">${dismissedHere.map((id) => `<div class="row small" style="justify-content:space-between"><span class="muted">${te('Dismissed item')}</span><button class="ghost small" data-act="restoreDismissed" data-id="${esc(id)}">${te('Restore')}</button></div>`).join('')}</div></details>` : ''}
      ${aiButton(S, 'aiRead', tr('to read this thread'), tr("this thread's text"))}
    </section>`;
  }

  function threadView(S, deps) {
    const t = S.thread;
    if (!t && S.status === 'list') return listView(S, deps);
    if (!t) {
      const steps = `<ol class="steps"><li>${te('Open Gmail in this window.')}</li><li>${te('Click one email conversation so you can read it (not the inbox list).')}</li><li>${te('It appears here. Click')} <b>${te('Create map')}</b>.</li></ol>`;
      const box = {
        nogmail: `<strong>${te('Gmail isn\'t open')}</strong>${te('MailMap works on the Gmail tab in this window.')}${steps}<button class="primary" data-act="openGmail">${te('Open Gmail')}</button>`,
        inbox: `<strong>${te('Open one email conversation')}</strong>${te('You\'re on a Gmail list. Click any email to open it and it shows up here.')}${steps}`,
        noscript: `<strong>${te('Reload your Gmail tab once')}</strong>${te('MailMap can\'t reach this Gmail tab yet. That happens when Gmail was open before the extension was installed or updated.')}<button class="primary" data-act="reloadGmail">${te('Reload Gmail tab')}</button>`,
        unreadable: `<strong>${te('MailMap can\'t read this conversation')}</strong>${te('Gmail\'s page structure may have changed. Copy diagnostics (page structure only, no email content) to troubleshoot.')}<button class="primary" data-act="copyDiag">${te('Copy diagnostics')}</button>`,
      }[S.status] || `<strong>${te('Open a Gmail thread')}</strong>${steps}`;
      return `<div class="empty stack" style="align-items:center">${box}</div><div class="small muted" style="text-align:center">${te('Shortcut:')} <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>M</kbd> ${te('adds the open thread to your last map.')}</div>`;
    }
    const st = deps.stored();
    const mapIds = st ? st.mapIds : [];
    const people = MM.participantsOf(t, S.db.settings.selfEmails);
    const dates = t.messages.map((m) => m.date).filter(Boolean).sort();
    const chips = mapIds.map((id) => { const m = deps.mapById(id); return m ? `<div class="maprow"><span class="chip"><span class="dot" style="background:${MM.safeColor(m.color)}"></span><button type="button" class="chip-open" data-act="openMapTab" data-map="${esc(id)}" title="${te('Open map “{name}”', { name: m.name })}">${esc(m.name)}</button><button type="button" data-act="unmap" data-map="${esc(id)}" title="${te('Remove from map')}" aria-label="${te('Remove from {name}', { name: m.name })}">×</button></span>
      <label class="small muted row" style="gap:4px">${te('Role')} ${roleSelect(S, 'role_' + id, MM.roleOf(st, id, S.db), 'data-map="' + esc(id) + '"')}</label></div>` : ''; }).join('');
    let detachConfirmHtml = '';
    if (S.confirmDetach && S.confirmDetach.threadKey === t.key && mapIds.includes(S.confirmDetach.mapId)) {
      const dm = deps.mapById(S.confirmDetach.mapId);
      const impact = MM.detachImpact(S.db, t.key, S.confirmDetach.mapId);
      if (dm) {
        const iCount = impact.items.length, lCount = impact.links.length;
        const itemPreview = iCount ? `<ul style="margin:2px 0;padding-left:16px">${impact.items.slice(0, 4).map((i) => `<li class="small">${(MM.TYPES[i.type] || MM.TYPES.note).glyph} ${esc(i.text)}</li>`).join('')}${iCount > 4 ? `<li class="small muted">${te('+{n} more', { n: iCount - 4 })}</li>` : ''}</ul>` : '';
        detachConfirmHtml = `<div id="detachConfirm" class="confirm stack" role="region" aria-label="${te('Review detach evidence')}">
          <strong>${te('Review detach from “{name}”', { name: dm.name })}</strong>
          <div class="small muted">${iCount ? (iCount === 1 ? te('{n} logged item cites this thread.', { n: iCount }) : te('{n} logged items cite this thread.', { n: iCount })) : ''}${iCount && lCount ? ' ' : ''}${lCount ? (lCount === 1 ? te('{n} thread link will be removed.', { n: lCount }) : te('{n} thread links will be removed.', { n: lCount })) : ''}</div>
          ${itemPreview}
          <div class="row" style="flex-wrap:wrap">
            <button type="button" class="small primary" data-act="confirmUnmap" data-map="${esc(dm.id)}" data-remove-items="0">${iCount ? te('Detach & keep items') : te('Detach thread')}</button>
            ${iCount ? `<button type="button" class="small danger" data-act="confirmUnmap" data-map="${esc(dm.id)}" data-remove-items="1">${te('Detach & remove {n}', { n: iCount })}</button>` : ''}
            <button type="button" class="small" data-act="cancelUnmap">${te('Cancel')}</button>
          </div>
        </div>`;
      }
    }
    const addRoleRow = S.addingRoleFor && S.addingRoleFor.kind === 'map' && mapIds.includes(S.addingRoleFor.id) ? customRoleFormHTML(S) : '';
    const suggList = MM.suggestMaps(S.db, t);
    const suggIds = new Set(suggList.map((s) => s.map.id));
    const otherMaps = deps.maps().filter((m) => !mapIds.includes(m.id));
    const showDropdown = otherMaps.some((m) => !suggIds.has(m.id));
    const defaultMapName = MM.normSubject(t.subject).slice(0, 60);
    let mapControls = '';
    if (!mapIds.length && !deps.maps().length) {
      const val = S.newMapDraft || defaultMapName;
      mapControls = `<div><label class="field-lbl" for="newMap">${te('Map name')}</label><div class="row"><input id="newMap" class="grow" placeholder="${te('Map name')}" value="${esc(val)}" data-suggest="${esc(defaultMapName)}" title="${te('Press Tab to use this thread\'s subject')}" enterkeyhint="done"><button type="button" class="primary" data-act="newMap">${te('Create map')}</button></div></div>`;
    } else if (!mapIds.length) {
      const suggHtml = suggList.length ? `<div class="stack"><div class="small muted" style="font-weight:500">${suggList.length > 1 ? te('Suggested maps') : te('Suggested map')}</div>${suggList.map((s) => `<div class="suggest"><span class="dot" style="width:8px;height:8px;border-radius:50%;background:${MM.safeColor(s.map.color)}"></span><div class="grow"><b>${esc(s.map.name)}</b><div class="small muted">${esc(s.why)}</div></div><button type="button" class="primary small" data-act="addTo" data-map="${esc(s.map.id)}" aria-label="${te('Add thread to {name}', { name: s.map.name })}">${te('Add to')}</button></div>`).join('')}</div>` : '';
      const dropHtml = showDropdown ? `<div><label class="field-lbl" for="addSel">${te('Add to existing map')}</label><div class="row"><select id="addSel" class="grow">${otherMaps.map((m) => `<option value="${esc(m.id)}" ${m.id === S.db.settings.lastMapId ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select><button type="button" class="${suggList.length ? '' : 'primary'}" data-act="addSel">${te('Add to')}</button></div></div>` : '';
      const createHtml = `<div><label class="field-lbl" for="newMap">${te('Or create new map')} <span class="faint">· ${te('Tab to use subject')}</span></label><div class="row"><input id="newMap" class="grow" placeholder="${te('e.g. {name}', { name: defaultMapName.slice(0, 44) })}" value="${esc(S.newMapDraft)}" data-suggest="${esc(defaultMapName)}" title="${te('Press Tab to use this thread\'s subject')}" enterkeyhint="done"><button type="button" data-act="newMap">${te('Create new map')}</button></div></div>`;
      mapControls = `${suggHtml}${dropHtml}<div class="divider-or" aria-hidden="true"><span>${te('or')}</span></div>${createHtml}`;
    } else {
      const suggHtml = suggList.length ? `<div class="stack">${suggList.map((s) => `<div class="suggest calm"><span class="dot" style="width:8px;height:8px;border-radius:50%;background:${MM.safeColor(s.map.color)}"></span><div class="grow"><b>${esc(s.map.name)}</b><div class="small muted">${esc(s.why)}</div></div><div class="suggest-acts"><button type="button" class="small" data-act="switchTo" data-map="${esc(s.map.id)}" aria-label="${te('Switch thread to {name}', { name: s.map.name })}">${te('Switch to')}</button><button type="button" class="ghost small" data-act="alsoAddTo" data-map="${esc(s.map.id)}" title="${te('Keep in current map and also add to {name}', { name: s.map.name })}">${te('Also add')}</button></div></div>`).join('')}</div>` : '';
      const dropHtml = showDropdown ? `<div><label class="field-lbl" for="addSel">${te('Switch to another map')}</label><div class="row"><select id="addSel" class="grow">${otherMaps.map((m) => `<option value="${esc(m.id)}" ${m.id === S.db.settings.lastMapId ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select><button type="button" class="small" data-act="switchSel">${te('Switch to')}</button><button type="button" class="ghost small" data-act="alsoAddSel" title="${te('Keep in current map and also add here')}">${te('Also add')}</button></div></div>` : '';
      const createHtml = `<div><label class="field-lbl" for="newMap">${otherMaps.length ? te('Or move to a new map') : te('New map name')}</label><div class="row"><input id="newMap" class="grow" placeholder="${te('e.g. {name}', { name: defaultMapName.slice(0, 44) })}" value="${esc(S.newMapDraft)}" data-suggest="${esc(defaultMapName)}" title="${te('Press Tab to use this thread\'s subject')}" enterkeyhint="done"><button type="button" class="small" data-act="newMap">${te('Create & switch')}</button></div></div>`;
      mapControls = `<details class="mm-details map-manage" id="mapManageDetails"${S.mapSwitchOpen ? ' open' : ''}><summary>${otherMaps.length ? te('Switch map or create new') : te('Move to a new map')}</summary><div class="stack">${suggHtml}${dropHtml}${otherMaps.length ? '<div class="divider-or" aria-hidden="true"><span>' + te('or') + '</span></div>' : ''}${createHtml}</div></details>`;
    }

    const capMaps = mapIds.length ? mapIds : [];
    const capture = capMaps.length ? `<section class="card">
        <h3>${te('Log from this thread')}</h3>
        <div class="seg" role="group" aria-label="${te('Type')}">${Object.entries(MM.TYPES).map(([k, v]) => `<button data-act="capType" data-t="${esc(k)}" aria-pressed="${S.capType === k}">${esc(tr(v.label))}</button>`).join('')}</div>
        <textarea id="capText" placeholder="${te('What was decided or promised? Select text in the email, then press “Use selection”.')}">${esc(S.draft)}</textarea>
        <div class="row">
          <button class="small" data-act="useSel">${te('Use selection')}</button>
          ${S.capType === 'commitment' || S.capType === 'question' ? `<input id="capOwner" class="grow" value="${esc(S.capOwner || '')}" placeholder="${te('Owner')}"><input id="capDue" type="date" value="${esc(S.capDue || '')}" title="${te('Due date')}">` : ''}
        </div>
        ${S.capType === 'commitment' || S.capType === 'question' ? `<div class="qdate-row">
          <button type="button" class="chip-pick" data-act="pickCapDue" data-d="${deps.isoDay(1)}">${te('Tomorrow')}</button>
          <button type="button" class="chip-pick" data-act="pickCapDue" data-d="${deps.isoDay(3)}">${te('In 3 days')}</button>
          <button type="button" class="chip-pick" data-act="pickCapDue" data-d="${deps.isoDay(7)}">${te('Next week')}</button>
        </div>` : ''}
        ${capMaps.length > 1 ? `<label class="f">${te('Map')}<select id="capMap">${capMaps.map((id) => `<option value="${esc(id)}" ${id === S.db.settings.lastMapId ? 'selected' : ''}>${esc((deps.mapById(id) || {}).name)}</option>`).join('')}</select></label>` : ''}
        <div class="row"><button class="primary" data-act="capture">${te('Log {type}', { type: tr((MM.TYPES[S.capType] || MM.TYPES.note).label).toLowerCase() })}</button><span class="small faint" id="selHint">${S.selection ? te('Selection ready as evidence') : ''}</span></div>
      </section>` : '';

    const items = S.db.items.filter((i) => i.evidence && i.evidence.threadKey === t.key).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const linkable = capMaps.length ? Object.values(S.db.threads).filter((x) => x.key !== t.key && x.mapIds.some((id) => capMaps.includes(id))) : [];
    const links = S.db.links.filter((l) => l.a === t.key || l.b === t.key);

    let companionHtml = '';
    if (typeof globalThis.MMCompanion === 'object' && globalThis.MMCompanion) {
      const ocStrict = !!(S.prefs && S.prefs.strict);
      const imId = (t.messages || []).map((m) => m && m.messageId).find(Boolean) || '';
      const ctx = MMCompanion.resolveOrderContext(S.db, { account: deps.acct(), threadKey: t.key, internetMessageId: imId }, { strict: ocStrict });
      if (ctx.matched && (ctx.hasAudit || ctx.openRiskCount > 0 || ctx.draftCount > 0)) {
        const RISK_TXT = { finish_conflict: tr('Finish conflict'), revision_conflict: tr('Revision conflict'), quantity_conflict: tr('Quantity conflict'), tolerance_conflict: tr('Tolerance conflict'), price_conflict: tr('Price conflict'), schedule_slip: tr('Schedule slip'), schedule_risk: tr('Schedule risk') };
        const pillCls = ctx.highRiskCount ? 'overdue' : ctx.openRiskCount ? 'soon' : 'ok';
        const riskTxt = ctx.openRiskCount ? (ctx.openRiskCount === 1 ? tr('{n} open risk', { n: 1 }) : tr('{n} open risks', { n: ctx.openRiskCount })) : tr('No open risks');
        const ctxTh = Object.prototype.hasOwnProperty.call(S.db.threads, ctx.threadKey) ? S.db.threads[ctx.threadKey] : null;
        const firstMid = (ctxTh && ctxTh.messages && ctxTh.messages[0] && ctxTh.messages[0].id) || (ctx.threadKey === t.key && t.messages && t.messages[0] && t.messages[0].id) || '';
        const bodyHtml = ocStrict
          ? '<div class="small muted">' + te('PRD-strict mode hides risk quotes and follow-up drafts.') + '</div>'
          : `${ctx.coverage ? `<div class="small oc-cov${ctx.hasCoverageGap ? ' warn' : ' muted'}">${esc(ctx.coverage)}</div>` : ''}
             ${ctx.openRisks.slice(0, 2).map((r) => `<div class="oc-risk"><span class="pill ${r.severity === 'high' ? 'overdue' : 'soon'}">${esc(RISK_TXT[r.type] || tr('Conflict'))}</span> <span class="small">${esc((r.values || []).filter(Boolean).join(' vs '))}</span></div>`).join('')}
             ${ctx.draftCount ? `<div class="small muted">${ctx.draftCount === 1 ? te('{n} suggested draft · never auto-sent', { n: 1 }) : te('{n} suggested drafts · never auto-sent', { n: ctx.draftCount })}</div>` : ''}`;
        companionHtml = `<section class="card order-companion-card" id="orderCompanionCard" data-map="${esc(ctx.mapId)}">
          <div class="row oc-head"><h3>${te('Order Companion')} · ${esc(ctx.mapName)}</h3><span class="pill ${pillCls}">${esc(riskTxt)}</span></div>
          <div class="small muted">${ctx.threadCount === 1 ? te('{n} thread in order cluster', { n: 1 }) : te('{n} threads in order cluster', { n: ctx.threadCount })}</div>
          ${bodyHtml}
          <div class="row"><button type="button" class="primary small" data-act="openHubOrder" data-map="${esc(ctx.mapId)}" data-thread="${esc(ctx.threadKey)}" data-msg="${esc(firstMid)}">${te('Open in Order Hub ↗')}</button></div>
        </section>`;
      }
    }

    const mapRds = mapIds.map((id) => MM.readinessOf(S.db, id, t.key)).filter((r) => r.state !== 'none');
    const spRd = mapRds.find((r) => r.state === 'blocked') || mapRds[0];
    const spRdHtml = spRd ? `<div id="spReadiness" class="row small"><span class="pill ${spRd.state === 'blocked' ? 'overdue' : 'ok'}">${spRd.state === 'blocked' ? te('Blocked') : te('Ready')}</span><span class="muted">${esc(rdText(spRd))}</span></div>` : '';
    const pendingMatch = MM.matchPendingCompose(S.db, t);
    const pendingMap = pendingMatch ? deps.mapById(pendingMatch.mapId) : null;
    const pendingBanner = pendingMatch && pendingMap ? `<div id="pendingComposeBanner" class="suggest" role="region" aria-label="${te('Bind started email')}"><span class="dot" style="width:8px;height:8px;border-radius:50%;background:${MM.safeColor(pendingMap.color)}"></span><div class="grow"><b>${te('Bind started email to “{name}”?', { name: pendingMap.name })}</b><div class="small muted">${pendingMatch.sourceThreadKey ? te('Links as “{label}”', { label: tr(pendingMatch.linkLabel) }) : te('Matches pending compose subject')}</div></div><div class="suggest-acts"><button type="button" class="primary small" data-act="bindPendingCompose" data-id="${esc(pendingMatch.id)}">${te('Bind to map')}</button><button type="button" class="ghost small" data-act="cancelPendingCompose" data-id="${esc(pendingMatch.id)}">${te('Dismiss')}</button></div></div>` : '';
    const activeMapId = mapIds[0];
    const mapPending = activeMapId ? (S.db.pendingComposes || []).filter((pc) => pc.mapId === activeMapId) : [];
    const defaultFollowSubj = `Follow-up: ${MM.normSubject(t.subject).slice(0, 56)}`;
    const startRelatedHtml = activeMapId ? `<details class="mm-details map-manage" id="startRelatedDetails"${S.startRelatedOpen ? ' open' : ''}><summary>${te('Start related email')}</summary><div class="stack" style="margin-top:6px">
      <label class="f">${te('Subject')}<input id="srSubject" value="${esc(defaultFollowSubj)}" maxlength="200" placeholder="${te('Subject for related email')}"></label>
      <label class="f">${te('To (optional)')}<input id="srTo" type="email" maxlength="254" placeholder="${te('vendor@company.com')}"></label>
      <label class="f">${te('Link as')}<select id="srLabel">${MM.LINK_LABELS.map((x) => `<option value="${esc(x)}" ${x === 'branched from' ? 'selected' : ''}>${esc(tr(x))}</option>`).join('')}</select></label>
      <div class="row"><button type="button" class="primary small" data-act="startRelatedEmail" data-map="${esc(activeMapId)}">${te('Open Gmail compose ↗')}</button></div>
      ${mapPending.length ? `<div id="pendingComposesList" class="stack" style="margin-top:4px"><div class="small muted">${te('Waiting for sent thread ({n}):', { n: mapPending.length })}</div>${mapPending.map((pc) => `<div class="row small"><span class="grow">${esc(pc.subject)}</span><button type="button" class="ghost small" data-act="cancelPendingCompose" data-id="${esc(pc.id)}" title="${te('Cancel pending compose')}">×</button></div>`).join('')}</div>` : ''}
    </div></details>` : '';

    return `<section class="card">
        <div class="subject">${esc(t.subject)}</div>
        <div class="small muted num">${t.messages.length === 1 ? te('{n} message', { n: 1 }) : te('{n} messages', { n: t.messages.length })} · ${people.length === 1 ? te('{n} person', { n: 1 }) : te('{n} people', { n: people.length })}${dates.length ? ' · ' + MM.fmtDate(dates[0]) + (dates.length > 1 ? ' – ' + MM.fmtDate(dates[dates.length - 1]) : '') : ''}</div>
        ${pendingBanner}
        ${chips ? `<div class="stack">${chips}</div>` : '<div class="small muted">' + te('Not in a map yet.') + '</div>'}
        ${spRdHtml}
        ${detachConfirmHtml}
        ${addRoleRow}
        ${mapControls}
        ${startRelatedHtml}
      </section>
      ${companionHtml}
      ${mapIds.length ? relatedCard(S, deps, t, mapIds) : ''}
      ${capture}
      ${capMaps.length && !(S.prefs && S.prefs.strict) ? foundCard(S, deps, t, capMaps) : ''}
      ${items.length ? `<section class="card"><h3>${te('Logged from this thread')}</h3><div>${items.map((i) => itemHTML(S, deps, i)).join('')}</div></section>` : ''}
      ${linkable.length ? `<section class="card"><h3>${te('Linked threads')}</h3>
        ${links.map((l) => { const o = S.db.threads[l.a === t.key ? l.b : l.a]; return o ? `<div class="row small"><span class="pill ${l.label === 'blocks' ? 'overdue' : ''}">${esc(tr(l.label))}</span><a href="#" class="grow" data-act="openThread" data-key="${esc(o.key)}">${esc(o.subject)}</a><button class="ghost small" data-act="unlink" data-id="${esc(l.id)}">×</button></div>` : ''; }).join('')}
        <div class="row"><select id="linkSel" class="grow">${linkable.map((x) => `<option value="${esc(x.key)}">${esc(MM.normSubject(x.subject).slice(0, 60))}</option>`).join('')}</select></div>
        <div class="row"><select id="linkLabel">${MM.LINK_LABELS.map((x) => `<option value="${esc(x)}">${esc(tr(x))}</option>`).join('')}</select><button data-act="link">${te('Link')}</button></div>
      </section>` : ''}`;
  }

  function mindmapPreviewBody(S, m, threads, items) {
    const sugg = MMScan.suggestLinks(S.db, m.id);
    const sel = S.thread && S.thread.key;
    const svg = MMViews.mindmapPreview({ db: S.db, map: m, threads, items, sel, fold: S.mmFold, open: S.mmOpen, showItems: S.mmShowItems, sugg });
    const summary = [threads.length === 1 ? tr('{n} thread', { n: 1 }) : tr('{n} threads', { n: threads.length }), items.length === 1 ? tr('{n} logged item', { n: 1 }) : tr('{n} logged items', { n: items.length }), sugg.length === 1 ? tr('{n} suggested link', { n: 1 }) : tr('{n} suggested links', { n: sugg.length })].join(', ');
    const tools = `<div class="mm-preview-tools">
      ${items.length ? `<button type="button" class="small" data-act="mmToggleItems" aria-pressed="${S.mmShowItems ? 'true' : 'false'}" title="${te('Show or hide logged decisions and tasks')}">${te('Items')}</button>` : ''}
      ${threads.length ? `<button type="button" class="small" data-act="mmToggleFit" aria-pressed="${S.mmFit ? 'true' : 'false'}" title="${te('Toggle fit to sidebar vs 100% zoom')}">${S.mmFit ? te('Fit') : '100%'}</button>` : ''}
      <button type="button" class="ghost small" data-act="openMindmap" title="${te('Open full Mind map in a tab')}">${te('Open ↗')}</button>
    </div>`;
    const body = threads.length
      ? `<figure class="mm-preview-fig"><div id="mmPreviewStage" class="mm-preview-stage ${S.mmFit ? 'fit' : 'pan-ready'}">${svg}</div><figcaption class="sr-only">${esc(summary)}</figcaption></figure>
         <div class="small faint">${threads.length === 1 ? te('Click a node to open in Gmail · Add related threads to grow this map.') : te('Click a thread to open in Gmail · Use +/− to fold branches.')}</div>`
      : '<div class="small muted">' + te('No threads in this map yet.') + '</div>';
    return `<div class="mm-preview-head"><h3>${te('Mind map')}</h3>${tools}</div>${body}`;
  }

  function mindmapPreviewCard(S, m, threads, items) {
    return `<section class="card mm-preview-card" id="mmPreviewCard">${mindmapPreviewBody(S, m, threads, items)}</section>`;
  }

  function refreshMindmapPreview(S, deps) {
    const card = $('#mmPreviewCard');
    const vis = deps.maps();
    const m = vis.find((x) => x.id === S.mapId) || vis[0];
    if (!card || !m) { deps.render(); return; }
    const oldStage = $('#mmPreviewStage');
    const sx = oldStage ? oldStage.scrollLeft : 0;
    const sy = oldStage ? oldStage.scrollTop : 0;
    const threads = MM.mapThreads(S.db, m.id).sort((a, b) => (b.lastDate || '').localeCompare(a.lastDate || ''));
    const items = MM.mapItems(S.db, m.id);
    card.innerHTML = mindmapPreviewBody(S, m, threads, items);
    const nextStage = $('#mmPreviewStage');
    if (nextStage) { nextStage.scrollLeft = sx; nextStage.scrollTop = sy; }
  }

  function mapView(S, deps) {
    const vis = deps.maps();
    if (!vis.length) return `<div class="empty stack" style="align-items:center"><strong>${S.db.maps.length ? te('No maps yet for this Gmail account') : te('No maps yet')}</strong>${te('Maps are made from email threads. Open a conversation in Gmail, then create the map from the “This thread” tab.')}<button class="primary" data-act="goThread">${te('Go to “This thread”')}</button></div>`;
    const m = vis.find((x) => x.id === S.mapId) || vis[0]; S.mapId = m.id;
    const threads = MM.mapThreads(S.db, m.id).sort((a, b) => (b.lastDate || '').localeCompare(a.lastDate || ''));
    const items = MM.mapItems(S.db, m.id);
    const decisions = items.filter((i) => i.type === 'decision').sort((a, b) => ((b.evidence && b.evidence.date) || b.createdAt).localeCompare((a.evidence && a.evidence.date) || a.createdAt));
    const commits = items.filter((i) => i.type === 'commitment' || i.type === 'question').sort((a, b) => (a.status === 'done') - (b.status === 'done') || (a.due || '9999').localeCompare(b.due || '9999'));
    const notes = items.filter((i) => i.type === 'note');
    const open = commits.filter((i) => i.status !== 'done');
    const overdue = open.filter((i) => deps.dueState(i) === 'overdue').length;
    const r = m.rules || {};
    const curCol = MM.safeColor(m.color);
    return `<div class="row"><select id="mapSel" class="grow">${vis.map((x) => `<option value="${esc(x.id)}" ${x.id === m.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select><input type="color" id="mapColor" value="${curCol}" title="${te('Custom color')}" style="width:32px;height:30px;padding:2px"></div>
      <div class="swatches">${MM.COLORS.map((c) => `<button type="button" class="swatch ${curCol.toLowerCase() === c.toLowerCase() ? 'on' : ''}" style="background:${c}" data-act="pickMapColor" data-c="${c}" aria-label="${te('Color {c}', { c })}"></button>`).join('')}</div>
      <div class="stats">
        <div class="stat"><b>${threads.length}</b><span>${te('threads')}</span></div>
        <div class="stat"><b>${decisions.length}</b><span>${te('decisions')}</span></div>
        <div class="stat"><b style="color:${overdue ? 'var(--bad)' : 'inherit'}">${open.length}</b><span>${te('open')}${overdue ? ' · ' + te('{n} overdue', { n: overdue }) : ''}</span></div>
      </div>
      <section class="card">
        <label class="row"><input type="checkbox" id="watchMap" data-act="watchMap" data-map="${esc(m.id)}" ${m.watchRows ? 'checked' : ''} ${!m.account || m.account !== deps.acct() || m.archived ? 'disabled' : ''}> ${te('Watch this map')}</label>
        <div class="small muted">${te('Flag changes to mapped threads visible in Gmail lists.')}</div>
        ${threads.filter((t) => !m.archived && m.watchRows?.[t.key]?.pending).map((t) => `<div class="row"><span class="grow">${te('New activity')} · ${esc(MM.normSubject(t.subject))}</span><button class="small" data-act="openThread" data-key="${esc(t.key)}">${te('Open thread')}</button></div>`).join('')}
      </section>
      ${mindmapPreviewCard(S, m, threads, items)}
      ${(() => { const sl = MMScan.suggestLinks(S.db, m.id).slice(0, 5); return sl.length ? `<section class="card"><h3>${te('Suggested links · {n}', { n: sl.length })}</h3><div class="small muted">${te('Threads that share numbers, materials, people or companies. Nothing is linked until you accept.')}</div>
        ${sl.map((l) => `<div class="sugg"><div class="small"><b>${esc(MM.normSubject(S.db.threads[l.a].subject).slice(0, 40))}</b> <span class="pill">${esc(tr(l.label))}</span> <b>${esc(MM.normSubject(S.db.threads[l.b].subject).slice(0, 40))}</b></div><div class="small muted">${esc(l.reasons.slice(0, 2).join(' · '))}</div>
          <div class="row"><button class="small primary" data-act="acceptSugg" data-a="${esc(l.a)}" data-b="${esc(l.b)}" data-label="${esc(l.label)}">${te('Link')}</button><button class="small ghost" data-act="dismissSugg" data-id="${esc(l.id)}">${te('Not related')}</button></div></div>`).join('')}
        <div class="small faint">${te('More, with a map view of them, in Full map ↗ → Suggestions.')}</div></section>` : ''; })()}
      <section class="card"><h3>${te('Commitments and questions')}</h3><div>${commits.length ? commits.map((i) => itemHTML(S, deps, i, { showThread: true })).join('') : '<div class="small muted">' + te('None yet. Select a promise in an email and press “● Commitment”.') + '</div>'}</div></section>
      <section class="card"><h3>${te('Decision log')}</h3><div>${decisions.length ? decisions.map((i) => itemHTML(S, deps, i, { showThread: true })).join('') : '<div class="small muted">' + te('No decisions logged yet.') + '</div>'}</div></section>
      ${notes.length ? `<section class="card"><h3>${te('Notes')}</h3><div>${notes.map((i) => itemHTML(S, deps, i, { showThread: true })).join('')}</div></section>` : ''}
      <section class="card"><h3>${te('Threads · latest activity')}</h3><div>${threads.map((t) => `<div class="thread-row" data-act="openThread" data-key="${esc(t.key)}"><div><div class="s">${esc(MM.normSubject(t.subject))}</div><div class="small muted">${te('{n} msgs', { n: (t.messages || []).length })} · ${esc((t.addedHow && t.addedHow[m.id]) || 'manual')}</div></div><span class="small muted num">${MM.fmtDate(t.lastDate)}</span></div>`).join('') || '<div class="small muted">' + te('No threads.') + '</div>'}</div></section>
      ${(() => { const pcs = (S.db.pendingComposes || []).filter((pc) => pc.mapId === m.id); return pcs.length ? `<section class="card" id="mapPendingComposes"><h3>${te('Pending related emails · {n}', { n: pcs.length })}</h3><div class="small muted">${te('Open Gmail compose finished threads to bind them to this map.')}</div>${pcs.map((pc) => `<div class="row small"><span class="grow">${esc(pc.subject)}</span><button type="button" class="ghost small" data-act="cancelPendingCompose" data-id="${esc(pc.id)}">${te('Cancel')}</button></div>`).join('')}</section>` : ''; })()}
      <section class="card"><h3>${te('Auto-add rules')}</h3>
        <div class="small muted">${te('Threads you open that match are added to this map automatically.')}</div>
        <label class="f">${te('Email domains')}<input id="ruleDomains" value="${esc((r.domains || []).join(', '))}" placeholder="${te('acme.com, vendor.io')}"></label>
        <label class="f">${te('Keywords in subject or body')}<input id="ruleKeywords" value="${esc((r.keywords || []).join(', '))}" placeholder="${te('Project Falcon, PO-2231')}"></label>
        <div class="row"><button data-act="saveRules">${te('Save rules')}</button></div>
      </section>
      <section class="card"><h3>${te('Privacy')}</h3>
        <label class="row small"><input type="checkbox" id="strictIn" data-act="setStrict" ${S.prefs && S.prefs.strict ? 'checked' : ''}> ${te('PRD-strict mode: metadata only (subject, people, dates, IDs). No email text, no previews, no AI.')}</label>
        <div class="small muted">${te('Off (personal mode): MailMap reads each opened message on this computer to find decisions, tasks and deadlines, and keeps the matched sentences. Turning strict mode on deletes the stored sentences, AI answers, and turns AI off.')}</div>
        ${S.confirmWipe ? `<div class="confirm"><span class="grow small">${te('Delete every map, thread, item, link and your API key from this browser? PRD-strict mode stays as it is. Export first if you want a backup.')}</span><button class="small danger" data-act="wipeYes">${te('Delete all')}</button><button class="small" data-act="wipeNo">${te('Keep')}</button></div>` : '<div><button class="ghost danger small" data-act="wipe">' + te('Delete all MailMap data') + '</button></div>'}
        <div class="small faint">${te('Maps belong to the Gmail account they were made in{now}. Other accounts\' maps stay hidden here.', { now: deps.acct() ? ' (' + tr('now: {acct}', { acct: deps.acct() }) + ')' : '' })}</div>
      </section>
      <section class="card"><h3>${te('AI (optional)')}</h3><div class="row small"><span class="grow muted">${S.prefs && S.prefs.strict ? te('Off: PRD-strict mode blocks AI.') : S.ai && S.ai.enabled ? te('On: {name}. Requests run only when you choose ✦ Ask or Review with AI.', { name: tr(MMAI.info(S.ai).long) }) : te('Off. Choose Claude, Gemini, Gemini Nano (on this computer) or Vertex AI.')}</span><button class="small" data-act="goAI">${te('✦ AI settings')}</button></div></section>
      <section class="card"><h3>${te('Map settings')}</h3>
        <div class="row"><input id="mapName" class="grow" value="${esc(m.name)}"><button data-act="rename">${te('Rename')}</button></div>
        ${S.confirmDelete ? `<div class="confirm"><span class="grow small">${te('Delete “{name}” and its {n} logged items?', { name: m.name, n: items.length })}</span><button class="small danger" data-act="delMapYes">${te('Delete')}</button><button class="small" data-act="delMapNo">${te('Keep')}</button></div>` : `<div><button class="ghost danger small" data-act="delMap">${te('Delete map')}</button></div>`}
      </section>`;
  }

  function aiView(S) {
    const strict = S.prefs && S.prefs.strict; const a = S.ai || MMAI.normalize({}); const p = S.aiPick || a.provider; const P = MMAI.PROVIDERS;
    const keyVal = (k) => a.keys[k] ? '••••••••' + esc(a.keys[k].slice(-4)) : '';
    const fields = {
      claude: `<label class="f">${te('Anthropic API key')}<input id="aiKey" type="password" autocomplete="off" placeholder="${te('sk-ant-…')}" value="${keyVal('claude')}"></label>
        <label class="f">${te('Model')}<input id="aiModel" value="${esc(a.models.claude)}"></label><div class="small faint">${te('Get a key at console.anthropic.com. Usage is billed to your Anthropic account.')}</div>`,
      gemini: `<label class="f">${te('Google AI Studio API key')}<input id="aiKey" type="password" autocomplete="off" placeholder="${te('AIza…')}" value="${keyVal('gemini')}"></label>
        <label class="f">${te('Model')}<input id="aiModel" value="${esc(a.models.gemini)}"></label><div class="small faint">${te('Get a key at aistudio.google.com → Get API key. Sign in with the Google account you want billed.')}</div>`,
      nano: `<div class="small">${S.nanoBusy ? esc(S.nanoBusy) : esc(nanoTxt(S.nano) || tr('Checking this computer…'))}</div>${S.nano === 'downloadable' || S.nano === 'downloading' ? '<div><button class="small" data-act="nanoDownload">' + te('Download model') + '</button></div>' : ''}`,
      vertex: `<label class="f">${te('Google Cloud project ID')}<input id="vxProject" value="${esc(a.vertex.project)}" placeholder="${te('my-workspace-project')}"></label>
        <label class="f">${te('Location')}<input id="vxLoc" list="vxLocList" value="${esc(a.vertex.location)}" placeholder="${te('global')}"><datalist id="vxLocList">${MMAI.VERTEX_LOCATIONS.map((l) => `<option value="${esc(l)}">`).join('')}</datalist></label>
        <label class="f">${te('API key or access token')}<input id="aiKey" type="password" autocomplete="off" placeholder="${te('AIza… or ya29.…')}" value="${keyVal('vertex')}"></label>
        <label class="f">${te('Model')}<input id="aiModel" value="${esc(a.models.vertex)}"></label>
        <div class="small faint">${te('API key: Cloud console → APIs & Services → Credentials (Vertex AI API enabled; leave project empty for express mode). Access token:')} <code>${te('gcloud auth print-access-token')}</code>${te(', lasts about an hour.')}</div>`,
    };
    return `<section class="card" id="aiCard"><h3>${te('AI suggestions (optional)')}</h3>
      ${strict ? '<div class="small" style="color:var(--bad)">' + te('PRD-strict mode is on, so AI is blocked. Turn it off in Map → Privacy to use AI.') + '</div>' : ''}
      <div class="small muted">${te('Off by default. MailMap\'s own scanner works without AI. With AI on, ✦ Ask and Review with AI use the selected provider only when you press them, and every suggestion (links, roles, decisions, tasks, deadlines) waits for your click. Keys stay in this browser and are never in exports.')}</div>
      <label class="row small"><input type="checkbox" id="aiOn" ${a.enabled && !strict ? 'checked' : ''} ${strict ? 'disabled' : ''}> ${te('Use AI for suggestions')}</label>
      <div class="stack" role="radiogroup" aria-label="${te('AI provider')}">${Object.keys(P).map((k) => `<label class="provider-card ${p === k ? 'on' : ''}"><input type="radio" name="aiProv" value="${esc(k)}" data-act="aiPick" ${p === k ? 'checked' : ''} ${strict ? 'disabled' : ''}>
        <div><div class="s" style="font-weight:600">${esc(tr(P[k].long))}${k === a.provider && a.enabled ? ' <span class="pill ok">' + te('in use') + '</span>' : ''}</div><div class="small muted">${esc(tr(P[k].privacy))}</div></div></label>`).join('')}</div>
      ${strict ? '' : `<div class="stack">${fields[p]}</div>
      <div class="small muted">${te('Sent when you press ✦ Ask: {what}', { what: P[p].cloud ? tr("this map's subjects, roles, people (names and company domains), dates, stored previews (up to 280 characters per message) and reference numbers, plus the search results on screen; or, for “read this thread”, the open thread's text.") : tr('nothing leaves this computer.') })}</div>
      <div class="row"><button class="primary" data-act="saveAI">${te('Save')}</button>${p !== 'nano' && a.keys[p] ? '<button class="ghost small" data-act="clearAI">' + te('Remove key') + '</button>' : ''}</div>`}
    </section>`;
  }

  function renderSettingsModal(S) {
    const sysDark = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const opts = [
      ['system', tr('System (Currently {mode})', { mode: sysDark ? tr('dark') : tr('light') })],
      ['light', tr('Light')],
      ['dark', tr('Dark')]
    ];
    const customRoles = (S.db.settings && S.db.settings.customRoles) || [];
    $('#spSettingsBody').innerHTML = `<div class="stack">
      <h3>${te('Appearance')}</h3>
      <div class="small muted">${te('Choose your color theme across the Side Panel and Full Map workspace.')}</div>
      <div class="stack">${opts.map(([k, lbl]) => `<label class="provider-card ${S.theme === k ? 'on' : ''}"><input type="radio" name="spTheme" value="${k}" data-act="setTheme" ${S.theme === k ? 'checked' : ''}><span><b>${esc(lbl)}</b></span></label>`).join('')}</div>
      <div class="stack" style="padding-top:8px;border-top:1px solid var(--line)">
        <h3>${te('Custom project roles')}</h3>
        <div class="small muted">${te('Add your own thread categories (e.g. RFQ to Vendor, Finance, Accounting).')}</div>
        ${customRoles.length ? `<div class="row" style="flex-wrap:wrap">${customRoles.map((cr) => `<span class="chip"><span class="dot" style="background:${MM.safeColor(cr.color)}"></span>${esc(cr.label)}<button type="button" data-act="delCustomRole" data-k="${esc(cr.k)}" aria-label="${te('Remove role {label}', { label: cr.label })}" title="${te('Remove custom role')}">×</button></span>`).join('')}</div>` : '<div class="small faint">' + te('No custom roles yet.') + '</div>'}
        ${customRoleFormHTML(S, 'spSetRoleIn', 'spSetRoleCol', 'addSettingsRole', null)}
      </div>
      <div class="small faint">${te('Tip: Press')} <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>M</kbd> ${te('on any Gmail thread to add it to your last-used map.')}</div>
    </div>`;
  }

  root.MMSidepanelViews = {
    threadView,
    mapView,
    aiView,
    refreshMindmapPreview,
    renderSettingsModal,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);

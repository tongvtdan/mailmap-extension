/* Canvas view switcher, SVG timeline renderer, vault lock card, and zoom/fit controls. */
(function (root) {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const esc = MM.esc;
  const tr = (k, p) => MMi18n.t(k, p);
  const te = (k, p) => MM.esc(tr(k, p));
  const VIEWS = { brief: 'Brief', timeline: 'Timeline', mindmap: 'Mind map', flow: 'Flow', connections: 'Connections', kanban: 'Kanban' };
  const ZOOMABLE = ['timeline', 'mindmap', 'flow', 'connections'];

  function niceTicks(t0, t1, maxTicks) {
    const span = t1 - t0, day = 864e5;
    const steps = [day, 2 * day, 7 * day, 14 * day];
    for (const s of steps) if (span / s <= maxTicks) {
      const out = []; let t = new Date(t0); t.setHours(0, 0, 0, 0);
      if (s >= 7 * day) t.setDate(t.getDate() - ((t.getDay() + 6) % 7));
      for (let x = +t; x <= t1; x += s) if (x >= t0) out.push(x);
      return { ticks: out, fmt: (x) => new Date(x).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) };
    }
    for (const months of [1, 3, 6, 12]) {
      const n = span / (months * 30.4 * day);
      if (n <= maxTicks) {
        const out = []; const d = new Date(t0); d.setDate(1); d.setHours(0, 0, 0, 0);
        d.setMonth(Math.floor(d.getMonth() / months) * months);
        while (+d <= t1) { if (+d >= t0) out.push(+d); d.setMonth(d.getMonth() + months); }
        return { ticks: out, fmt: (x) => new Date(x).toLocaleDateString(undefined, months >= 12 ? { year: 'numeric' } : { month: 'short', year: '2-digit' }) };
      }
    }
    return { ticks: [t0, t1], fmt: (x) => new Date(x).toLocaleDateString() };
  }

  function applyZoom(S) {
    const svg = $('#canvas svg.zoomable'); if (!svg) return;
    const vb = svg.viewBox.baseVal; const z = S.zoom[S.view] || 1;
    svg.setAttribute('width', Math.round(vb.width * z)); svg.setAttribute('height', Math.round(vb.height * z));
    const pct = $('#zoomPct'); if (pct) pct.textContent = Math.round(z * 100) + '%';
  }

  function setZoom(S, z) {
    S.zoom[S.view] = Math.max(0.3, Math.min(2.5, Math.round(z * 100) / 100));
    applyZoom(S);
  }

  function fit(S, onlyShrink) {
    const el = $('#canvas'), svg = $('#canvas svg.zoomable'); if (!svg) return;
    const vb = svg.viewBox.baseVal; const z = Math.min((el.clientWidth - 8) / vb.width, Math.max(360, window.innerHeight - 260) / vb.height);
    setZoom(S, onlyShrink ? Math.min(1, z) : z);
  }

  function renderCanvas(S, deps) {
    const el = $('#canvas'); const m = deps.map();
    $('#viewSeg').innerHTML = Object.entries(VIEWS).map(([k, v]) => `<button data-act="view" data-v="${esc(k)}" aria-pressed="${S.view === k}">${esc(tr(v))}</button>`).join('');
    $('#legend').hidden = S.view === 'kanban' || S.view === 'connections' || S.view === 'brief';
    const tb = $('#toolbar'); const z = S.zoom[S.view] || 1;
    tb.hidden = !ZOOMABLE.includes(S.view) || !m;
    if (!tb.hidden) tb.innerHTML = (S.view === 'mindmap' ? `<input id="mmSearch" type="search" placeholder="${te('Search map')}" value="${esc(S.q)}" aria-label="${te('Search the map')}"><button class="small" data-act="unfoldAll" title="${te('Open all branches')}">${te('Open all')}</button><button class="small" data-act="foldAll" title="${te('Fold every branch')}">${te('Fold all')}</button>` : '')
      + `<span class="zoom"><button class="small" data-act="zoomOut" aria-label="${te('Zoom out')}">−</button><span class="num small" id="zoomPct">${Math.round(z * 100)}%</span><button class="small" data-act="zoomIn" aria-label="${te('Zoom in')}">+</button><button class="small" data-act="fit" title="${te('Fit to screen')}">${te('Fit')}</button></span>`;
    el.classList.toggle('pad', S.view === 'kanban' || S.view === 'brief');
    if (S.vault.locked) {
      el.innerHTML = `<div id="vaultUnlockCard" class="empty stack" style="max-width:400px;margin:40px auto;text-align:left">
        <strong>${te('MailMap vault is locked')}</strong>
        <div class="small muted">${te('Enter your passphrase to decrypt local maps, threads, and order audits.')}</div>
        <form id="vaultUnlockForm" class="stack">
          <input id="vaultUnlockPass" type="password" autocomplete="current-password" placeholder="${te('Enter vault passphrase')}" aria-label="${te('Vault passphrase')}">
          <div class="row"><button type="button" class="primary" data-act="vaultUnlock">${te('Unlock vault')}</button></div>
          <div id="vaultUnlockErr" class="field-err" role="alert"${S.vault.err ? '' : ' hidden'}>${esc(S.vault.err)}</div>
        </form>
      </div>`;
      const uf = $('#vaultUnlockForm');
      if (uf) uf.onsubmit = (e) => { e.preventDefault(); deps.onVaultUnlock(); };
      return;
    }
    if (!m) { el.innerHTML = '<div class="empty"><strong>' + te('No map selected') + '</strong>' + te('Choose Import order emails to build a map from supplier correspondence, or create an empty map.') + '</div>'; return; }
    const threads = MM.mapThreads(S.db, m.id);
    if (!threads.length) { el.innerHTML = '<div class="empty"><strong>' + te('This map has no threads yet') + '</strong>' + te('Add threads from Gmail with the side panel, or import an mbox file.') + '</div>'; return; }
    const items = MM.mapItems(S.db, m.id);
    if (S.view !== 'timeline' && MMViews[S.view]) {
      const keep = el.scrollLeft; const first = el.dataset.v !== S.view + m.id;
      const sg = deps.suggestions().links;
      el.innerHTML = MMViews[S.view]({ db: S.db, map: m, threads, items, width: el.clientWidth || 800, sel: S.threadKey, hl: S.hl, dueState: deps.dueState, itemDate: deps.itemDate,
        fold: S.fold, expandedFlow: S.expandedFlow, q: S.q, sugg: sg, anchor: S.anchor || S.threadKey, cands: deps.suggestions().items, stageFilter: S.stageFilter,
        audit: (S.db.orderAudit || {})[m.id] || null, strict: S.strict, auditBusy: S.auditBusy, draftEdits: S.draftEdits,
        canStageDraft: !!(S.draftStager && !S.strict), stagedDrafts: S.syncHub.stagedDrafts,
        reviewProvider: deps.inExt ? (S.ai?.enabled ? MMAI.info(S.ai).name : '') : null });
      applyZoom(S);
      el.scrollLeft = keep; el.dataset.v = S.view + m.id;
      if (first && S.view === 'mindmap' && !S.zoom.mindmap) fit(S, true);
      return;
    }
    const rk = (t) => MM.allRoles(S.db).findIndex((r) => r.k === MM.roleOf(t, m.id, S.db));
    threads.sort((a, b) => rk(a) - rk(b) || (a.firstDate || '').localeCompare(b.firstDate || ''));
    const W = Math.max(640, el.clientWidth || 800);
    const narrow = W < 760;
    const LW = narrow ? 130 : 230, PAD_R = 24, TOP = 30, LANE = 54;
    const H = TOP + threads.length * LANE + 12;
    const times = [];
    threads.forEach((t) => (t.messages || []).forEach((x) => x.date && times.push(+new Date(x.date))));
    items.forEach((i) => { times.push(+new Date(deps.itemDate(i))); if (i.due) times.push(+new Date(i.due + 'T12:00:00')); });
    const cands = deps.suggestions().items; cands.forEach((c) => { if (c.due) times.push(+new Date(c.due + 'T12:00:00')); });
    let t0 = Math.min(...times), t1 = Math.max(...times, Date.now());
    if (!isFinite(t0)) t0 = Date.now() - 864e5 * 7;
    const padT = Math.max((t1 - t0) * 0.03, 864e5 / 2); t0 -= padT; t1 += padT;
    const X = (t) => LW + ((t - t0) / (t1 - t0)) * (W - LW - PAD_R);
    const laneY = new Map(threads.map((t, i) => [t.key, TOP + i * LANE]));
    const { ticks, fmt } = niceTicks(t0, t1, narrow ? 5 : 9);

    let s = `<svg class="zoomable" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${threads.length === 1 ? te('Timeline of 1 thread in {name}', { name: m.name }) : te('Timeline of {n} threads in {name}', { n: threads.length, name: m.name })}">`;
    s += `<g class="axis">${ticks.map((x) => `<line class="grid" x1="${X(x)}" x2="${X(x)}" y1="${TOP - 6}" y2="${H}"/><text x="${X(x) + 3}" y="${TOP - 12}">${esc(fmt(x))}</text>`).join('')}</g>`;
    const now = Date.now(); if (now >= t0 && now <= t1) s += `<line class="today" x1="${X(now)}" x2="${X(now)}" y1="${TOP - 6}" y2="${H}"/><text x="${X(now) - 3}" y="${H - 2}" text-anchor="end" font-size="10" style="fill:var(--bad)">${te('today')}</text>`;
    const mapCol = MM.safeColor(m.color);
    threads.forEach((t) => {
      const y = laneY.get(t.key); const mid = y + LANE / 2;
      const role = MM.roleObj(MM.roleOf(t, m.id, S.db), S.db);
      const rCol = MM.safeColor(role.color || mapCol);
      const ds = (t.messages || []).map((x) => +new Date(x.date)).filter((x) => !isNaN(x));
      const a = ds.length ? Math.min(...ds) : +new Date(t.firstDate), b = ds.length ? Math.max(...ds) : +new Date(t.lastDate);
      const label = MM.normSubject(t.subject); const max = narrow ? 16 : 29;
      s += `<g class="lane ${S.threadKey === t.key ? 'sel' : ''}" data-key="${esc(t.key)}">
        <rect class="lane-bg" x="0" y="${y}" width="${W}" height="${LANE}" fill="transparent"/>
        <rect x="0" y="${y + 4}" width="3" height="${LANE - 8}" rx="1.5" fill="${rCol}"/>
        <text x="11" y="${mid - 3}" font-size="12.5" font-weight="600"><title>${esc(t.subject)}</title>${esc(label.length > max ? label.slice(0, max - 1) + '…' : label)}</text>
        <text x="11" y="${mid + 12}" font-size="10.5" style="fill:${rCol};font-weight:600">${esc(role.label)} · ${(t.messages || []).length === 1 ? te('{n} msg', { n: 1 }) : te('{n} msgs', { n: (t.messages || []).length })}</text>
        <rect x="${X(a) - 4}" y="${mid - 5}" width="${Math.max(8, X(b) - X(a) + 8)}" height="10" rx="5" fill="${rCol}" fill-opacity="0.18"/>
        ${ds.map((x) => `<circle cx="${X(x)}" cy="${mid}" r="2.8" fill="${rCol}"/>`).join('')}
      </g>`;
    });
    S.db.links.filter((l) => l.mapId === m.id && laneY.has(l.a) && laneY.has(l.b)).forEach((l) => {
      const ta = S.db.threads[l.a], tb = S.db.threads[l.b];
      const x = X(Math.max(+new Date(ta.firstDate), +new Date(tb.firstDate)));
      const ya = laneY.get(l.a) + LANE / 2, yb = laneY.get(l.b) + LANE / 2; const bend = 18 + Math.abs(yb - ya) * 0.15;
      s += `<path class="link" d="M${x} ${ya} C ${x - bend} ${ya}, ${x - bend} ${yb}, ${x} ${yb}" data-tip="${esc(MM.normSubject(ta.subject))} ${te(l.label)} → ${esc(MM.normSubject(tb.subject))}"/>`;
    });
    // Vertical sub-stacking for same-day markers keeps timestamps exact!
    const stacks = {};
    items.slice().sort((a, b) => deps.itemDate(a).localeCompare(deps.itemDate(b))).forEach((i) => {
      const key = i.evidence && i.evidence.threadKey; if (!laneY.has(key)) return;
      const x = X(+new Date(deps.itemDate(i)));
      const bucket = key + '_' + Math.round(x / 10);
      const idx = stacks[bucket] = (stacks[bucket] || 0) + 1;
      const y = laneY.get(key) + 12 + ((idx - 1) % 3) * 14;
      const type = MM.safeType(i.type); const ty = MM.TYPES[type] || MM.TYPES.note;
      const col = `var(--${type})`; const op = i.status === 'done' ? 0.45 : 1;
      const tip = `${tr(ty.label)}${i.status === 'done' ? ' (' + tr('done') + ')' : ''}: ${i.text}${i.owner ? ' · ' + i.owner : ''}${i.due ? ' · ' + tr('due {date}', { date: i.due }) : ''}`;
      let shape;
      if (type === 'decision') shape = `<path d="M${x} ${y - 6.5} L${x + 6.5} ${y} L${x} ${y + 6.5} L${x - 6.5} ${y} Z" fill="${col}"/>`;
      else if (type === 'commitment') shape = `<circle cx="${x}" cy="${y}" r="5.5" fill="${col}"/>`;
      else if (type === 'question') shape = `<rect x="${x - 5.5}" y="${y - 5.5}" width="11" height="11" rx="3" fill="${col}"/><text x="${x}" y="${y + 3.5}" text-anchor="middle" font-size="9.5" font-weight="700" style="fill:#fff">?</text>`;
      else shape = `<rect x="${x - 4}" y="${y - 4}" width="8" height="8" fill="${col}"/>`;
      s += `<g class="mark ${S.hl === i.id ? 'hl' : ''}" data-item="${esc(i.id)}" opacity="${op}" data-tip="${esc(tip)}">${shape}</g>`;
    });
    const cStacks = {};
    cands.forEach((c) => {
      if (!laneY.has(c.threadKey) || !c.date) return;
      const x = X(+new Date(c.date));
      const bucket = c.threadKey + '_' + Math.round(x / 10);
      const idx = cStacks[bucket] = (cStacks[bucket] || 0) + 1;
      const y = laneY.get(c.threadKey) + LANE - 10 - ((idx - 1) % 2) * 12;
      const ctype = MM.safeType(c.type); const cty = MM.TYPES[ctype] || MM.TYPES.note;
      const col = `var(--${ctype})`; const tip = tr('Suggested: {desc}. Click to review.', { desc: `${tr(cty.label)}: ${c.text}${c.due ? ' · ' + tr('due {date}', { date: c.due }) : ''}` });
      const shape = ctype === 'decision' ? `<path d="M${x} ${y - 5} L${x + 5} ${y} L${x} ${y + 5} L${x - 5} ${y} Z"/>` : ctype === 'question' ? `<rect x="${x - 4.5}" y="${y - 4.5}" width="9" height="9" rx="2"/>` : `<circle cx="${x}" cy="${y}" r="4.5"/>`;
      s += `<g class="cmark" data-act="openCand" data-id="${esc(c.id)}" data-tip="${esc(tip)}" fill="var(--surface)" stroke="${col}" stroke-width="1.6" stroke-dasharray="2 1.5">${shape}</g>`;
    });
    const flags = items.filter((i) => i.due && i.status !== 'done').map((i) => ({ i, key: i.evidence && i.evidence.threadKey, due: i.due, text: i.text }))
      .concat(cands.filter((c) => c.due).map((c) => ({ c, key: c.threadKey, due: c.due, text: c.text })));
    flags.forEach((f) => {
      if (!laneY.has(f.key)) return; const x = X(+new Date(f.due + 'T12:00:00')); const top = laneY.get(f.key) + 6;
      const over = f.i && deps.dueState(f.i) === 'overdue'; const col = over ? 'var(--bad)' : f.c ? 'var(--faint)' : 'var(--warn)';
      s += `<g class="flag" ${f.c ? `data-act="openCand" data-id="${esc(f.c.id)}"` : `data-item="${esc(f.i.id)}"`} data-tip="${esc((f.c ? tr('Suggested deadline {date}', { date: MM.fmtDate(f.due + 'T12:00:00') }) : over ? tr('Overdue · due {date}', { date: MM.fmtDate(f.due + 'T12:00:00') }) : tr('Due {date}', { date: MM.fmtDate(f.due + 'T12:00:00') })) + ': ' + f.text)}">
        <line x1="${x}" x2="${x}" y1="${top}" y2="${top + LANE - 12}" stroke="${col}" stroke-width="1.5" ${f.c ? 'stroke-dasharray="2 2"' : ''}/><path d="M${x} ${top} l9 4 l-9 4 z" fill="${f.c ? 'none' : col}" stroke="${col}"/></g>`;
    });
    s += '</svg>';
    el.innerHTML = s;
    applyZoom(S);
  }

  root.MMViewerCanvas = {
    VIEWS,
    ZOOMABLE,
    renderCanvas,
    applyZoom,
    setZoom,
    fit,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);

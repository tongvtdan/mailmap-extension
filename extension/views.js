/* MailMap alternate map views: mind map, flow, kanban, connections, brief.
   Thread nodes use class "lane" + data-key, item nodes "mark" + data-item,
   so the viewer's click handlers (open thread, highlight item) work everywhere. */
(function (g) {
  'use strict';
  const esc = (s) => MM.esc(s);
  // Resolved at render time (never at load): the viewer and tests may load this file before/without i18n.js.
  const tr = (k, p) => (typeof MMi18n === 'object' && MMi18n ? MMi18n.t(k, p) : String(k).replace(/\{(\w+)\}/g, (m, n) => (p && Object.prototype.hasOwnProperty.call(p, n) ? p[n] : m)));
  const te = (k, p) => esc(tr(k, p));
  const rdText = (rd) => (rd.summaryKey ? tr(rd.summaryKey, rd.summaryParams) : rd.summary);
  const msgs = (n) => (n === 1 ? te('{n} msg', { n }) : te('{n} msgs', { n }));
  const cut = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const typeColor = (t) => `var(--${MM.safeType(t)})`;

  function glyph(i, x, y, r) {
    const type = MM.safeType(i.type);
    const c = typeColor(type);
    if (type === 'decision') return `<path d="M${x} ${y - r} L${x + r} ${y} L${x} ${y + r} L${x - r} ${y} Z" fill="${c}"/>`;
    if (type === 'commitment') return `<circle cx="${x}" cy="${y}" r="${r - 1}" fill="${c}"/>`;
    if (type === 'question') return `<rect x="${x - r + 1}" y="${y - r + 1}" width="${2 * r - 2}" height="${2 * r - 2}" rx="3" fill="${c}"/><text x="${x}" y="${y + 3.5}" text-anchor="middle" font-size="9" font-weight="700" style="fill:#fff">?</text>`;
    return `<rect x="${x - r + 2}" y="${y - r + 2}" width="${2 * r - 4}" height="${2 * r - 4}" fill="${c}"/>`;
  }
  function tipOf(i) { const ty = MM.TYPES[MM.safeType(i.type)] || MM.TYPES.note; return `${tr(ty.label)}${i.status === 'done' ? ' (' + tr('done') + ')' : ''}: ${i.text}${i.owner ? ' · ' + i.owner : ''}${i.due ? ' · ' + tr('due {date}', { date: i.due }) : ''}`; }
  const itemsOf = (items, key) => items.filter((i) => i.evidence && i.evidence.threadKey === key);

  const groupByRole = (threads, mapId, db) => MM.allRoles(db).map((r) => ({ role: r, threads: threads.filter((t) => MM.roleOf(t, mapId, db) === r.k)
    .sort((a, b) => (a.firstDate || '').localeCompare(b.firstDate || '')) })).filter((g) => g.threads.length);

  /* ---------- Mind map: project -> role -> thread -> logged items. Collapsible, searchable. ---------- */
  const foldBtn = (x, y, open, node, n) => `<g class="fold" data-act="fold" data-node="${esc(node)}" role="button" aria-label="${open ? te('Collapse') : te('Expand')}"><title>${open ? te('Collapse') : te('Expand')}${n ? ' (' + n + ')' : ''}</title><circle cx="${x}" cy="${y}" r="8" fill="var(--surface)" stroke="var(--faint)"/><text x="${x}" y="${y + 4}" text-anchor="middle" font-size="12" font-weight="600" style="fill:var(--muted)">${open ? '−' : '+'}</text></g>`;
  function matcher(q) {
    q = String(q || '').trim().toLowerCase(); if (!q) return null;
    const hit = (s) => String(s || '').toLowerCase().includes(q);
    return {
      thread: (t) => hit(t.subject) || (t.participants || []).some((p) => hit(p.name) || hit(p.email)) || (t.messages || []).some((m) => hit(m.snippet)),
      item: (i) => hit(i.text) || hit(i.owner),
    };
  }
  function mindmap({ db, map, threads, items, width, sel, hl, fold, q, sugg }) {
    fold = fold || new Set(); const M = matcher(q);
    const groups = groupByRole(threads, map.id, db);
    const ROW = 26, X0 = 16, X1 = 200, X2 = 390, X3 = 640, TOP = 16;
    let y = TOP; const pos = new Map(); let hits = 0;
    groups.forEach((g) => {
      const gStart = y;
      g.match = M ? g.threads.some((t) => M.thread(t) || itemsOf(items, t.key).some(M.item)) : false;
      g.open = M ? g.match || !fold.has('r:' + g.role.k) : !fold.has('r:' + g.role.k);
      if (!g.open) { g.y = y + ROW / 2; y += ROW + 22; return; }
      g.threads.forEach((t) => {
        const all = itemsOf(items, t.key);
        const match = M ? M.thread(t) || all.some(M.item) : false; if (match) hits++;
        const open = all.length && (M ? all.some(M.item) || !fold.has(t.key) : !fold.has(t.key));
        const its = open ? all.slice(0, 8) : [];
        const h = Math.max(1, its.length) * ROW;
        pos.set(t.key, { y: y + h / 2, its, top: y, all, open, match });
        y += h + 8;
      });
      g.y = (gStart + y - 8) / 2; y += 14;
    });
    const H = Math.max(200, y + 10), W = Math.max(width, X3 + 260);
    const rootY = groups.length ? (groups[0].y + groups[groups.length - 1].y) / 2 : H / 2;
    const curve = (x1, y1, x2, y2) => `M${x1} ${y1} C ${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2}, ${x2} ${y2}`;
    const dim = (on) => (M && !on ? ' opacity=".28"' : '');
    let s = `<svg class="zoomable" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${te('Mind map of {name}', { name: map.name })}" data-hits="${hits}">`;
    const cl = cut(MM.normSubject(map.name), 19);
    const arc = (l, cls, tip) => { const a = pos.get(l.a), b = pos.get(l.b); const x = X2 + 206; const bend = 30 + Math.abs(b.y - a.y) * 0.12;
      return `<path class="${cls}" d="M${x} ${a.y} C ${x + bend} ${a.y}, ${x + bend} ${b.y}, ${x} ${b.y}" data-tip="${esc(tip)}"/>`; };
    db.links.filter((l) => l.mapId === map.id && pos.has(l.a) && pos.has(l.b)).forEach((l) => {
      s += arc(l, 'link', `${MM.normSubject(db.threads[l.a].subject)} ${tr(l.label)} → ${MM.normSubject(db.threads[l.b].subject)}`);
    });
    (sugg || []).filter((l) => pos.has(l.a) && pos.has(l.b)).forEach((l) => {
      s += `<g data-act="openSugg" data-id="${esc(l.id)}">${arc(l, 'link pending', tr('Suggested: {desc}. Click to review.', { desc: `${MM.normSubject(db.threads[l.a].subject)} ${tr(l.label)} → ${MM.normSubject(db.threads[l.b].subject)}` }))}</g>`;
    });
    const mapCol = MM.safeColor(map.color);
    groups.forEach((g) => {
      const col = MM.safeColor(g.role.color || mapCol);
      s += `<path d="${curve(X0 + 160, rootY, X1, g.y)}" fill="none" stroke="${col}" stroke-opacity=".55" stroke-width="2.4"${dim(g.match)}/>`;
      if (g.open) g.threads.forEach((t) => {
        const p = pos.get(t.key);
        s += `<path d="${curve(X1 + 160, g.y, X2, p.y)}" fill="none" stroke="${col}" stroke-opacity=".35" stroke-width="1.8"${dim(p.match)}/>`;
        p.its.forEach((it, j) => {
          const iy = p.top + j * ROW + ROW / 2; const on = !M || M.item(it) || M.thread(t);
          s += `<path d="${curve(X2 + 206, p.y, X3, iy)}" fill="none" stroke="var(--line-strong)" stroke-width="1.3"${dim(on)}/>`;
          s += `<g class="mark ${hl === it.id ? 'hl' : ''}" data-item="${esc(it.id)}" data-tip="${esc(tipOf(it))}" opacity="${(it.status === 'done' ? 0.5 : 1) * (on ? 1 : 0.28)}">${glyph(it, X3 + 8, iy, 7)}<text x="${X3 + 21}" y="${iy + 4}" font-size="11.5">${esc(cut(it.text, 38))}</text></g>`;
        });
        if (p.all.length > 8 && p.open) s += `<text x="${X3 + 21}" y="${p.top + 8 * ROW + 4}" font-size="10.5" style="fill:var(--muted)">${te('+{n} more', { n: p.all.length - 8 })}</text>`;
        const label = cut(MM.normSubject(t.subject), 28);
        s += `<g class="lane ${sel === t.key ? 'sel' : ''} ${p.match ? 'match' : ''}" data-key="${esc(t.key)}"${dim(p.match)}><title>${esc(t.subject)}</title>
          <rect class="node" x="${X2}" y="${p.y - 15}" width="206" height="30" rx="8" fill="var(--surface)" stroke="${sel === t.key || p.match ? col : 'var(--line-strong)'}" stroke-width="${sel === t.key || p.match ? 2 : 1}"/>
          <rect x="${X2}" y="${p.y - 15}" width="4" height="30" rx="2" fill="${col}"/>
          <text x="${X2 + 12}" y="${p.y + 4}" font-size="12" font-weight="500">${esc(label)}</text></g>`;
        if (p.all.length) s += foldBtn(X2 + 206, p.y, p.open, t.key, p.all.length);
      });
      s += `<g${dim(g.match)}><rect x="${X1}" y="${g.y - 14}" width="160" height="28" rx="14" fill="${col}" fill-opacity=".14" stroke="${col}" stroke-opacity=".5"/>
        <text x="${X1 + 12}" y="${g.y + 4}" font-size="11.5" font-weight="600">${esc(g.role.label)} · ${g.threads.length}</text></g>`;
      s += foldBtn(X1 + 160, g.y, g.open, 'r:' + g.role.k, g.threads.length);
    });
    s += `<rect x="${X0}" y="${rootY - 20}" width="160" height="40" rx="20" fill="${mapCol}"/>
      <text x="${X0 + 80}" y="${rootY + 5}" text-anchor="middle" font-size="13" font-weight="600" style="fill:#fff;font-family:var(--font-head)"><title>${esc(map.name)}</title>${esc(cl)}</text></svg>`;
    return s;
  }

  /* ---------- Compact Mind map preview for the side panel ---------- */
  function mindmapPreview({ db, map, threads, items, sel, fold, open, showItems, sugg }) {
    if (!threads || !threads.length) return '';
    fold = fold || new Set();
    open = open || new Set();
    const groups = groupByRole(threads, map.id, db);
    const ROW = 22, TH_H = 36, TOP = 12;
    const X0 = 8, W0 = 94, X1 = 122, W1 = 98, X2 = 242, W2 = 168, X3 = 434, W3 = 176;
    let y = TOP;
    const pos = new Map();
    groups.forEach((g) => {
      const gStart = y;
      g.open = !fold.has('r:' + g.role.k);
      if (!g.open) { g.y = y + 13; y += 38; return; }
      g.threads.forEach((t) => {
        const all = itemsOf(items, t.key);
        const isOpen = all.length > 0 && (showItems ? !fold.has(t.key) : open.has(t.key));
        const its = isOpen ? all.slice(0, 6) : [];
        const h = Math.max(TH_H, its.length * ROW + (all.length > 6 && isOpen ? 16 : 0));
        pos.set(t.key, { y: y + h / 2, its, top: y, all, open: isOpen });
        y += h + 8;
      });
      g.y = (gStart + y - 8) / 2;
      y += 10;
    });
    const confirmedLinks = ((db && db.links) || []).filter((l) => l.mapId === map.id && pos.has(l.a) && pos.has(l.b));
    const pendingLinks = (sugg || []).filter((l) => pos.has(l.a) && pos.has(l.b));
    const anyItemsOpen = [...pos.values()].some((p) => p.its.length > 0);
    const hasLinks = confirmedLinks.length + pendingLinks.length > 0;
    const W = anyItemsOpen ? X3 + W3 + 12 : (hasLinks ? X2 + W2 + 40 : X2 + W2 + 16);
    const H = Math.max(76, y + 4);
    const rootY = groups.length ? (groups[0].y + groups[groups.length - 1].y) / 2 : H / 2;
    const curve = (x1, y1, x2, y2) => `M${x1} ${y1} C ${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2}, ${x2} ${y2}`;
    const pvFold = (x, fy, isOpen, kind, node, ariaLbl, n) => `<g class="fold" data-act="mmFold" data-kind="${esc(kind)}" data-node="${esc(node)}" tabindex="0" role="button" aria-expanded="${isOpen ? 'true' : 'false'}" aria-label="${esc(ariaLbl)}"><title>${isOpen ? te('Collapse') : te('Expand')}${n ? ' (' + n + ')' : ''}</title><circle cx="${x}" cy="${fy}" r="8" fill="var(--surface)" stroke="var(--faint)"/><text x="${x}" y="${fy + 4}" text-anchor="middle" font-size="11.5" font-weight="600" style="fill:var(--muted)">${isOpen ? '−' : '+'}</text></g>`;
    const arc = (l, cls, tip) => {
      const a = pos.get(l.a), b = pos.get(l.b);
      const x = X2 + W2;
      const bend = Math.min(34, 16 + Math.abs(b.y - a.y) * 0.12);
      return `<path class="${cls}" d="M${x} ${a.y} C ${x + bend} ${a.y}, ${x + bend} ${b.y}, ${x} ${b.y}"><title>${esc(tip)}</title></path>`;
    };
    let s = `<svg class="mm-preview-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${te('Mind map preview of {name}', { name: map.name })}"><title>${te('Mind map of {name}', { name: map.name })}</title>`;
    const subjOf = (k) => MM.normSubject((db && db.threads && db.threads[k] && db.threads[k].subject) || '');
    confirmedLinks.forEach((l) => {
      s += arc(l, 'link', `${subjOf(l.a)} ${tr(l.label)} → ${subjOf(l.b)}`);
    });
    pendingLinks.forEach((l) => {
      s += arc(l, 'link pending', tr('Suggested: {desc}', { desc: `${subjOf(l.a)} ${tr(l.label)} → ${subjOf(l.b)}` }));
    });
    const mapCol = MM.safeColor(map.color);
    groups.forEach((g) => {
      const col = MM.safeColor(g.role.color || mapCol);
      s += `<path d="${curve(X0 + W0, rootY, X1, g.y)}" fill="none" stroke="${col}" stroke-opacity=".55" stroke-width="2.2"/>`;
      if (g.open) g.threads.forEach((t) => {
        const p = pos.get(t.key);
        s += `<path d="${curve(X1 + W1, g.y, X2, p.y)}" fill="none" stroke="${col}" stroke-opacity=".35" stroke-width="1.6"/>`;
        p.its.forEach((it, j) => {
          const iy = p.top + j * ROW + ROW / 2;
          s += `<path d="${curve(X2 + W2, p.y, X3, iy)}" fill="none" stroke="var(--line-strong)" stroke-width="1.2"/>`;
          s += `<g class="mark" data-act="mmFocusItem" data-item="${esc(it.id)}" data-key="${esc(t.key)}" tabindex="0" role="button" aria-label="${esc(tipOf(it))}" opacity="${it.status === 'done' ? 0.5 : 1}"><title>${esc(tipOf(it))}</title>${glyph(it, X3 + 7, iy, 6)}<text x="${X3 + 19}" y="${iy + 3.5}" font-size="11">${esc(cut(it.text, 24))}</text></g>`;
        });
        if (p.all.length > 6 && p.open) s += `<text x="${X3 + 19}" y="${p.top + 6 * ROW + 12}" font-size="10" style="fill:var(--muted)">${te('+{n} more', { n: p.all.length - 6 })}</text>`;
        const cleanSubj = MM.normSubject(t.subject);
        const label = cut(cleanSubj, 22);
        const msgCount = (t.messages || []).length;
        let dc = 0, cc = 0, qc = 0, nc = 0;
        p.all.forEach((it) => { const ty = MM.safeType(it.type); if (ty === 'decision') dc++; else if (ty === 'commitment') cc++; else if (ty === 'question') qc++; else nc++; });
        const counts = [
          dc ? `<tspan style="fill:var(--decision)"> ◆${dc}</tspan>` : '',
          cc ? `<tspan style="fill:var(--commitment)"> ●${cc}</tspan>` : '',
          qc ? `<tspan style="fill:var(--question)"> ?${qc}</tspan>` : '',
          nc ? `<tspan style="fill:var(--note)"> ▪${nc}</tspan>` : '',
        ].join('');
        s += `<g class="lane ${sel === t.key ? 'sel' : ''}" data-act="openThread" data-key="${esc(t.key)}" tabindex="0" role="button" aria-label="${te('Open thread in Gmail: {subject}', { subject: cleanSubj })}"><title>${esc(t.subject)}</title>
          <rect class="node" x="${X2}" y="${p.y - TH_H / 2}" width="${W2}" height="${TH_H}" rx="8" fill="var(--surface)" stroke="${sel === t.key ? col : 'var(--line-strong)'}" stroke-width="${sel === t.key ? 2 : 1}"/>
          <rect x="${X2}" y="${p.y - TH_H / 2}" width="4" height="${TH_H}" rx="2" fill="${col}"/>
          <text x="${X2 + 11}" y="${p.y - 2}" font-size="11.5" font-weight="600">${esc(label)}</text>
          <text x="${X2 + 11}" y="${p.y + 12}" font-size="10" style="fill:var(--muted)">${msgs(msgCount)}${counts}</text></g>`;
        if (p.all.length) s += pvFold(X2 + W2, p.y, p.open, 'thread', t.key, (p.open ? tr('Collapse items for {subject}', { subject: cleanSubj }) : tr('Expand items for {subject}', { subject: cleanSubj })), p.all.length);
      });
      s += `<g><rect x="${X1}" y="${g.y - 13}" width="${W1}" height="26" rx="13" fill="${col}" fill-opacity=".14" stroke="${col}" stroke-opacity=".5"/>
        <text x="${X1 + 10}" y="${g.y + 4}" font-size="10.5" font-weight="600">${esc(cut(g.role.label, 11))} · ${g.threads.length}</text></g>`;
      s += pvFold(X1 + W1, g.y, g.open, 'role', 'r:' + g.role.k, (g.open ? tr('Collapse {role}', { role: g.role.label }) : tr('Expand {role}', { role: g.role.label })), g.threads.length);
    });
    s += `<rect x="${X0}" y="${rootY - 17}" width="${W0}" height="34" rx="17" fill="${mapCol}"/>
      <text x="${X0 + W0 / 2}" y="${rootY + 4}" text-anchor="middle" font-size="11.5" font-weight="600" style="fill:#fff;font-family:var(--font-head)"><title>${esc(map.name)}</title>${esc(cut(MM.normSubject(map.name), 12))}</text></svg>`;
    return s;
  }

  /* ---------- Connections: one thread in the middle, what feeds it on the left, what it feeds on the right ---------- */
  function connections({ db, map, threads, anchor, sugg, width }) {
    if (!threads.length) return '';
    const mapCol = MM.safeColor(map.color);
    const keys = new Set(threads.map((t) => t.key));
    const links = db.links.filter((l) => l.mapId === map.id && keys.has(l.a) && keys.has(l.b));
    const deg = (k) => links.filter((l) => l.a === k || l.b === k).length;
    const sdeg = (k) => deg(k) + (sugg || []).filter((l) => l.a === k || l.b === k).length;
    if (!anchor || !keys.has(anchor)) anchor = threads.slice().sort((a, b) => ((MM.roleOf(b, map.id, db) === 'order') - (MM.roleOf(a, map.id, db) === 'order')) || sdeg(b.key) - sdeg(a.key))[0].key;
    const A = db.threads[anchor];
    const edges = [];
    links.forEach((l) => { if (l.a === anchor) edges.push({ side: 'R', other: l.b, label: l.label, link: l }); else if (l.b === anchor) edges.push({ side: 'L', other: l.a, label: l.label, link: l }); });
    (sugg || []).forEach((l) => { if (l.a === anchor && keys.has(l.b)) edges.push({ side: 'R', other: l.b, label: l.label, sugg: l }); else if (l.b === anchor && keys.has(l.a)) edges.push({ side: 'L', other: l.a, label: l.label, sugg: l }); });
    const L = edges.filter((e) => e.side === 'L'), R = edges.filter((e) => e.side === 'R');
    const near = new Set(edges.map((e) => e.other)); near.add(anchor);
    const outside = threads.filter((t) => !near.has(t.key));
    const W = Math.max(760, width || 800), CW = 220, CH = 58, GAP = 18, TOP = 20;
    const rows = Math.max(L.length, R.length, 1); const H = TOP * 2 + rows * (CH + GAP);
    const cx = W / 2 - CW / 2, cy = H / 2 - 36;
    const roleColOf = (t) => MM.safeColor(MM.roleObj(MM.roleOf(t, map.id, db), db).color || mapCol);
    const card = (t, x, y, cls) => {
      const rCol = roleColOf(t);
      return `<g class="lane ${cls || ''}" data-key="${esc(t.key)}"><title>${esc(t.subject)}</title>
      <rect class="node" x="${x}" y="${y}" width="${CW}" height="${CH}" rx="9" fill="var(--surface)" stroke="${cls === 'anchor' ? rCol : 'var(--line-strong)'}" stroke-width="${cls === 'anchor' ? 2.5 : 1}" ${cls === 'ghost' ? 'stroke-dasharray="4 3"' : ''}/>
      <text x="${x + 12}" y="${y + 19}" font-size="10" font-weight="700" style="fill:${rCol};letter-spacing:.04em">${esc(MM.roleLabel(MM.roleOf(t, map.id, db), db).toUpperCase())}</text>
      <text x="${x + 12}" y="${y + 36}" font-size="12.5" font-weight="600">${esc(cut(MM.normSubject(t.subject), 29))}</text>
      <text x="${x + 12}" y="${y + 50}" font-size="10.5" style="fill:var(--muted)">${msgs((t.messages || []).length)} · ${MM.fmtDate(t.lastDate)}</text></g>`;
    };
    let s = `<svg class="zoomable" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${te('Connections of {subject}', { subject: MM.normSubject(A.subject) })}">
      <defs><marker id="mmArrow2" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="var(--faint)"/></marker></defs>`;
    const side = (list, isLeft) => list.forEach((e, i) => {
      const t = db.threads[e.other]; const n = list.length; const y = H / 2 - (n * (CH + GAP) - GAP) / 2 + i * (CH + GAP);
      const x = isLeft ? 24 : W - 24 - CW;
      const x1 = isLeft ? x + CW : cx + CW, y1 = isLeft ? y + CH / 2 : cy + CH / 2, x2 = isLeft ? cx : x, y2 = isLeft ? cy + CH / 2 : y + CH / 2;
      const mx = (x1 + x2) / 2;
      s += `<path class="flowlink ${e.sugg ? 'pending' : ''}" d="M${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2 - 3} ${y2}" marker-end="url(#mmArrow2)"/>`;
      const lx = mx, ly = (y1 + y2) / 2, tw = Math.max(64, tr(e.label).length * 6.4 + 18) + (e.sugg ? 40 : 0);
      if (e.sugg) s += `<g class="cap pending"><rect x="${lx - tw / 2}" y="${ly - 11}" width="${tw}" height="22" rx="11" fill="var(--surface)" stroke="var(--warn)"/><text x="${lx - tw / 2 + 10}" y="${ly + 4}" font-size="10.5" style="fill:var(--warn)">${esc(tr(e.label))}?</text>
          <g data-act="acceptSugg" data-id="${esc(e.sugg.id)}" role="button"><title>${te('Accept: {reasons}', { reasons: e.sugg.reasons.join('; ') })}</title><circle cx="${lx + tw / 2 - 30}" cy="${ly}" r="8" fill="var(--ok)"/><text x="${lx + tw / 2 - 30}" y="${ly + 4}" text-anchor="middle" font-size="11" style="fill:#fff">✓</text></g>
          <g data-act="dismissSugg" data-id="${esc(e.sugg.id)}" role="button"><title>${te('Dismiss')}</title><circle cx="${lx + tw / 2 - 11}" cy="${ly}" r="8" fill="var(--faint)"/><text x="${lx + tw / 2 - 11}" y="${ly + 4}" text-anchor="middle" font-size="10" style="fill:#fff">✕</text></g></g>`;
      else s += `<g class="cap"><rect x="${lx - tw / 2}" y="${ly - 10}" width="${tw}" height="20" rx="10" fill="var(--surface)" stroke="var(--line-strong)"/><text x="${lx}" y="${ly + 4}" text-anchor="middle" font-size="10.5" style="fill:var(--muted)">${esc(tr(e.label))}</text></g>`;
      s += card(t, x, y, e.sugg ? 'ghost' : '');
    });
    side(L, true); side(R, false);
    s += card(A, cx, cy, 'anchor');
    if (!edges.length) s += `<text x="${W / 2}" y="${cy + CH + 30}" text-anchor="middle" font-size="11.5" style="fill:var(--muted)">${te('No links yet. Accept a suggestion or link threads from the thread panel.')}</text>`;
    s += '</svg>';
    const chips = threads.map((t) => `<button class="chipbtn ${t.key === anchor ? 'on' : ''}" data-act="anchor" data-key="${esc(t.key)}" title="${esc(t.subject)}"><span class="dot" style="background:${roleColOf(t)}"></span>${esc(cut(MM.normSubject(t.subject), 26))}<span class="num muted">${deg(t.key)}</span></button>`).join('');
    const ns = edges.filter((e) => e.sugg).length;
    return `<div class="ego-head"><div class="small muted">${te('Centre on a thread')} · <b>${L.filter((e) => !e.sugg).length}</b> ${te('feed into it')} · <b>${R.filter((e) => !e.sugg).length}</b> ${te('it feeds')}${ns ? ` · <b style="color:var(--warn)">${ns}</b> ${te('suggested')}` : ''}</div><div class="chips">${chips}</div></div>${s}
      ${outside.length ? `<div class="ego-foot small muted">${te('Not connected to this thread:')} ${outside.map((t) => `<a href="#" data-act="anchor" data-key="${esc(t.key)}">${esc(cut(MM.normSubject(t.subject), 30))}</a>`).join(' · ')}</div>` : ''}`;
  }

  /* ---------- Flow: one column per project stage (role), role-colored cards, clickable +N more ---------- */
  function flow({ db, map, threads, items, sel, hl, sugg, expandedFlow }) {
    const mapCol = MM.safeColor(map.color);
    const groups = groupByRole(threads, map.id, db);
    const CW = 236, BW = 206, GAP = 14, TOP = 40, LEFT = 16;
    const colY = groups.map(() => TOP);
    const box = new Map(); const parts = [];
    groups.forEach((g, c) => g.threads.forEach((t) => {
      const col = MM.safeColor(g.role.color || mapCol);
      const its = itemsOf(items, t.key);
      const exp = expandedFlow && expandedFlow.has(t.key);
      const shown = exp ? its : its.slice(0, 4);
      const h = 48 + shown.length * 19 + (!exp && its.length > 4 ? 16 : 0);
      const x = LEFT + c * CW, y = colY[c]; colY[c] += h + GAP;
      box.set(t.key, { x, y, w: BW, h });
      let g2 = `<g class="lane ${sel === t.key ? 'sel' : ''}" data-key="${esc(t.key)}"><title>${esc(t.subject)}</title>
        <rect class="node" x="${x}" y="${y}" width="${BW}" height="${h}" rx="8" fill="var(--surface)" stroke="${sel === t.key ? col : 'var(--line-strong)'}" stroke-width="${sel === t.key ? 2 : 1}"/>
        <rect x="${x}" y="${y}" width="${BW}" height="4" rx="2" fill="${col}"/>
        <text x="${x + 12}" y="${y + 21}" font-size="12" font-weight="600">${esc(cut(MM.normSubject(t.subject), 28))}</text>
        <text x="${x + 12}" y="${y + 37}" font-size="10.5" style="fill:var(--muted)">${MM.fmtDate(t.firstDate)}${t.lastDate && t.lastDate !== t.firstDate ? ' – ' + MM.fmtDate(t.lastDate) : ''} · ${msgs((t.messages || []).length)}</text></g>`;
      shown.forEach((it, j) => {
        const iy = y + 53 + j * 19;
        g2 += `<g class="mark ${hl === it.id ? 'hl' : ''}" data-item="${esc(it.id)}" data-tip="${esc(tipOf(it))}" opacity="${it.status === 'done' ? 0.5 : 1}">${glyph(it, x + 19, iy, 6)}<text x="${x + 31}" y="${iy + 4}" font-size="11">${esc(cut(it.text, 28))}</text></g>`;
      });
      if (!exp && its.length > 4) g2 += `<text data-act="expandFlow" data-key="${esc(t.key)}" x="${x + 12}" y="${y + h - 6}" font-size="10.5" font-weight="600" style="fill:var(--accent);cursor:pointer">${te('+{n} more', { n: its.length - 4 })}</text>`;
      parts.push(g2);
    }));
    const W = LEFT + groups.length * CW + 30, H = Math.max(...colY, TOP + 60) + 22;
    let s = `<svg class="zoomable" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${te('Flow of {name}', { name: map.name })}">
      <defs><marker id="mmArrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="var(--faint)"/></marker></defs>`;
    groups.forEach((g, i) => {
      const col = MM.safeColor(g.role.color || mapCol);
      s += `<text x="${LEFT + i * CW}" y="22" font-size="11" font-weight="700" style="fill:${col};letter-spacing:.05em">${esc(g.role.label.toUpperCase())} · ${g.threads.length}</text>`;
      if (i) s += `<path d="M${LEFT + i * CW - 24} 18 l10 0" stroke="var(--faint)" marker-end="url(#mmArrow)"/>`;
    });
    const links = db.links.filter((l) => l.mapId === map.id && box.has(l.a) && box.has(l.b));
    const pend = (sugg || []).filter((l) => box.has(l.a) && box.has(l.b));
    links.concat(pend).forEach((l) => {
      const a = box.get(l.a), b = box.get(l.b);
      let d;
      if (Math.abs(a.x - b.x) < 5) { const x = a.x + a.w; d = `M${x} ${a.y + 20} C ${x + 22} ${a.y + 20}, ${x + 22} ${b.y + 20}, ${x + 2} ${b.y + 20}`; }
      else if (a.x < b.x) { const x1 = a.x + a.w, y1 = a.y + 20, x2 = b.x, y2 = b.y + 20, mx = (x1 + x2) / 2; d = `M${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2 - 2} ${y2}`; }
      else { const x1 = a.x, y1 = a.y + a.h - 10, x2 = b.x + b.w, y2 = b.y + b.h - 10, mx = (x1 + x2) / 2; d = `M${x1} ${y1} C ${mx} ${y1 + 30}, ${mx} ${y2 + 30}, ${x2 + 2} ${y2}`; }
      const desc = `${MM.normSubject(db.threads[l.a].subject)} ${tr(l.label)} → ${MM.normSubject(db.threads[l.b].subject)}`;
      const tip = l.source ? tr('Suggested: {desc}. Click to review.', { desc }) : desc;
      s += `<path class="flowlink ${l.source ? 'pending' : ''}" d="${d}" marker-end="url(#mmArrow)" data-tip="${esc(tip)}" ${l.source ? `data-act="openSugg" data-id="${esc(l.id)}"` : ''}/>`;
    });
    if (!links.length && threads.length > 1) s += `<text x="${LEFT}" y="${H - 6}" font-size="10.5" style="fill:var(--faint)">${te('Columns follow each thread\'s role. Link threads (side panel or thread view) to draw arrows between them.')}</text>`;
    s += parts.join('') + '</svg>';
    return s;
  }

  /* ---------- Kanban: items by status; drag a card to change it ---------- */
  function kanban({ db, items, hl, dueState, itemDate, cands }) {
    const sugCol = (cands || []).length ? `<div class="kcol ksug" data-col="suggested"><div class="khead"><span>${te('Suggested from email')}</span><span class="num muted">${cands.length}</span></div><div class="kbody">${cands.slice(0, 30).map((c) => { const ctype = MM.safeType(c.type); const cty = MM.TYPES[ctype] || MM.TYPES.note; return `<div class="kcard cand-k" data-cand="${esc(c.id)}">
        <div class="row" style="gap:6px;align-items:flex-start"><span class="glyph g-${ctype}">${cty.glyph}</span><div class="kt">${esc(cut(c.text, 140))}</div></div>
        <div class="meta">${[esc(ctype === 'commitment' ? (c.kind === 'deadline' ? tr('Deadline') : tr('Task')) : tr(cty.label)), c.due ? te('due {date}', { date: MM.fmtDate(c.due + 'T12:00:00') }) : '', esc(c.fromName || ''), MM.fmtDate(c.date)].filter(Boolean).join(' · ')}</div>
        <div class="row"><button class="small primary" data-act="acceptItem" data-id="${esc(c.id)}">${te('Add')}</button><button class="small ghost" data-act="dismissItem" data-id="${esc(c.id)}">✕</button></div></div>`; }).join('')}${cands.length > 30 ? `<div class="kempty">${te('+{n} more in Suggestions', { n: cands.length - 30 })}</div>` : ''}</div></div>` : '';
    const cols = [
      { k: 'question', title: te('Open questions'), test: (i) => i.type === 'question' && i.status !== 'done' },
      { k: 'todo', title: te('To do'), test: (i) => i.type === 'commitment' && i.status !== 'done' },
      { k: 'done', title: te('Done'), test: (i) => (i.type === 'commitment' || i.type === 'question') && i.status === 'done' },
      { k: 'decision', title: te('Decisions'), test: (i) => i.type === 'decision' },
    ];
    const notes = items.filter((i) => i.type === 'note');
    if (notes.length) cols.push({ k: 'note', title: te('Notes'), test: (i) => i.type === 'note' });
    const card = (i) => {
      const t = i.evidence && db.threads[i.evidence.threadKey]; const ds = dueState(i);
      const type = MM.safeType(i.type); const ty = MM.TYPES[type] || MM.TYPES.note;
      const rd = MM.itemReadiness(db, i);
      const rdPill = rd.state === 'blocked' ? `<span class="pill overdue" title="${esc(rdText(rd))}">${te('Blocked')}</span>` : rd.state === 'ready' ? `<span class="pill ok" title="${esc(rdText(rd))}">${te('Ready')}</span>` : '';
      return `<div class="kcard ${hl === i.id ? 'hl' : ''}" draggable="${type === 'commitment' || type === 'question'}" data-id="${esc(i.id)}" tabindex="0">
        <div class="row" style="gap:6px;align-items:flex-start"><span class="glyph g-${type}">${ty.glyph}</span><div class="kt">${esc(i.text)}</div></div>
        <div class="meta">${[i.owner ? esc(i.owner) : '', i.due ? `<span class="pill ${ds}">${ds === 'overdue' ? te('Overdue') + ' · ' : te('Due') + ' '}${MM.fmtDate(i.due + 'T12:00:00')}</span>` : '', rdPill, MM.fmtDate(itemDate(i))].filter(Boolean).join(' · ')}</div>
        ${t ? `<a href="#" class="small" data-act="thread" data-key="${esc(t.key)}">${esc(cut(MM.normSubject(t.subject), 40))}</a>` : '<span class="pill" style="align-self:flex-start">' + te('Map') + '</span>'}
      </div>`;
    };
    const sortFor = (k, list) => k === 'todo' || k === 'question' ? list.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999')) : list.sort((a, b) => itemDate(b).localeCompare(itemDate(a)));
    return `<div class="kanban">${sugCol}${cols.map((c) => { const list = sortFor(c.k, items.filter(c.test)); return `<div class="kcol" data-col="${c.k}"><div class="khead"><span>${c.title}</span><span class="num muted">${list.length}</span></div><div class="kbody">${list.map(card).join('') || `<div class="kempty">${c.k === 'done' ? te('Drag a card here to mark it done') : te('Nothing here')}</div>`}</div></div>`; }).join('')}</div>`;
  }

  /* ---------- Brief: order audit risks and follow-up drafts (from scripts/audit_order.js) ---------- */
  const riskLabel = (t) => ({ finish_conflict: tr('Finish conflict'), revision_conflict: tr('Revision conflict'), quantity_conflict: tr('Quantity conflict'), tolerance_conflict: tr('Tolerance conflict'), price_conflict: tr('Price conflict'), schedule_slip: tr('Schedule slip'), schedule_risk: tr('Schedule risk') })[t];
  const draftLabel = (k) => ({ drift: tr('Risk follow-up'), question: tr('Open question'), overdue: tr('Overdue') })[k];
  function auditSections({ db, map, audit, strict, busy, edits, linkFor, reviewProvider, canStageDraft, stagedDrafts }) {
    const head = (id, title, n, body) => `<section class="bsec audit" id="${id}" aria-labelledby="${id}H"><h3 id="${id}H">${title}${n != null ? ` · ${n}` : ''}</h3>${body}</section>`;
    if (strict) return head('auditRisks', te('Spec-drift & schedule risks'), null, '<div class="small muted">' + te('Hidden in PRD-strict mode. Risk quotes and follow-up drafts contain email text, so MailMap does not keep or show them.') + '</div>');
    if (!audit) return head('auditRisks', te('Spec-drift & schedule risks'), null, '<div class="small muted">' + te('No order audit for this map yet. Choose') + ' <b>' + te('Import order emails') + '</b> ' + te('and select correspondence from one mailbox to check finishes, revisions, quantities and dates across threads.') + '</div>');
    const inMap = (k) => db.threads[k] && (db.threads[k].mapIds || []).includes(map.id);
    const src = (x) => [inMap(x.threadKey) ? linkFor(db.threads[x.threadKey], x.messageId) : '<span class="faint">' + te('thread not in this map') + '</span>', x.date ? MM.fmtDate(x.date + 'T12:00:00') : '', x.filename ? '📎 ' + esc(x.filename) : ''].filter(Boolean).join(' · ');
    const isBusy = (id) => busy === id;
    const dis = (id) => (isBusy(id) ? ' disabled' : '');
    const alerts = audit.alerts.filter((a) => a.status !== 'dismissed');
    const goneA = audit.alerts.length - alerts.length;
    const risk = (a) => `<article class="risk sev-${a.severity} ${a.status === 'acknowledged' ? 'acked' : ''}" data-aid="${esc(a.id)}" aria-busy="${isBusy(a.id)}">
        <div class="row risk-head"><span class="pill ${a.severity === 'high' ? 'overdue' : 'soon'}">${a.severity === 'high' ? te('High') : te('Medium')}</span><b>${esc(riskLabel(a.type) || tr('Conflict'))}</b><span class="grow">${esc(a.values[0] || '')} <span class="muted">${te('vs')}</span> ${esc(a.values[1] || '')}</span>${a.status === 'acknowledged' ? '<span class="pill ok">' + te('Acknowledged') + '</span>' : ''}${a.source === 'ai' ? '<span class="pill ai">' + te('AI, quotes checked') + '</span>' : ''}</div>
        <div class="risk-sides">${a.sides.map((x, i) => `<blockquote class="quote"><div class="small faint risk-side-tag">${i === 0 ? te('Statement A') : te('Statement B')}</div><span class="sr-only">${i ? te('Second statement:') : te('First statement:')} </span>“${esc(x.quote)}”<div class="small muted">${src(x)}</div></blockquote>`).join('')}</div>
        ${reviewProvider != null ? `<div><button class="small" data-act="reviewRisk" data-aid="${esc(a.id)}">${te('Review with AI')}</button><span class="small muted"> ${reviewProvider ? te('Review these two quotes with {name}.', { name: reviewProvider }) : te('Enable a provider in the side panel’s AI tab to review these quotes.')}</span><p role="status" data-review-result></p></div>` : ''}
        <div class="row">${a.status === 'acknowledged' ? `<button class="small" data-act="auditAlert" data-status="open" data-aid="${esc(a.id)}"${dis(a.id)}>${te('Reopen')}</button>` : `<button class="small primary" data-act="auditAlert" data-status="acknowledged" data-aid="${esc(a.id)}"${dis(a.id)}>${te('Acknowledge')}</button>`}<button class="small" data-act="auditAlert" data-status="dismissed" data-aid="${esc(a.id)}"${dis(a.id)}>${te('Dismiss')}</button>${isBusy(a.id) ? '<span class="small muted" role="status">' + te('Saving…') + '</span>' : ''}</div>
      </article>`;
    const risks = head('auditRisks', te('Spec-drift & schedule risks'), alerts.length,
      (alerts.length ? alerts.map(risk).join('') : '<div class="small muted">' + te('No open risks in the available evidence.') + '</div>')
      + (goneA ? `<div class="small faint audit-foot">${te('{n} dismissed', { n: goneA })} · <a href="#" data-act="auditRestore" data-kind="alert">${te('Restore')}</a></div>` : ''));
    const drafts = audit.drafts.filter((d) => d.status !== 'dismissed');
    const goneD = audit.drafts.length - drafts.length;
    const draft = (d, n) => { const body = edits && Object.prototype.hasOwnProperty.call(edits, d.id) ? edits[d.id] : d.body; const mt = MM.draftMailto(d.to, d.subject, body);
      const stagedId = stagedDrafts && stagedDrafts[d.id];
      return `<article class="draft" data-aid="${esc(d.id)}" aria-busy="${isBusy(d.id)}">
        <div class="row"><span class="pill ${d.kind === 'overdue' ? 'overdue' : ''}">${esc(draftLabel(d.kind) || tr('Follow-up'))}</span><span class="grow small">${te('To')} <b>${esc(d.to.join(', '))}</b></span>${stagedId ? `<span class="pill ok" title="${te('Draft ID: {id}', { id: stagedId })}">${te('Staged in Drafts')}</span>` : ''}</div>
        <div class="small">${te('Subject:')} ${esc(d.subject)}</div>
        <label class="sr-only" for="draftBody${n}">${te('Draft to {to}, editable', { to: d.to.join(', ') })}</label>
        <textarea id="draftBody${n}" class="draft-body" data-aid="${esc(d.id)}" rows="${Math.min(14, body.split('\n').length + 3)}" spellcheck="true">${esc(body)}</textarea>
        ${d.evidence.length ? `<div class="small muted draft-ev">${te('Evidence:')} ${d.evidence.map((x) => `“${esc(cut(x.quote, 90))}” (${src(x)})`).join('; ')}</div>` : ''}
        <div class="row">${canStageDraft ? `<button class="small primary" data-act="draftStage" data-aid="${esc(d.id)}"${dis(d.id)}>${te('Stage in Drafts')}</button>` : ''}<button class="small ${canStageDraft ? '' : 'primary'}" data-act="draftCopy" data-aid="${esc(d.id)}"${dis(d.id)}>${te('Copy draft')}</button>${mt ? `<a class="btn-link small" href="${esc(mt)}" data-mailto="${esc(d.id)}">${te('Open in mail app')}</a>` : '<span class="small faint">' + te('No valid recipient') + '</span>'}<button class="small" data-act="draftDismiss" data-aid="${esc(d.id)}"${dis(d.id)}>${te('Dismiss')}</button>${isBusy(d.id) ? '<span class="small muted" role="status">' + te('Saving…') + '</span>' : ''}</div>
      </article>`; };
    const draftSec = head('auditDrafts', te('Suggested follow-up drafts'), drafts.length,
      '<div class="small muted">' + te('MailMap never sends email. Edit a draft, then copy it or open it in your mail app to review and send yourself.') + '</div>'
      + (drafts.length ? drafts.map(draft).join('') : '<div class="small muted">' + te('No follow-ups needed right now.') + '</div>')
      + (goneD ? `<div class="small faint audit-foot">${te('{n} dismissed', { n: goneD })} · <a href="#" data-act="auditRestore" data-kind="draft">${te('Restore')}</a></div>` : ''));
    const coverage = audit.coverage || '';
    const cm = coverage.match(/Readable attachments:\s*(\d+)\s+of\s+(\d+)/i);
    const hasGap = /\b(?:ocr_needed|encrypted|oversized|unsupported|excluded from risk|0 of)\b/i.test(coverage) || !!(cm && Number(cm[1]) < Number(cm[2]));
    return `<div class="audit-wrap">${coverage ? `<p class="small ${hasGap ? 'audit-cov warn' : 'muted audit-cov'}">${esc(coverage)}</p>` : ''}${risks}${draftSec}</div>`;
  }

  /* ---------- Brief: pick the project up where you left off (interactive stage filter) ---------- */
  function brief({ db, map, threads, items, dueState, itemDate, cands, stageFilter, audit, strict, auditBusy, draftEdits, reviewProvider, canStageDraft, stagedDrafts }) {
    const self = new Set((db.settings.selfEmails || []).map((e) => e.toLowerCase()));
    const day = 864e5, now = Date.now();
    const ago = (iso) => { const d = Math.floor((now - new Date(iso)) / day); return d <= 0 ? tr('today') : d === 1 ? tr('yesterday') : tr('{n} days ago', { n: d }); };
    const last = (t) => { const ms = (t.messages || []).filter((m) => m.date).sort((a, b) => a.date.localeCompare(b.date)); return ms[ms.length - 1]; };
    const link = (t, messageId) => `<a href="#" data-act="thread" data-key="${esc(t.key)}" data-message="${esc(messageId || '')}">${esc(cut(MM.normSubject(t.subject), 56))}</a>`;
    const groups = groupByRole(threads, map.id, db);
    const visThreads = stageFilter ? threads.filter((t) => MM.roleOf(t, map.id, db) === stageFilter) : threads;
    const activity = visThreads.filter((t) => !map.archived && map.watchRows?.[t.key]?.pending);
    const visKeys = new Set(visThreads.map((t) => t.key));
    const visItems = stageFilter ? items.filter((i) => i.evidence && visKeys.has(i.evidence.threadKey)) : items;
    const visCands = stageFilter ? (cands || []).filter((c) => visKeys.has(c.threadKey)) : (cands || []);

    const statAll = threads.map((t) => { const m = last(t); const mine = m && self.has(String(m.from || '').toLowerCase()); return { t, m, mine, age: m ? (now - new Date(m.date)) / day : 0 }; });
    const stat = stageFilter ? statAll.filter((x) => visKeys.has(x.t.key)) : statAll;
    const reply = stat.filter((x) => x.m && !x.mine && x.age < 60).sort((a, b) => b.age - a.age);
    const waiting = stat.filter((x) => x.m && x.mine && x.age >= 2 && x.age < 60).sort((a, b) => b.age - a.age);
    const open = visItems.filter((i) => (i.type === 'commitment' || i.type === 'question') && i.status !== 'done');
    const dl = open.filter((i) => i.due).map((i) => ({ i, due: i.due })).concat(visCands.filter((c) => c.due && c.type !== 'decision').map((c) => ({ c, due: c.due })))
      .filter((x) => (new Date(x.due + 'T23:59:59') - now) / day < 21).sort((a, b) => a.due.localeCompare(b.due));
    const decisions = visItems.filter((i) => i.type === 'decision').sort((a, b) => itemDate(b).localeCompare(itemDate(a)));
    const review = open.map((i) => Object.assign({ i }, MM.itemState(db, i))).filter((x) => x.state === 'review');
    const blockedThreads = visThreads.map((t) => ({ t, r: MM.readinessOf(db, map.id, t.key) })).filter((x) => x.r.state === 'blocked');
    const rdPill = (i) => { const r = MM.itemReadiness(db, i); return r.state === 'blocked' ? `<span class="pill overdue" title="${esc(rdText(r))}">${te('Blocked')}</span>` : r.state === 'ready' ? `<span class="pill ok" title="${esc(rdText(r))}">${te('Ready')}</span>` : ''; };
    const fuDue = open.filter((i) => i.followUp && new Date(i.followUp) <= now + day).sort((a, b) => a.followUp.localeCompare(b.followUp));
    const newDec = visCands.filter((c) => c.type === 'decision').length;
    const lastAct = statAll.map((x) => x.m && x.m.date).filter(Boolean).sort().pop();
    const row = (left, right, cls) => `<div class="brow ${cls || ''}"><div class="grow">${left}</div><div class="small muted num">${right}</div></div>`;
    const sec = (title, n, body, empty) => `<section class="bsec"><h3>${title}${n != null ? ` · ${n}` : ''}</h3>${body || `<div class="small muted">${empty}</div>`}</section>`;
    const who = (m) => esc(m.fromName || m.from || '');
    return `<div class="brief">
      <div class="bhead"><div><h2>${esc(map.name)}</h2><div class="small muted">${te('{n} threads', { n: threads.length })} · ${te('last activity {when}', { when: lastAct ? ago(lastAct) + ' (' + MM.fmtDate(lastAct) + ')' : tr('unknown') })}${decisions[0] ? ' · ' + te('last decision {date}', { date: MM.fmtDate(itemDate(decisions[0])) }) : ''}</div></div>
        <div class="row">${stageFilter ? `<button class="small" data-act="clearStageFilter">${te('Stage: {name}', { name: MM.roleLabel(stageFilter, db) })} ✕</button>` : ''}${(cands || []).length ? `<button class="small" data-act="railTab" data-r="sugg">${te('{n} found in email to review', { n: cands.length })}${newDec ? ' ' + te('({n} decisions)', { n: newDec }) : ''} →</button>` : ''}</div></div>
      <div class="stages">${groups.map((g) => { const ls = g.threads.map(last).filter(Boolean).sort((a, b) => a.date.localeCompare(b.date)).pop(); const s = g.threads.map((t) => statAll.find((x) => x.t === t));
        const st = s.some((x) => x.m && !x.mine) ? ['reply', tr('Your move')] : s.some((x) => x.mine && x.age >= 2) ? ['wait', tr('Waiting on them')] : ['ok', tr('Up to date')];
        return `<button type="button" class="stage ${st[0]} ${stageFilter === g.role.k ? 'active' : ''}" data-act="stageFilter" data-role="${esc(g.role.k)}" style="border-top-color:${MM.safeColor(g.role.color)}"><div class="small muted">${esc(g.role.label)}</div><b>${g.threads.length > 1 ? te('{n} threads', { n: g.threads.length }) : te('{n} thread', { n: 1 })}</b><div class="small">${esc(st[1])}</div><div class="small faint">${ls ? MM.fmtDate(ls.date) : ''}</div></button>`; }).join('')}</div>
      ${activity.length ? sec(te('New activity'), activity.length, activity.map((t) => {
        const url = MM.safeGmailUrl(t.url);
        return row(esc(MM.normSubject(t.subject)), url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${te('Open thread')}</a>` : link(t));
      }).join('')) : ''}
      ${review.length ? `<section class="bsec alert"><h3>${te('New replies on what you\'re waiting for · {n}', { n: review.length })}</h3>${review.map((x) => { const rtype = MM.safeType(x.i.type); const rty = MM.TYPES[rtype] || MM.TYPES.note; return `<div class="brow" data-id="${esc(x.i.id)}"><div class="grow"><span class="glyph g-${rtype}">${rty.glyph}</span> ${esc(cut(x.i.text, 110))}<div class="small muted">${te('{name} replied {date}:', { name: x.candidate.fromName || x.candidate.from, date: MM.fmtDate(x.candidate.date) })} ${esc(cut(x.candidate.snippet || '', 120))}</div>
        <div class="row" style="margin-top:4px"><button class="small primary" data-act="resolveBy" data-mid="${esc(x.candidate.id)}">${te('Resolved by this reply')}</button><button class="small" data-act="stillWaiting" data-date="${esc(x.candidate.date)}">${te('Still waiting')}</button></div></div></div>`; }).join('')}</section>` : ''}
      ${fuDue.length ? `<section class="bsec"><h3>${te('Follow-ups due · {n}', { n: fuDue.length })}</h3>${fuDue.map((i) => row(`⏰ ${esc(cut(i.text, 110))}`, `<span class="pill ${new Date(i.followUp) <= now ? 'overdue' : ''}">${MM.fmtDate(i.followUp, true)}</span>`)).join('')}</section>` : ''}
      ${blockedThreads.length ? `<section class="bsec alert" id="briefBlocked"><h3>${te('Blocked by prerequisites · {n}', { n: blockedThreads.length })}</h3>${blockedThreads.map((x) => row(`${link(x.t)}<div class="small muted">${esc(rdText(x.r))}</div>`, '<span class="pill overdue">' + te('Blocked') + '</span>')).join('')}</section>` : ''}
      ${auditSections({ db, map, audit, strict, busy: auditBusy, edits: draftEdits, linkFor: link, reviewProvider, canStageDraft, stagedDrafts })}
      <div class="bgrid">
        ${sec(te('Your move'), reply.length, reply.map((x) => row(`${link(x.t)}<div class="small muted">${who(x.m)}: ${esc(cut(x.m.snippet || '', 110))}</div>`, ago(x.m.date), x.age > 3 ? 'late' : '')).join(''), te('Nobody is waiting on you.'))}
        ${sec(te('Waiting on others'), waiting.length, waiting.map((x) => row(`${link(x.t)}<div class="small muted">${te('You wrote last:')} ${esc(cut(x.m.snippet || '', 100))}</div>`, tr('{n} days', { n: Math.floor(x.age) }), x.age > 5 ? 'late' : '')).join(''), te('No one has kept you waiting for 2+ days.'))}
        ${sec(te('Deadlines, next 3 weeks'), dl.length, dl.map((x) => { const t = db.threads[x.i ? x.i.evidence && x.i.evidence.threadKey : x.c.threadKey]; const over = x.i ? dueState(x.i) === 'overdue' : new Date(x.due + 'T23:59:59') < now; const raw = x.i || x.c; const dtype = MM.safeType(raw.type); const dty = MM.TYPES[dtype] || MM.TYPES.note; const rdp = x.i ? rdPill(x.i) : '';
          return row(`<span class="glyph g-${dtype}">${dty.glyph}</span> ${esc(cut(raw.text, 110))}${x.i && x.i.owner ? ' · ' + esc(x.i.owner) : ''}${rdp ? ' ' + rdp : ''}<div class="small muted">${t ? link(t) : ''}${x.c ? ` · <span class="pill">${te('suggested')}</span> <a href="#" data-act="acceptItem" data-id="${esc(x.c.id)}">${te('Add')}</a>` : ''}</div>`, `<span class="pill ${over ? 'overdue' : ''}">${over ? te('Overdue') + ' · ' : ''}${MM.fmtDate(x.due + 'T12:00:00')}</span>`); }).join(''), te('No dates found. MailMap reads "by Friday", "12/12", "ETD Dec 3" and similar in your emails.'))}
        ${sec(te('Decisions so far'), decisions.length, decisions.slice(0, 6).map((i) => { const t = i.evidence && db.threads[i.evidence.threadKey]; const safeUrl = i.evidence && MM.safeGmailUrl(i.evidence.url);
          return row(`<span class="glyph g-decision">◆</span> ${esc(cut(i.text, 120))}<div class="small muted">${i.evidence && i.evidence.from ? esc(i.evidence.from) + ' · ' : ''}${t ? link(t) : ''}${safeUrl ? ` · <a href="${esc(safeUrl)}" target="_blank" rel="noopener">${te('Open in Gmail ↗')}</a>` : ''}</div>`, MM.fmtDate(itemDate(i))); }).join(''), newDec ? te('{n} possible decisions were found in your email. Review them in Suggestions.', { n: newDec }) : te('None logged yet.'))}
        ${sec(te('Open questions and tasks'), open.filter((i) => !i.due).length, open.filter((i) => !i.due).slice(0, 8).map((i) => { const otype = MM.safeType(i.type); const oty = MM.TYPES[otype] || MM.TYPES.note; const rdp = rdPill(i); return row(`<span class="glyph g-${otype}">${oty.glyph}</span> ${esc(cut(i.text, 120))}${i.owner ? ' · ' + esc(i.owner) : ''}${rdp ? ' ' + rdp : ''}`, MM.fmtDate(itemDate(i))); }).join(''), te('Nothing open without a date.'))}
      </div></div>`;
  }

  g.MMViews = { mindmap, mindmapPreview, flow, kanban, connections, brief, auditSections };
})(typeof self !== 'undefined' ? self : this);

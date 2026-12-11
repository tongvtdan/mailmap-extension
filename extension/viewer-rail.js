/* Right-hand inspector rail, ledger, suggestions, thread message viewer, and Reply in Gmail flow. */
(function (root) {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const esc = MM.esc;
  const tr = (k, p) => MMi18n.t(k, p);
  const te = (k, p) => MM.esc(tr(k, p));
  const rdText = (rd) => (rd.summaryKey ? tr(rd.summaryKey, rd.summaryParams) : rd.summary);
  const LABELS = MM.LINK_LABELS;
  const KIND = { deadline: 'Deadline', action: 'Task' };
  const AV_COLORS = ['#2563eb', '#7c3aed', '#0891b2', '#15803d', '#d97706', '#dc2626', '#4f46e5', '#64748b'];
  let replyPending = false;

  const isTaskType = (k) => k === 'commitment' || k === 'question';

  function logPlaceholder(type, inThread) {
    if (type === 'decision') return inThread ? tr('What was decided in this thread?') : tr('What was decided in this map?');
    if (type === 'commitment') return tr('Who promised what, and by when?');
    if (type === 'question') return tr('What is still open or unanswered?');
    return inThread ? tr('Add a note about this thread.') : tr('Add a note about this map.');
  }

  function logTargetOptions(S, m, selected) {
    const ths = MM.mapThreads(S.db, m.id);
    return `<option value="" ${selected ? '' : 'selected'}>${te('This map ({name})', { name: m.name })}</option>${ths.length ? `<optgroup label="${te('Threads in this map')}">${ths.map((x) => `<option value="${esc(x.key)}" ${x.key === selected ? 'selected' : ''}>${esc(MM.normSubject(x.subject).slice(0, 60))}</option>`).join('')}</optgroup>` : ''}`;
  }

  function itemRow(S, deps, i) {
    const type = MM.safeType(i.type);
    const ty = MM.TYPES[type] || MM.TYPES.note; const t = i.evidence && S.db.threads[i.evidence.threadKey];
    if (S.editingId === i.id) {
      return `<div class="item" data-id="${esc(i.id)}"><span class="glyph g-${type}">${ty.glyph}</span><div class="txt edit-stack">
        <textarea id="v_ed_text">${esc(i.text)}</textarea>
        <div class="row">
          <select id="v_ed_type" class="grow">${Object.entries(MM.TYPES).map(([k, v]) => `<option value="${esc(k)}" ${k === type ? 'selected' : ''}>${te(v.label)}</option>`).join('')}</select>
          <select id="v_ed_status" class="grow"><option value="open" ${i.status !== 'done' ? 'selected' : ''}>${te('Open')}</option><option value="done" ${i.status === 'done' ? 'selected' : ''}>${te('Done')}</option></select>
        </div>
        <input id="v_ed_owner" value="${esc(i.owner || '')}" placeholder="${te('Owner')}">
        <div class="qdate-row">
          <button type="button" class="chip-pick" data-act="vPickDue" data-d="${deps.isoDay(1)}">${te('Tomorrow')}</button>
          <button type="button" class="chip-pick" data-act="vPickDue" data-d="${deps.isoDay(3)}">${te('In 3 days')}</button>
          <button type="button" class="chip-pick" data-act="vPickDue" data-d="${deps.isoDay(7)}">${te('Next week')}</button>
          <input id="v_ed_due" type="date" value="${esc(i.due || '')}">
        </div>
        <div class="qdate-row">
          <button type="button" class="chip-pick" data-act="vPickFu" data-d="${deps.isoDay(1)}T09:00">${te('Follow up tomorrow')}</button>
          <input id="v_ed_fu" type="datetime-local" value="${esc(i.followUp || '')}">
        </div>
        <div class="row"><button class="primary small" data-act="saveEditItem">${te('Save')}</button><button class="small" data-act="cancelEditItem">${te('Cancel')}</button><span class="grow"></span><button type="button" class="ghost danger small" data-act="delItem">${te('Delete')}</button></div>
      </div><span></span></div>`;
    }
    const ds = deps.dueState(i);
    const safeUrl = i.evidence && MM.mailboxUrl(i.evidence.url, (t && t.account) || undefined);
    const inThread = S.threadKey && t && t.key === S.threadKey;
    const meta = [i.owner ? esc(i.owner) : '', i.due ? `<span class="pill ${ds}">${ds === 'overdue' ? te('Overdue') + ' · ' : te('Due') + ' '}${MM.fmtDate(i.due + 'T12:00:00')}</span>` : '',
      i.evidence && i.evidence.from ? esc(i.evidence.from) : '', MM.fmtDate(deps.itemDate(i)),
      inThread ? `<a href="#" data-act="jumpMsg" data-id="${esc(i.id)}">${te('Show message ↓')}</a>` : (t ? `<a href="#" data-act="thread" data-key="${esc(t.key)}">${esc(MM.normSubject(t.subject).slice(0, 40))}</a>` : '<span class="pill">' + te('Map') + '</span>'),
      safeUrl ? `<a href="${esc(safeUrl)}" target="_blank" rel="noopener">${te('Open in Gmail ↗')}</a>` : ''].filter(Boolean).join(' · ');
    const quote = i.evidence && i.evidence.quote && i.evidence.quote !== i.text ? `<div class="quote">“${esc(i.evidence.quote.slice(0, 240))}”</div>` : '';
    const check = type === 'commitment' || type === 'question' ? `<input type="checkbox" data-act="done" title="${te('Mark done')}" ${i.status === 'done' ? 'checked' : ''}>` : '';
    const st = MM.itemState(S.db, i);
    const stPill = st.state === 'waiting' ? '<span class="pill">' + te('Waiting') + '</span>' : st.state === 'review' ? '<span class="pill soon">' + te('Needs review') + '</span>' : i.resolvedBy ? `<span class="pill ok">${te('Resolved by reply {date}', { date: MM.fmtDate(i.resolvedBy.date) })}</span>` : '';
    const rd = MM.itemReadiness(S.db, i);
    const rdPill = rd.state === 'blocked' ? `<span class="pill overdue" title="${esc(rdText(rd))}">${te('Blocked')}</span>` : rd.state === 'ready' ? `<span class="pill ok" title="${esc(rdText(rd))}">${te('Ready')}</span>` : '';
    const fu = i.followUp && i.status !== 'done' ? `<span class="pill ${new Date(i.followUp) <= new Date() ? 'overdue' : ''}">⏰ ${MM.fmtDate(i.followUp, true)}</span>` : '';
    const review = st.state === 'review' ? `<div class="review"><div class="small"><b>${te('New reply')}</b> ${te('from {name}', { name: st.candidate.fromName || st.candidate.from })} · ${MM.fmtDate(st.candidate.date)}: ${esc((st.candidate.snippet || '').slice(0, 140))}</div>
      <div class="row"><button class="small primary" data-act="resolveBy" data-mid="${esc(st.candidate.id)}">${te('Resolved by this reply')}</button><button class="small" data-act="stillWaiting" data-date="${esc(st.candidate.date)}">${te('Still waiting')}</button></div></div>` : '';
    return `<div class="item ${i.status === 'done' ? 'done' : ''} ${S.hl === i.id ? 'hl' : ''}" data-id="${esc(i.id)}"><span class="glyph g-${type}" title="${te(ty.label)}">${ty.glyph}</span>
      <div class="txt"><div class="main">${esc(i.text)}</div>${quote}<div class="meta">${[meta, stPill, rdPill, fu].filter(Boolean).join(' · ')}</div>${review}</div><span class="row" style="gap:2px;flex-wrap:nowrap">${check}<button class="ghost small" data-act="editItem" title="${te('Edit')}">${te('Edit')}</button><button class="ghost small" data-act="delItem" title="${te('Delete')}">✕</button></span></div>`;
  }

  function renderLogCard(S, deps, m, t) {
    const sel = S.logTarget && S.db.threads[S.logTarget] && (S.db.threads[S.logTarget].mapIds || []).includes(m.id) ? S.logTarget : '';
    const type = MM.safeType(S.capType);
    const typeLabel = tr((MM.TYPES[type] || MM.TYPES.note).label).toLowerCase();
    const task = isTaskType(type);
    return `<form id="railLogForm" class="quick-log-card" novalidate aria-label="${te('Quick log')}">
      <div class="ql-head"><h3>${te('Quick log')}</h3><select id="railLogTarget" name="target" aria-label="${te('Log to')}">${logTargetOptions(S, m, sel)}</select></div>
      <div class="seg ql-type-seg" role="group" aria-label="${te('Log type')}">${Object.entries(MM.TYPES).map(([k, v]) => `<button type="button" data-act="log" data-t="${esc(k)}" aria-pressed="${type === k}">${te(v.label)}</button>`).join('')}</div>
      <div class="ql-field"><label class="sr-only" for="railCapText">${te('Details')}</label><textarea id="railCapText" name="text" required placeholder="${esc(logPlaceholder(type, !!t))}">${esc(S.capDraft)}</textarea><div id="railLogErr" class="field-err" role="alert" hidden></div></div>
      ${task ? `<div class="ql-meta-grid"><input id="ownerIn" name="owner" value="${esc(S.capOwner)}" placeholder="${te('Owner')}" aria-label="${te('Owner')}"><input id="dueIn" name="due" type="date" value="${esc(S.capDue)}" title="${te('Due date')}" aria-label="${te('Due date')}"></div>
      <div class="qdate-row"><button type="button" class="chip-pick" data-act="pickRailDue" data-d="${deps.isoDay(1)}">${te('Tomorrow')}</button><button type="button" class="chip-pick" data-act="pickRailDue" data-d="${deps.isoDay(3)}">${te('In 3 days')}</button><button type="button" class="chip-pick" data-act="pickRailDue" data-d="${deps.isoDay(7)}">${te('Next week')}</button></div>` : ''}
      <div class="row"><button type="submit" class="primary small">${te('Log {type}', { type: typeLabel })}</button>${t ? `<button type="button" class="small" data-act="useRailSel" title="${te('Copy selected text from a message below as evidence')}">${te('Use selection')}</button><span class="small faint" id="railSelHint">${S.railSel ? te('Evidence ready') : ''}</span>` : '<span class="small faint">Ctrl/⌘+Enter</span>'}</div>
    </form>`;
  }

  function suggCard(S, deps, l) {
    const a = S.db.threads[l.a], b = S.db.threads[l.b]; const m = deps.map();
    const who = esc(l.by || 'AI'); const badge = l.source === 'ai' ? `<span class="pill ai">${who}</span>` : l.source === 'scan+ai' ? `<span class="pill">${te('Scan')}</span><span class="pill ai">${who}</span>` : '<span class="pill">' + te('Scan') + '</span>';
    return `<div class="sugg ${S.focusSugg === l.id ? 'hl' : ''}" data-id="${esc(l.id)}">
      <div class="sl"><a href="#" data-act="thread" data-key="${esc(a.key)}" title="${esc(a.subject)}">${esc(MM.normSubject(a.subject).slice(0, 44))}</a><span class="small muted"> · ${esc(MM.roleLabel(MM.roleOf(a, m.id, S.db), S.db))}</span></div>
      <div class="row small"><span class="arrow">↓</span><select class="slabel" aria-label="${te('Link label')}">${LABELS.map((x) => `<option value="${esc(x)}" ${x === l.label ? 'selected' : ''}>${te(x)}</option>`).join('')}</select>${badge}${l.score ? `<span class="faint num">${te('score {n}', { n: l.score })}</span>` : ''}</div>
      <div class="sl"><a href="#" data-act="thread" data-key="${esc(b.key)}" title="${esc(b.subject)}">${esc(MM.normSubject(b.subject).slice(0, 44))}</a><span class="small muted"> · ${esc(MM.roleLabel(MM.roleOf(b, m.id, S.db), S.db))}</span></div>
      <ul class="why small muted">${l.reasons.slice(0, 4).map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
      <div class="row"><button class="small primary" data-act="acceptSugg" data-id="${esc(l.id)}">${te('Link them')}</button><button class="small" data-act="swapSugg" data-id="${esc(l.id)}" title="${te('Reverse the direction')}">⇅</button><button class="small ghost" data-act="dismissSugg" data-id="${esc(l.id)}">${te('Not related')}</button></div></div>`;
  }

  function candCard(S, c, compact) {
    const t = S.db.threads[c.threadKey]; const type = MM.safeType(c.type); const ty = MM.TYPES[type] || MM.TYPES.note;
    const label = type === 'commitment' ? tr(KIND[c.kind] || 'Task') : tr(ty.label);
    return `<div class="sugg cand ${S.focusSugg === c.id ? 'hl' : ''}" data-id="${esc(c.id)}">
      <div class="row" style="align-items:flex-start;gap:6px"><span class="glyph g-${type}" title="${esc(label)}">${ty.glyph}</span><div class="grow ctext">${esc(c.text)}</div></div>
      <div class="small muted">${[label, c.fromName || c.from ? esc(c.fromName || c.from) : '', MM.fmtDate(c.date), !compact && t ? `<a href="#" data-act="thread" data-key="${esc(t.key)}">${esc(MM.normSubject(t.subject).slice(0, 36))}</a>` : '', c.source === 'ai' ? `<span class="pill ai">${esc(c.by || 'AI')}</span>` : '', c.unverified ? '<span class="pill">' + te('unverified quote') + '</span>' : ''].filter(Boolean).join(' · ')}</div>
      <div class="row small"><select class="ctype" aria-label="${te('Log as')}">${['decision', 'commitment', 'question', 'note'].map((k) => `<option value="${esc(k)}" ${k === type ? 'selected' : ''}>${k === 'commitment' ? te('Task / commitment') : te(MM.TYPES[k].label)}</option>`).join('')}</select><input class="cdue" type="date" value="${esc(c.due || '')}" title="${te('Due date')}" aria-label="${te('Due date')}"><input class="cowner" placeholder="${te('Owner')}" value="${esc(c.owner || '')}" style="width:80px" aria-label="${te('Owner')}"></div>
      <div class="row"><button class="small primary" data-act="acceptItem" data-id="${esc(c.id)}">${te('Add to map')}</button><button class="small ghost" data-act="dismissItem" data-id="${esc(c.id)}">${te('Not Apply')}</button></div></div>`;
  }

  function renderSuggestions(S, deps, sg) {
    const m = deps.map();
    const name = S.ai && S.ai.enabled ? MMAI.label(S.ai) : tr('AI'); const local = S.ai && S.ai.enabled && S.ai.provider === 'nano';
    const aiBox = !MMAI.available ? `<div class="small muted">${te('Optional: in the Chrome extension you can also ask an AI (Claude, Gemini, or Gemini Nano on your own computer) for links the scanner can\'t see.')}</div>`
      : S.strict ? '<div class="row"><button class="small" disabled>' + te('✦ Ask AI for more') + '</button><span class="small faint">' + te('Off: PRD-strict mode blocks AI (side panel → Map → Privacy)') + '</span></div>'
      : !S.ai.enabled ? `<div class="row"><button class="small" data-act="setupAI">${te('✦ Ask AI for more')}</button><span class="small faint">${te('Off by default. Opens the side panel\'s ✦ AI tab to choose Claude, Gemini, Gemini Nano (on this computer) or Vertex AI.')}</span></div>`
      : `<div class="row"><button class="small" data-act="askAI" ${S.aiBusy ? 'disabled' : ''}>${S.aiBusy ? te('Asking {name}…', { name }) : te('✦ Ask {name} for more', { name })}</button><span class="small faint">${sg.ai ? te('Last asked {by} {date}', { by: sg.ai.by || '', date: MM.fmtDate(sg.ai.at, true) }) + ' · ' : ''}${local ? te('Stays on this computer') : te('Sends this map\'s subjects, people, dates and previews to {name}', { name })}</span></div>${S.aiErr ? `<div class="small" style="color:var(--bad)">${esc(S.aiErr)}</div>` : ''}`;
    const dismissed = (S.db.dismissed || []).slice(-10);
    return `<div class="rail-body stack">
      <div class="small muted">${te('Found by scanning the threads in this map for shared PO / RFQ / part numbers, material grades, quantities, people and companies. Nothing is linked until you accept it.')}</div>
      ${aiBox}
      ${(() => { const f = S.candFilter || 'all'; const by = { all: () => true, decision: (c) => c.type === 'decision', task: (c) => c.type === 'commitment' && c.kind !== 'deadline', deadline: (c) => !!c.due, question: (c) => c.type === 'question' };
        const list = sg.items.filter(by[f]); const b = (k, l) => `<button class="small" data-act="candFilter" data-f="${k}" aria-pressed="${f === k}">${esc(l)} ${sg.items.filter(by[k]).length}</button>`;
        return `<div><h3>${te('Found in email contents · {n}', { n: sg.items.length })}</h3><div class="small muted">${te('Decisions, tasks, deadlines and questions read from the messages, on this computer. Check the type and date, then add.')}</div>
          ${sg.items.length ? `<div class="row" style="flex-wrap:wrap;gap:4px;margin:6px 0">${b('all', tr('All'))}${b('decision', tr('Decisions'))}${b('task', tr('Tasks'))}${b('deadline', tr('Deadlines'))}${b('question', tr('Questions'))}</div>` : ''}
          ${list.slice(0, S.candMore ? 200 : 25).map((c) => candCard(S, c)).join('') || '<div class="small muted">' + te('Nothing new found. Open threads in Gmail (expanded) so MailMap can read them.') + '</div>'}
          ${list.length > 25 && !S.candMore ? `<button class="small ghost" data-act="candMore">${te('Show all {n}', { n: list.length })}</button>` : ''}</div>`; })()}
      <div><h3>${te('Links to confirm · {n}', { n: sg.links.length })}</h3>${sg.links.map((l) => suggCard(S, deps, l)).join('') || '<div class="small muted">' + te('No new link suggestions. Threads that share numbers, people or companies show up here.') + '</div>'}</div>
      ${sg.roles.length ? `<div><h3>${te('Role changes · {n}', { n: sg.roles.length })}</h3>${sg.roles.map((r) => `<div class="sugg"><div class="sl">${esc(MM.normSubject(S.db.threads[r.key].subject).slice(0, 50))}</div><div class="small">${esc(MM.roleLabel(MM.roleOf(S.db.threads[r.key], m.id, S.db), S.db))} → <b>${esc(MM.roleLabel(r.role, S.db))}</b> <span class="pill ai">${esc(r.by || 'AI')}</span></div><div class="small muted">${esc(r.reason)}</div><div class="row"><button class="small primary" data-act="acceptRole" data-key="${esc(r.key)}" data-role="${esc(r.role)}">${te('Change role')}</button><button class="small ghost" data-act="dismissRole" data-key="${esc(r.key)}" data-role="${esc(r.role)}">${te('Keep')}</button></div></div>`).join('')}</div>` : ''}
      ${sg.threads.length ? `<div><h3>${te('From your other maps · {n}', { n: sg.threads.length })}</h3>${sg.threads.map((x) => {
        const curNames = (x.thread.mapIds || []).filter((id) => id !== m.id).map((id) => (S.db.maps.find((mp) => mp.id === id) || {}).name).filter(Boolean);
        return `<div class="sugg"><div class="sl">${esc(MM.normSubject(x.thread.subject).slice(0, 50))}</div>${curNames.length ? `<div class="small muted">${te('Currently in: {names}', { names: curNames.join(', ') })}</div>` : ''}<ul class="why small muted">${x.reasons.slice(0, 3).map((r) => `<li>${esc(r)}</li>`).join('')}</ul><div class="row"><button type="button" class="small primary" data-act="switchSuggThread" data-key="${esc(x.key)}">${te('Switch to this map')}</button><button type="button" class="small ghost" data-act="addSuggThread" data-key="${esc(x.key)}" title="${te('Keep in current map and also add here')}">${te('Also add')}</button></div></div>`;
      }).join('')}</div>` : ''}
      ${sg.queries.length ? `<div><h3>${te('Find more in Gmail')}</h3><div class="small muted">${deps.inExt ? te('Opens a Gmail search. The side panel then ranks the results against this map.') : te('Copies the search. Paste it into Gmail.')}</div><div class="qchips">${sg.queries.map((q) => `<button class="chipbtn" data-act="runQuery" data-q="${esc(q.q)}" title="${esc((q.whyKey ? tr(q.whyKey, q.whyParams) : q.why) + ': ' + q.q)}">${q.source === 'ai' ? '✦ ' : ''}${esc(q.labelKey ? tr(q.labelKey) : q.label)}</button>`).join('')}</div></div>` : ''}
      ${dismissed.length ? `<details class="mm-details"><summary>${te('Dismissed suggestions ({n})', { n: S.db.dismissed.length })}</summary><div class="stack">${dismissed.map((id) => `<div class="row small" style="justify-content:space-between"><span class="muted">${esc(id.slice(0, 32))}</span><button class="ghost small" data-act="restoreDismissed" data-id="${esc(id)}">${te('Restore')}</button></div>`).join('')}</div></details>` : ''}
    </div>`;
  }

  function avatarColor(seed) {
    const s = String(seed || '');
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return AV_COLORS[h % AV_COLORS.length];
  }

  function avatarInitials(name, email) {
    const clean = String(name || '').replace(/<[^>]*>/g, '').trim();
    if (clean) {
      const parts = clean.split(/[\s,._-]+/).filter(Boolean);
      if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
      if (parts[0]) return parts[0].slice(0, 2).toUpperCase();
    }
    const local = String(email || '').split('@')[0].replace(/[^a-z0-9]/gi, '');
    return local ? local.slice(0, 2).toUpperCase() : '?';
  }

  function highlightSnippet(snippet, quotes) {
    const text = String(snippet || '');
    if (!text) return '<span class="faint">' + te('(no preview)') + '</span>';
    const needles = (quotes || []).map((q) => String(q || '').trim()).filter((q) => q.length >= 8).sort((a, b) => b.length - a.length);
    if (!needles.length) return esc(text);
    const low = text.toLowerCase();
    const spans = [];
    for (const q of needles) {
      const idx = low.indexOf(q.toLowerCase());
      if (idx < 0) continue;
      const end = idx + q.length;
      if (spans.some(([s, e]) => idx < e && end > s)) continue;
      spans.push([idx, end]);
    }
    if (!spans.length) return esc(text);
    spans.sort((a, b) => a[0] - b[0]);
    let out = '', cur = 0;
    for (const [s, e] of spans) {
      if (s > cur) out += esc(text.slice(cur, s));
      out += `<mark class="msg-hl">${esc(text.slice(s, e))}</mark>`;
      cur = e;
    }
    if (cur < text.length) out += esc(text.slice(cur));
    return out;
  }

  function findEvidenceMsgId(t, item) {
    if (!t || !item || !item.evidence) return null;
    const msgs = t.messages || [];
    const ev = item.evidence;
    if (ev.messageId && msgs.some((m) => m.id === ev.messageId)) return ev.messageId;
    const q = String(ev.quote || item.text || '').trim().toLowerCase();
    if (q.length >= 8) {
      const hit = msgs.find((m) => String(m.snippet || '').toLowerCase().includes(q.slice(0, 80)));
      if (hit) return hit.id;
    }
    if (ev.date || ev.from) {
      const hit = msgs.find((m) => (!ev.date || m.date === ev.date) && (!ev.from || String(m.from || '').toLowerCase() === String(ev.from).toLowerCase()));
      if (hit) return hit.id;
    }
    return null;
  }

  function focusEvidenceMessage(S) {
    if (!S.focusMsgId) return;
    const msgEl = [...document.querySelectorAll('#rail .msg')].find((node) => node.dataset.mid === S.focusMsgId);
    if (!msgEl) return;
    msgEl.open = true;
    msgEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function replyUrl(S, deps, t, mid) {
    if (!deps.inExt || !t || t.source !== 'gmail' || t.preview || typeof t.account !== 'string' ||
        (deps.map()?.account && deps.map().account !== t.account.toLowerCase()) ||
        !/^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/.test(t.account) ||
        !/^(?:[a-f0-9]+|r-?\d+)$/i.test(mid || '') || !/^(?:[a-f0-9]+|[\w-]{16,})$/i.test(t.key)) return null;
    const url = MM.safeGmailUrl(t.url);
    if (!url) return null;
    const { pathname, hash } = new URL(url);
    const validPath = pathname === '/mail/' || pathname === '/mail' || /^\/mail\/u\/(?:\d+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+)\/?$/.test(pathname);
    if (!validPath || hash.split('/').pop() !== t.key || !hash.includes('/')) return null;
    return MM.mailboxUrl('https://mail.google.com/mail/u/0/#all/' + t.key, t.account);
  }

  async function replyInGmail(S, deps, button) {
    const t = S.db.threads[S.threadKey];
    const messageId = button.closest('.msg')?.dataset.mid;
    const url = replyUrl(S, deps, t, messageId);
    if (replyPending || !url || !t.messages.some((m) => m.id === messageId)) return;
    replyPending = true;
    const setDisabled = (value) => document.querySelectorAll('[data-act="replyInGmail"]').forEach((b) => { b.disabled = value; });
    setDisabled(true);
    const manual = tr('Check the mailbox and message in Gmail. If the reply box is closed, select Reply.');
    let tab;
    try {
      tab = await chrome.tabs.create({ url, active: true });
      const deadline = Date.now() + 10000;
      // Only the readiness probe can be retried. A lost response to a click must never replay it.
      while (Date.now() < deadline) {
        const ready = await chrome.tabs.sendMessage(tab.id, { type: 'mm:replyReady' }, { frameId: 0 }).catch(() => false);
        if (ready === true) {
          const result = await chrome.tabs.sendMessage(tab.id, { type: 'mm:openReply', account: t.account.toLowerCase(),
            threadKey: t.key, messageId, deadline }, { frameId: 0 });
          if (!result?.ok) deps.flash(manual, { duration: 10000 });
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      deps.flash(manual, { duration: 10000 });
    } catch {
      deps.flash(tab ? manual : tr('Could not open Gmail. Use the Open in Gmail link.'), { duration: 10000 });
    } finally {
      replyPending = false;
      setDisabled(false);
    }
  }

  function renderThread(S, deps, el, t) {
    const m = deps.map();
    const items = S.db.items.filter((i) => i.mapId === m.id && i.evidence && i.evidence.threadKey === t.key);
    const ppl = MM.participantsOf(t, S.db.settings.selfEmails);
    const safeUrl = MM.mailboxUrl(t.url, t.account);
    const msgs = (t.messages || []).slice().sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const selfSet = new Set((S.db.settings.selfEmails || []).map((e) => e.toLowerCase()));
    const activeItem = S.hl ? items.find((i) => i.id === S.hl) : null;
    const focusMid = S.focusMsgId || (activeItem ? findEvidenceMsgId(t, activeItem) : null);
    const byMsg = new Map();
    const resolvedIds = new Set();
    items.forEach((i) => {
      if (i.resolvedBy && i.resolvedBy.messageId) resolvedIds.add(i.resolvedBy.messageId);
      const mid = (i.evidence && i.evidence.messageId && msgs.some((x) => x.id === i.evidence.messageId)) ? i.evidence.messageId : findEvidenceMsgId(t, i);
      if (!mid) return;
      if (!byMsg.has(mid)) byMsg.set(mid, []);
      byMsg.get(mid).push(i);
    });
    const openFlags = msgs.map((x, idx) => msgs.length <= 3 || idx === 0 || idx === msgs.length - 1 || x.id === focusMid || (byMsg.get(x.id) || []).length > 0);
    const allOpen = msgs.length > 0 && openFlags.every(Boolean);
    const msgCards = msgs.map((x, idx) => {
      const msgItems = byMsg.get(x.id) || [];
      const isSelf = x.from && selfSet.has(String(x.from).toLowerCase());
      const isFocus = x.id === focusMid;
      const displayName = x.fromName || x.from || tr('Unknown');
      const avCol = avatarColor(x.from || displayName);
      const initials = avatarInitials(x.fromName, x.from);
      const quotes = msgItems.map((it) => (it.evidence && it.evidence.quote) || it.text);
      const showEmail = x.from && x.fromName && x.from.toLowerCase() !== x.fromName.toLowerCase();
      const itemBadges = msgItems.length ? msgItems.map((it) => {
        const ty = MM.safeType(it.type);
        const info = MM.TYPES[ty] || MM.TYPES.note;
        return `<span class="glyph g-${ty}" style="width:15px;height:15px;font-size:9px;border-radius:4px" title="${te(info.label)}">${info.glyph}</span>`;
      }).join('') : '';
      const chips = msgItems.length ? `<div class="msg-items">${msgItems.map((it) => {
        const ty = MM.safeType(it.type);
        const info = MM.TYPES[ty] || MM.TYPES.note;
        return `<button type="button" class="small msg-ichip" data-act="focusLoggedItem" data-id="${esc(it.id)}" title="${esc(it.text)}"><span class="glyph g-${ty}" style="width:15px;height:15px;font-size:9px;border-radius:4px">${info.glyph}</span><span class="msg-ichip-txt">${esc(it.text)}</span></button>`;
      }).join('')}</div>` : '';
      const showFullLink = (x.collapsed || (x.snippet && x.snippet.length >= 260)) && safeUrl;
      return `<details class="msg ${isSelf ? 'is-self' : ''} ${isFocus ? 'evidence-focus' : ''}" data-mid="${esc(x.id)}" ${openFlags[idx] ? 'open' : ''}>
        <summary class="msg-sum">
          <span class="msg-av" aria-hidden="true" style="background:color-mix(in srgb, ${avCol} 15%, var(--surface));color:${avCol};border:1px solid color-mix(in srgb, ${avCol} 32%, transparent)">${esc(initials)}</span>
          <div class="msg-meta-col">
            <div class="msg-top"><span class="who">${esc(displayName)}</span><span class="msg-time num">${MM.fmtDate(x.date, true)}</span></div>
            <div class="msg-sub"><span>#${idx + 1}</span>${isSelf ? '<span class="pill">' + te('You') + '</span>' : ''}${isFocus ? '<span class="pill ai">' + te('Evidence') + '</span>' : ''}${resolvedIds.has(x.id) ? '<span class="pill ok">' + te('Resolved reply') + '</span>' : ''}${itemBadges}${showEmail ? `<span class="faint">${esc(x.from)}</span>` : ''}</div>
            <div class="msg-teaser">${esc((x.snippet || tr('(no preview)')).slice(0, 90))}</div>
          </div>
        </summary>
        <div class="msg-body">
          <div class="snip">${highlightSnippet(x.snippet, quotes)}</div>
          ${chips}
          ${replyUrl(S, deps, t, x.id) ? `<button type="button" class="small" data-act="replyInGmail" ${replyPending ? 'disabled' : ''}>${te('Reply in Gmail')}</button>` : ''}
          ${showFullLink ? `<div class="msg-foot"><span>${te('Preview snippet')}</span><a href="${esc(safeUrl)}" target="_blank" rel="noopener">${te('Read full email in Gmail ↗')}</a></div>` : ''}
        </div>
      </details>`;
    }).join('');
    const tRd = MM.readinessOf(S.db, m.id, t.key);
    const tRdHtml = tRd.state !== 'none' ? `<div class="row" id="railReadiness"><span class="pill ${tRd.state === 'blocked' ? 'overdue' : 'ok'}">${tRd.state === 'blocked' ? te('Blocked') : te('Ready')}</span><span class="small muted">${esc(rdText(tRd))}</span></div>` : '';
    el.innerHTML = `<div class="rail-head"><button class="small" data-act="back">${te('← Ledger')}</button><span class="grow"></span>${safeUrl ? `<a class="small" href="${esc(safeUrl)}" target="_blank" rel="noopener">${te('Open in Gmail ↗')}</a>` : ''}</div>
      <div class="rail-body stack">
        <div><h2 style="overflow-wrap:anywhere">${esc(t.subject)}</h2><div class="small muted">${ppl.map((p) => esc(p.name || p.email)).join(', ') || te('No participants')}</div></div>
        ${tRdHtml}
        <div class="row"><label class="small muted" for="roleIn">${te('Role in project')}</label><select id="roleIn" class="grow">${MM.allRoles(S.db).map((r) => `<option value="${esc(r.k)}" ${r.k === MM.roleOf(t, m.id, S.db) ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}<option value="__custom__">${te('+ Add custom role…')}</option></select></div>
        ${S.addingRole ? `<div class="row" id="customRoleRow"><input id="customRoleIn" class="grow" placeholder="${te('e.g. RFQ to Vendor, Finance, Accounting')}" maxlength="40" aria-label="${te('New role name')}"><input id="customRoleCol" type="color" value="${MM.CUSTOM_ROLE_COLORS[((S.db.settings && S.db.settings.customRoles) || []).length % MM.CUSTOM_ROLE_COLORS.length]}" aria-label="${te('New role color')}" title="${te('Role color')}" style="width:32px;height:30px;padding:2px"><button type="button" class="primary small" data-act="saveCustomRole">${te('Add')}</button><button type="button" class="ghost small" data-act="cancelCustomRole">${te('Cancel')}</button></div>` : ''}
        ${(() => { const others = MM.mapThreads(S.db, m.id).filter((x) => x.key !== t.key); const links = S.db.links.filter((l) => l.mapId === m.id && (l.a === t.key || l.b === t.key));
          return others.length ? `<div class="stack"><h3>${te('Connected threads')}</h3>${links.map((l) => { const o = S.db.threads[l.a === t.key ? l.b : l.a]; return o ? `<div class="row small"><span class="pill ${l.label === 'blocks' ? 'overdue' : ''}">${te(l.label)}</span><a href="#" class="grow" data-act="thread" data-key="${esc(o.key)}">${esc(MM.normSubject(o.subject))}</a><button class="ghost small" data-act="unlink" data-id="${esc(l.id)}" title="${te('Remove link')}">✕</button></div>` : ''; }).join('')}
            <div class="row"><select id="linkTo" class="grow">${others.map((o) => `<option value="${esc(o.key)}">${esc(MM.roleLabel(MM.roleOf(o, m.id, S.db), S.db))}: ${esc(MM.normSubject(o.subject).slice(0, 50))}</option>`).join('')}</select></div>
            <div class="row"><select id="linkLabel">${MM.LINK_LABELS.map((x) => `<option value="${esc(x)}">${te(x)}</option>`).join('')}</select><button class="small" data-act="link">${te('Link')}</button></div></div>` : ''; })()}
        ${(() => { const c = deps.suggestions().items.filter((x) => x.threadKey === t.key); return c.length ? `<div class="stack"><h3>${te('Found in this thread · {n}', { n: c.length })}</h3>${c.map((x) => candCard(S, x, true)).join('')}</div>` : ''; })()}
        ${(() => { const mine = deps.suggestions().links.filter((l) => l.a === t.key || l.b === t.key); return mine.length ? `<div class="stack"><h3>${te('Suggested connections')}</h3>${mine.map((l) => suggCard(S, deps, l)).join('')}</div>` : ''; })()}
        ${t.preview ? '<div class="small muted">' + te('Only a preview is stored for this thread. Open it in Gmail once to pull in all its messages.') + '</div>' : ''}
        ${renderLogCard(S, deps, m, t)}
        ${items.length ? `<div><h3>${te('Logged here')}</h3>${items.map((i) => itemRow(S, deps, i)).join('')}</div>` : ''}
        <div>
          <div class="msg-sec-head"><h3 id="msgsHeading">${te('Messages · {n}', { n: msgs.length })}</h3>${msgs.length > 1 ? `<button type="button" class="ghost small" commandfor="threadMsgs" command="--toggle-all" aria-expanded="${allOpen ? 'true' : 'false'}"><span class="expand">${te('Expand all')}</span><span class="collapse">${te('Collapse all')}</span></button>` : ''}</div>
          <div class="msg-thread" id="threadMsgs">${msgCards || '<div class="small muted">' + te('No messages captured yet.') + '</div>'}</div>
        </div>
        ${(() => { const otherMaps = MM.mapsFor(S.db, t.account || m.account).filter((x) => x.id !== m.id && !x.archived);
          return otherMaps.length ? `<div class="stack" style="padding-top:6px;border-top:1px solid var(--line)"><label class="small muted" for="moveThreadSel">${te('Switch thread to another map')}</label><div class="row"><select id="moveThreadSel" class="grow">${otherMaps.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select><button type="button" class="small" data-act="moveThread">${te('Switch to')}</button></div></div>` : ''; })()}
        <details class="mm-details" id="railStartRelated" style="padding-top:6px;border-top:1px solid var(--line)"><summary>${te('Start related email')}</summary><div class="stack" style="margin-top:6px">
          <label class="small muted">${te('Subject')}<input id="railSrSubject" value="${esc('Follow-up: ' + MM.normSubject(t.subject).slice(0, 56))}" maxlength="200"></label>
          <label class="small muted">${te('To (optional)')}<input id="railSrTo" type="email" maxlength="254" placeholder="${te('vendor@company.com')}"></label>
          <label class="small muted">${te('Link as')}<select id="railSrLabel">${MM.LINK_LABELS.map((x) => `<option value="${esc(x)}" ${x === 'branched from' ? 'selected' : ''}>${te(x)}</option>`).join('')}</select></label>
          <div><button type="button" class="small primary" data-act="startRelatedEmail">${te('Open Gmail compose ↗')}</button></div>
        </div></details>
        <div><button class="ghost danger small" data-act="unmap">${te('Remove thread from this map')}</button></div>
      </div>`;
  }

  function renderRail(S, deps) {
    const lr = $('#layoutRoot');
    if (lr) lr.classList.toggle('rail-collapsed', S.railCollapsed);
    const tb = $('#railToggleBtn');
    if (tb) {
      tb.setAttribute('aria-pressed', String(!S.railCollapsed));
      tb.textContent = S.railCollapsed ? tr('Show inspector') : tr('Hide inspector');
    }
    const el = $('#rail'); const m = deps.map();
    if (!m) { el.innerHTML = '<div class="empty"><strong>' + te('Ledger') + '</strong>' + te('Decisions and commitments you log show up here with their evidence.') + '</div>'; return; }
    if (S.threadKey && S.db.threads[S.threadKey]) {
      if (S.logThreadSeen !== S.threadKey) { S.logThreadSeen = S.threadKey; S.logTarget = S.threadKey; S.railSel = null; }
      return renderThread(S, deps, el, S.db.threads[S.threadKey]);
    }
    S.threadKey = null;
    if (S.logThreadSeen) { S.logThreadSeen = null; S.logTarget = ''; S.railSel = null; }
    const items = MM.mapItems(S.db, m.id);
    const f = S.filter;
    let list = items.filter((i) => f === 'all' || (f === 'open' ? (i.type === 'commitment' || i.type === 'question') && i.status !== 'done' : i.type === f));
    list = f === 'open' ? list.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999')) : list.sort((a, b) => deps.itemDate(b).localeCompare(deps.itemDate(a)));
    const sg = deps.suggestions(); const nSug = sg.links.length + sg.roles.length + sg.threads.length + sg.items.length;
    const tabs = `<div class="rail-tabs" role="tablist"><button role="tab" data-act="railTab" data-r="ledger" aria-selected="${S.rail !== 'sugg'}">${te('Ledger')}</button><button role="tab" data-act="railTab" data-r="sugg" aria-selected="${S.rail === 'sugg'}">${te('Suggestions')}${nSug ? ` <span class="badge">${nSug}</span>` : ''}</button></div>`;
    if (S.rail === 'sugg') { el.innerHTML = tabs + renderSuggestions(S, deps, sg); return; }
    const btn = (k, label) => `<button class="small" data-act="filter" data-f="${k}" aria-pressed="${f === k}">${label}</button>`;
    const emptyMsg = items.length ? te('No items match this filter.') : te('Nothing logged yet. Use Quick log above to add a decision, commitment, question, or note.');
    el.innerHTML = tabs + `<div class="rail-head">${btn('all', te('All'))}${btn('decision', te('Decisions'))}${btn('open', te('Open items'))}${btn('question', te('Questions'))}${btn('note', te('Notes'))}</div>
      <div class="rail-body">${renderLogCard(S, deps, m, null)}${list.length ? list.map((i) => itemRow(S, deps, i)).join('') : `<div class="empty small">${emptyMsg}</div>`}</div>`;
  }

  root.MMViewerRail = {
    isTaskType,
    logPlaceholder,
    logTargetOptions,
    findEvidenceMsgId,
    focusEvidenceMessage,
    replyUrl,
    replyInGmail,
    renderRail,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);

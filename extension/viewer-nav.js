/* Sidebar map list, responsive mobile drawer, active-map header, banner, and KPI summary strip. */
(function (root) {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const esc = MM.esc;
  const tr = (k, p) => MMi18n.t(k, p);
  const te = (k, p) => esc(tr(k, p));
  const drawerMq = typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 1080px)') : { matches: false, addEventListener() {} };
  const isDrawerMode = () => !!drawerMq.matches;
  let drawerObserver = null;
  let drawerScrollFallbackWired = false;

  function syncDrawerMode(S) {
    const shell = $('#appShell');
    const sidebar = $('#mapSidebar');
    const workspace = $('#workspace');
    const openBtn = $('#sidebarOpenBtn');
    const closeBtn = $('#sidebarCloseBtn');
    if (!shell || !sidebar || !workspace || !openBtn || !closeBtn) return;
    if (isDrawerMode()) {
      sidebar.setAttribute('popover', 'manual');
      sidebar.setAttribute('role', 'dialog');
      closeBtn.textContent = '✕';
      closeBtn.title = tr('Close maps drawer');
      closeBtn.setAttribute('aria-label', tr('Close maps drawer'));
      shell.classList.remove('sidebar-collapsed');
      const isOpen = sidebar.hasAttribute('aria-modal');
      openBtn.setAttribute('aria-expanded', String(isOpen));
    } else {
      if (sidebar.hasAttribute('aria-modal')) {
        if (typeof sidebar.hidePopover === 'function') { try { sidebar.hidePopover(); } catch (e) {} }
        sidebar.removeAttribute('aria-modal');
        workspace.inert = false;
      }
      sidebar.removeAttribute('popover');
      sidebar.removeAttribute('role');
      sidebar.classList.remove(':popover-open');
      closeBtn.textContent = '◧';
      closeBtn.title = tr('Collapse maps sidebar');
      closeBtn.setAttribute('aria-label', tr('Collapse maps sidebar'));
      shell.classList.toggle('sidebar-collapsed', S.sidebarCollapsed);
      openBtn.setAttribute('aria-expanded', String(!S.sidebarCollapsed));
    }
  }

  async function openDrawer() {
    if (!isDrawerMode()) return;
    const sidebar = $('#mapSidebar'), scroller = $('#sidebarScroller'), workspace = $('#workspace'), openBtn = $('#sidebarOpenBtn');
    if (!sidebar || !scroller || !workspace || !openBtn) return;
    if (typeof sidebar.showPopover === 'function') { try { sidebar.showPopover(); } catch (e) { sidebar.classList.add(':popover-open'); } }
    else sidebar.classList.add(':popover-open');
    workspace.inert = true;
    sidebar.setAttribute('aria-modal', 'true');
    openBtn.setAttribute('aria-expanded', 'true');
    if (!(typeof CSS !== 'undefined' && CSS.supports && CSS.supports('scroll-initial-target', 'nearest'))) {
      scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }
    scroller.scrollTo({ left: 0, behavior: 'auto' });
    const closeBtn = $('#sidebarCloseBtn');
    if (closeBtn) closeBtn.focus({ preventScroll: true });
  }

  function closeDrawer() {
    const sidebar = $('#mapSidebar'), scroller = $('#sidebarScroller');
    if (!sidebar || !scroller || !sidebar.hasAttribute('aria-modal')) return;
    scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'auto' });
  }

  function onDrawerClosed() {
    const sidebar = $('#mapSidebar'), workspace = $('#workspace'), openBtn = $('#sidebarOpenBtn');
    if (!sidebar || !workspace || !openBtn || !sidebar.hasAttribute('aria-modal')) return;
    if (typeof sidebar.hidePopover === 'function') { try { sidebar.hidePopover(); } catch (e) {} }
    sidebar.classList.remove(':popover-open');
    workspace.inert = false;
    sidebar.removeAttribute('aria-modal');
    openBtn.setAttribute('aria-expanded', 'false');
    if (document.contains(openBtn)) openBtn.focus();
  }

  function initDrawer(S, deps) {
    const sidebar = $('#mapSidebar'), scroller = $('#sidebarScroller'), sheet = $('#sidebarSheet'), openBtn = $('#sidebarOpenBtn');
    if (!sidebar || !scroller || !sheet || !openBtn) return;
    if (typeof IntersectionObserver === 'function' && !drawerObserver) {
      const visibleThreshold = 1 / Math.max(window.innerWidth || 1, 1);
      drawerObserver = new IntersectionObserver((entries) => {
        if (!isDrawerMode() || !sidebar.hasAttribute('aria-modal')) return;
        const entry = entries[entries.length - 1];
        if (!entry) return;
        if (entry.intersectionRatio < visibleThreshold) onDrawerClosed();
        else if (entry.intersectionRatio >= 0.99) openBtn.setAttribute('aria-expanded', 'true');
      }, { root: sidebar, threshold: [visibleThreshold, 1] });
      drawerObserver.observe(sheet);
    }
    if (!drawerScrollFallbackWired) {
      drawerScrollFallbackWired = true;
      sidebar.addEventListener('click', (e) => {
        if (isDrawerMode() && sidebar.hasAttribute('aria-modal') && !sheet.contains(e.target)) closeDrawer();
      });
      if (!(typeof CSS !== 'undefined' && CSS.supports && CSS.supports('animation-timeline: scroll()'))) {
        scroller.addEventListener('scroll', () => {
          if (!isDrawerMode()) return;
          const w = sheet.offsetWidth || 1;
          sidebar.style.setProperty('--drawer-backdrop', String(Math.max(0, Math.min(1, 1 - scroller.scrollLeft / w))));
        }, { passive: true });
      }
      drawerMq.addEventListener('change', () => { syncDrawerMode(S); deps.renderCanvas(); });
    }
    syncDrawerMode(S);
  }

  function mapBadgeStats(S, deps, m) {
    const threads = MM.mapThreads(S.db, m.id);
    const items = MM.mapItems(S.db, m.id);
    let overdue = 0, review = 0;
    for (const i of items) {
      if ((i.type !== 'commitment' && i.type !== 'question') || i.status === 'done') continue;
      if (deps.dueState(i) === 'overdue') overdue++;
      if (MM.itemState(S.db, i).state === 'review') review++;
    }
    return { threads: threads.length, overdue, review };
  }

  function mapButtonHtml(S, deps, m) {
    const st = mapBadgeStats(S, deps, m);
    const active = m.id === S.mapId;
    return `<button type="button" class="map-item" data-act="selectMap" data-id="${esc(m.id)}" aria-current="${active ? 'page' : 'false'}" title="${esc(m.name)}${m.account ? ' · ' + esc(m.account) : ''}">
      <span class="map-dot" style="background:${MM.safeColor(m.color)}" aria-hidden="true"></span>
      <span class="map-name">${esc(m.name)}</span>
      <span class="map-badges">
        ${st.overdue ? `<span class="map-alert num" title="${te('{n} overdue', { n: st.overdue })}">${st.overdue}</span>` : ''}
        ${st.review ? `<span class="map-review-dot" title="${st.review === 1 ? te('{n} new reply to review', { n: st.review }) : te('{n} new replies to review', { n: st.review })}"></span>` : ''}
        <span class="map-count num" title="${st.threads === 1 ? te('{n} thread', { n: st.threads }) : te('{n} threads', { n: st.threads })}">${st.threads}</span>
      </span>
    </button>`;
  }

  function renderSidebar(S, deps) {
    const modeEl = $('#modeLine');
    const ver = (deps.inExt && typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getManifest === 'function' && chrome.runtime.getManifest().version) || MM.VERSION || '';
    const verPrefix = ver ? `v${ver} · ` : '';
    const modeFull = (ver ? `MailMap v${ver} · ` : '') + (deps.inExt ? tr('Live from the MailMap extension · stored on this computer') : tr('Standalone · data stays in this browser'));
    if (modeEl) {
      modeEl.textContent = verPrefix + (deps.inExt ? tr('Extension · local') : tr('Standalone · local'));
      modeEl.title = modeFull;
    }
    const countEl = $('#mapCount');
    if (countEl) countEl.textContent = S.db.maps.length ? String(S.db.maps.length) : '';
    const searchWrap = $('#mapSearchWrap');
    if (searchWrap) searchWrap.hidden = S.db.maps.length < 5 && !S.mapQuery;
    const searchInp = $('#mapSearch');
    if (searchInp && searchInp.value !== S.mapQuery) searchInp.value = S.mapQuery;

    const listEl = $('#mapList');
    if (!listEl) return;
    const accts = [...new Set(S.db.maps.map((m) => m.account || '').filter(Boolean))].sort();
    const acctSel = $('#hubAccountSelect');
    if (acctSel) {
      acctSel.hidden = accts.length < 2;
      if (accts.length >= 2) {
        if (S.accountFilter && !accts.includes(S.accountFilter)) S.accountFilter = '';
        acctSel.innerHTML = `<option value="">${te('All accounts ({n})', { n: accts.length })}</option>`
          + accts.map((a) => `<option value="${esc(a)}">${esc(a)}</option>`).join('');
        acctSel.value = S.accountFilter;
      }
    }
    const q = S.mapQuery.trim().toLowerCase();
    const byAcct = S.accountFilter ? S.db.maps.filter((m) => m.account === S.accountFilter) : S.db.maps;
    if (S.accountFilter && byAcct.length && !byAcct.some((m) => m.id === S.mapId)) S.mapId = byAcct[0].id;
    const filtered = q ? byAcct.filter((m) => {
      const r = m.rules || {};
      const hay = [m.name, m.account || '', ...(r.domains || []), ...(r.keywords || [])].join(' ').toLowerCase();
      return hay.includes(q);
    }) : byAcct;

    if (!S.db.maps.length) {
      listEl.innerHTML = '<div class="small muted" style="padding:10px 8px">' + te('No maps yet.') + '</div>';
    } else if (!filtered.length) {
      listEl.innerHTML = `<div class="small muted" style="padding:10px 8px">${te('No maps match “{q}”.', { q: S.mapQuery.trim() })}</div>`;
    } else {
      const multi = new Set(S.db.maps.map((m) => m.account || '')).size > 1;
      if (multi) {
        const groups = new Map();
        for (const m of filtered) {
          const key = m.account || '';
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(m);
        }
        listEl.innerHTML = [...groups.entries()].map(([acct, list]) =>
          `<div class="map-group-head" title="${esc(acct || tr('Local / shared'))}">${esc(acct || tr('Local / shared'))}</div>${list.map((m) => mapButtonHtml(S, deps, m)).join('')}`
        ).join('');
      } else {
        listEl.innerHTML = filtered.map((m) => mapButtonHtml(S, deps, m)).join('');
      }
    }
    syncDrawerMode(S);
  }

  function renderHeader(S, deps) {
    const m = deps.map();
    const multi = new Set(S.db.maps.map((x) => x.account || '')).size > 1;
    const headEl = $('#activeMapHead');
    if (headEl) {
      headEl.innerHTML = m
        ? `<span class="map-dot" style="background:${MM.safeColor(m.color)}" aria-hidden="true"></span><span class="active-map-name" title="${esc(m.name)}">${esc(m.name)}</span>${multi && m.account ? `<span class="pill active-map-acct">${esc(m.account)}</span>` : ''}`
        : '<span class="active-map-name muted">' + te('No map selected') + '</span>';
    }
    const watch = $('#watchMap');
    $('#watchMapLabel').hidden = !deps.inExt || !m;
    const qlb = $('#quickLogBtn'); if (qlb) qlb.hidden = !m;
    watch.checked = !!m?.watchRows;
    watch.disabled = !m?.account || !!m.archived;
    $('#watchMapLabel').title = !m?.account ? tr('Watching requires a map linked to a Gmail account.')
      : m.archived ? tr('Archived maps cannot be watched.') : tr('Flag activity on mapped threads visible in Gmail lists.');
    $('#exportBtn').textContent = deps.inExt ? tr('Export') : tr('Copy export');
    const b = $('#banner');
    if (S.db.settings.sample) {
      b.hidden = false;
      b.innerHTML = `<span class="grow"><b>${te('This is a sample map.')}</b> ${te('Import your Gmail as an mbox file (Google Takeout), or a JSON export from the MailMap extension, to map your real email.')}</span><button class="primary" data-act="mbox">${te('Import mbox')}</button><button data-act="clearSample">${te('Remove sample')}</button>`;
    } else if (!S.db.maps.length) {
      b.hidden = false;
      b.innerHTML = deps.inExt ? `<span class="grow"><b>${te('No maps yet.')}</b> ${te('Open a thread in Gmail, click the MailMap icon, and add it to a new map. Or import an mbox file here.')}</span><button data-act="mbox">${te('Import mbox')}</button>`
        : `<span class="grow"><b>${te('No maps yet.')}</b> ${te('Import an mbox file, or create a map and add threads from an import.')}</span><button class="primary" data-act="mbox">${te('Import mbox')}</button>`;
    } else b.hidden = true;
  }

  const SUMMARY_TABS = ['threads', 'people', 'decisions', 'open'];
  const AV_COLORS = ['#2563eb', '#7c3aed', '#0891b2', '#15803d', '#d97706', '#dc2626', '#4f46e5', '#64748b'];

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

  function ownerMatchesPerson(owner, name, email) {
    const o = String(owner || '').trim().toLowerCase();
    if (!o) return false;
    const em = String(email || '').toLowerCase();
    if (em && (o === em || o === em.split('@')[0])) return true;
    const nm = String(name || '').trim().toLowerCase();
    if (!nm || nm === em) return false;
    if (o === nm) return true;
    const first = nm.split(/\s+/)[0];
    return !!first && first.length >= 2 && o === first;
  }

  function collectPeople(db, threads, items) {
    const byEmail = new Map();
    const selfSet = new Set(((db.settings && db.settings.selfEmails) || []).map((e) => e.toLowerCase()));
    const open = items.filter((i) => (i.type === 'commitment' || i.type === 'question') && i.status !== 'done');
    for (const t of threads) {
      for (const p of MM.participantsOf(t, db.settings.selfEmails)) {
        const email = String(p.email || '').trim();
        const key = email.toLowerCase();
        if (!key) continue;
        let rec = byEmail.get(key);
        if (!rec) {
          rec = { key, email, name: '', domain: MM.domainOf(email), threads: [], threadKeys: new Set(), sentCount: 0, lastDate: '', openItems: [] };
          byEmail.set(key, rec);
        }
        const candName = String(p.name || '').trim();
        if (candName && candName.toLowerCase() !== key && (!rec.name || candName.length > rec.name.length)) rec.name = candName;
        if (!rec.threadKeys.has(t.key)) {
          rec.threadKeys.add(t.key);
          rec.threads.push(t);
          const td = t.lastDate || t.firstDate || '';
          if (td && td > rec.lastDate) rec.lastDate = td;
        }
        for (const msg of t.messages || []) {
          if (String(msg.from || '').toLowerCase() === key) {
            rec.sentCount++;
            if (msg.date && msg.date > rec.lastDate) rec.lastDate = msg.date;
          }
        }
      }
    }
    const list = [...byEmail.values()];
    for (const rec of list) {
      if (!rec.name) rec.name = rec.email;
      rec.threads.sort((a, b) => (b.lastDate || b.firstDate || '').localeCompare(a.lastDate || a.firstDate || ''));
      const seenOpen = new Set();
      for (const i of open) {
        const evFrom = i.evidence && i.evidence.from ? String(i.evidence.from).toLowerCase() : '';
        const matchOwner = ownerMatchesPerson(i.owner, rec.name, rec.email);
        const matchEv = !i.owner && evFrom === rec.key && !selfSet.has(evFrom);
        if ((matchOwner || matchEv) && !seenOpen.has(i.id)) {
          seenOpen.add(i.id);
          rec.openItems.push(i);
        }
      }
    }
    list.sort((a, b) => (b.threads.length - a.threads.length)
      || (b.sentCount - a.sentCount)
      || (b.lastDate || '').localeCompare(a.lastDate || '')
      || a.name.localeCompare(b.name));
    return list;
  }

  function renderSummary(S, deps) {
    const m = deps.map(); const el = $('#summary');
    if (!m) { el.innerHTML = ''; return; }
    const threads = MM.mapThreads(S.db, m.id); const items = MM.mapItems(S.db, m.id);
    const open = items.filter((i) => (i.type === 'commitment' || i.type === 'question') && i.status !== 'done');
    const overdue = open.filter((i) => deps.dueState(i) === 'overdue');
    const people = collectPeople(S.db, threads, items);
    const decisions = items.filter((i) => i.type === 'decision').sort((a, b) => deps.itemDate(b).localeCompare(deps.itemDate(a)));
    const lastDec = decisions[0];
    const dlg = $('#summaryDlg');
    const dlgOpen = !!(dlg && dlg.open);
    const exp = (tab) => String(dlgOpen && S.summaryTab === tab);
    el.innerHTML = `
      <button type="button" class="tile" data-act="openSummary" data-tab="threads" aria-expanded="${exp('threads')}" title="${threads.length === 1 ? te('Show all {n} thread', { n: 1 }) : te('Show all {n} threads', { n: threads.length })}"><b>${threads.length}</b><span>${threads.length === 1 ? te('thread') : te('threads')}</span></button>
      <button type="button" class="tile" data-act="openSummary" data-tab="people" aria-expanded="${exp('people')}" title="${people.length === 1 ? te('Show all {n} person', { n: 1 }) : te('Show all {n} people', { n: people.length })}"><b>${people.length}</b><span>${people.length === 1 ? te('person') : te('people')}</span></button>
      <button type="button" class="tile" data-act="openSummary" data-tab="decisions" aria-expanded="${exp('decisions')}" title="${decisions.length === 1 ? te('Show {n} logged decision', { n: 1 }) : te('Show {n} logged decisions', { n: decisions.length })}"><b>${decisions.length}</b><span>${decisions.length === 1 ? te('decision') : te('decisions')}${lastDec ? ' · ' + te('last {date}', { date: MM.fmtDate(deps.itemDate(lastDec)) }) : ''}</span></button>
      <button type="button" class="tile ${overdue.length ? 'alert' : ''}" data-act="openSummary" data-tab="open" aria-expanded="${exp('open')}" title="${(open.length === 1 ? te('Show {n} open item', { n: 1 }) : te('Show {n} open items', { n: open.length })) + (overdue.length ? ' (' + te('{n} overdue', { n: overdue.length }) + ')' : '')}"><b>${open.length}</b><span>${te('open')}${overdue.length ? ' · ' + te('{n} overdue', { n: overdue.length }) : ''}</span></button>`;
  }

  function renderSummaryModal(S, deps) {
    const body = $('#summaryDlgBody');
    const titleEl = $('#summaryDlgTitle');
    if (!body) return;
    const m = deps.map();
    if (!m) {
      if (titleEl) titleEl.textContent = tr('Map details');
      body.innerHTML = '<div class="empty small">' + te('Select a map to view threads, people, decisions, and open items.') + '</div>';
      return;
    }
    const tab = SUMMARY_TABS.includes(S.summaryTab) ? S.summaryTab : 'threads';
    S.summaryTab = tab;
    const tabLabels = { threads: tr('Threads'), people: tr('People'), decisions: tr('Decisions'), open: tr('Open items') };
    if (titleEl) titleEl.textContent = `${m.name} · ${tabLabels[tab]}`;

    const threads = MM.mapThreads(S.db, m.id)
      .slice()
      .sort((a, b) => (b.lastDate || b.firstDate || '').localeCompare(a.lastDate || a.firstDate || ''));
    const items = MM.mapItems(S.db, m.id);
    const people = collectPeople(S.db, threads, items);
    const decisions = items.filter((i) => i.type === 'decision')
      .sort((a, b) => deps.itemDate(b).localeCompare(deps.itemDate(a)));
    const open = items.filter((i) => (i.type === 'commitment' || i.type === 'question') && i.status !== 'done')
      .sort((a, b) => {
        const ao = deps.dueState(a) === 'overdue' ? 0 : 1;
        const bo = deps.dueState(b) === 'overdue' ? 0 : 1;
        if (ao !== bo) return ao - bo;
        const dc = (a.due || '9999').localeCompare(b.due || '9999');
        return dc || deps.itemDate(b).localeCompare(deps.itemDate(a));
      });

    const tabsHtml = `<div class="seg summary-tabs" role="tablist" aria-label="${te('Map summary sections')}">
      <button type="button" role="tab" data-act="summaryTab" data-tab="threads" aria-selected="${tab === 'threads'}">${te('Threads')} <span class="sum-tab-count">${threads.length}</span></button>
      <button type="button" role="tab" data-act="summaryTab" data-tab="people" aria-selected="${tab === 'people'}">${te('People')} <span class="sum-tab-count">${people.length}</span></button>
      <button type="button" role="tab" data-act="summaryTab" data-tab="decisions" aria-selected="${tab === 'decisions'}">${te('Decisions')} <span class="sum-tab-count">${decisions.length}</span></button>
      <button type="button" role="tab" data-act="summaryTab" data-tab="open" aria-selected="${tab === 'open'}">${te('Open')} <span class="sum-tab-count">${open.length}</span></button>
    </div>`;

    const q = (S.summaryQuery || '').trim().toLowerCase();
    const rawCount = tab === 'threads' ? threads.length : tab === 'people' ? people.length : tab === 'decisions' ? decisions.length : open.length;
    const overdueCount = open.filter((i) => deps.dueState(i) === 'overdue').length;
    const commitCount = open.filter((i) => i.type === 'commitment').length;
    const questCount = open.filter((i) => i.type === 'question').length;
    const openF = ['all', 'overdue', 'commitment', 'question'].includes(S.summaryOpenFilter) ? S.summaryOpenFilter : 'all';
    const subfiltersHtml = tab === 'open' && open.length ? `<div class="sum-subfilters" role="group" aria-label="${te('Filter open items')}">
      <button type="button" class="chip-pick" data-act="summaryOpenFilter" data-f="all" aria-pressed="${openF === 'all'}">${te('All ({n})', { n: open.length })}</button>
      ${overdueCount ? `<button type="button" class="chip-pick" data-act="summaryOpenFilter" data-f="overdue" aria-pressed="${openF === 'overdue'}">${te('Overdue ({n})', { n: overdueCount })}</button>` : ''}
      <button type="button" class="chip-pick" data-act="summaryOpenFilter" data-f="commitment" aria-pressed="${openF === 'commitment'}">${te('Commitments ({n})', { n: commitCount })}</button>
      <button type="button" class="chip-pick" data-act="summaryOpenFilter" data-f="question" aria-pressed="${openF === 'question'}">${te('Questions ({n})', { n: questCount })}</button>
    </div>` : '';
    const showSearch = rawCount >= 4 || !!q;
    const placeholders = { threads: tr('Filter threads by subject, role, or person…'), people: tr('Filter people by name, email, or thread…'), decisions: tr('Filter decisions…'), open: tr('Filter open items by text or owner…') };
    const toolsHtml = (showSearch || subfiltersHtml) ? `<div class="sum-tools">
      ${showSearch ? `<input type="search" id="summarySearch" value="${esc(S.summaryQuery || '')}" placeholder="${esc(placeholders[tab])}" aria-label="${esc(placeholders[tab])}">` : ''}
      ${subfiltersHtml}
    </div>` : '';

    let listHtml = '';
    let footHtml = '';

    if (tab === 'threads') {
      const itemsByThread = new Map();
      for (const i of items) {
        const tk = i.evidence && i.evidence.threadKey;
        if (!tk) continue;
        itemsByThread.set(tk, (itemsByThread.get(tk) || 0) + 1);
      }
      const rows = threads.filter((t) => {
        if (!q) return true;
        const role = MM.roleLabel(MM.roleOf(t, m.id, S.db), S.db);
        const ppl = MM.participantsOf(t, S.db.settings.selfEmails).map((p) => (p.name || '') + ' ' + (p.email || '')).join(' ');
        const msgs = (t.messages || []).slice(-1)[0];
        const snip = !S.strict && msgs && msgs.snippet ? msgs.snippet : '';
        return `${t.subject || ''} ${role} ${ppl} ${snip}`.toLowerCase().includes(q);
      });
      listHtml = rows.length ? `<div class="sum-list">${rows.map((t) => {
        const roleKey = MM.roleOf(t, m.id, S.db);
        const roleObj = MM.roleObj(roleKey, S.db);
        const rCol = MM.safeColor(roleObj.color || m.color);
        const msgs = (t.messages || []).slice().sort((a, b) => (a.date || '').localeCompare(b.date || ''));
        const latest = msgs[msgs.length - 1];
        const ppl = MM.participantsOf(t, S.db.settings.selfEmails);
        const pplTxt = ppl.length ? ppl.slice(0, 3).map((p) => p.name || p.email).join(', ') + (ppl.length > 3 ? ` +${ppl.length - 3}` : '') : '';
        const loggedN = itemsByThread.get(t.key) || 0;
        const pending = !m.archived && m.watchRows && m.watchRows[t.key] && m.watchRows[t.key].pending;
        const safeUrl = MM.mailboxUrl(t.url, t.account);
        const dateSpan = t.firstDate ? MM.fmtDate(t.firstDate) + (t.lastDate && MM.fmtDate(t.lastDate) !== MM.fmtDate(t.firstDate) ? ' – ' + MM.fmtDate(t.lastDate) : '') : '';
        return `<div class="sum-row" data-key="${esc(t.key)}">
          <span class="map-dot" style="background:${rCol};margin-top:6px" aria-hidden="true"></span>
          <div class="sum-row-main">
            <div class="sum-row-head">
              <button type="button" class="sum-title" data-act="summaryOpenThread" data-key="${esc(t.key)}">${esc(MM.normSubject(t.subject) || tr('(no subject)'))}</button>
              <span class="pill">${esc(roleObj.label)}</span>
              ${pending ? '<span class="pill soon">' + te('New activity') + '</span>' : ''}
            </div>
            <div class="sum-meta">
              <span class="num">${msgs.length === 1 ? te('{n} msg', { n: 1 }) : te('{n} msgs', { n: msgs.length })}</span>
              ${dateSpan ? `<span class="num">${esc(dateSpan)}</span>` : ''}
              ${pplTxt ? `<span>${esc(pplTxt)}</span>` : ''}
              ${loggedN ? `<span class="pill">${te('{n} logged', { n: loggedN })}</span>` : ''}
            </div>
            ${!S.strict && latest && latest.snippet ? `<div class="sum-snip">${esc(latest.snippet.slice(0, 180))}</div>` : ''}
          </div>
          <div class="sum-actions">
            <button type="button" class="small" data-act="summaryOpenThread" data-key="${esc(t.key)}">${te('Inspect')}</button>
            ${safeUrl ? `<a class="btn-link small" href="${esc(safeUrl)}" target="_blank" rel="noopener">${te('Gmail ↗')}</a>` : ''}
          </div>
        </div>`;
      }).join('')}</div>`
        : `<div class="empty small">${threads.length ? te('No threads match “{q}”.', { q: S.summaryQuery.trim() }) : te('No threads in this map yet.')}</div>`;
    } else if (tab === 'people') {
      const rows = people.filter((p) => {
        if (!q) return true;
        const thText = p.threads.map((t) => t.subject || '').join(' ');
        return `${p.name} ${p.email} ${p.domain} ${thText}`.toLowerCase().includes(q);
      });
      const chip = (t) => {
        const rCol = MM.safeColor(MM.roleObj(MM.roleOf(t, m.id, S.db), S.db).color || m.color);
        return `<button type="button" class="small chipbtn sum-thread-chip" data-act="summaryOpenThread" data-key="${esc(t.key)}" title="${esc(t.subject)}"><span class="dot" style="background:${rCol}" aria-hidden="true"></span><span class="sum-thread-chip-subj">${esc(MM.normSubject(t.subject) || tr('(no subject)'))}</span><span class="faint num">${MM.fmtDate(t.lastDate || t.firstDate)}</span></button>`;
      };
      listHtml = rows.length ? `<div class="sum-list">${rows.map((p) => {
        const avCol = avatarColor(p.email || p.name);
        const initials = avatarInitials(p.name, p.email);
        const hasOver = p.openItems.some((i) => deps.dueState(i) === 'overdue');
        return `<div class="sum-person" data-email="${esc(p.key)}">
          <span class="msg-av" aria-hidden="true" style="background:color-mix(in srgb, ${avCol} 15%, var(--surface));color:${avCol};border:1px solid color-mix(in srgb, ${avCol} 32%, transparent)">${esc(initials)}</span>
          <div class="sum-row-main">
            <div class="sum-row-head">
              <b>${esc(p.name)}</b>
              ${p.name.toLowerCase() !== p.email.toLowerCase() ? `<span class="small muted">${esc(p.email)}</span>` : ''}
              ${p.openItems.length ? `<span class="pill ${hasOver ? 'overdue' : 'soon'}">${te('{n} open', { n: p.openItems.length })}</span>` : ''}
            </div>
            <div class="sum-meta">
              <span class="num">${p.threads.length === 1 ? te('{n} thread', { n: 1 }) : te('{n} threads', { n: p.threads.length })}</span>
              <span class="num">${p.sentCount === 1 ? te('{n} message', { n: 1 }) : te('{n} messages', { n: p.sentCount })}</span>
              ${p.lastDate ? `<span class="num">${te('Last {date}', { date: MM.fmtDate(p.lastDate) })}</span>` : ''}
            </div>
            <div class="sum-person-threads">${p.threads.slice(0, 3).map(chip).join('')}</div>
            ${p.threads.length > 3 ? `<details class="mm-details" style="margin-top:4px"><summary>${te('Show all {n} threads', { n: p.threads.length })}</summary><div class="sum-person-threads">${p.threads.slice(3).map(chip).join('')}</div></details>` : ''}
          </div>
        </div>`;
      }).join('')}</div>`
        : `<div class="empty small">${people.length ? te('No people match “{q}”.', { q: S.summaryQuery.trim() }) : te('No external participants recorded in this map yet.')}</div>`;
    } else if (tab === 'decisions') {
      const rows = decisions.filter((i) => {
        if (!q) return true;
        const t = i.evidence && S.db.threads[i.evidence.threadKey];
        const quote = !S.strict && i.evidence && i.evidence.quote ? i.evidence.quote : '';
        return `${i.text || ''} ${i.evidence?.from || ''} ${t ? t.subject : ''} ${quote}`.toLowerCase().includes(q);
      });
      const sg = typeof deps.suggestions === 'function' ? deps.suggestions() : { items: [] };
      const suggDec = (sg.items || []).filter((c) => c.type === 'decision').length;
      listHtml = rows.length ? `<div class="sum-list">${rows.map((i) => {
        const t = i.evidence && S.db.threads[i.evidence.threadKey];
        const safeUrl = i.evidence && MM.mailboxUrl(i.evidence.url, (t && t.account) || undefined);
        const quote = !S.strict && i.evidence && i.evidence.quote && i.evidence.quote !== i.text ? `<div class="quote">“${esc(i.evidence.quote.slice(0, 200))}”</div>` : '';
        return `<div class="sum-row" data-id="${esc(i.id)}">
          <span class="glyph g-decision" style="margin-top:1px" aria-hidden="true">◆</span>
          <div class="sum-row-main">
            <button type="button" class="sum-title" data-act="summaryOpenItem" data-id="${esc(i.id)}">${esc(i.text)}</button>
            ${quote}
            <div class="sum-meta">
              ${i.evidence && i.evidence.from ? `<span>${esc(i.evidence.from)}</span>` : ''}
              <span class="num">${MM.fmtDate(deps.itemDate(i))}</span>
              ${t ? `<button type="button" class="ghost small" style="padding:1px 6px" data-act="summaryOpenThread" data-key="${esc(t.key)}">${esc(MM.normSubject(t.subject).slice(0, 44))}</button>` : '<span class="pill">' + te('Map') + '</span>'}
              ${safeUrl ? `<a href="${esc(safeUrl)}" target="_blank" rel="noopener">${te('Open in Gmail ↗')}</a>` : ''}
            </div>
          </div>
        </div>`;
      }).join('')}</div>`
        : `<div class="empty small">${decisions.length ? te('No decisions match “{q}”.', { q: S.summaryQuery.trim() }) : te('No decisions logged yet.') + (suggDec ? ' ' + (suggDec === 1 ? te('{n} possible decision was found in email.', { n: 1 }) : te('{n} possible decisions were found in email.', { n: suggDec })) : '')}${!decisions.length && suggDec ? `<div style="margin-top:8px"><button type="button" class="small primary" data-act="summaryToSugg">${te('Review suggestions →')}</button></div>` : ''}</div>`;
      footHtml = `<div class="sum-foot"><span class="small muted">${decisions.length === 1 ? te('{n} logged decision', { n: 1 }) : te('{n} logged decisions', { n: decisions.length })}</span><button type="button" class="small" data-act="summaryToLedger" data-f="decision">${te('Open in Ledger →')}</button></div>`;
    } else {
      const rows = open.filter((i) => {
        if (openF === 'overdue' && deps.dueState(i) !== 'overdue') return false;
        if (openF === 'commitment' && i.type !== 'commitment') return false;
        if (openF === 'question' && i.type !== 'question') return false;
        if (!q) return true;
        const t = i.evidence && S.db.threads[i.evidence.threadKey];
        const quote = !S.strict && i.evidence && i.evidence.quote ? i.evidence.quote : '';
        return `${i.text || ''} ${i.owner || ''} ${i.evidence?.from || ''} ${t ? t.subject : ''} ${quote}`.toLowerCase().includes(q);
      });
      listHtml = rows.length ? `<div class="sum-list">${rows.map((i) => {
        const type = MM.safeType(i.type);
        const ty = MM.TYPES[type] || MM.TYPES.note;
        const ds = deps.dueState(i);
        const t = i.evidence && S.db.threads[i.evidence.threadKey];
        const safeUrl = i.evidence && MM.mailboxUrl(i.evidence.url, (t && t.account) || undefined);
        const st = MM.itemState(S.db, i);
        const stPill = st.state === 'waiting' ? '<span class="pill">' + te('Waiting') + '</span>' : st.state === 'review' ? '<span class="pill soon">' + te('Needs review') + '</span>' : '';
        const fu = i.followUp ? `<span class="pill ${new Date(i.followUp) <= new Date() ? 'overdue' : ''}">⏰ ${MM.fmtDate(i.followUp, true)}</span>` : '';
        const quote = !S.strict && i.evidence && i.evidence.quote && i.evidence.quote !== i.text ? `<div class="quote">“${esc(i.evidence.quote.slice(0, 200))}”</div>` : '';
        return `<div class="sum-row" data-id="${esc(i.id)}">
          <input type="checkbox" class="sum-check" data-act="summaryToggleDone" data-id="${esc(i.id)}" aria-label="${te('Mark done: {text}', { text: i.text })}">
          <span class="glyph g-${type}" style="margin-top:1px" title="${te(ty.label)}" aria-hidden="true">${ty.glyph}</span>
          <div class="sum-row-main">
            <button type="button" class="sum-title" data-act="summaryOpenItem" data-id="${esc(i.id)}">${esc(i.text)}</button>
            ${quote}
            <div class="sum-meta">
              ${i.owner ? `<span>${esc(i.owner)}</span>` : ''}
              ${i.due ? `<span class="pill ${ds}">${ds === 'overdue' ? te('Overdue') + ' · ' : te('Due') + ' '}${MM.fmtDate(i.due + 'T12:00:00')}</span>` : ''}
              ${stPill}${fu}
              <span class="num">${MM.fmtDate(deps.itemDate(i))}</span>
              ${t ? `<button type="button" class="ghost small" style="padding:1px 6px" data-act="summaryOpenThread" data-key="${esc(t.key)}">${esc(MM.normSubject(t.subject).slice(0, 40))}</button>` : '<span class="pill">' + te('Map') + '</span>'}
              ${safeUrl ? `<a href="${esc(safeUrl)}" target="_blank" rel="noopener">${te('Open in Gmail ↗')}</a>` : ''}
            </div>
          </div>
        </div>`;
      }).join('')}</div>`
        : `<div class="empty small">${open.length ? te('No open items match this filter.') : te('No open commitments or questions right now.')}</div>`;
      footHtml = `<div class="sum-foot"><button type="button" class="small" data-act="summaryQuickLog">${te('+ Quick log')}</button><button type="button" class="small" data-act="summaryToLedger" data-f="open">${te('Open in Ledger →')}</button></div>`;
    }

    body.innerHTML = `${tabsHtml}${toolsHtml}${listHtml}${footHtml}`;
  }

  function openSummaryModal(S, deps, tab) {
    if (!deps.map()) return;
    S.summaryTab = SUMMARY_TABS.includes(tab) ? tab : 'threads';
    S.summaryQuery = '';
    S.summaryOpenFilter = 'all';
    renderSummaryModal(S, deps);
    const dlg = $('#summaryDlg');
    if (dlg) {
      if (typeof dlg.showModal === 'function') { if (!dlg.open) dlg.showModal(); }
      else dlg.setAttribute('open', '');
    }
    renderSummary(S, deps);
  }

  function closeSummaryModal() {
    const dlg = $('#summaryDlg');
    if (!dlg) return;
    if (typeof dlg.close === 'function') { if (dlg.open) dlg.close(); }
    else dlg.removeAttribute('open');
  }

  root.MMViewerNav = {
    isDrawerMode,
    syncDrawerMode,
    openDrawer,
    closeDrawer,
    initDrawer,
    renderSidebar,
    renderHeader,
    renderSummary,
    renderSummaryModal,
    openSummaryModal,
    closeSummaryModal,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);

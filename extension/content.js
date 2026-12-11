/* MailMap content script for Gmail. Reads only the thread you have open
   (subject, ids, senders, dates, a short snippet) from the page. Nothing
   leaves your browser: data goes to the extension's local storage. */
(function () {
  'use strict';
  if (window.__mailmapLoaded) return; window.__mailmapLoaded = true;

  const MSG_SEL = 'div[data-legacy-message-id], div[data-message-id]';

  // Gmail's dates follow its display language; MMDates (dates.js) reads English, Vietnamese and other formats
  function parseDate(s) {
    if (!s) return null;
    if (self.MMDates) return self.MMDates.parse(s, document.documentElement.lang || navigator.language || 'en');
    const d = new Date(String(s).replace(/[\u00a0\u202f]/g, ' ').replace(/\(.*?\)/g, '').replace(/\s+at\s+/i, ' ').trim());
    return isNaN(d) ? null : d.toISOString();
  }

  function accountEmail() {
    const mailbox = document.title.split(' - ').at(-2) || '';
    const m = mailbox.trim().match(/^[\w.+-]+@[\w-]+(\.[\w-]+)+$/);
    return m ? m[0].toLowerCase() : null;
  }
  function accountIndex() {
    const m = location.pathname.match(/\/mail\/u\/(\d+)/); return m ? m[1] : '0';
  }
  // Link by mailbox address via ?authuser=<email>, not /u/<email>/ (which 404s on Workspace accounts) or /u/<idx>/.
  function threadUrl(legacy) {
    const a = accountEmail();
    if (a) return `https://mail.google.com/mail/?authuser=${encodeURIComponent(a).replace(/%40/g, '@')}#all/${legacy}`;
    return `https://mail.google.com/mail/u/${accountIndex()}/#all/${legacy}`;
  }

  function subjectEl() {
    // the visible thread subject (Gmail keeps hidden copies in some views)
    const all = [...document.querySelectorAll('h2.hP, h2[data-thread-perm-id], h2[data-legacy-thread-id]')];
    return all.find((h) => h.offsetParent !== null) || null;
  }
  // Gmail thread URLs end in a long id: #inbox/FMfcgz..., #label/x/18c2..., #search/q/FMfc...
  function hashThreadId() {
    const last = (location.hash.split('/').pop() || '').split('?')[0];
    return /^[A-Za-z0-9_-]{16,}$/.test(last) && location.hash.split('/').length >= 2 ? last : null;
  }
  function titleSubject() {
    // thread tab title: "Subject - you@x.com - Gmail"
    const parts = document.title.split(' - ');
    return parts.length >= 3 ? parts.slice(0, -2).join(' - ').trim() : '';
  }
  function toHex(dec) { try { return dec && /^\d+$/.test(dec) ? BigInt(dec).toString(16) : null; } catch (e) { return null; } }

  /* Gmail list view (inbox, label, search results): one row per thread. */
  function visibleRows() {
    return [...document.querySelectorAll('tr.zA')].filter((r) => r.offsetParent !== null);
  }
  function rowKey(r) {
    const lg = r.querySelector('[data-legacy-thread-id]');
    const pm = r.querySelector('[data-thread-id]');
    return (lg && lg.getAttribute('data-legacy-thread-id')) || toHex(((pm && pm.getAttribute('data-thread-id')) || '').replace(/^#?thread-[af]:/, ''));
  }
  function rowActivity(r, key) {
    const d = r.querySelector('td.xW span[title], span.xW span[title], td.xW span');
    const n = r.querySelector('span.bx0');
    return { key, count: n ? Number((n.textContent.match(/\d+/) || [1])[0]) : 1,
      date: parseDate(d && (d.getAttribute('title') || d.textContent)) };
  }
  function readList() {
    const out = [];
    for (const r of visibleRows()) {
      const legacy = rowKey(r);
      if (!legacy) continue;
      const subjEl = r.querySelector('span.bog') || r.querySelector('.y6 span');
      const people = [...r.querySelectorAll('span[email]')].map((e) => ({ email: (e.getAttribute('email') || '').toLowerCase(), name: (e.getAttribute('name') || e.textContent || '').trim() })).filter((p) => p.email);
      out.push({
        ...rowActivity(r, legacy), subject: subjEl ? subjEl.innerText.trim() : '(no subject)',
        url: threadUrl(legacy),
        participants: people,
        snippet: strictMode ? '' : ((r.querySelector('span.y2') || {}).innerText || '').replace(/^\s*[-–]\s*/, '').trim().slice(0, 200),
      });
    }
    return out;
  }
  function listQuery() { const m = location.hash.match(/^#search\/([^/]+)/); try { return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : null; } catch (e) { return m && m[1]; } }

  function diag() {
    return { hash: location.hash.replace(/[A-Za-z0-9_-]{16,}/g, '<id>').slice(0, 60), h2: document.querySelectorAll('h2.hP').length,
      msgs: document.querySelectorAll(MSG_SEL).length, a3s: document.querySelectorAll('div.a3s').length,
      looksLikeThread: !!hashThreadId(), titleOk: !!titleSubject(), main: !!document.querySelector('[role="main"]') };
  }

  // PRD-strict privacy mode: read metadata only, never sentences or reference numbers from the body (fail-closed until prefs load)
  let strictMode = true;
  const prefsReady = new Promise((resolve) => {
    try {
      chrome.storage.local.get('mailmap_prefs_v1', (r) => {
        strictMode = !!(r && r.mailmap_prefs_v1 && r.mailmap_prefs_v1.strict);
        if (self.MMi18n) self.MMi18n.setLang(r && r.mailmap_prefs_v1 && r.mailmap_prefs_v1.lang);
        resolve();
      });
      chrome.storage.onChanged.addListener((c, area) => {
        if ((!area || area === 'local') && c.mailmap_prefs_v1) {
          strictMode = !!(c.mailmap_prefs_v1.newValue || {}).strict;
          if (self.MMi18n) self.MMi18n.setLang((c.mailmap_prefs_v1.newValue || {}).lang);
          if (typeof labelPill === 'function') labelPill();
          lastSig = '';
          schedule();
        }
      });
    } catch (e) { strictMode = true; resolve(); } // fail closed: no email text if the setting can't be read
  });
  function readThread() {
    const h = subjectEl();
    const hashId = hashThreadId();
    // without the subject header, only trust the URL id when message bodies are on the page
    if (!h && !(hashId && document.querySelector(MSG_SEL + ', div.a3s'))) return null;
    const perm = h ? (h.getAttribute('data-thread-perm-id') || '').replace(/^#?thread-[af]:/, '') : null;
    const legacy = (h && h.getAttribute('data-legacy-thread-id')) || toHex(perm);
    const key = legacy || perm || hashId;
    if (!key) return null;
    const root = (h && h.closest('[role="main"]')) || document.querySelector('[role="main"]') || document;

    const people = new Map();
    const addPerson = (el, role) => {
      const email = (el.getAttribute('email') || '').toLowerCase();
      if (!email) return;
      const name = (el.getAttribute('name') || el.textContent || '').trim();
      const p = people.get(email) || { email, name, roles: [] };
      if (!p.name && name) p.name = name;
      if (!p.roles.includes(role)) p.roles.push(role);
      people.set(email, p);
    };

    // one unit per message: expanded ones carry ids; collapsed rows only show sender, date and a preview
    const units = new Set();
    root.querySelectorAll(MSG_SEL).forEach((el) => units.add(el.closest('[role="listitem"]') || el));
    root.querySelectorAll('[role="listitem"]').forEach((li) => { if (li.querySelector('span[email]') && li.querySelector('span.g3, span[title]')) units.add(li); });
    const list = [...units].filter((u) => ![...units].some((o) => o !== u && o.contains(u)))
      .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    const messages = [];
    const seen = new Set();
    list.forEach((wrap) => {
      const el = wrap.matches(MSG_SEL) ? wrap : wrap.querySelector(MSG_SEL);
      const fromEl = wrap.querySelector('span.gD[email]') || wrap.querySelector('span[email]');
      if (fromEl) addPerson(fromEl, 'from');
      wrap.querySelectorAll('span.g2[email]').forEach((r) => addPerson(r, 'to'));
      const dEl = wrap.querySelector('span.g3[title]') || wrap.querySelector('span.g3');
      const date = parseDate(dEl && (dEl.getAttribute('title') || dEl.textContent));
      const fromEmail = fromEl ? (fromEl.getAttribute('email') || '').toLowerCase() : '';
      const id = el ? (el.getAttribute('data-legacy-message-id') || (el.getAttribute('data-message-id') || '').replace(/^#?msg-[af]:/, '')) : '';
      const mid = id || ('c:' + fromEmail + ':' + (date || messages.length));
      if (seen.has(mid)) return; seen.add(mid);
      const body = wrap.querySelector('div.a3s');
      let snippetSrc = '';
      if (!strictMode) snippetSrc = body ? body.innerText : ((wrap.querySelector('span.y2, .iA, .snippet') || {}).innerText || '');
      if (!strictMode && !snippetSrc) { // collapsed row: its text minus sender and date
        snippetSrc = wrap.innerText || '';
        [fromEl && fromEl.innerText, dEl && dEl.innerText].filter(Boolean).forEach((x) => { snippetSrc = snippetSrc.replace(x, ''); });
      }
      messages.push({
        id: mid, collapsed: !body,
        from: fromEl ? (fromEl.getAttribute('email') || '').toLowerCase() : undefined,
        fromName: fromEl ? (fromEl.getAttribute('name') || fromEl.textContent || '').trim() : undefined,
        date,
        snippet: strictMode ? undefined : String(snippetSrc || '').replace(/\s+/g, ' ').trim().slice(0, 280),
        // reference / part numbers, material grades and quantities from the whole body (not the text itself)
        // decisions / actions / deadlines found in this message's own text (sentences only, quoted history skipped)
        cands: body && self.MMExtract && !strictMode ? (() => { const c = self.MMExtract.extract(body.innerText, date, { fromName: fromEl ? (fromEl.getAttribute('name') || fromEl.textContent || '').trim() : '' }); return c.length ? c : undefined; })() : undefined,
        refs: body && self.MMScan && !strictMode ? (() => { const r = self.MMScan.terms(body.innerText); return r.ids.length || r.grades.length || r.qty.length ? r : undefined; })() : undefined,
      });
    });
    // collapsed rows that carry no message id still expose senders
    root.querySelectorAll('[role="listitem"] span[email]').forEach((el) => addPerson(el, 'from'));

    return {
      key,
      // the URL id the same thread was stored under if its header was not on screen yet
      altKey: hashId && hashId !== key ? hashId : undefined,
      subject: (h && h.innerText.trim()) || titleSubject() || '(no subject)',
      url: legacy ? threadUrl(legacy) : location.href,
      account: accountEmail(),
      source: 'gmail',
      participants: [...people.values()],
      messages,
    };
  }

  function selectionInfo() {
    const sel = window.getSelection();
    const text = sel ? sel.toString().replace(/\s+/g, ' ').trim() : '';
    if (!text) return null;
    let node = sel.anchorNode; if (node && node.nodeType === 3) node = node.parentElement;
    const wrap = node && node.closest ? node.closest('[role="listitem"]') : null;
    const mEl = wrap ? wrap.querySelector(MSG_SEL) : null;
    const messageId = mEl ? (mEl.getAttribute('data-legacy-message-id') || (mEl.getAttribute('data-message-id') || '').replace(/^#?msg-[af]:/, '')) : null;
    const dEl = wrap ? (wrap.querySelector('span.g3[title]') || wrap.querySelector('span.g3')) : null;
    const fromEl = wrap ? (wrap.querySelector('span.gD[email]') || wrap.querySelector('span[email]')) : null;
    return { text: text.slice(0, 1200), messageId, date: parseDate(dEl && (dEl.getAttribute('title') || dEl.textContent)), from: fromEl ? fromEl.getAttribute('email') : null };
  }

  /* ---------- notify extension when the open thread changes ---------- */
  let lastSig = '', lastListSig = '';
  let watchedKeys = new Set();
  let watchAccount, watchRequest = 0;
  function refreshWatch(account) {
    watchAccount = account;
    watchedKeys.clear();
    lastListSig = '';
    const request = ++watchRequest;
    if (!account) return;
    safeSend({ type: 'mm:watchTargets', account }, (keys) => {
      if (!chrome.runtime || !chrome.runtime.id) return;
      const failed = chrome.runtime.lastError || !Array.isArray(keys);
      if (request !== watchRequest) return;
      if (failed) watchAccount = undefined;
      else watchedKeys = new Set(keys);
      schedule();
    });
  }
  function observeList() {
    const account = accountEmail();
    if (account !== watchAccount) refreshWatch(account);
    const rows = [];
    if (account && watchedKeys.size) {
      for (const r of visibleRows()) {
        const key = rowKey(r);
        if (watchedKeys.has(key)) rows.push(rowActivity(r, key));
      }
    }
    const sig = JSON.stringify([account, rows]);
    if (sig === lastListSig) return;
    lastListSig = sig;
    if (rows.length) safeSend({ type: 'mm:listActivity', account, rows }, (reply) => {
      if (!chrome.runtime || !chrome.runtime.id) return;
      if ((chrome.runtime.lastError || !reply || !reply.ok) && lastListSig === sig) {
        lastListSig = '';
        schedule();
      }
    });
  }
  function quickSig() {
    const h = subjectEl();
    const hashId = hashThreadId();
    if (h || (hashId && document.querySelector(MSG_SEL + ', div.a3s'))) {
      const perm = h ? (h.getAttribute('data-thread-perm-id') || '').replace(/^#?thread-[af]:/, '') : null;
      const legacy = (h && h.getAttribute('data-legacy-thread-id')) || toHex(perm);
      const key = legacy || perm || hashId;
      if (key) {
        const root = (h && h.closest('[role="main"]')) || document.querySelector('[role="main"]') || document;
        const msgs = [...root.querySelectorAll(MSG_SEL)].map((el) => el.getAttribute('data-legacy-message-id') || el.getAttribute('data-message-id')).join(',');
        const open = root.querySelectorAll('div.a3s').length;
        const items = root.querySelectorAll('[role="listitem"]').length;
        return 't:' + accountEmail() + ':' + key + ':' + msgs + ':' + open + ':' + items + ':' + (strictMode ? 1 : 0);
      }
    }
    return 'list:' + accountEmail() + ':' + location.hash + ':' + visibleRows().length + ':' + (strictMode ? 1 : 0);
  }
  async function check() {
    await prefsReady;
    const sig = quickSig();
    if (sig.startsWith('list:')) observeList(); else lastListSig = '';
    if (sig === lastSig) return;
    lastSig = sig;
    let t = null;
    try { t = readThread(); } catch (e) { /* Gmail changed markup; stay quiet */ }
    safeSend({ type: 'mm:thread', thread: t });
  }
  function safeSend(msg, cb) {
    if (!chrome.runtime || !chrome.runtime.id) return false;
    try { chrome.runtime.sendMessage(msg, cb || (() => void chrome.runtime.lastError)); return true; }
    catch (e) { return false; }
  }
  let timer = null;
  const schedule = () => {
    if (!chrome.runtime || !chrome.runtime.id) return;
    if (!timer) timer = setTimeout(() => { timer = null; check(); }, 400);
  };
  window.addEventListener('hashchange', schedule);
  // Typing in a reply box changes the page constantly and never changes the thread: ignore those mutations.
  const inEditor = (n) => { const el = n && (n.nodeType === 1 ? n : n.parentElement); return !!(el && el.closest && el.closest('[contenteditable="true"]')); };
  new MutationObserver((list) => { if (list.some((m) => !inEditor(m.target))) schedule(); }).observe(document.documentElement, { childList: true, characterData: true,
    subtree: true, attributes: true, attributeFilter: ['title', 'data-legacy-thread-id', 'data-thread-id', 'data-legacy-message-id', 'data-message-id'] });
  schedule();

  const replyControlSelector = 'button, [role="button"], [role="link"]';
  const editorSelector = '[contenteditable="true"][role="textbox"], .Am[contenteditable="true"]';
  function gmailChrome(el) {
    return el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible' &&
      !el.closest('.a3s, .gmail_quote, [aria-hidden="true"]');
  }
  function one(elements) { return elements.length === 1 ? elements[0] : null; }

  function replyTarget({ account, threadKey, messageId }) {
    if (accountEmail() !== account || (location.hash !== '#all/' + threadKey && hashThreadId() !== threadKey)) return null;
    const h = one([...document.querySelectorAll('h2.hP, h2[data-thread-perm-id], h2[data-legacy-thread-id]')].filter(gmailChrome));
    const main = h?.closest('[role="main"]');
    if (!main) return null;
    const perm = (h.getAttribute('data-thread-perm-id') || '').replace(/^#?thread-[af]:/, '');
    const key = h.getAttribute('data-legacy-thread-id') || toHex(perm) || perm || hashThreadId();
    if (key !== threadKey) return null;
    const matching = [...main.querySelectorAll(MSG_SEL)].filter(el =>
      gmailChrome(el) && (el.getAttribute('data-legacy-message-id') === messageId ||
        (el.getAttribute('data-message-id') || '').replace(/^#?msg-[af]:/, '') === messageId));
    const message = one(matching);
    if (!message) return null;
    // Gmail can put the inline editor beside the message, inside its per-message wrapper.
    const row = message.closest('[role="listitem"], .h7, .G3');
    if (row && [...row.querySelectorAll(MSG_SEL)].filter(gmailChrome).every(el => el === message)) return row;
    return message;
  }

  function namedControls(root, selector, name) {
    return [...root.querySelectorAll(selector)].filter(el => {
      if (!gmailChrome(el) || el.querySelector('.a3s') || el.closest('[contenteditable="true"]') ||
          el.matches(':disabled, [aria-disabled="true"]')) return false;
      const label = el.getAttribute('aria-label') || el.getAttribute('data-tooltip') ||
        el.getAttribute('title') || el.textContent;
      return label.trim() === name;
    });
  }

  function replyMenu(row, button) {
    const menuId = button.getAttribute('aria-controls') || button.getAttribute('aria-owns');
    if (menuId) {
      const menu = document.getElementById(menuId);
      return menu?.matches('[role="menu"]') && gmailChrome(menu) ? menu : null;
    }
    return one([...document.querySelectorAll('[role="menu"]')].filter(el => gmailChrome(el) &&
      (row.contains(el) || (button.id && el.getAttribute('aria-labelledby') === button.id))));
  }

  async function openReply(request) {
    const deadline = Math.min(request.deadline, Date.now() + 10000);
    let expanded = false, more = null, clicked = false, interrupted = false;
    const interrupt = event => { if (event.isTrusted) interrupted = true; };
    document.addEventListener('pointerdown', interrupt, true);
    document.addEventListener('keydown', interrupt, true);
    try {
      while (Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 100));
        if (interrupted || Date.now() >= deadline) break;
        const row = replyTarget(request);
        if (!row) {
          if (clicked || expanded || more || (accountEmail() && accountEmail() !== request.account)) return false;
          continue;
        }
        if (clicked) {
          if (one([...row.querySelectorAll(editorSelector)].filter(gmailChrome))) return true;
          continue;
        }
        if ([...document.querySelectorAll(editorSelector)].some(gmailChrome)) return false;
        if (more && !row.contains(more)) return false;
        const root = more ? replyMenu(row, more) : row;
        if (!root) continue;
        const controls = namedControls(root, more ? '[role="menuitem"]' : replyControlSelector, 'Reply');
        if (controls.length > 1) return false;
        if (controls.length === 1) {
          clicked = true;
          controls[0].click();
        } else if (!more) {
          more = one(namedControls(row, replyControlSelector, 'More'));
          if (more) {
            more.click();
          } else if (!expanded && ![...row.querySelectorAll('.a3s')].some(el => el.getClientRects().length)) {
            const expander = one([...row.querySelectorAll('.kv, [aria-label="Expand message" i][aria-expanded="false"]')].filter(gmailChrome));
            if (expander) {
              expanded = true;
              expander.click();
            }
          }
        }
      }
      return false;
    } finally {
      document.removeEventListener('pointerdown', interrupt, true);
      document.removeEventListener('keydown', interrupt, true);
    }
  }

  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    if (!msg) return;
    if (msg.type === 'mm:replyReady' || msg.type === 'mm:openReply') {
      if (_s.id !== chrome.runtime.id || _s.url?.split(/[?#]/)[0] !== chrome.runtime.getURL('viewer.html')) return;
      if (msg.type === 'mm:replyReady') { reply(true); return; }
      openReply(msg).catch(() => false).then(ok => {
        if (!ok) toast(tr('Check the mailbox and message. If the reply box is closed, select Reply.'));
        reply({ ok });
      });
      return true;
    }
    if (msg.type === 'mm:refreshWatch') {
      watchAccount = undefined;
      schedule();
    }
    if (msg.type === 'mm:get') {
      prefsReady.then(() => {
        let t = null; try { t = readThread(); } catch (e) {}
        let rows = []; if (!t) { try { rows = readList(); } catch (e) {} }
        reply({ account: accountEmail(), thread: t, selection: selectionInfo(), diag: diag(), rows, query: listQuery() });
      });
      return true;
    }
    if (msg.type === 'mm:bodies') { // full text of the open thread, only for "Ask AI to read this thread"
      prefsReady.then(() => {
        if (strictMode) { reply({ messages: [] }); return; }
        // only the thread on screen: Gmail keeps earlier threads hidden in the page
        let t = null; try { t = readThread(); } catch (e) {}
        const h = subjectEl();
        const root = (h && h.closest('[role="main"]')) || null;
        if (!t || !root) { reply({ key: null, messages: [] }); return; }
        const out = [];
        root.querySelectorAll(MSG_SEL).forEach((el) => {
          const b = el.querySelector('div.a3s'); if (!b) return;
          const f = el.querySelector('span.gD[email]'); const d = el.querySelector('span.g3[title]');
          out.push({ id: el.getAttribute('data-legacy-message-id') || (el.getAttribute('data-message-id') || '').replace(/^#?msg-[af]:/, ''), from: f ? f.getAttribute('name') || f.getAttribute('email') : '', date: d ? d.getAttribute('title') : '', text: (self.MMExtract ? self.MMExtract.ownText(b.innerText) : b.innerText).slice(0, 8000) });
        });
        reply({ key: t.key, messages: out });
      });
      return true;
    }
    if (msg.type === 'mm:toast') toast(msg.text);
  });

  /* ---------- floating capture pill on text selection ---------- */
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;z-index:2147483646;top:0;left:0;display:none';
  const shadow = host.attachShadow({ mode: 'closed' });
  shadow.innerHTML = `<style>
    .pill{display:flex;align-items:center;gap:2px;background:#111827;color:#f9fafb;border-radius:10px;padding:4px;box-shadow:0 12px 32px rgba(0,0,0,.32);border:1px solid rgba(255,255,255,.12);font:500 12px/1 -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif}
    button{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:5px;padding:6px 9px;border-radius:7px;white-space:nowrap;transition:background 120ms ease}
    button:hover,button:focus-visible{background:rgba(255,255,255,.14)}
    button:focus-visible{outline:2px solid #60a5fa;outline-offset:1px}
    .g{font-weight:700;font-size:11px}
    .d{color:#a78bfa}.c{color:#60a5fa}.q{color:#fbbf24}
    .t{position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:#111827;color:#f9fafb;padding:10px 14px;border-radius:10px;border:1px solid rgba(255,255,255,.12);font:500 13px -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif;box-shadow:0 12px 32px rgba(0,0,0,.32)}
  </style>
  <div class="pill" part="pill">
    <button data-t="decision"><span class="g d">◆</span><span class="l"></span></button>
    <button data-t="commitment"><span class="g c">●</span><span class="l"></span></button>
    <button data-t="question"><span class="g q">?</span><span class="l"></span></button>
  </div>`;
  const toastEl = document.createElement('div'); toastEl.className = 't'; toastEl.style.display = 'none';
  shadow.appendChild(toastEl);
  document.documentElement.appendChild(host);
  const pill = shadow.querySelector('.pill');
  const tr = (k, p) => (self.MMi18n ? self.MMi18n.t(k, p) : k);
  function labelPill() {
    const set = (t, label, title) => { const b = pill.querySelector('[data-t="' + t + '"]'); b.title = title; b.querySelector('.l').textContent = label; };
    set('decision', tr('Decision'), tr('Log as decision (with this quote as evidence)'));
    set('commitment', tr('Commitment'), tr('Log as commitment'));
    set('question', tr('Question'), tr('Log as open question'));
  }
  labelPill();
  prefsReady.then(labelPill);

  let pending = null;
  document.addEventListener('mouseup', (e) => {
    if (e.composedPath().includes(host)) return;
    setTimeout(() => {
      const s = selectionInfo();
      const inThread = s && subjectEl() && (() => { const n = window.getSelection().anchorNode; const el = n && (n.nodeType === 3 ? n.parentElement : n); return el && el.closest && el.closest('div.a3s'); })();
      // PRD-strict mode keeps no email text, so a selected quote can't be logged either
      if (strictMode || !s || !inThread || s.text.length < 3) { host.style.display = 'none'; pending = null; return; }
      pending = s;
      const r = window.getSelection().getRangeAt(0).getBoundingClientRect();
      host.style.display = 'block'; pill.style.display = 'flex';
      host.style.top = (r.top > 56 ? r.top - 42 : r.bottom + 8) + 'px';
      host.style.left = Math.min(window.innerWidth - 310, Math.max(8, r.left)) + 'px';
    }, 10);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') host.style.display = 'none'; });
  pill.addEventListener('mousedown', (e) => e.preventDefault());
  pill.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b || !pending) return;
    let t = null; try { t = readThread(); } catch (err) {}
    safeSend({ type: 'mm:capture', itemType: b.dataset.t, selection: pending, thread: t });
    pill.style.display = 'none'; pending = null;
  });

  let toastTimer = null;
  function toast(text) {
    host.style.display = 'block'; pill.style.display = 'none';
    toastEl.textContent = text; toastEl.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.style.display = 'none'; if (!pending) host.style.display = 'none'; }, 2600);
  }
})();

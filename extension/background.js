/* MailMap service worker: auto-mapping rules, quick capture, shortcut. */
importScripts('vault.js', 'core.js', 'i18n.js', 'i18n-vi.js');

const isVaultLocked = (e) => !!(e && e.code === 'vault_locked');

chrome.runtime.onInstalled.addListener(async () => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  // Gmail tabs opened before install/update don't have the content script yet: add it now.
  const tabs = await chrome.tabs.query({ url: 'https://mail.google.com/*' }).catch(() => []);
  for (const t of tabs) chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['i18n.js', 'i18n-vi.js', 'dates.js', 'scan.js', 'extract.js', 'content.js'] }).catch(() => {});
  queueSyncAlarms();
});
chrome.runtime.onStartup.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  queueSyncAlarms();
});

const hasOverdue = (db) => {
  const now = Date.now();
  return (db.items || []).some((i) => i.followUp && i.status !== 'done' && +new Date(i.followUp) <= now);
};

function badge(tabId, text, color) {
  chrome.action.setBadgeText({ tabId, text: text || '' }).catch(() => {});
  if (color) chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
}

function setTabBadge(tabId, count, due) {
  if (due) badge(tabId, '!', '#d9480f');
  else badge(tabId, count ? String(count) : '', '#2f6fdf');
}

const tr = (k, p) => MMi18n.t(k, p);
async function loadLang() { try { MMi18n.setLang((await MM.prefs()).lang); } catch (e) { /* keep the current language */ } }

// `makeText` is a thunk so the message is built after the saved language is loaded.
async function notifyTab(tabId, makeText) {
  try {
    await loadLang();
    chrome.tabs.sendMessage(tabId, { type: 'mm:toast', text: makeText() }, () => void chrome.runtime.lastError);
  } catch (e) { /* a toast is best-effort: closed tab or unknown label */ }
}

// Send each Gmail tab only the mapped thread IDs its own mailbox watches.
function watchTargets(db) {
  const targets = Object.create(null);
  const maps = new Map((db?.maps || []).filter((m) => m.account && m.watchRows && !m.archived).map((m) => [m.id, m]));
  if (!maps.size) return targets;
  for (const t of Object.values(db.threads || {})) {
    const owners = (t.mapIds || []).filter((id) => maps.has(id) && maps.get(id).account === t.account);
    if (owners.length) (targets[t.account] ||= []).push([t.key, owners.join('|')]);
  }
  return targets;
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!sender || sender.id !== chrome.runtime.id || !msg) return;
  const tabId = sender.tab && sender.tab.id;
  const fromGmail = tabId != null && /^https:\/\/mail\.google\.com\//.test((sender.tab && sender.tab.url) || '');
  if (msg.type === 'mm:thread' && fromGmail) {
    onThread(tabId, msg.thread).then(() => reply && reply({ ok: true })).catch(() => reply && reply({ ok: false }));
    return true;
  }
  if (msg.type === 'mm:watchTargets' && fromGmail) {
    MM.load().then((db) => reply((watchTargets(db)[msg.account] || []).map(([key]) => key)), () => reply(null));
    return true;
  }
  if (msg.type === 'mm:listActivity' && fromGmail && msg.account && Array.isArray(msg.rows)) {
    MM.update((db) => MM.recordListActivity(db, msg.account, msg.rows))
      .then(() => reply({ ok: true }), () => reply({ ok: false }));
    return true;
  }
  if (msg.type === 'mm:capture' && fromGmail) {
    onCapture(tabId, msg).then((r) => reply && reply(r)).catch(() => reply && reply({ ok: false }));
    return true;
  }
});

async function onThread(tabId, t) {
  chrome.runtime.sendMessage({ type: 'mm:threadChanged', tabId, thread: t }, () => void chrome.runtime.lastError);
  if (!t) {
    try {
      const db = await MM.load();
      setTabBadge(tabId, 0, hasOverdue(db));
    } catch (e) {
      if (isVaultLocked(e)) { setTabBadge(tabId, 0, false); return; }
      throw e;
    }
    return;
  }
  let res = null;
  // what a thread visit can change: the thread itself (minus its timestamp) and the watch flags on it
  const fingerprint = (db) => {
    const th = Object.prototype.hasOwnProperty.call(db.threads, t.key) ? Object.assign({}, db.threads[t.key], { updatedAt: 0 }) : null;
    return JSON.stringify([th, db.maps.map((m) => (m.watchRows && m.watchRows[t.key]) || null)]);
  };
  try {
    await MM.update((db) => {
      let changed = false;
      const before = fingerprint(db);
      if (t.altKey) changed = MM.adoptAltKey(db, t.key, t.altKey) || changed;
      if (t.account && !db.settings.selfEmails.includes(t.account)) { db.settings.selfEmails.push(t.account); changed = true; }
      const known = Object.prototype.hasOwnProperty.call(db.threads, t.key) ? db.threads[t.key] : null;
      if (known && known.account && known.account !== t.account) {
        res = { count: 0, added: [], due: hasOverdue(db) };
        return changed ? res : MM.NO_CHANGE;
      }
      const added = [];
      // Auto-map: a map's rules (domains / keywords) pull matching threads in unless explicitly excluded.
      for (const m of MM.mapsFor(db, t.account)) {
        if (m.archived || (known && known.mapIds.includes(m.id)) || MM.isExcluded(db, m.id, t.key)) continue;
        const why = MM.mapRulesMatch(m, t);
        if (why) { MM.addThreadToMap(db, t, m.id, 'rule: ' + why); added.push(m.name); }
      }
      if (known && !added.length) MM.upsertThread(db, t); // refresh tracked thread (new replies)
      if (known && t.account) MM.clearCapturedActivity(db, db.threads[t.key]);
      res = { count: MM.threadMapIds(db, t.key).length, added, due: hasOverdue(db) };
      // Opening a thread nothing tracks, or one with no news, must not rewrite the whole database.
      return changed || added.length || fingerprint(db) !== before ? res : MM.NO_CHANGE;
    });
  } catch (e) {
    if (isVaultLocked(e)) { setTabBadge(tabId, 0, false); return; }
    throw e;
  }
  setTabBadge(tabId, res.count, res.due);
  if (res.added.length) notifyTab(tabId, () => tr('MailMap: added to {maps}', { maps: res.added.join(', ') }));
}

async function onCapture(tabId, msg) {
  const t = msg && msg.thread;
  const s = msg && msg.selection;
  if (!t || !s || typeof s.text !== 'string' || !Object.prototype.hasOwnProperty.call(MM.TYPES, msg.itemType)) {
    return { ok: false };
  }
  if ((await MM.prefs()).strict) return { ok: false }; // PRD-strict: never store a quote from the email
  let r;
  try {
    r = await MM.update((db) => {
      const acctMaps = MM.mapsFor(db, t.account);
      let mapIds = MM.threadMapIds(db, t.key);
      let mapId = mapIds.includes(db.settings.lastMapId) ? db.settings.lastMapId : mapIds[0];
      if (!mapId) {
        mapId = db.settings.lastMapId && acctMaps.find((m) => m.id === db.settings.lastMapId) ? db.settings.lastMapId : null;
        if (!mapId) {
          mapId = MM.createMapFromThread(db, t, MM.normSubject(t.subject).slice(0, 40)).id;
          db.threads[t.key].addedHow[mapId] = 'capture';
        } else {
          MM.addThreadToMap(db, t, mapId, 'capture');
        }
      } else {
        MM.upsertThread(db, t);
      }
      const item = MM.addItem(db, {
        mapId, type: msg.itemType, text: s.text,
        evidence: { threadKey: t.key, messageId: s.messageId, quote: s.text, from: s.from, date: s.date, url: t.url, capturedAt: MM.now() },
      });
      db.settings.lastMapId = mapId;
      return { map: db.maps.find((m) => m.id === mapId), item, count: MM.threadMapIds(db, t.key).length, due: hasOverdue(db) };
    });
  } catch (e) {
    if (isVaultLocked(e)) { notifyTab(tabId, () => tr('MailMap vault is locked. Unlock it in the side panel or Hub.')); return { ok: false }; }
    throw e;
  }
  setTabBadge(tabId, r.count, r.due);
  notifyTab(tabId, () => tr('{type} logged to “{name}”. Edit it in the side panel.', { type: tr(MM.TYPES[msg.itemType].label), name: r.map.name }));
  return { ok: true };
}

/* Alt+Shift+M: add the open thread to the last-used map. */
chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== 'add-to-last-map') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/^https:\/\/mail\.google\.com\//.test(tab.url || '')) return;
  chrome.tabs.sendMessage(tab.id, { type: 'mm:get' }, async (resp) => {
    if (chrome.runtime.lastError || !resp || !resp.thread) return;
    const t = resp.thread;
    let r;
    try {
      r = await MM.update((db) => {
        const acctMaps = MM.mapsFor(db, t.account);
        let mapId = db.settings.lastMapId && acctMaps.find((m) => m.id === db.settings.lastMapId) ? db.settings.lastMapId : null;
        const already = !!(mapId && MM.threadMapIds(db, t.key).includes(mapId));
        if (!mapId) {
          mapId = MM.createMapFromThread(db, t, MM.normSubject(t.subject).slice(0, 40)).id;
          db.threads[t.key].addedHow[mapId] = 'shortcut';
        } else if (!already) {
          MM.addThreadToMap(db, t, mapId, 'shortcut');
        } else {
          MM.upsertThread(db, t);
        }
        return { map: db.maps.find((m) => m.id === mapId), already, count: MM.threadMapIds(db, t.key).length, due: hasOverdue(db) };
      });
    } catch (e) {
      if (isVaultLocked(e)) { notifyTab(tab.id, () => tr('MailMap vault is locked. Unlock it in the side panel or Hub.')); return; }
      throw e;
    }
    setTabBadge(tab.id, r.count, r.due);
    notifyTab(tab.id, () => r.already ? tr('Already in “{name}”', { name: r.map.name }) : tr('Added to “{name}”', { name: r.map.name }));
  });
});

/* ---------- follow-up reminders (PRD P08): local alarms, generic notification text ---------- */
let alarmChain = Promise.resolve();
function queueSyncAlarms() {
  alarmChain = alarmChain.then(syncAlarms, syncAlarms);
  return alarmChain;
}

async function syncAlarms() {
  let db;
  try { db = await MM.load(); } catch (e) { if (isVaultLocked(e)) return; throw e; }
  const now = Date.now();
  // change only the alarms that differ, instead of clearing and recreating every one
  const want = new Map();
  for (const i of db.items) if (i.followUp && i.status !== 'done') { const t = +new Date(i.followUp); if (t > now) want.set('mm:fu:' + i.id, t); }
  for (const a of await chrome.alarms.getAll()) {
    if (!a.name.startsWith('mm:fu:')) continue;
    if (want.get(a.name) === a.scheduledTime) want.delete(a.name);
    else if (!want.has(a.name)) await chrome.alarms.clear(a.name);
  }
  for (const [name, when] of want) chrome.alarms.create(name, { when });
  const due = db.items.some((i) => i.followUp && i.status !== 'done' && +new Date(i.followUp) <= now);
  chrome.action.setBadgeText({ text: due ? '!' : '' }).catch(() => {});
  if (due) chrome.action.setBadgeBackgroundColor({ color: '#d9480f' }).catch(() => {});
  const tabs = await chrome.tabs.query({ url: 'https://mail.google.com/*' }).catch(() => []);
  for (const t of tabs) {
    if (due) badge(t.id, '!', '#d9480f');
    else {
      const txt = await chrome.action.getBadgeText({ tabId: t.id }).catch(() => '');
      if (txt === '!') badge(t.id, '');
    }
  }
}

// reminders depend only on items' follow-up dates and status
const reminderSig = (db) => JSON.stringify(((db && db.items) || []).filter((i) => i && i.followUp).map((i) => [i.id, i.followUp, i.status]));
const isVaultEnv = (v) => typeof MMVault === 'object' && MMVault && MMVault.isVaultEnvelope(v);
chrome.storage.onChanged.addListener((c, area) => {
  if (area !== 'local' || !c[MM.KEY]) return;
  const { oldValue, newValue } = c[MM.KEY];
  if (isVaultEnv(oldValue) || isVaultEnv(newValue)) { queueSyncAlarms(); return; }
  if (!oldValue || !newValue || reminderSig(oldValue) !== reminderSig(newValue)) queueSyncAlarms();
  if (JSON.stringify(watchTargets(oldValue)) !== JSON.stringify(watchTargets(newValue))) {
    chrome.tabs.query({ url: 'https://mail.google.com/*' }).then((tabs) => {
      for (const t of tabs) chrome.tabs.sendMessage(t.id, { type: 'mm:refreshWatch' }).catch(() => {});
    });
  }
});

chrome.alarms.onAlarm.addListener(async (a) => {
  if (!a.name.startsWith('mm:fu:')) return;
  let db;
  try { db = await MM.load(); } catch (e) { if (isVaultLocked(e)) return; throw e; }
  const i = db.items.find((x) => x.id === a.name.slice(6));
  if (!i || i.status === 'done' || !i.followUp) return; // recheck state just before delivery
  chrome.action.setBadgeText({ text: '!' }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ color: '#d9480f' }).catch(() => {});
  const tabs = await chrome.tabs.query({ url: 'https://mail.google.com/*' }).catch(() => []);
  for (const t of tabs) badge(t.id, '!', '#d9480f');
  if (chrome.notifications && await chrome.permissions.contains({ permissions: ['notifications'] })) {
    await loadLang();
    chrome.notifications.create('mm:fu:' + i.id, { type: 'basic', iconUrl: 'icons/128.png', title: 'MailMap', message: tr('A project follow-up is due.') });
  }
});

function onNotificationClick(id) {
  if (id.startsWith('mm:fu:')) chrome.tabs.create({ url: chrome.runtime.getURL('viewer.html') });
}
function ensureNotificationListener() {
  if (chrome.notifications && !chrome.notifications.onClicked.hasListener(onNotificationClick)) {
    chrome.notifications.onClicked.addListener(onNotificationClick);
  }
}
ensureNotificationListener();
chrome.permissions.onAdded.addListener((p) => {
  if ((p.permissions || []).includes('notifications')) ensureNotificationListener();
});

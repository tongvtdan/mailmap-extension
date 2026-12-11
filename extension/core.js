/* MailMap core: data model + storage. Classic script, shared by
   background (importScripts), side panel, viewer, and the standalone page. */
(function (g) {
  'use strict';

  const VERSION = '0.27.0';
  const KEY = 'mailmap_db_v1';
  const THEME_KEY = 'mailmap_theme_v1';
  const COLORS = ['#2563eb', '#4f46e5', '#15803d', '#9333ea', '#dc2626', '#0891b2', '#d97706', '#64748b'];
  const CUSTOM_ROLE_COLORS = ['#0d9488', '#e11d48', '#db2777', '#65a30d', '#ea580c', '#0284c7', '#7c3aed', '#ca8a04'];
  const TYPES = {
    decision:   { label: 'Decision',   glyph: '◆' },
    commitment: { label: 'Commitment', glyph: '●' },
    question:   { label: 'Question', glyph: '?' },
    note:       { label: 'Note',       glyph: '▪' },
  };

  const uid = (p) => (p || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const now = () => new Date().toISOString();

  const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const isPlainObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));
  const safeKey = (k) => typeof k === 'string' && k.length > 0 && k.length <= 200 && !FORBIDDEN_KEYS.has(k);
  const safeColor = (c) => (typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c.trim()) ? c.trim() : COLORS[0]);
  const safeType = (t) => (typeof t === 'string' && Object.prototype.hasOwnProperty.call(TYPES, t) ? t : 'note');
  const isCustomRoleKey = (k) => typeof k === 'string' && /^custom_[a-z0-9_]{1,40}$/.test(k) && !FORBIDDEN_KEYS.has(k);
  function sanitizeCustomRoles(list) {
    if (!Array.isArray(list)) return [];
    const out = [], seen = new Set();
    for (const r of list) {
      if (!isPlainObj(r) || !isCustomRoleKey(r.k) || seen.has(r.k)) continue;
      const label = String(r.label || '').replace(/\s+/g, ' ').trim().slice(0, 40);
      if (!label) continue;
      seen.add(r.k);
      out.push({ k: r.k, label, color: safeColor(r.color) });
    }
    return out;
  }
  const safeRole = (r, db) => {
    if (typeof r !== 'string') return 'other';
    if (ROLES.some((x) => x.k === r)) return r;
    const custom = (db && db.settings && Array.isArray(db.settings.customRoles)) ? db.settings.customRoles : [];
    return custom.some((x) => x.k === r) ? r : 'other';
  };
  function safeGmailUrl(u) {
    if (!u || typeof u !== 'string') return null;
    try {
      const p = new URL(u.trim());
      return p.protocol === 'https:' && p.hostname === 'mail.google.com' ? p.href : null;
    } catch (e) { return null; }
  }
  // Point Gmail links at the mailbox address via ?authuser=<email> (works for both consumer Gmail and Google Workspace).
  function mailboxUrl(u, account) {
    const safe = safeGmailUrl(u);
    if (!safe) return null;
    const p = new URL(safe);
    const pathEmail = p.pathname.match(/^\/mail\/u\/([^/@\s]+@[^/@\s]+)\/?$/);
    const rawAcct = (account && /^[^@\s/]+@[^@\s/]+$/.test(String(account).trim()))
      ? String(account).trim().toLowerCase()
      : (pathEmail ? decodeURIComponent(pathEmail[1]).toLowerCase() : '');
    if (!rawAcct) return safe;
    if (/^\/mail\/u\/[^/]+\/?$/.test(p.pathname) || p.pathname === '/mail/' || p.pathname === '/mail') {
      return 'https://mail.google.com/mail/?authuser=' + encodeURIComponent(rawAcct).replace(/%40/g, '@') + (p.hash || '');
    }
    return safe;
  }
  function copySafeDict(src) {
    const out = {};
    if (!isPlainObj(src)) return out;
    for (const k of Object.keys(src)) if (!FORBIDDEN_KEYS.has(k)) out[k] = src[k];
    return out;
  }

  function emptyDb() {
    return { version: 1, maps: [], threads: {}, items: [], links: [], dismissed: [], pendingComposes: [], aiSugg: {}, aiItems: {}, orderAudit: {}, settings: { lastMapId: null, selfEmails: [], customRoles: [] } };
  }
  const PENDING_COMPOSE_TTL_MS = 24 * 3600e3;
  function cleanPendingCompose(raw, mapIds) {
    if (!isPlainObj(raw) || !safeKey(raw.id) || !safeKey(raw.mapId)) return null;
    if (mapIds && !mapIds.has(raw.mapId)) return null;
    const subj = clip(typeof raw.subject === 'string' ? raw.subject.trim() : '', 200);
    if (!subj) return null;
    const createdAt = typeof raw.createdAt === 'string' && Number.isFinite(Date.parse(raw.createdAt)) ? raw.createdAt : now();
    if (Date.now() - Date.parse(createdAt) > PENDING_COMPOSE_TTL_MS) return null;
    return {
      id: raw.id,
      mapId: raw.mapId,
      account: typeof raw.account === 'string' ? raw.account.trim().toLowerCase() : '',
      subject: subj,
      to: typeof raw.to === 'string' ? clip(raw.to.trim(), 254) : '',
      sourceThreadKey: safeKey(raw.sourceThreadKey) ? raw.sourceThreadKey : null,
      linkLabel: LINK_LABELS.includes(raw.linkLabel) ? raw.linkLabel : 'branched from',
      role: typeof raw.role === 'string' ? raw.role : 'other',
      createdAt,
    };
  }

  /* ---------- order audit (AI Order Companion): per-map spec-drift alerts and follow-up drafts ----------
     Stored as db.orderAudit[mapId] = { generatedAt, account, alerts: Alert[], drafts: Draft[] }.
     Everything here is a suggestion: alerts can be acknowledged or dismissed, drafts copied or opened
     as mailto links; nothing is ever sent. Imported from scripts/audit_order.js JSON or a MailMap export. */
  const AUDIT_SCHEMA = 'mailmap-order-audit/1';
  const AUDIT_TYPES = ['finish_conflict', 'revision_conflict', 'quantity_conflict', 'tolerance_conflict', 'price_conflict', 'schedule_slip', 'schedule_risk'];
  const DRAFT_KINDS = ['drift', 'question', 'overdue'];
  const EMAIL_RE = /^[^\s@<>"',;:()\[\]\\]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
  const clip = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
  const oneOf = (v, list, dflt) => (list.includes(v) ? v : dflt);
  function cleanSide(x) {
    if (!isPlainObj(x)) return null;
    const c = { threadKey: clip(x.threadKey, 200), messageId: clip(x.messageId, 300), quote: clip(x.quote, 600) };
    if (!safeKey(c.threadKey) || !c.quote) return null;
    const date = clip(x.date, 10); if (/^\d{4}-\d{2}-\d{2}$/.test(date)) c.date = date;
    const fn = clip(x.filename, 200); if (fn) c.filename = fn;
    const aid = clip(x.attachmentId, 400); if (aid) c.attachmentId = aid;
    return c;
  }
  function cleanAlert(a) {
    if (!isPlainObj(a) || !AUDIT_TYPES.includes(a.type)) return null;
    const sides = Array.isArray(a.sides) ? a.sides.slice(0, 2).map(cleanSide) : [];
    const id = clip(a.id, 400);
    if (!id || sides.length !== 2 || sides.some((x) => !x)) return null;
    return { id, type: a.type, severity: oneOf(a.severity, ['high', 'medium'], 'medium'), status: oneOf(a.status, ['open', 'acknowledged', 'dismissed'], 'open'),
      source: oneOf(a.source, ['rules', 'ai'], 'rules'), values: (Array.isArray(a.values) ? a.values : []).slice(0, 2).map((v) => clip(String(v == null ? '' : v), 120)),
      summary: clip(a.summary, 300), sides };
  }
  function cleanDraft(d) {
    if (!isPlainObj(d) || !DRAFT_KINDS.includes(d.kind)) return null;
    const to = (Array.isArray(d.to) ? d.to : []).filter((e) => typeof e === 'string' && e.length <= 254 && EMAIL_RE.test(e)).map((e) => e.toLowerCase()).slice(0, 10);
    const id = clip(d.id, 500); const threadKey = clip(d.threadKey, 200);
    if (!id || !to.length || !safeKey(threadKey)) return null;
    return { id, kind: d.kind, status: oneOf(d.status, ['draft', 'dismissed'], 'draft'), to, subject: clip(d.subject, 300), body: clip(d.body, 6000), threadKey,
      inReplyTo: clip(d.inReplyTo, 300), evidence: (Array.isArray(d.evidence) ? d.evidence : []).slice(0, 6).map(cleanSide).filter(Boolean) };
  }
  function cleanAuditEntry(e) {
    if (!isPlainObj(e)) return null;
    const uniq = (list) => { const seen = new Set(); return list.filter((x) => x && !seen.has(x.id) && seen.add(x.id)); };
    return { coverage: clip(e.coverage, 200), generatedAt: clip(e.generatedAt, 40), account: clip(e.account, 254).toLowerCase(),
      alerts: uniq((Array.isArray(e.alerts) ? e.alerts : []).slice(0, 200).map(cleanAlert)), drafts: uniq((Array.isArray(e.drafts) ? e.drafts : []).slice(0, 200).map(cleanDraft)) };
  }
  /* scripts/audit_order.js writes one block for the whole run; split it per proposed cluster map. */
  function auditByMap(raw) {
    if (!isPlainObj(raw)) return {};
    if (raw.schema !== AUDIT_SCHEMA) return copySafeDict(raw);
    const out = {};
    for (const c of Array.isArray(raw.clusters) ? raw.clusters : []) {
      if (!isPlainObj(c) || !safeKey(c.mapId) || !Array.isArray(c.threadKeys)) continue;
      const keys = new Set(c.threadKeys.filter((k) => typeof k === 'string'));
      const alerts = (Array.isArray(raw.alerts) ? raw.alerts : []).filter((a) => isPlainObj(a) && Array.isArray(a.sides) && a.sides.length && a.sides.every((x) => isPlainObj(x) && keys.has(x.threadKey)));
      const drafts = (Array.isArray(raw.drafts) ? raw.drafts : []).filter((d) => isPlainObj(d) && keys.has(d.threadKey));
      const attachments = (Array.isArray(raw.attachments) ? raw.attachments : []).filter(a => a && keys.has(a.threadKey));
      const readable = attachments.filter(a => a.extractionStatus === 'ok').length;
      const coverage = attachments.length ? `Readable attachments: ${readable} of ${attachments.length}.${readable < attachments.length ? ' Unreadable attachments are excluded from risk checks.' : ''}` : 'No attachments supplied. Risks use email evidence only.';
      out[c.mapId] = { coverage, generatedAt: raw.generatedAt, account: raw.account, alerts, drafts };
    }
    return out;
  }
  function normalizeAudit(raw, maps) {
    const ids = new Set(maps.map((m) => m.id)); const out = {};
    const src = auditByMap(raw);
    for (const k of Object.keys(src)) { if (!safeKey(k) || !ids.has(k)) continue; const e = cleanAuditEntry(src[k]); if (e) out[k] = e; }
    return out;
  }
  function setAuditStatus(db, mapId, kind, id, status) {
    const e = db.orderAudit && Object.prototype.hasOwnProperty.call(db.orderAudit, mapId) ? db.orderAudit[mapId] : null;
    const list = e && (kind === 'alert' ? e.alerts : kind === 'draft' ? e.drafts : null);
    const allowed = kind === 'alert' ? ['open', 'acknowledged', 'dismissed'] : ['draft', 'dismissed'];
    const x = list && list.find((y) => y.id === id);
    if (!x || !allowed.includes(status)) return null;
    const prev = x.status; x.status = status; return prev;
  }
  /* mailto: URI for a draft (opens the user's mail app with an editable compose; never sends). */
  function draftMailto(to, subject, body) {
    const rc = (Array.isArray(to) ? to : []).filter((e) => typeof e === 'string' && EMAIL_RE.test(e));
    if (!rc.length) return null;
    return 'mailto:' + rc.map((e) => encodeURIComponent(e).replace(/%40/g, '@')).join(',') + '?subject=' + encodeURIComponent(String(subject || '')) + '&body=' + encodeURIComponent(String(body || '').replace(/\r?\n/g, '\r\n'));
  }
  function normalize(db) {
    if (!isPlainObj(db)) return emptyDb();
    const d = emptyDb();
    d.version = typeof db.version === 'number' ? db.version : 1;
    const rawSettings = isPlainObj(db.settings) ? db.settings : {};
    d.settings = Object.assign(d.settings, rawSettings);
    d.settings.customRoles = sanitizeCustomRoles(d.settings.customRoles);
    d.settings.lastMapId = typeof d.settings.lastMapId === 'string' ? d.settings.lastMapId : null;
    d.settings.selfEmails = Array.isArray(d.settings.selfEmails) ? d.settings.selfEmails.filter((e) => typeof e === 'string') : [];
    d.maps = Array.isArray(db.maps) ? db.maps.filter(isPlainObj) : [];
    d.threads = copySafeDict(db.threads);
    for (const k of Object.keys(d.threads)) { // a damaged record must not break every later write
      const t = d.threads[k];
      if (!isPlainObj(t)) { delete d.threads[k]; continue; }
      if (!Array.isArray(t.mapIds)) t.mapIds = [];
      if (!Array.isArray(t.messages)) t.messages = [];
      if (!Array.isArray(t.participants)) t.participants = [];
      if (t.url) t.url = mailboxUrl(t.url, t.account);
    }
    d.items = Array.isArray(db.items) ? db.items.filter(isPlainObj) : [];
    for (const i of d.items) {
      if (i.evidence && i.evidence.url) {
        const th = Object.prototype.hasOwnProperty.call(d.threads, i.evidence.threadKey) ? d.threads[i.evidence.threadKey] : null;
        i.evidence.url = mailboxUrl(i.evidence.url, (th && th.account) || undefined);
      }
    }
    d.links = Array.isArray(db.links) ? db.links.filter(isPlainObj) : [];
    d.dismissed = Array.isArray(db.dismissed) ? db.dismissed.filter((x) => typeof x === 'string') : [];
    const mapIdSet = new Set(d.maps.map((m) => m.id));
    d.pendingComposes = (Array.isArray(db.pendingComposes) ? db.pendingComposes : []).map((x) => cleanPendingCompose(x, mapIdSet)).filter(Boolean).slice(-20);
    d.aiSugg = copySafeDict(db.aiSugg);
    d.aiItems = copySafeDict(db.aiItems);
    d.orderAudit = normalizeAudit(db.orderAudit, d.maps);
    return d;
  }

  /* ---------- storage adapter & S05 vault integration ---------- */
  const hasChrome = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  const getVault = () => (typeof g.MMVault === 'object' && g.MMVault ? g.MMVault : null);
  let vaultKeyCtx = null;
  const isEnvelopeLike = (raw) => isPlainObj(raw) && raw.schema === 'mailmap-vault/1';

  async function readRaw() {
    if (hasChrome) {
      const r = await chrome.storage.local.get(KEY);
      return r[KEY];
    }
    try {
      const s = localStorage.getItem(KEY);
      return s ? JSON.parse(s) : g.__mmMemDb;
    } catch (e) {
      return g.__mmMemDb;
    }
  }

  async function writeRaw(val) {
    if (hasChrome) {
      await chrome.storage.local.set({ [KEY]: val });
      return;
    }
    g.__mmMemDb = val;
    try { localStorage.setItem(KEY, JSON.stringify(val)); } catch (e) { /* private mode: memory only */ }
  }

  function handleOnChangeValue(nv, cb, onLocked) {
    const V = getVault();
    if (V && V.isVaultEnvelope(nv)) {
      if (vaultKeyCtx) {
        V.decrypt(nv, vaultKeyCtx).then((p) => cb(normalize(p))).catch(() => {
          vaultKeyCtx = null;
          if (onLocked) onLocked();
        });
      } else if (onLocked) {
        onLocked();
      }
      return;
    }
    if (isEnvelopeLike(nv)) {
      if (onLocked) onLocked();
      return;
    }
    cb(normalize(nv));
  }

  const storage = {
    async load() {
      const raw = await readRaw();
      const V = getVault();
      if (V && V.isVaultEnvelope(raw)) {
        if (!vaultKeyCtx) throw new V.VaultError('vault_locked', 'MailMap vault is locked. Unlock with your passphrase.');
        return normalize(await V.decrypt(raw, vaultKeyCtx));
      }
      if (isEnvelopeLike(raw)) throw new Error('MailMap vault module unavailable.');
      return normalize(raw);
    },
    async save(db) {
      const V = getVault();
      if (vaultKeyCtx) {
        if (!V) throw new Error('MailMap vault module unavailable.');
        await writeRaw(await V.encrypt(db, vaultKeyCtx));
        return;
      }
      const raw = await readRaw();
      if (V && V.isVaultEnvelope(raw)) throw new V.VaultError('vault_locked', 'MailMap vault is locked. Unlock with your passphrase.');
      if (isEnvelopeLike(raw)) throw new Error('MailMap vault is locked.');
      await writeRaw(db);
    },
    onChange: hasChrome
      ? (cb, onLocked) => { chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c[KEY]) handleOnChangeValue(c[KEY].newValue, cb, onLocked); }); }
      : (cb, onLocked) => { try { g.addEventListener('storage', (e) => { if (e.key === KEY) { try { handleOnChangeValue(JSON.parse(e.newValue || 'null'), cb, onLocked); } catch (err) {} } }); } catch (e) {} },
  };

  // serialize writes within one context and across extension contexts via Web Locks
  const NO_CHANGE = Symbol('no storage change');
  let chain = Promise.resolve();
  // Run step alone: after this context's queued writes, and under the cross-context lock when available.
  function exclusive(step) {
    const run = chain.then(() => {
      if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
        return navigator.locks.request(KEY, step);
      }
      return step();
    });
    chain = run.catch(() => {});
    return run;
  }
  function update(fn) {
    return exclusive(async () => {
      const db = await storage.load();
      const out = await fn(db);
      if (out !== NO_CHANGE) await storage.save(db);
      return out;
    });
  }
  /* Delete all MailMap data under the write lock, so a save already in flight cannot write it back.
     The PRD-strict choice survives: deleting data must never switch email-text reading back on. */
  const WIPE_KEYS = ['mailmap_db_v1', 'mailmap_ai_v1', 'mailmap_pending_search', 'mailmap_open_ai', 'mailmap_theme_v1'];
  function wipeAll() {
    return exclusive(async () => {
      const kept = await prefs(), keepStrict = !!kept.strict;
      vaultKeyCtx = null;
      if (hasChrome) await chrome.storage.local.remove(WIPE_KEYS.concat('mailmap_prefs_v1'));
      else { g.__mmMemDb = null; try { for (const k of WIPE_KEYS.concat('mailmap_prefs_v1')) localStorage.removeItem(k); } catch (e) {} }
      if (keepStrict || kept.lang !== 'en') await setPrefs({ strict: keepStrict, lang: kept.lang });
      return keepStrict;
    });
  }

  const vault = {
    async status() {
      const V = getVault();
      const raw = await readRaw();
      const enabled = !!((V && V.isVaultEnvelope(raw)) || isEnvelopeLike(raw));
      return { available: !!V, enabled, locked: enabled && !vaultKeyCtx };
    },
    enable(passphrase, opts) {
      return exclusive(async () => {
        const V = getVault();
        if (!V) throw new Error('MailMap vault module unavailable.');
        const raw = await readRaw();
        const isEnv = V.isVaultEnvelope(raw) || isEnvelopeLike(raw);
        if (isEnv && !vaultKeyCtx) throw new V.VaultError('vault_locked', 'Unlock existing vault before changing passphrase.');
        const current = isEnv ? normalize(await V.decrypt(raw, vaultKeyCtx)) : normalize(raw);
        const keyCtx = await V.createKeyContext(passphrase, opts);
        const encrypted = await V.encrypt(current, keyCtx);
        const prevKeyCtx = vaultKeyCtx;
        vaultKeyCtx = keyCtx;
        try {
          await writeRaw(encrypted);
        } catch (err) {
          vaultKeyCtx = prevKeyCtx;
          throw err;
        }
        return { enabled: true, locked: false };
      });
    },
    unlock(passphrase) {
      return exclusive(async () => {
        const V = getVault();
        if (!V) throw new Error('MailMap vault module unavailable.');
        const raw = await readRaw();
        if (!V.isVaultEnvelope(raw)) {
          if (isEnvelopeLike(raw)) throw new V.VaultError('vault_invalid_envelope', 'Malformed encrypted vault envelope.');
          return normalize(raw);
        }
        const res = await V.unlockKey(raw, passphrase);
        vaultKeyCtx = res.keyCtx;
        return normalize(res.data);
      });
    },
    lock() {
      vaultKeyCtx = null;
      return { locked: true };
    },
    disable(passphrase) {
      return exclusive(async () => {
        const V = getVault();
        const raw = await readRaw();
        if (!V || !V.isVaultEnvelope(raw)) {
          if (isEnvelopeLike(raw)) throw new Error('MailMap vault module unavailable.');
          vaultKeyCtx = null;
          return { enabled: false };
        }
        const res = await V.unlockKey(raw, passphrase);
        await writeRaw(normalize(res.data));
        vaultKeyCtx = null;
        return { enabled: false };
      });
    },
  };

  /* ---------- helpers ---------- */
  const domainOf = (email) => (String(email || '').split('@')[1] || '').toLowerCase();
  // strip reply/forward prefixes and status tags: "RE: FW: (REVISED) [EXT] PO 123" -> "PO 123"
  const PREFIX = /^\s*(((re|fw|fwd|aw|sv|tr|tl|antw)\s*(\[\d+\])?\s*:)|(\((revised|updated|urgent|reminder|resend|final|corrected|external)\)|\[(revised|updated|urgent|reminder|external|ext)\])|((revised|updated|urgent|reminder)\s*[:\-]))\s*/i;
  const normSubject = (s) => { let x = String(s || '').trim(), prev; do { prev = x; x = x.replace(PREFIX, '').trim(); } while (x !== prev); return x; };

  /* Reference numbers that tie a project together: PO / RFQ / quote / invoice / job numbers. */
  function extractIds(text) {
    const out = new Set(); const t = String(text || '');
    const re = /\b([A-Z]{1,6}[-\/]?\d{4,}[A-Z0-9-]*|\d{6,})\b/g; let m;
    while ((m = re.exec(t))) {
      const v = m[1].replace(/\s+/g, '');
      if (/^(19|20)\d{2}$/.test(v)) continue;            // a bare year
      if (/^\d{1,2}[-\/]\d{1,2}/.test(v)) continue;       // a date
      out.add(v);
    }
    return [...out].slice(0, 6);
  }
  // Gmail search that finds every thread in the same project
  function relatedQuery(subject) {
    const ids = extractIds(normSubject(subject));
    if (ids.length) return ids.map((x) => /[-\/]/.test(x) ? '"' + x + '"' : x).join(' OR ');
    return 'subject:"' + normSubject(subject).replace(/"/g, '').slice(0, 80) + '"';
  }

  /* What part of the project a thread plays. Order = flow order. */
  const ROLES = [
    { k: 'customer', color: '#2563eb', label: 'Customer / RFQ', re: /\b(rfq|request for quot|quotation|quote|inquiry|enquiry|customer|tender|bid)\b/i },
    { k: 'order', color: '#4f46e5', label: 'Customer PO', re: /\b(p\.?o\.?|purchase order|order confirmation|sales order|soc|proforma|pinv)\b/i },
    { k: 'internal', color: '#64748b', label: 'Internal / engineering', re: /\b(drawing|dwg|internal|engineering|ecn|ncr|inspection|qc|fai)\b/i },
    { k: 'material', color: '#d97706', label: 'Material purchase', re: /\b(material|steel|stainless|alumin(i)?um|brass|copper|bar stock|round bar|flat bar|hex bar|billet|sheet|plate|rod|tube|resin|mts|mill cert|sus\s?3\d\d|ss\s?3\d\d|aisi\s?\d+|(al|a)?\s?(6061|7075|5052|6063))\b/i },
    { k: 'subvendor', color: '#9333ea', label: 'Sub-vendor / finishing', re: /\b(plating|painting|paint|powder coat|anodi[sz]|coating|heat treat|passivat|galvani[sz]|polish|machining|laser|outsourc|subcon)\b/i },
    { k: 'logistics', color: '#0891b2', label: 'Shipping & billing', re: /\b(ship|shipping|delivery|dhl|fedex|ups|freight|awb|invoice|payment|customs|packing list)\b/i },
    { k: 'other', color: '#94a3b8', label: 'Other', re: null },
  ];
  function allRoles(db) {
    const custom = (db && db.settings && Array.isArray(db.settings.customRoles)) ? db.settings.customRoles : [];
    return ROLES.slice(0, -1).concat(custom, ROLES[ROLES.length - 1]);
  }
  const roleObj = (k, db) => allRoles(db).find((r) => r.k === k) || ROLES[ROLES.length - 1];
  const roleLabel = (k, db) => roleObj(k, db).label;
  function guessRole(t) {
    const subj = normSubject(t.subject || '');
    // most specific first: a "plating quote" is a sub-vendor thread, not a customer RFQ
    const order = ['subvendor', 'material', 'logistics', 'order', 'customer', 'internal'].map((k) => ROLES.find((r) => r.k === k));
    for (const r of order) if (r.re.test(subj)) return r.k;
    const body = (t.messages || []).slice(0, 3).map((m) => m.snippet || '').join(' ');
    for (const r of order) if (r.re.test(body)) return r.k;
    return 'other';
  }
  const roleOf = (t, mapId, db) => {
    const r = t && t.roles && Object.prototype.hasOwnProperty.call(t.roles, mapId) ? t.roles[mapId] : null;
    return r && allRoles(db).some((x) => x.k === r) ? r : guessRole(t);
  };
  function addCustomRole(db, label, color) {
    const clean = String(label || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!clean) return null;
    db.settings = db.settings || {};
    db.settings.customRoles = Array.isArray(db.settings.customRoles) ? db.settings.customRoles : [];
    const existing = allRoles(db).find((r) => r.label.toLowerCase() === clean.toLowerCase());
    if (existing) return existing;
    const slug = clean.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24);
    const base = 'custom_' + (slug || uid('r').replace(/[^a-z0-9]/gi, '').slice(0, 10).toLowerCase());
    const used = new Set(allRoles(db).map((r) => r.k));
    let k = base, n = 2;
    while (used.has(k)) k = base.slice(0, 34) + '_' + (n++);
    const col = (typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color.trim())) ? color.trim() : CUSTOM_ROLE_COLORS[db.settings.customRoles.length % CUSTOM_ROLE_COLORS.length];
    const role = { k, label: clean, color: col };
    db.settings.customRoles.push(role);
    return role;
  }
  function removeCustomRole(db, key) {
    if (!db || !db.settings || !Array.isArray(db.settings.customRoles)) return;
    db.settings.customRoles = db.settings.customRoles.filter((r) => r.k !== key);
    for (const tk of Object.keys(db.threads || {})) {
      const t = db.threads[tk];
      if (!t || !isPlainObj(t.roles)) continue;
      for (const mid of Object.keys(t.roles)) if (t.roles[mid] === key) t.roles[mid] = 'other';
    }
  }

  function participantsOf(t, selfEmails) {
    const self = new Set((selfEmails || []).map((e) => e.toLowerCase()));
    return (t.participants || []).filter((p) => p.email && !self.has(p.email.toLowerCase()));
  }

  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function kwMatch(hay, kw) {
    const pre = /^[a-z0-9]/i.test(kw) ? '(?<![a-z0-9])' : '';
    const post = /[a-z0-9]$/i.test(kw) ? '(?![a-z0-9])' : '';
    return new RegExp(pre + escRe(kw) + post, 'i').test(hay);
  }
  function mapRulesMatch(map, thread) {
    const r = map.rules || {};
    const doms = (r.domains || []).map((s) => s.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
    const kws = (r.keywords || []).map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (!doms.length && !kws.length) return null;
    const pdoms = (thread.participants || []).map((p) => domainOf(p.email));
    const hitDom = doms.find((d) => pdoms.some((pd) => pd === d || pd.endsWith('.' + d)));
    if (hitDom) return 'domain ' + hitDom;
    const hay = thread.subject + ' ' + (thread.messages || []).map((m) => m.snippet || '').join(' ');
    const hitKw = kws.find((k) => kwMatch(hay, k));
    if (hitKw) return 'keyword "' + hitKw + '"';
    return null;
  }

  /* Suggest maps for a thread: rule hits first, then shared participants. */
  function suggestMaps(db, thread) {
    const out = [];
    const mine = new Set(threadMapIds(db, thread.key));
    const people = new Set(participantsOf(thread, db.settings.selfEmails).map((p) => p.email.toLowerCase()));
    for (const m of mapsFor(db, thread.account)) {
      if (mine.has(m.id) || m.archived) continue;
      const rule = mapRulesMatch(m, thread);
      if (rule) { out.push({ map: m, why: 'Matches ' + rule, score: 100 }); continue; }
      const sharedSet = new Set();
      for (const t of mapThreads(db, m.id)) {
        for (const p of participantsOf(t, db.settings.selfEmails)) if (people.has(p.email.toLowerCase())) sharedSet.add(p.email.toLowerCase());
      }
      const shared = sharedSet.size;
      if (shared) out.push({ map: m, why: shared + ' shared participant' + (shared > 1 ? 's' : ''), score: shared });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, 3);
  }

  /* Maps visible for a mailbox. Maps made before v0.7 (no account) show everywhere. */
  const mapsFor = (db, account) => db.maps.filter((m) => !m.account || !account || m.account === String(account).toLowerCase());

  function setMapWatch(id, account, enabled) {
    return update((db) => {
      const m = db.maps.find((map) => map.id === id);
      if (!account || m?.account !== account || m.archived || !!m.watchRows === enabled) return NO_CHANGE;
      if (enabled) m.watchRows = {};
      else delete m.watchRows;
    });
  }

  // A watch entry records only what the list showed. Messages remain the source of evidence.
  function recordListActivity(db, account, rows) {
    let changed = false;
    for (const map of db.maps) {
      if (!account || map.account !== account || map.archived || !map.watchRows) continue;
      for (const row of rows) {
        if (!row || !safeKey(row.key) || !Number.isSafeInteger(row.count) || row.count < 1) continue;
        const thread = db.threads[row.key];
        if (!thread || thread.account !== account || !thread.mapIds.includes(map.id)) continue;
        const date = typeof row.date === 'string' && Number.isFinite(Date.parse(row.date)) ? new Date(row.date).toISOString() : null;
        const prev = map.watchRows[row.key];
        if (prev && prev.date && date && date < prev.date) continue; // stale tab
        const newerDate = prev && date && prev.date && date > prev.date;
        const count = newerDate ? row.count : Math.max(prev ? prev.count : 0, row.count);
        const seenDate = date || (prev && prev.date) || null;
        if (prev && prev.count === count && prev.date === seenDate) continue;
        const observed = { count, date: seenDate, pending: !!(prev && prev.pending) };
        if (prev && (newerDate || count > prev.count)) {
          // A count-only change needs count evidence. A newer date can stand on its own.
          observed.requireCount = !newerDate;
          observed.pending = !captureCovers(thread.messages, observed);
        } else if (prev && prev.requireCount) observed.requireCount = true;
        map.watchRows[row.key] = observed;
        changed = true;
      }
    }
    return changed || NO_CHANGE;
  }

  function captureCovers(messages, observed) {
    const captured = (messages || []).filter((m) => m.id && !String(m.id).startsWith('c:list:'));
    const identified = captured.filter((m) => !String(m.id).startsWith('c:'));
    if (!identified.length) return false;
    const hasDate = observed.date && identified.some((m) => m.date && m.date >= observed.date);
    if (observed.date && !hasDate) return false;
    return (!observed.requireCount && hasDate) || captured.length >= observed.count;
  }

  function clearCapturedActivity(db, t) {
    for (const map of db.maps) {
      const observed = map.watchRows && map.watchRows[t.key];
      if (observed && observed.pending && map.account === t.account && !map.archived &&
          t.mapIds.includes(map.id) && captureCovers(t.messages, observed)) observed.pending = false;
    }
  }

  /* PRD commitment rules: Waiting -> Needs review (new inbound reply on the thread) -> Resolved (by a chosen message). */
  function itemState(db, i) {
    if (i.type !== 'commitment' && i.type !== 'question') return { state: i.status === 'done' ? 'resolved' : 'n/a' };
    if (i.status === 'done') return { state: 'resolved' };
    const t = i.evidence && db.threads[i.evidence.threadKey]; if (!t) return { state: 'waiting' };
    const self = new Set((db.settings.selfEmails || []).map((e) => e.toLowerCase()));
    const since = [i.evidence.date, i.reviewedAt].filter(Boolean).sort().pop() || i.createdAt;
    const cand = (t.messages || []).filter((m) => m.date && m.date > since && m.from && !self.has(String(m.from).toLowerCase()) && m.id !== i.evidence.messageId)
      .sort((a, b) => a.date.localeCompare(b.date))[0];
    return cand ? { state: 'review', candidate: cand } : { state: 'waiting' };
  }

  /* Relationship labels: the PRD's three (Branched from, Informs, Related to) first, then project-flow ones. */
  const LINK_LABELS = ['branched from', 'informs', 'related', 'feeds into', 'material for', 'sub-vendor for', 'follows up', 'blocks', 'replaces'];

  /** Compute prerequisite readiness ('none' | 'blocked' | 'ready') for threadKey in mapId. */
  function readinessOf(db, mapId, threadKey) {
    const empty = { state: 'none', prereqCount: 0, blockers: [], totalOpen: 0, summary: '' };
    if (!db || !mapId || !threadKey) return empty;
    const prereqKeys = [...new Set(
      (db.links || [])
        .filter((l) => l && l.mapId === mapId && l.label === 'blocks' && l.b === threadKey && l.a && l.a !== threadKey)
        .map((l) => l.a)
    )];
    if (!prereqKeys.length) return empty;
    const blockers = [];
    for (const aKey of prereqKeys) {
      const openItems = (db.items || []).filter(
        (i) => i.mapId === mapId && (i.type === 'commitment' || i.type === 'question') && i.status !== 'done' && i.evidence && i.evidence.threadKey === aKey
      );
      if (openItems.length) {
        const th = db.threads && Object.prototype.hasOwnProperty.call(db.threads, aKey) ? db.threads[aKey] : null;
        blockers.push({ threadKey: aKey, subject: (th && th.subject) || aKey, openCount: openItems.length, items: openItems });
      }
    }
    if (blockers.length) {
      const totalOpen = blockers.reduce((s, b) => s + b.openCount, 0);
      const names = blockers.slice(0, 2).map((b) => normSubject(b.subject)).join(', ') + (blockers.length > 2 ? '…' : '');
      return { state: 'blocked', prereqCount: prereqKeys.length, blockers, totalOpen, summary: `Blocked by ${totalOpen} open item${totalOpen === 1 ? '' : 's'} in ${names}`,
        summaryKey: totalOpen === 1 ? 'Blocked by {n} open item in {names}' : 'Blocked by {n} open items in {names}', summaryParams: { n: totalOpen, names } };
    }
    return { state: 'ready', prereqCount: prereqKeys.length, blockers: [], totalOpen: 0, summary: `Ready · ${prereqKeys.length} prerequisite${prereqKeys.length === 1 ? '' : 's'} cleared`,
      summaryKey: prereqKeys.length === 1 ? 'Ready · {n} prerequisite cleared' : 'Ready · {n} prerequisites cleared', summaryParams: { n: prereqKeys.length } };
  }

  /** Return prerequisite readiness for an open item based on its evidence thread in its map. */
  function itemReadiness(db, item) {
    const empty = { state: 'none', prereqCount: 0, blockers: [], totalOpen: 0, summary: '' };
    if (!db || !item || item.status === 'done' || !item.mapId || !item.evidence || !item.evidence.threadKey) return empty;
    return readinessOf(db, item.mapId, item.evidence.threadKey);
  }

  /* Privacy preference, readable by the content script too. strict = PRD pilot mode: metadata only, no email text, no AI. */
  const PREFS = 'mailmap_prefs_v1';
  const normPrefs = (r) => { const o = Object.assign({ strict: false }, r && typeof r === 'object' ? r : {}); o.lang = o.lang === 'vi' ? 'vi' : 'en'; return o; };
  async function prefs() {
    try { if (hasChrome) { const r = await chrome.storage.local.get(PREFS); return normPrefs(r[PREFS]); } return normPrefs(JSON.parse(localStorage.getItem(PREFS) || '{}')); } catch (e) { return normPrefs(null); }
  }
  /* Merges into the stored prefs, so a caller that only knows one field (strict or lang) never drops the other. */
  let prefsWrite = Promise.resolve();
  function setPrefs(p) { const run = prefsWrite.then(() => writePrefs(p)); prefsWrite = run.catch(() => {}); return run; }
  async function writePrefs(p) { let cur; try { cur = hasChrome ? (await chrome.storage.local.get(PREFS))[PREFS] : JSON.parse(localStorage.getItem(PREFS) || '{}'); } catch (e) { if (!('strict' in p)) throw e; cur = null; } const merged = normPrefs(Object.assign({}, cur, p)); if (hasChrome) await chrome.storage.local.set({ [PREFS]: merged }); else try { localStorage.setItem(PREFS, JSON.stringify(merged)); } catch (e) {} }
  /* Strip stored email text (snippets, extracted sentences and reference terms) when switching to strict mode. */
  function stripText(db) { for (const t of Object.values(db.threads)) for (const m of t.messages || []) { delete m.snippet; delete m.cands; delete m.refs; } db.aiItems = {}; db.aiSugg = {}; db.orderAudit = {}; }

  const threadMapIds = (db, key) => (Object.prototype.hasOwnProperty.call(db.threads, key) && db.threads[key] && db.threads[key].mapIds) || [];
  const mapThreads = (db, mapId) => Object.values(db.threads).filter((t) => (t.mapIds || []).includes(mapId))
    .sort((a, b) => (a.firstDate || '').localeCompare(b.firstDate || ''));
  const mapItems = (db, mapId) => db.items.filter((i) => i.mapId === mapId);

  /* Merge freshly read thread data into stored thread (keeps mapIds and all known messages). */
  function upsertThread(db, t) {
    if (!t || !safeKey(t.key)) return null;
    const hasPrev = Object.prototype.hasOwnProperty.call(db.threads, t.key);
    const prev = hasPrev ? db.threads[t.key] : { mapIds: [], messages: [], participants: [], addedAt: now() };
    const msgs = new Map((prev.messages || []).map((m) => [m.id, m]));
    for (const m of t.messages || []) {
      if (!isPlainObj(m) || !m.id) continue;
      // a collapsed message seen earlier (no Gmail id) becomes the expanded one: same sender + date
      if (!msgs.has(m.id)) for (const [k, o] of msgs) if (o.from && o.from === m.from && o.date && o.date === m.date && (String(k).startsWith('c:') || String(m.id).startsWith('c:'))) {
        msgs.delete(k); if (String(m.id).startsWith('c:') && !String(k).startsWith('c:')) m.id = k; Object.assign(o, stripEmpty(m), { id: m.id }); msgs.set(m.id, o); break;
      }
      msgs.set(m.id, Object.assign({}, msgs.get(m.id) || {}, stripEmpty(m)));
      if (!m.collapsed) delete msgs.get(m.id).collapsed;
    }
    const people = new Map((prev.participants || []).map((p) => [p.email.toLowerCase(), p]));
    for (const p of t.participants || []) if (isPlainObj(p) && p.email) people.set(String(p.email).toLowerCase(), Object.assign({}, people.get(String(p.email).toLowerCase()) || {}, stripEmpty(p)));
    if ((t.messages || []).some((m) => m && !String(m.id).startsWith('c:list:'))) for (const k of [...msgs.keys()]) if (String(k).startsWith('c:list:')) msgs.delete(k);
    const messages = [...msgs.values()].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const dates = messages.map((m) => m.date).filter(Boolean);
    const cid = clip(t.conversationId || prev.conversationId, 300);
    db.threads[t.key] = Object.assign({}, prev, {
      key: t.key,
      subject: t.subject || prev.subject || '(no subject)',
      url: mailboxUrl(t.url, t.account || prev.account) || mailboxUrl(prev.url, t.account || prev.account) || null,
      source: t.source || prev.source || 'gmail',
      account: t.account || prev.account,
      messages, participants: [...people.values()],
      firstDate: dates[0] || prev.firstDate || now(),
      lastDate: dates[dates.length - 1] || prev.lastDate || now(),
      updatedAt: now(),
    }, cid ? { conversationId: cid } : {});
    if (t.source === 'gmail' && (t.messages || []).some(m => m?.id && !String(m.id).startsWith('c:'))) {
      delete db.threads[t.key].preview;
    }
    return db.threads[t.key];
  }
  function stripEmpty(o) { const r = {}; for (const k of Object.keys(o || {})) if (!FORBIDDEN_KEYS.has(k) && o[k] !== undefined && o[k] !== null && o[k] !== '') r[k] = o[k]; return r; }

  /* A thread first seen without its header was stored under the URL id (FMfcg…). Once the real id is known,
     move it (and everything pointing at it) to the real id so the thread is not kept twice. */
  function adoptAltKey(db, key, altKey) {
    if (!safeKey(key) || !safeKey(altKey) || key === altKey) return false;
    // Only URL tokens (FMfcg…) are aliases; a different hex id is a different thread.
    if (/^[0-9a-f]{16}$/i.test(altKey)) return false;
    const has = (k) => Object.prototype.hasOwnProperty.call(db.threads, k);
    if (!has(altKey)) return false;
    const old = db.threads[altKey];
    if (has(key)) {
      const cur = db.threads[key];
      cur.mapIds = [...new Set([...(cur.mapIds || []), ...(old.mapIds || [])])];
      cur.roles = Object.assign({}, old.roles || {}, cur.roles || {});
      cur.addedHow = Object.assign({}, old.addedHow || {}, cur.addedHow || {});
      upsertThread(db, Object.assign({}, old, { key }));
    } else {
      db.threads[key] = Object.assign({}, old, { key });
    }
    delete db.threads[altKey];
    for (const i of db.items) if (i.evidence && i.evidence.threadKey === altKey) i.evidence.threadKey = key;
    for (const l of db.links) { if (l.a === altKey) l.a = key; if (l.b === altKey) l.b = key; }
    for (const m of db.maps) if (m.watchRows && m.watchRows[altKey]) { m.watchRows[key] = m.watchRows[key] || m.watchRows[altKey]; delete m.watchRows[altKey]; }
    db.dismissed = (db.dismissed || []).map((x) => x.split('|').map((p) => (p === altKey ? key : p)).join('|'));
    return true;
  }

  /* New map from a thread: clean name + its reference numbers as auto-add keywords. */
  function createMapFromThread(db, t, name) {
    const m = createMap(db, (name || normSubject(t.subject)).slice(0, 60), { domains: [], keywords: extractIds(normSubject(t.subject)) });
    if (t.account) m.account = String(t.account).toLowerCase(); // a map belongs to one mailbox (PRD: account isolation)
    addThreadToMap(db, t, m.id, 'manual');
    return m;
  }
  function createMap(db, name, rules) {
    const m = { id: uid('map'), name: name.trim() || 'Untitled map', color: COLORS[db.maps.length % COLORS.length], rules: rules || { domains: [], keywords: [] }, createdAt: now() };
    db.maps.push(m);
    db.settings.lastMapId = m.id;
    return m;
  }
  const exclKey = (mapId, key) => 'excl|' + mapId + '|' + key;
  const isExcluded = (db, mapId, key) => Array.isArray(db.dismissed) && db.dismissed.includes(exclKey(mapId, key));

  function addThreadToMap(db, thread, mapId, how) {
    const t = upsertThread(db, thread);
    if (!t.mapIds.includes(mapId)) { t.mapIds.push(mapId); t.addedHow = t.addedHow || {}; t.addedHow[mapId] = how || 'manual'; }
    t.roles = t.roles || {}; if (!t.roles[mapId]) t.roles[mapId] = thread.role || guessRole(t);
    if (Array.isArray(db.dismissed)) db.dismissed = db.dismissed.filter((x) => x !== exclKey(mapId, t.key));
    db.settings.lastMapId = mapId;
    return t;
  }
  /** Return logged items and links in mapId that cite thread key. */
  function detachImpact(db, key, mapId) {
    if (!db || !key || !mapId) return { mapId, key, items: [], links: [] };
    const items = (db.items || []).filter((i) => i.mapId === mapId && i.evidence && i.evidence.threadKey === key);
    const links = (db.links || []).filter((l) => l.mapId === mapId && (l.a === key || l.b === key));
    return { mapId, key, items, links };
  }
  function removeThreadFromMap(db, key, mapId, opts) {
    if (!Object.prototype.hasOwnProperty.call(db.threads, key)) return null;
    const t = db.threads[key]; if (!t) return null;
    const prevRole = t.roles && Object.prototype.hasOwnProperty.call(t.roles, mapId) ? t.roles[mapId] : null;
    const prevAddedHow = t.addedHow && Object.prototype.hasOwnProperty.call(t.addedHow, mapId) ? t.addedHow[mapId] : null;
    const impact = detachImpact(db, key, mapId);
    const removedLinks = impact.links;
    const removedItems = opts && opts.removeItems ? impact.items : [];
    const map = db.maps.find((m) => m.id === mapId);
    if (map && map.watchRows) delete map.watchRows[key];
    t.mapIds = t.mapIds.filter((id) => id !== mapId);
    db.links = db.links.filter((l) => !(l.mapId === mapId && (l.a === key || l.b === key)));
    if (removedItems.length) {
      const deadIds = new Set(removedItems.map((i) => i.id));
      db.items = db.items.filter((i) => !deadIds.has(i.id));
    }
    if (opts && opts.exclude) {
      db.dismissed = db.dismissed || [];
      const ek = exclKey(mapId, key);
      if (!db.dismissed.includes(ek)) db.dismissed.push(ek);
    }
    if (!t.mapIds.length && !db.items.some((i) => i.evidence && i.evidence.threadKey === key)) delete db.threads[key];
    return { mapId, role: prevRole, addedHow: prevAddedHow, removedLinks, removedItems };
  }
  /** Move a thread, its role, and its logged items from prior maps into toMapId, returning an undo snapshot. */
  function moveThreadToMap(db, thread, fromMapIds, toMapId, how) {
    const t = upsertThread(db, thread);
    if (!t) return null;
    const prevMapIds = (t.mapIds || []).slice();
    const prevRoles = Object.assign({}, t.roles || {});
    const prevAddedHow = Object.assign({}, t.addedHow || {});
    const from = [...new Set((fromMapIds && fromMapIds.length ? fromMapIds : prevMapIds).filter((id) => id && id !== toMapId))];
    let carriedRole = null;
    for (const oldId of from) {
      if (Object.prototype.hasOwnProperty.call(prevRoles, oldId) && prevRoles[oldId]) {
        carriedRole = prevRoles[oldId];
        break;
      }
    }
    addThreadToMap(db, thread, toMapId, how || 'switched');
    if (carriedRole && !prevRoles[toMapId]) t.roles[toMapId] = carriedRole;
    const movedItems = [];
    for (const i of db.items) {
      if (from.includes(i.mapId) && i.evidence && i.evidence.threadKey === t.key) {
        movedItems.push({ id: i.id, prevMapId: i.mapId });
        i.mapId = toMapId;
      }
    }
    const removedLinks = [];
    for (const oldId of from) {
      const rem = removeThreadFromMap(db, t.key, oldId, { exclude: true });
      if (rem && rem.removedLinks.length) removedLinks.push(...rem.removedLinks);
    }
    db.settings.lastMapId = toMapId;
    return { toMapId, fromMapIds: from, prevMapIds, prevRoles, prevAddedHow, movedItems, removedLinks };
  }
  /** Restore thread memberships, roles, moved items, links, and exclusions from a move or removal snapshot. */
  function restoreThreadMove(db, thread, snap) {
    if (!snap || !thread) return;
    const t = upsertThread(db, thread);
    if (!t) return;
    if (Array.isArray(snap.prevMapIds)) {
      t.mapIds = snap.prevMapIds.slice();
      t.roles = Object.assign({}, snap.prevRoles || {});
      t.addedHow = Object.assign({}, snap.prevAddedHow || {});
      for (const mi of snap.movedItems || []) {
        const item = db.items.find((x) => x.id === mi.id);
        if (item) item.mapId = mi.prevMapId;
      }
      for (const ln of snap.removedLinks || []) {
        if (!db.links.some((x) => x.id === ln.id)) db.links.push(ln);
      }
      if (Array.isArray(db.dismissed)) {
        const exclSet = new Set((snap.fromMapIds || []).map((oldId) => exclKey(oldId, t.key)));
        db.dismissed = db.dismissed.filter((x) => !exclSet.has(x));
      }
      if (snap.deleteCreatedMapId) deleteMap(db, snap.deleteCreatedMapId);
      db.settings.lastMapId = snap.prevMapIds[0] || db.settings.lastMapId;
    } else if (snap.mapId) {
      if (!t.mapIds.includes(snap.mapId)) t.mapIds.push(snap.mapId);
      t.roles = t.roles || {};
      if (snap.role) t.roles[snap.mapId] = snap.role;
      t.addedHow = t.addedHow || {};
      if (snap.addedHow) t.addedHow[snap.mapId] = snap.addedHow;
      if (Array.isArray(db.dismissed)) db.dismissed = db.dismissed.filter((x) => x !== exclKey(snap.mapId, t.key));
      for (const ln of snap.removedLinks || []) {
        if (!db.links.some((x) => x.id === ln.id)) db.links.push(ln);
      }
      for (const it of snap.removedItems || []) {
        if (!db.items.some((x) => x.id === it.id)) db.items.push(it);
      }
      db.settings.lastMapId = snap.mapId;
    }
  }
  function addItem(db, it) {
    const clean = Object.assign({}, it, { type: safeType(it && it.type) });
    if (isPlainObj(clean.evidence)) {
      clean.evidence = Object.assign({}, clean.evidence, { url: safeGmailUrl(clean.evidence.url) });
    }
    const item = Object.assign({ id: uid('it'), status: 'open', createdAt: now(), confirmed: true }, clean);
    db.items.push(item);
    return item;
  }
  function addLink(db, mapId, a, b, label) {
    if (a === b || db.links.some((l) => l.mapId === mapId && ((l.a === a && l.b === b) || (l.a === b && l.b === a)))) return null;
    const l = { id: uid('ln'), mapId, a, b, label: label || 'related', createdAt: now() };
    db.links.push(l); return l;
  }
  /** Build a native Gmail compose URL without ever sending email. */
  function composeGmailUrl(opts) {
    const o = isPlainObj(opts) ? opts : {};
    const p = new URL('https://mail.google.com/mail/');
    const acct = o.account && /^[^@\s/]+@[^@\s/]+$/.test(String(o.account).trim()) ? String(o.account).trim().toLowerCase() : '';
    if (acct) p.searchParams.set('authuser', acct);
    p.searchParams.set('view', 'cm');
    p.searchParams.set('fs', '1');
    if (typeof o.to === 'string' && o.to.trim()) p.searchParams.set('to', clip(o.to.trim(), 254));
    if (typeof o.subject === 'string' && o.subject.trim()) p.searchParams.set('su', clip(o.subject.trim(), 200));
    return safeGmailUrl(p.href);
  }
  /** Store an unsent P03 related-email compose intent bound to a map (24h TTL, account-isolated). */
  function addPendingCompose(db, opts) {
    if (!db || !isPlainObj(opts)) return null;
    const m = (db.maps || []).find((x) => x.id === opts.mapId);
    if (!m) return null;
    const subj = clip(typeof opts.subject === 'string' ? opts.subject.trim() : '', 200);
    if (!subj) return null;
    db.pendingComposes = Array.isArray(db.pendingComposes) ? db.pendingComposes : [];
    const mapIdSet = new Set((db.maps || []).map((x) => x.id));
    db.pendingComposes = db.pendingComposes.map((x) => cleanPendingCompose(x, mapIdSet)).filter(Boolean);
    const intent = {
      id: uid('pc'),
      mapId: m.id,
      account: String(opts.account || m.account || '').trim().toLowerCase(),
      subject: subj,
      to: typeof opts.to === 'string' ? clip(opts.to.trim(), 254) : '',
      sourceThreadKey: safeKey(opts.sourceThreadKey) ? opts.sourceThreadKey : null,
      linkLabel: LINK_LABELS.includes(opts.linkLabel) ? opts.linkLabel : 'branched from',
      role: safeRole(opts.role, db),
      createdAt: now(),
    };
    db.pendingComposes.push(intent);
    if (db.pendingComposes.length > 20) db.pendingComposes = db.pendingComposes.slice(-20);
    return intent;
  }
  function cancelPendingCompose(db, id) {
    if (!db || !Array.isArray(db.pendingComposes)) return false;
    const before = db.pendingComposes.length;
    db.pendingComposes = db.pendingComposes.filter((x) => x.id !== id);
    return db.pendingComposes.length < before;
  }
  /** Match an open/captured Gmail thread against active pending compose intents under strict account isolation. */
  function matchPendingCompose(db, thread) {
    if (!db || !thread || !safeKey(thread.key) || !Array.isArray(db.pendingComposes) || !db.pendingComposes.length) return null;
    const tSubj = normSubject(thread.subject || '').toLowerCase();
    if (!tSubj) return null;
    const tAcct = String(thread.account || '').trim().toLowerCase();
    const mapIdSet = new Set((db.maps || []).map((x) => x.id));
    const stored = Object.prototype.hasOwnProperty.call(db.threads || {}, thread.key) ? db.threads[thread.key] : null;
    const tDateMs = Date.parse(thread.lastDate || thread.firstDate || '');
    for (let i = db.pendingComposes.length - 1; i >= 0; i--) {
      const pc = cleanPendingCompose(db.pendingComposes[i], mapIdSet);
      if (!pc) continue;
      if ((pc.account || tAcct) && pc.account !== tAcct) continue;
      if (stored && Array.isArray(stored.mapIds) && stored.mapIds.includes(pc.mapId)) continue;
      if (normSubject(pc.subject).toLowerCase() !== tSubj) continue;
      const pcMs = Date.parse(pc.createdAt);
      if (Number.isFinite(tDateMs) && Number.isFinite(pcMs) && tDateMs < pcMs - 5 * 60e3) continue;
      return pc;
    }
    return null;
  }
  /** Bind a captured/sent Gmail thread to a pending compose intent and optionally link it to sourceThreadKey. */
  function bindPendingCompose(db, intentId, thread) {
    if (!db || !intentId || !thread || !safeKey(thread.key) || !Array.isArray(db.pendingComposes)) return null;
    const pc = db.pendingComposes.find((x) => x.id === intentId);
    if (!pc || !(db.maps || []).some((x) => x.id === pc.mapId)) return null;
    const tAcct = String(thread.account || '').trim().toLowerCase();
    if ((pc.account || tAcct) && pc.account !== tAcct) return null;
    const t = addThreadToMap(db, Object.assign({}, thread, { role: thread.role || pc.role || 'other' }), pc.mapId, 'compose');
    if (pc.role && pc.role !== 'other') { t.roles = t.roles || {}; t.roles[pc.mapId] = pc.role; }
    let link = null;
    if (pc.sourceThreadKey && pc.sourceThreadKey !== t.key) {
      const src = Object.prototype.hasOwnProperty.call(db.threads || {}, pc.sourceThreadKey) ? db.threads[pc.sourceThreadKey] : null;
      if (src && (src.mapIds || []).includes(pc.mapId)) link = addLink(db, pc.mapId, pc.sourceThreadKey, t.key, pc.linkLabel);
    }
    cancelPendingCompose(db, intentId);
    return { intent: pc, thread: t, link };
  }
  function deleteMap(db, mapId) {
    db.maps = db.maps.filter((m) => m.id !== mapId);
    db.items = db.items.filter((i) => i.mapId !== mapId);
    db.links = db.links.filter((l) => l.mapId !== mapId);
    if (Array.isArray(db.pendingComposes)) db.pendingComposes = db.pendingComposes.filter((pc) => pc.mapId !== mapId);
    if (db.orderAudit && Object.prototype.hasOwnProperty.call(db.orderAudit, mapId)) delete db.orderAudit[mapId];
    for (const k of Object.keys(db.threads)) { const t = db.threads[k]; t.mapIds = t.mapIds.filter((x) => x !== mapId); if (!t.mapIds.length) delete db.threads[k]; }
    if (db.settings.lastMapId === mapId) db.settings.lastMapId = db.maps[0] ? db.maps[0].id : null;
  }

  function mergeImport(db, incoming) {
    if (!isPlainObj(incoming) || (!Array.isArray(incoming.maps) && !isPlainObj(incoming.threads) && !Array.isArray(incoming.items) && !Array.isArray(incoming.links))) {
      throw new Error('Invalid MailMap export');
    }
    const inc = normalize(incoming);
    db.settings = db.settings || {};
    db.settings.customRoles = sanitizeCustomRoles([...(Array.isArray(db.settings.customRoles) ? db.settings.customRoles : []), ...(inc.settings.customRoles || [])]);
    const mapIds = new Set(db.maps.map((m) => m.id));
    for (const m of inc.maps) {
      if (!isPlainObj(m) || !safeKey(m.id) || mapIds.has(m.id)) continue;
      const rules = isPlainObj(m.rules) ? m.rules : {};
      const cleanMap = {
        id: m.id,
        name: String(m.name || 'Untitled map').slice(0, 120),
        color: safeColor(m.color),
        rules: {
          domains: Array.isArray(rules.domains) ? rules.domains.filter((s) => typeof s === 'string').map((s) => s.trim()).filter(Boolean) : [],
          keywords: Array.isArray(rules.keywords) ? rules.keywords.filter((s) => typeof s === 'string').map((s) => s.trim()).filter(Boolean) : [],
        },
        createdAt: typeof m.createdAt === 'string' ? m.createdAt : now(),
      };
      if (typeof m.account === 'string' && m.account) cleanMap.account = m.account.toLowerCase();
      if (typeof m.archived === 'boolean') cleanMap.archived = m.archived;
      db.maps.push(cleanMap);
      mapIds.add(cleanMap.id);
    }
    for (const k of Object.keys(inc.threads)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      const t = inc.threads[k];
      if (!isPlainObj(t) || !safeKey(t.key)) continue;
      const key = t.key;
      const prev = Object.prototype.hasOwnProperty.call(db.threads, key) ? db.threads[key] : null;
      const cleanRoles = {};
      if (isPlainObj(t.roles)) {
        for (const rk of Object.keys(t.roles)) if (!FORBIDDEN_KEYS.has(rk)) cleanRoles[rk] = safeRole(t.roles[rk], db);
      }
      const cleanAddedHow = {};
      if (isPlainObj(t.addedHow)) {
        for (const ak of Object.keys(t.addedHow)) if (!FORBIDDEN_KEYS.has(ak) && typeof t.addedHow[ak] === 'string') cleanAddedHow[ak] = t.addedHow[ak];
      }
      const cleanT = {
        key,
        subject: typeof t.subject === 'string' ? t.subject : '(no subject)',
        url: safeGmailUrl(t.url),
        source: typeof t.source === 'string' ? t.source : 'gmail',
        account: typeof t.account === 'string' ? t.account : undefined,
        conversationId: typeof t.conversationId === 'string' ? clip(t.conversationId, 300) : undefined,
        participants: Array.isArray(t.participants) ? t.participants.filter((p) => isPlainObj(p) && typeof p.email === 'string').map((p) => ({ email: p.email.toLowerCase(), name: typeof p.name === 'string' ? p.name : '' })) : [],
        messages: Array.isArray(t.messages) ? t.messages.filter((m) => isPlainObj(m) && typeof m.id === 'string').map((m) => {
          const c = stripEmpty(m);
          for (const k of ['date', 'from', 'fromName', 'snippet']) if (c[k] !== undefined && typeof c[k] !== 'string') delete c[k];
          if (c.date && !Number.isFinite(Date.parse(c.date))) delete c.date;
          return c;
        }) : [],
        firstDate: typeof t.firstDate === 'string' ? t.firstDate : undefined,
        lastDate: typeof t.lastDate === 'string' ? t.lastDate : undefined,
      };
      const stored = upsertThread(db, cleanT);
      if (!stored) continue;
      stored.mapIds = [...new Set([...(prev && Array.isArray(prev.mapIds) ? prev.mapIds : []), ...(Array.isArray(t.mapIds) ? t.mapIds.filter((x) => typeof x === 'string') : [])])];
      stored.roles = Object.assign({}, prev && isPlainObj(prev.roles) ? prev.roles : {}, cleanRoles);
      stored.addedHow = Object.assign({}, prev && isPlainObj(prev.addedHow) ? prev.addedHow : {}, cleanAddedHow);
    }
    const itemIds = new Set(db.items.map((i) => i.id));
    for (const i of inc.items) {
      if (!isPlainObj(i) || !safeKey(i.id) || !safeKey(i.mapId) || itemIds.has(i.id)) continue;
      const ev = isPlainObj(i.evidence) ? {
        threadKey: typeof i.evidence.threadKey === 'string' ? i.evidence.threadKey : '',
        messageId: typeof i.evidence.messageId === 'string' ? i.evidence.messageId : '',
        quote: typeof i.evidence.quote === 'string' ? i.evidence.quote : '',
        from: typeof i.evidence.from === 'string' ? i.evidence.from : '',
        date: typeof i.evidence.date === 'string' ? i.evidence.date : '',
        url: safeGmailUrl(i.evidence.url),
        capturedAt: typeof i.evidence.capturedAt === 'string' ? i.evidence.capturedAt : undefined,
      } : undefined;
      const cleanItem = {
        id: i.id,
        mapId: i.mapId,
        type: safeType(i.type),
        text: typeof i.text === 'string' ? i.text : '',
        owner: typeof i.owner === 'string' ? i.owner : '',
        due: typeof i.due === 'string' ? i.due : '',
        followUp: typeof i.followUp === 'string' ? i.followUp : '',
        status: i.status === 'done' ? 'done' : 'open',
        createdAt: typeof i.createdAt === 'string' ? i.createdAt : now(),
        confirmed: i.confirmed !== false,
      };
      if (ev) cleanItem.evidence = ev;
      if (typeof i.candId === 'string') cleanItem.candId = i.candId;
      if (typeof i.source === 'string') cleanItem.source = i.source;
      if (typeof i.doneAt === 'string') cleanItem.doneAt = i.doneAt;
      if (typeof i.reviewedAt === 'string') cleanItem.reviewedAt = i.reviewedAt;
      if (isPlainObj(i.resolvedBy)) cleanItem.resolvedBy = stripEmpty(i.resolvedBy);
      db.items.push(cleanItem);
      itemIds.add(cleanItem.id);
    }
    const linkIds = new Set(db.links.map((l) => l.id));
    for (const l of inc.links) {
      if (!isPlainObj(l) || !safeKey(l.id) || !safeKey(l.mapId) || !safeKey(l.a) || !safeKey(l.b) || linkIds.has(l.id)) continue;
      db.links.push({
        id: l.id,
        mapId: l.mapId,
        a: l.a,
        b: l.b,
        label: LINK_LABELS.includes(l.label) ? l.label : 'related',
        createdAt: typeof l.createdAt === 'string' ? l.createdAt : now(),
      });
      linkIds.add(l.id);
    }
    db.dismissed = [...new Set([...(db.dismissed || []), ...inc.dismissed.filter((x) => typeof x === 'string')])];
    // order audit: only into a map of the same account, only for threads that map holds; keep the user's review state
    db.orderAudit = isPlainObj(db.orderAudit) ? db.orderAudit : {};
    const incAudit = normalizeAudit(incoming.orderAudit, db.maps); // maps merged above, so an audit may target an existing map
    for (const mapId of Object.keys(incAudit)) {
      const m = db.maps.find((x) => x.id === mapId); const e = incAudit[mapId];
      if (!m || (m.account && e.account && m.account !== e.account)) continue;
      const inMap = (k) => Object.prototype.hasOwnProperty.call(db.threads, k) && (db.threads[k].mapIds || []).includes(mapId) && (!m.account || !db.threads[k].account || String(db.threads[k].account).toLowerCase() === m.account);
      const prev = Object.prototype.hasOwnProperty.call(db.orderAudit, mapId) ? db.orderAudit[mapId] : { alerts: [], drafts: [] };
      const keep = (list, old) => list.map((x) => { const o = old.find((y) => y.id === x.id); return o ? Object.assign({}, x, { status: o.status }) : x; });
      db.orderAudit[mapId] = { coverage: e.coverage, generatedAt: e.generatedAt, account: e.account || m.account || '',
        alerts: keep(e.alerts.filter((a) => a.sides.every((x) => inMap(x.threadKey))), prev.alerts || []),
        drafts: keep(e.drafts.filter((d) => inMap(d.threadKey)), prev.drafts || []) };
    }
    return db;
  }

  function fmtDate(iso, withTime) {
    if (!iso) return '';
    const d = new Date(iso); if (isNaN(d)) return '';
    const o = { month: 'short', day: 'numeric' };
    if (d.getFullYear() !== new Date().getFullYear()) o.year = 'numeric';
    if (withTime) { o.hour = 'numeric'; o.minute = '2-digit'; }
    return d.toLocaleString(undefined, o);
  }
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------- theme preference (Light / Dark / System) ---------- */
  const normTheme = (m) => (m === 'light' || m === 'dark' ? m : 'system');
  const theme = {
    apply(mode) {
      if (typeof document === 'undefined') return;
      const m = normTheme(mode);
      const meta = document.querySelector('meta[name="color-scheme"]');
      if (m === 'system') {
        delete document.documentElement.dataset.theme;
        if (meta) meta.content = 'light dark';
      } else {
        document.documentElement.dataset.theme = m;
        if (meta) meta.content = m;
      }
    },
    async load() {
      try {
        if (hasChrome) { const r = await chrome.storage.local.get(THEME_KEY); return normTheme(r[THEME_KEY]); }
        return normTheme(typeof localStorage !== 'undefined' ? localStorage.getItem(THEME_KEY) : 'system');
      } catch (e) { return 'system'; }
    },
    async save(mode) {
      const m = normTheme(mode);
      theme.apply(m);
      try {
        if (hasChrome) {
          if (m === 'system') await chrome.storage.local.remove(THEME_KEY);
          else await chrome.storage.local.set({ [THEME_KEY]: m });
        } else if (typeof localStorage !== 'undefined') {
          if (m === 'system') localStorage.removeItem(THEME_KEY);
          else localStorage.setItem(THEME_KEY, m);
        }
      } catch (e) {}
      return m;
    },
    onChange(cb) {
      try {
        if (hasChrome) {
          chrome.storage.onChanged.addListener((c, area) => {
            if ((!area || area === 'local') && c[THEME_KEY]) cb(normTheme(c[THEME_KEY].newValue));
          });
        } else if (typeof g.addEventListener === 'function') {
          g.addEventListener('storage', (e) => { if (e.key === THEME_KEY) cb(normTheme(e.newValue)); });
        }
      } catch (e) {}
    },
  };

  g.MM = { VERSION, KEY, THEME_KEY, theme, TYPES, COLORS, CUSTOM_ROLE_COLORS, uid, now, emptyDb, normalize, storage, vault, update, load: () => storage.load(), save: (d) => storage.save(d),
    FORBIDDEN_KEYS, isPlainObj, safeKey, safeColor, safeType, safeRole, safeGmailUrl, mailboxUrl,
    domainOf, normSubject, extractIds, relatedQuery, ROLES, allRoles, roleObj, roleLabel, guessRole, roleOf, addCustomRole, removeCustomRole, createMapFromThread, participantsOf, mapRulesMatch, suggestMaps, threadMapIds, mapThreads, mapItems,
    mapsFor, setMapWatch, NO_CHANGE, wipeAll, recordListActivity, clearCapturedActivity, itemState, LINK_LABELS, readinessOf, itemReadiness, PREFS, prefs, setPrefs, stripText, upsertThread, adoptAltKey, createMap, addThreadToMap, detachImpact, removeThreadFromMap, moveThreadToMap, restoreThreadMove, isExcluded, addItem, addLink, composeGmailUrl, addPendingCompose, cancelPendingCompose, matchPendingCompose, bindPendingCompose, deleteMap, mergeImport, fmtDate, esc,
    AUDIT_SCHEMA, setAuditStatus, draftMailto };
})(typeof self !== 'undefined' ? self : this);

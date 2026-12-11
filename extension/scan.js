/* MailMap smart scanner: local, no AI, no network.
   Finds what ties threads together (reference and part numbers, material grades,
   quantities, people, companies, subject words) and turns it into suggestions
   you confirm: links between threads, threads to add, Gmail searches to run.
   terms() has no dependencies so the Gmail content script can use it too. */
(function (g) {
  'use strict';

  const STOP = new Set('about after again also and are attached attachment back been before below best can could dear does done dont every follow following from further have hello here please kindly regards thanks thank that the their them then there these they this those through today tomorrow until very want were what when where which will with would your yours need needs needed send sent sending email mail reply forward update updated revised urgent reminder request requested information info details detail check confirm confirmed confirmation note notes question questions issue regarding re fw fwd'.split(' '));
  const FREE = /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|mac|aol|proton|protonmail|gmx|mail|yandex|qq|163|126|zoho)\./i;

  /* Terms in free text: reference/part numbers, material grades, quantities,
     drawing revisions (REV C) and finish/colour specs (RAL 7035, matte, semi-gloss). */
  function terms(text) {
    const t = String(text || '').slice(0, 20000);
    const ids = new Set(), grades = new Set(), qty = new Set(), revs = new Set(), finishes = new Set();
    let m;
    const idRe = /\b([A-Z]{1,6}[-\/]?\d{4,}[A-Z0-9-]*|\d{6,14})\b/g;
    while ((m = idRe.exec(t))) {
      const v = m[1];
      if (/^(19|20)\d{2}$/.test(v) || /^\d{1,2}[-\/]\d{1,2}/.test(v)) continue;
      if (/^(19|20)\d{6}$/.test(v) && +v.slice(4, 6) <= 12) continue; // 20261118 style date
      ids.add(v.replace(/-+$/, ''));
    }
    // part numbers like BRK-2231-A or 12-345-67 (letters and digits, dash separated)
    const pnRe = /\b([A-Z0-9]{2,}(?:-[A-Z0-9]{1,}){1,4})\b/g;
    while ((m = pnRe.exec(t))) {
      const v = m[1];
      if (v.length < 6 || v.length > 24 || !/\d/.test(v) || !/[A-Z]/.test(v)) continue;
      if (/^\d{1,4}-\d{1,2}-\d{1,4}$/.test(v)) continue;
      ids.add(v);
    }
    const grRe = /\b(SUS\s?\d{3}L?|SS\s?\d{3}L?|AISI\s?\d{3,4}L?|AL\s?\d{4}(?:-T\d+)?|A\d{4}(?:-T\d+)?|[5-7]0[5-7][1-5](?:-T\d+)?|SPCC|SECC|SPHC|SKD\s?\d{1,2}|S[1-5]\dC|Q[23]\d5|C\d{4,5}|H\d{2}|EN\s?\d{1,2}[A-Z]?)\b/gi;
    while ((m = grRe.exec(t))) { const v = m[1].toUpperCase().replace(/\s+/g, ''); if (!/^H\d{2}$/.test(v) || /hardness|temper/i.test(t)) grades.add(v); }
    const qRe = /\b(\d{1,3}(?:,\d{3})+|\d{1,6})\s?(pcs|pc|pieces|units|ea|sets|nos|kgs?|lbs)\b/gi;
    while ((m = qRe.exec(t))) {
      let u = m[2].toLowerCase(); if (u === 'pc' || u === 'pieces') u = 'pcs'; if (u === 'kgs') u = 'kg';
      qty.add(m[1].replace(/,/g, '') + ' ' + u);
    }
    const revRe = /\b(?:[Rr]ev(?:ision)?|REV(?:ISION)?)\.?\s*([A-Z]{1,2}\d{0,2}|\d{1,2})\b/g; // code must be upper-case or numeric ("rev it" is not a revision)
    while ((m = revRe.exec(t))) revs.add('REV ' + m[1]);
    const ralRe = /\bRAL\s?(\d{4})\b/gi;
    while ((m = ralRe.exec(t))) finishes.add('RAL ' + m[1]);
    const glossRe = /\b(semi[\s-]?gloss|semi[\s-]?matte?|high[\s-]?gloss|gloss|matte?|satin|textured)\b/gi;
    while ((m = glossRe.exec(t))) finishes.add(m[1].toLowerCase().replace(/\s+/g, '-').replace(/^matt$/, 'matte').replace(/^semi-matt$/, 'semi-matte'));
    for (const gr of grades) ids.delete(gr);
    return { ids: [...ids].slice(0, 15), grades: [...grades].slice(0, 8), qty: [...qty].slice(0, 8), revs: [...revs].slice(0, 6), finishes: [...finishes].slice(0, 8) };
  }

  const words = (subject) => [...new Set(MM.normSubject(subject).toLowerCase().split(/[^a-z0-9À-ɏ]+/)
    .filter((w) => w.length >= 4 && !STOP.has(w) && !/\d{3}/.test(w)))];

  /* Everything we know about one thread, as sets. */
  function features(t, selfEmails) {
    const self = new Set((selfEmails || []).map((e) => e.toLowerCase()));
    const selfDoms = new Set([...self].map((e) => MM.domainOf(e)).filter((d) => d && !FREE.test(d + '.')));
    const f = { ids: new Set(), grades: new Set(), qty: new Set(), revs: new Set(), finishes: new Set(), people: new Map(), domains: new Set(), words: new Set(words(t.subject)) };
    const add = (x) => { for (const k of ['ids', 'grades', 'qty', 'revs', 'finishes']) (x[k] || []).forEach((v) => f[k].add(v)); };
    add(terms(t.subject));
    for (const m of t.messages || []) {
      add(terms(typeof m.text === 'string' && m.text ? m.text : m.snippet));
      if (m.refs) add(m.refs);
      // attachment text (companion ingest) feeds the same terms, so attachment-only part numbers still link threads
      for (const a of m.attachments || []) if (a && typeof a.extractedText === 'string') add(terms(a.extractedText));
    }
    for (const p of t.participants || []) {
      const e = (p.email || '').toLowerCase(); if (!e || self.has(e)) continue;
      f.people.set(e, p.name || e);
      const d = MM.domainOf(e); if (d && !FREE.test(d + '.') && !selfDoms.has(d)) f.domains.add(d);
    }
    return f;
  }

  const inter = (a, b) => [...a].filter((x) => (b.has ? b.has(x) : b.includes(x)));
  const list = (xs, n) => xs.slice(0, n || 3).join(', ') + (xs.length > (n || 3) ? '…' : '');

  /* How strongly two feature sets belong together, and why. df = how many threads in the map carry a term. */
  function compare(fa, fb, df, n) {
    const w = (k, v) => { const c = (df && df[k + ':' + v]) || 1; return k !== 'ids' && c > Math.max(2, n / 2) ? 0.4 : c <= 2 ? 1 : 0.7; }; // a project number in every thread still ties them together
    let score = 0; const reasons = [];
    const ids = inter(fa.ids, fb.ids); if (ids.length) { score += Math.min(3, ids.length) * 5 * Math.max(...ids.map((v) => w('ids', v))); reasons.push('Both mention ' + list(ids)); }
    const gr = inter(fa.grades, fb.grades); if (gr.length) { score += Math.min(2, gr.length) * 2.5 * Math.max(...gr.map((v) => w('grades', v))); reasons.push('Same material ' + list(gr)); }
    const q = inter(fa.qty, fb.qty); if (q.length) { score += 2 * Math.max(...q.map((v) => w('qty', v))); reasons.push('Same quantity ' + list(q, 2)); }
    const fin = inter(fa.finishes || [], fb.finishes || []).filter((v) => /^RAL /.test(v)); if (fin.length) { score += 1.5 * Math.max(...fin.map((v) => w('finishes', v))); reasons.push('Same finish ' + list(fin, 2)); }
    const pp = inter(fa.people.keys(), fb.people); if (pp.length) { score += Math.min(3, pp.length) * 1.5; reasons.push('Shared people: ' + list(pp.map((e) => fa.people.get(e)))); }
    const dd = inter(fa.domains, fb.domains).filter((d) => !pp.some((e) => MM.domainOf(e) === d)); if (dd.length) { score += Math.min(2, dd.length); reasons.push('Same company ' + list(dd, 2)); }
    const ww = inter(fa.words, fb.words); if (ww.length) { score += Math.min(3, ww.length) * 0.7; reasons.push('Subject words: ' + list(ww)); }
    return { score: Math.round(score * 10) / 10, reasons };
  }

  function docFreq(feats) {
    const df = {};
    for (const f of feats) for (const k of ['ids', 'grades', 'qty', 'finishes']) for (const v of f[k] || []) df[k + ':' + v] = (df[k + ':' + v] || 0) + 1;
    return df;
  }

  /* Direction and wording of a link, from the two threads' roles. */
  const FLOW = [
    ['material', 'order', 'material for'], ['material', 'customer', 'material for'],
    ['subvendor', 'order', 'sub-vendor for'], ['subvendor', 'customer', 'sub-vendor for'],
    ['customer', 'order', 'feeds into'], ['internal', 'order', 'feeds into'], ['internal', 'customer', 'feeds into'],
    ['material', 'subvendor', 'feeds into'], ['order', 'logistics', 'feeds into'], ['subvendor', 'logistics', 'feeds into'],
    ['customer', 'logistics', 'feeds into'], ['material', 'logistics', 'feeds into'],
  ];
  function labelFor(ta, tb, mapId, db) {
    const ra = MM.roleOf(ta, mapId, db), rb = MM.roleOf(tb, mapId, db);
    for (const [x, y, label] of FLOW) {
      if (ra === x && rb === y) return { a: ta.key, b: tb.key, label };
      if (rb === x && ra === y) return { a: tb.key, b: ta.key, label };
    }
    const [first, second] = (ta.firstDate || '') <= (tb.firstDate || '') ? [ta, tb] : [tb, ta];
    return { a: first.key, b: second.key, label: ra === rb ? 'follows up' : 'related' };
  }

  const pairKey = (mapId, a, b) => mapId + '|' + [a, b].sort().join('|');
  const isDismissed = (db, mapId, a, b) => (db.dismissed || []).includes(pairKey(mapId, a, b));
  const linked = (db, mapId, a, b) => db.links.some((l) => l.mapId === mapId && ((l.a === a && l.b === b) || (l.a === b && l.b === a)));

  /* Link suggestions inside one map. Each unlinked thread gets its best partner,
     plus any other very strong pair, so a 10-thread project gives ~10 suggestions, not 45. */
  function suggestLinks(db, mapId) {
    const threads = MM.mapThreads(db, mapId); if (threads.length < 2) return [];
    const feats = threads.map((t) => features(t, db.settings.selfEmails));
    const df = docFreq(feats), n = threads.length;
    const pairs = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const a = threads[i], b = threads[j];
      if (linked(db, mapId, a.key, b.key) || isDismissed(db, mapId, a.key, b.key)) continue;
      const c = compare(feats[i], feats[j], df, n); if (c.score < 2.5) continue;
      const lab = labelFor(a, b, mapId, db);
      // prefer links that follow the project flow (to the PO / RFQ hub)
      const bonus = (lab.label === 'material for' || lab.label === 'sub-vendor for' || lab.label === 'feeds into' ? 1 : 0) + (MM.roleOf(db.threads[lab.b], mapId, db) === 'order' ? 0.5 : 0);
      pairs.push(Object.assign(lab, { score: c.score, rank: c.score + bonus, reasons: c.reasons, source: 'scan', id: pairKey(mapId, a.key, b.key) }));
    }
    pairs.sort((x, y) => y.rank - x.rank);
    const degree = {}; db.links.filter((l) => l.mapId === mapId).forEach((l) => { degree[l.a] = (degree[l.a] || 0) + 1; degree[l.b] = (degree[l.b] || 0) + 1; });
    const out = [];
    for (const p of pairs) {
      const lonely = !degree[p.a] || !degree[p.b];
      if (lonely || p.score >= 8) { out.push(p); degree[p.a] = (degree[p.a] || 0) + 1; degree[p.b] = (degree[p.b] || 0) + 1; }
      if (out.length >= 15) break;
    }
    return out;
  }

  /* Map-wide profile, for scoring search results and Gmail rows against a map. */
  function mapProfile(db, mapId) {
    const threads = MM.mapThreads(db, mapId);
    const p = { ids: new Set(), grades: new Set(), qty: new Set(), revs: new Set(), finishes: new Set(), people: new Map(), domains: new Set(), words: new Set() };
    for (const t of threads) {
      const f = features(t, db.settings.selfEmails);
      for (const k of ['ids', 'grades', 'qty', 'revs', 'finishes', 'domains', 'words']) f[k].forEach((v) => p[k].add(v));
      f.people.forEach((v, k) => p.people.set(k, v));
    }
    const m = db.maps.find((x) => x.id === mapId);
    ((m && m.rules && m.rules.keywords) || []).forEach((k) => terms(k).ids.forEach((v) => p.ids.add(v)));
    return p;
  }
  /* Score a Gmail list row ({subject, snippet, participants}) or any thread against a map profile. */
  function scoreAgainst(profile, row, selfEmails) {
    const f = features({ subject: row.subject, participants: row.participants, messages: row.messages || [{ snippet: row.snippet }] }, selfEmails);
    return compare(f, profile, null, 1);
  }

  /* Threads from your other maps that look like they belong here too. */
  function suggestThreads(db, mapId) {
    const prof = mapProfile(db, mapId);
    return Object.values(db.threads).filter((t) => !(t.mapIds || []).includes(mapId))
      .map((t) => Object.assign({ key: t.key, thread: t }, scoreAgainst(prof, t, db.settings.selfEmails)))
      .filter((x) => x.score >= 5).sort((a, b) => b.score - a.score).slice(0, 5);
  }

  /* Gmail searches that would likely find more of the project. */
  function suggestQueries(db, mapId) {
    const threads = MM.mapThreads(db, mapId);
    const feats = threads.map((t) => features(t, db.settings.selfEmails));
    const df = docFreq(feats);
    const top = (k, n) => Object.entries(df).filter(([x]) => x.startsWith(k + ':')).sort((a, b) => b[1] - a[1]).slice(0, n).map(([x]) => x.slice(k.length + 1));
    const q = (v) => /[\s\-\/]/.test(v) ? '"' + v + '"' : v;
    const out = [];
    const ids = top('ids', 6);
    if (ids.length > 1) out.push({ q: ids.map(q).join(' OR '), label: 'All reference numbers', labelKey: 'All reference numbers', why: 'Any email that mentions one of this project\'s numbers', whyKey: 'Any email that mentions one of this project\'s numbers' });
    ids.slice(0, 4).forEach((v) => out.push({ q: q(v), label: v, why: 'Reference number found in ' + df['ids:' + v] + ' thread' + (df['ids:' + v] > 1 ? 's' : ''),
      whyKey: df['ids:' + v] > 1 ? 'Reference number found in {n} threads' : 'Reference number found in {n} thread', whyParams: { n: df['ids:' + v] } }));
    top('grades', 2).forEach((v) => out.push({ q: q(v) + (ids[0] ? ' OR ' + q(ids[0]) : ''), label: v, why: 'Material grade, finds material purchase threads', whyKey: 'Material grade, finds material purchase threads' }));
    const qty = top('qty', 1)[0]; if (qty) out.push({ q: '"' + qty + '"', label: qty, why: 'Same quantity, finds vendor quotes for this job', whyKey: 'Same quantity, finds vendor quotes for this job' });
    const doms = new Map(); feats.forEach((f) => f.domains.forEach((d) => doms.set(d, (doms.get(d) || 0) + 1)));
    [...doms.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).forEach(([d]) => out.push({ q: 'from:' + d + ' OR to:' + d, label: d, why: 'Everything with this company', whyKey: 'Everything with this company' }));
    const seen = new Set(); return out.filter((x) => !seen.has(x.q) && seen.add(x.q)).slice(0, 8);
  }

  const BULK_SENDER_RE = /^(?:no-?reply|noreply|newsletter|digest|marketing|promo|promotions|notifications?|updates?|mailer-daemon|bounce|news|weekly)@/i;
  const NOISE_CUE_RE = /\b(?:unsubscribe|view in browser|weekly (?:tooling )?digest|monthly newsletter|special offer|manage preferences|opt out|webinar|flash sale|new blog post)\b/i;

  /* Zero-token Stage 1 noise classifier: manufacturing anchors always win over newsletter cues. */
  function isNoiseThread(thread, selfEmails) {
    if (!thread) return { noise: false, reason: null };
    const f = features(thread, selfEmails);
    if (f.ids.size || f.grades.size || f.revs.size || f.finishes.size || f.qty.size) {
      return { noise: false, reason: null };
    }
    const senders = new Set();
    for (const p of thread.participants || []) if (p && p.email) senders.add(String(p.email).toLowerCase());
    let textBlob = String(thread.subject || '');
    for (const m of thread.messages || []) {
      if (m && m.from) senders.add(String(m.from).toLowerCase());
      if (m && typeof m.text === 'string' && m.text) textBlob += '\n' + m.text.slice(0, 4000);
      else if (m && m.snippet) textBlob += '\n' + m.snippet;
    }
    for (const s of senders) {
      if (BULK_SENDER_RE.test(s)) return { noise: true, reason: 'newsletter_or_bulk' };
    }
    if (NOISE_CUE_RE.test(textBlob)) return { noise: true, reason: 'newsletter_or_bulk' };
    return { noise: false, reason: null };
  }

  g.MMScan = { terms, features, compare, labelFor, pairKey, isDismissed, suggestLinks, mapProfile, scoreAgainst, suggestThreads, suggestQueries, isNoiseThread, FLOW };
})(typeof self !== 'undefined' ? self : this);

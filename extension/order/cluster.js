(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.MMOrderCluster = factory(() => root);
})(globalThis, function (loadScanner) {
'use strict';

const DEFAULTS = { minScore: 3.5, minClusterSize: 2 };

/* Attach Attachment.extractedText to each message's AttachmentRef so scan features see it. */
function withAttachmentText(thread, attachments) {
  const byId = new Map((attachments || []).filter((a) => a && a.account === thread.account).map((a) => [a.id, a]));
  return Object.assign({}, thread, {
    messages: (thread.messages || []).map((m) => Object.assign({}, m, {
      attachments: (m.attachments || []).map((r) => { const a = byId.get(r.id); return Object.assign({}, r, { extractedText: a ? a.extractedText : null }); }),
    })),
  });
}

/**
 * proposeClusters({ threads, attachments }, opts) -> { clusters, unclustered }
 * threads: NormalizedThread[] (companion/ingest.js); attachments: Attachment[].
 * opts: { selfEmails (default: each thread's account), minScore, minClusterSize }
 * A pair of threads is joined only when they share at least one reference/part number
 * and MMScan.compare scores them >= minScore. Threads are never compared across accounts.
 */
function proposeClusters(input, opts) {
  const o = Object.assign({}, DEFAULTS, opts || {});
  const { MMScan } = loadScanner();
  const threads = (input && input.threads) || [];
  const byAcct = new Map();
  for (const t of threads) {
    if (!t || !t.account || !t.key) continue;
    if (!byAcct.has(t.account)) byAcct.set(t.account, []);
    byAcct.get(t.account).push(t);
  }
  const clusters = []; const unclustered = [];
  for (const account of [...byAcct.keys()].sort()) {
    const ts = byAcct.get(account).slice().sort((a, b) => (a.firstDate || '').localeCompare(b.firstDate || '') || a.key.localeCompare(b.key));
    const self = (o.selfEmails || []).concat(account);
    const feats = ts.map((t) => MMScan.features(withAttachmentText(t, input.attachments), self));
    const df = {};
    for (const f of feats) for (const k of ['ids', 'grades', 'qty', 'finishes']) for (const v of f[k]) df[k + ':' + v] = (df[k + ':' + v] || 0) + 1;
    // candidate pairs only where an id is shared (inverted index keeps this near-linear)
    const idIndex = new Map();
    feats.forEach((f, i) => f.ids.forEach((v) => { if (!idIndex.has(v)) idIndex.set(v, []); idIndex.get(v).push(i); }));
    const parent = ts.map((_, i) => i);
    const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const edges = []; const seen = new Set();
    for (const idxs of idIndex.values()) for (let x = 0; x < idxs.length; x++) for (let y = x + 1; y < idxs.length; y++) {
      const i = idxs[x], j = idxs[y]; const pk = i + ',' + j; if (seen.has(pk)) continue; seen.add(pk);
      const c = MMScan.compare(feats[i], feats[j], df, ts.length);
      if (c.score < o.minScore) continue;
      edges.push({ a: ts[i].key, b: ts[j].key, score: c.score, reasons: c.reasons });
      parent[find(i)] = find(j);
    }
    const groups = new Map();
    ts.forEach((t, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(i); });
    for (const idxs of groups.values()) {
      if (idxs.length < o.minClusterSize) { idxs.forEach((i) => unclustered.push({ account, key: ts[i].key })); continue; }
      const keys = idxs.map((i) => ts[i].key);
      const inCluster = new Set(keys);
      const count = (k) => { const m = new Map(); idxs.forEach((i) => feats[i][k].forEach((v) => m.set(v, (m.get(v) || 0) + 1))); return m; };
      const anchorsOf = (k) => [...count(k).entries()].filter(([, n]) => n * 2 >= idxs.length).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v]) => v);
      const ids = anchorsOf('ids');
      clusters.push({
        id: account + '|' + (ids[0] || keys[0]),
        account,
        status: 'proposed',
        label: ids[0] || ts[idxs[0]].subject,
        threadKeys: keys,
        anchors: { ids, grades: anchorsOf('grades'), revs: [...count('revs').keys()].sort(), finishes: [...count('finishes').keys()].sort() },
        // each thread's strongest link, so every member has one reason the user can check
        evidence: (() => {
          const best = new Map(); const sorted = edges.filter((e) => inCluster.has(e.a)).sort((x, y) => y.score - x.score || (x.a + x.b).localeCompare(y.a + y.b));
          for (const e of sorted) for (const k of [e.a, e.b]) if (!best.has(k)) best.set(k, e);
          return [...new Set(best.values())];
        })(),
        firstDate: ts[idxs[0]].firstDate || null,
      });
    }
  }
  clusters.sort((a, b) => a.account.localeCompare(b.account) || b.threadKeys.length - a.threadKeys.length || a.id.localeCompare(b.id));
  return { clusters, unclustered };
}

return { proposeClusters, DEFAULTS };
});

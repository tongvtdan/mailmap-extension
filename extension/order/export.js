(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMOrderExport = factory();
})(globalThis, function () {
'use strict';

const snippetOf = (text) => String(text || '').replace(/\r/g, '').split('\n').filter((l) => !/^\s*>/.test(l)).join(' ').replace(/\s+/g, ' ').trim().slice(0, 600);

/* MailMap JSON: one map per proposed cluster, threads in extension shape, scanner candidates as
   unconfirmed message candidates. Audit results ride along under `orderAudit` (split per map during import). */
function buildExport(o, r, clusters, alerts, drafts, generatedAt, { MM, MMExtract, mapIdFor, inputName }) {
  const db = MM.emptyDb();
  db.settings.selfEmails = [o.account];
  const byKey = new Map(r.threads.map((t) => [t.key, t]));
  const attById = new Map(r.attachments.map((a) => [a.id, a]));
  const maps = [];
  clusters.forEach((c, i) => {
    const map = { id: mapIdFor(c.id), name: String(c.label).slice(0, 60), color: MM.COLORS[i % MM.COLORS.length],
      rules: { domains: [], keywords: c.anchors.ids.slice(0, 5) }, account: o.account, createdAt: generatedAt };
    db.maps.push(map); maps.push({ mapId: map.id, cluster: c });
    for (const k of c.threadKeys) {
      const t = byKey.get(k);
      MM.addThreadToMap(db, {
        key: t.key, subject: t.subject, source: t.source || 'mbox', account: t.account, url: null,
        participants: t.participants.map((p) => ({ email: p.email, name: p.name || '' })),
        messages: t.messages.map((m) => {
          const cands = o.strict || !m.text ? [] : MMExtract.extract(m.text, m.date, { fromName: m.fromName || '' });
          return { id: m.messageId || m.id, from: m.from, fromName: m.fromName, date: m.date,
            snippet: o.strict ? undefined : snippetOf(m.text || m.snippet) || undefined, cands: cands.length ? cands : undefined,
            attachments: (m.attachments || []).map((x) => { const a = attById.get(x.id) || x; return { filename: a.filename, mimeType: a.mimeType, sizeBytes: a.sizeBytes, extractionStatus: a.extractionStatus }; }) };
        }),
      }, map.id, 'audit');
    }
  });
  if (o.strict) for (const t of Object.values(db.threads)) for (const m of t.messages) { delete m.snippet; delete m.cands; delete m.refs; }
  for (const t of Object.values(db.threads)) { t.addedAt = generatedAt; t.updatedAt = generatedAt; }
  db.settings.lastMapId = maps[0] ? maps[0].mapId : null;
  db.orderAudit = {
    schema: 'mailmap-order-audit/1', tool: 'audit_order', generatedAt, now: o.now, account: o.account, strict: o.strict, input: inputName,
    status: 'suggestions', // nothing here is confirmed; the user confirms in MailMap
    clusters: maps.map(({ mapId, cluster }) => ({ mapId, id: cluster.id, status: cluster.status, label: cluster.label, threadKeys: cluster.threadKeys, anchors: cluster.anchors,
      evidence: cluster.evidence.map((e) => ({ a: e.a, b: e.b, score: Math.round(e.score * 100) / 100, reasons: e.reasons })) })),
    unclustered: r.threads.filter((t) => !clusters.some((c) => c.threadKeys.includes(t.key))).map((t) => ({ key: t.key, subject: o.strict ? undefined : t.subject })),
    alerts, drafts: drafts.drafts, draftFailures: drafts.failures,
    attachments: r.attachments.map((a) => ({ id: a.id, threadKey: a.threadKey, messageId: a.messageId, filename: a.filename, mimeType: a.mimeType, sizeBytes: a.sizeBytes, extractionStatus: a.extractionStatus })),
    warnings: r.errors.map((e) => ({ severity: e.severity, code: e.code, message: e.message, input: e.input })),
  };
  return { db, maps };
}

return { buildExport };
});

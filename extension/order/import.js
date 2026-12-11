/* Local file preview and import for the Full Map viewer. */
(function () {
  'use strict';
  const limit = 64 * 1024 * 1024;
  const tr = (k, p) => (typeof MMi18n === 'object' && MMi18n ? MMi18n.t(k, p) : k.replace(/\{(\w+)\}/g, (m, n) => (p && n in p ? p[n] : m)));

  async function pdfText(bytes) {
    const r = await MMOrderPDF.extractPdf(bytes);
    return r && r.status === 'encrypted' ? { encrypted: true } : r;
  }

  async function preview(files, account) {
    if (!files.length || files.some(f => !/\.(eml|mbox)$/i.test(f.name))) throw new Error(tr('Select .eml or .mbox files from one mailbox.'));
    if (files.reduce((n, f) => n + f.size, 0) > limit) throw new Error(tr('Select up to 64 MB of mail at a time.'));
    const inputs = [];
    for (const f of files) inputs.push({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) });
    const opts = typeof MMOrderAttachments === 'object' && MMOrderAttachments
      ? { account, attachmentExtractor: (b, m) => MMOrderAttachments.extract(b, m) }
      : { account, pdfExtractor: pdfText };
    const data = await MMOrderIngest.ingest(inputs, opts);
    if (!data.threads.length) throw new Error(tr('No readable email conversations found.'));
    const { clusters } = MMOrderCluster.proposeClusters(data, { minClusterSize: 1 });
    return { data, clusters, account };
  }

  async function build(preview, cluster) {
    const { account, data } = preview;
    const keys = new Set(cluster.threadKeys);
    const scoped = { threads: data.threads.filter(t => keys.has(t.key)), attachments: data.attachments.filter(a => keys.has(a.threadKey)), errors: data.errors };
    const generatedAt = new Date().toISOString();
    const now = generatedAt.slice(0, 10);
    const { alerts } = MMOrderDrift.detectDrift(scoped, { account });
    const drafts = MMOrderDrafts.buildDrafts(scoped, { account, alerts, now });
    // Separate disconnected groups that happen to share the same reference.
    const duplicateId = preview.clusters.some(c => c !== cluster && c.id === cluster.id);
    const identity = duplicateId ? JSON.stringify([account, cluster.threadKeys.slice().sort()]) : cluster.id;
    const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(identity));
    const id = 'map_audit_' + Array.from(new Uint8Array(digest).slice(0, 6), v => v.toString(16).padStart(2, '0')).join('');
    return MMOrderExport.buildExport({ account, now, strict: false }, scoped, [cluster], alerts, drafts, generatedAt,
      { MM, MMExtract, mapIdFor: () => id, inputName: 'Order email import' }).db;
  }
  globalThis.MMOrderImport = { preview, build };
})();

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    const fs = require('fs');
    const path = require('path');
    const vm = require('vm');
    let scannerLib = null;
    const loadScanner = () => {
      if (scannerLib) return scannerLib;
      const ctx = { console, localStorage: undefined };
      ctx.self = ctx;
      vm.createContext(ctx);
      for (const f of ['core.js', 'scan.js']) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx, { filename: f });
      }
      scannerLib = { MM: ctx.MM, MMScan: ctx.MMScan };
      return scannerLib;
    };
    module.exports = factory(
      require('./contract'),
      require('../order/attachments'),
      require('../order/cluster'),
      loadScanner
    );
  } else {
    root.MMSyncStage1 = factory(
      root.MMSyncContract,
      root.MMOrderAttachments,
      root.MMOrderCluster,
      () => root
    );
  }
})(globalThis, function (Contract, Attachments, ClusterFactory, loadScanner) {
'use strict';

function getClusterApi() {
  if (typeof ClusterFactory === 'function') return ClusterFactory(loadScanner);
  return ClusterFactory;
}

function createStage1State() {
  return { accounts: {} };
}

function getAccountState(state, account) {
  const st = state && state.accounts ? state : createStage1State();
  if (!st.accounts[account]) {
    st.accounts[account] = {
      cursor: null,
      threads: {},
      attachments: {},
      excluded: {},
      clusters: [],
      unclustered: [],
    };
  }
  return st.accounts[account];
}

function withExtractedAttachments(thread, attachmentMap) {
  return Object.assign({}, thread, {
    messages: (thread.messages || []).map((m) => Object.assign({}, m, {
      attachments: (m.attachments || []).map((r) => {
        const a = attachmentMap[r.id];
        return a ? Object.assign({}, r, { extractedText: a.extractedText || null, extractionStatus: a.extractionStatus }) : r;
      }),
    })),
  });
}

async function resolveThreadAttachments(adapter, account, thread, nextAtts, opts) {
  const outMessages = [];
  for (const m of thread.messages || []) {
    const refs = [];
    for (const r of m.attachments || []) {
      const existing = !opts.refreshAttachments ? nextAtts[r.id] : null;
      if (opts.strict) {
        const stripped = {
          id: r.id,
          account,
          threadKey: thread.key,
          messageId: m.messageId || m.id,
          filename: r.filename,
          mimeType: r.mimeType,
          sizeBytes: r.sizeBytes || 0,
          extractedText: null,
          extractionStatus: 'stripped',
        };
        nextAtts[r.id] = stripped;
        refs.push({ id: r.id, filename: r.filename, mimeType: r.mimeType, sizeBytes: r.sizeBytes || 0, extractionStatus: 'stripped' });
        continue;
      }
      let att = existing && existing.extractionStatus === 'ok' ? existing : null;
      if (!att) {
        try {
          att = await adapter.getAttachment(account, m.id, r.attachmentId || r.id, {
            threadKey: thread.key,
            filename: r.filename,
            mimeType: r.mimeType,
            sizeBytes: r.sizeBytes,
            maxAttachmentBytes: opts.maxAttachmentBytes,
            maxTextChars: opts.maxTextChars,
            ocrExtractor: opts.ocrExtractor,
          });
        } catch (err) {
          att = {
            id: r.id,
            account,
            threadKey: thread.key,
            messageId: m.messageId || m.id,
            filename: r.filename,
            mimeType: r.mimeType,
            sizeBytes: r.sizeBytes || 0,
            extractedText: null,
            extractionStatus: 'unsupported',
            error: Contract.toSyncError(err),
          };
        }
        if (att) {
          att = Object.assign({
            id: r.id,
            account,
            threadKey: thread.key,
            messageId: m.messageId || m.id,
            filename: r.filename,
            mimeType: r.mimeType,
            sizeBytes: r.sizeBytes || 0,
            extractedText: null,
            extractionStatus: 'unsupported',
          }, att);
        }
      }
      nextAtts[r.id] = att;
      refs.push({
        id: att.id,
        attachmentId: r.attachmentId,
        filename: att.filename,
        mimeType: att.mimeType,
        sizeBytes: att.sizeBytes,
        extractionStatus: att.extractionStatus,
      });
    }
    outMessages.push(Object.assign({}, m, { attachments: refs }));
  }
  return Object.assign({}, thread, { messages: outMessages });
}

async function syncAndCluster(adapter, account, state, opts = {}) {
  Contract.assertNoSendMethod(adapter);
  const acct = Contract.normEmail(account || (adapter && adapter.account));
  const st = state && state.accounts ? state : createStage1State();
  if (!acct) {
    return {
      ok: false,
      account: acct,
      nextCursor: null,
      state: st,
      clusters: [],
      unclustered: [],
      excluded: [],
      aiCalls: 0,
      error: Contract.syncError('auth_required', 'Target account is required'),
    };
  }

  const acctState = getAccountState(st, acct);
  const prevCursor = acctState.cursor;
  const syncRes = await Contract.syncIncremental(adapter, acct, prevCursor, {
    query: opts.query,
    limit: opts.limit,
    strict: !!opts.strict,
  });

  if (!syncRes.ok) {
    return {
      ok: false,
      account: acct,
      nextCursor: prevCursor,
      state: st,
      clusters: acctState.clusters,
      unclustered: acctState.unclustered,
      excluded: Object.values(acctState.excluded),
      aiCalls: 0,
      error: syncRes.error,
    };
  }

  // Validate per-account isolation before committing synced threads to state
  for (const t of syncRes.threads || []) {
    if (!t || Contract.normEmail(t.account) !== acct) {
      return {
        ok: false,
        account: acct,
        nextCursor: prevCursor,
        state: st,
        clusters: acctState.clusters,
        unclustered: acctState.unclustered,
        excluded: Object.values(acctState.excluded),
        aiCalls: 0,
        error: Contract.syncError('account_mismatch', 'Synced thread account does not match requested account'),
      };
    }
  }

  const nextThreads = Object.assign({}, acctState.threads);
  const nextAtts = Object.assign({}, acctState.attachments);
  for (const t of syncRes.threads || []) {
    const updatedThread = await resolveThreadAttachments(adapter, acct, t, nextAtts, opts);
    nextThreads[t.key] = opts.strict ? Contract.stripThreadForStrict(updatedThread) : updatedThread;
  }

  const { MMScan } = loadScanner();
  const Cluster = getClusterApi();
  const candidates = [];
  const excluded = {};
  for (const key of Object.keys(nextThreads).sort()) {
    const t = nextThreads[key];
    if (opts.strict) {
      candidates.push(t);
      continue;
    }
    const check = MMScan.isNoiseThread(withExtractedAttachments(t, nextAtts), [acct]);
    if (check.noise) excluded[key] = { account: acct, key, reason: check.reason || 'noise' };
    else candidates.push(t);
  }

  const acctAttsList = Object.values(nextAtts);
  const clusterRes = Cluster.proposeClusters(
    { threads: candidates, attachments: acctAttsList },
    { selfEmails: [acct], minScore: opts.minScore, minClusterSize: opts.minClusterSize }
  );

  acctState.cursor = syncRes.nextCursor || prevCursor;
  acctState.threads = nextThreads;
  acctState.attachments = nextAtts;
  acctState.excluded = excluded;
  acctState.clusters = clusterRes.clusters;
  acctState.unclustered = clusterRes.unclustered;

  const attachmentCoverage = Attachments && typeof Attachments.formatCoverage === 'function'
    ? Attachments.formatCoverage(acctAttsList)
    : null;

  return {
    ok: true,
    account: acct,
    nextCursor: acctState.cursor,
    state: st,
    clusters: clusterRes.clusters,
    unclustered: clusterRes.unclustered,
    excluded: Object.values(excluded),
    attachmentCoverage,
    aiCalls: 0,
  };
}

return { createStage1State, syncAndCluster };
});

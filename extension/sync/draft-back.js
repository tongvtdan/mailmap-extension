(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./contract'), require('../../companion/drafts'));
  } else {
    root.MMSyncDraftBack = factory(root.MMSyncContract, root.MMOrderDrafts);
  }
})(globalThis, function (Contract, Drafts) {
'use strict';

const PROVIDER_MODES = {
  gmail: 'gmail-draft',
  outlook: 'outlook-draft',
  imap: 'imap-draft',
  'unified-api': 'unified-draft',
};

function modeForProvider(provider) {
  return PROVIDER_MODES[provider] || 'sync-draft';
}

async function deliverFollowUpDraft(syncAdapter, draft, opts = {}) {
  const mode = opts.mode || (syncAdapter && modeForProvider(syncAdapter.provider)) || 'sync-draft';
  if (!syncAdapter || typeof syncAdapter !== 'object') {
    return { ok: false, mode, error: 'unknown_adapter' };
  }
  try {
    Contract.assertNoSendMethod(syncAdapter);
  } catch (e) {
    return { ok: false, mode, error: 'adapter_may_send', message: e.message };
  }
  const deliveryAdapter = Drafts.createSyncDraftAdapter(mode, syncAdapter, opts);
  return Drafts.deliverDraftAsync(draft, deliveryAdapter, {
    account: (draft && draft.account) || opts.account,
  });
}

async function tagClusterThreads(syncAdapter, account, cluster, labelName) {
  if (!syncAdapter || typeof syncAdapter.applyLabel !== 'function') {
    return { ok: false, applied: [], failed: [], error: Contract.syncError('unsupported', 'Adapter does not support applyLabel') };
  }
  try {
    Contract.assertNoSendMethod(syncAdapter);
  } catch (e) {
    return { ok: false, applied: [], failed: [], error: Contract.syncError('unsupported', e.message) };
  }
  const acct = Contract.normEmail(account);
  if (cluster && cluster.account) {
    const check = Contract.verifyAccount(acct, cluster.account);
    if (!check.ok) return { ok: false, applied: [], failed: [], error: check.error };
  }
  const applied = [];
  const failed = [];
  for (const threadKey of (cluster && cluster.threadKeys) || []) {
    try {
      const r = await syncAdapter.applyLabel(acct, threadKey, labelName);
      if (r && r.ok) applied.push(threadKey);
      else failed.push({ threadKey, error: (r && r.error) || Contract.syncError('provider_error', 'applyLabel failed') });
    } catch (e) {
      failed.push({ threadKey, error: Contract.toSyncError(e) });
    }
  }
  return {
    ok: failed.length === 0,
    account: acct,
    labelName,
    applied,
    failed,
  };
}

return { PROVIDER_MODES, modeForProvider, deliverFollowUpDraft, tagClusterThreads };
});

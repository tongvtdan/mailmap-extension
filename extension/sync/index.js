(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('./contract'),
      require('./gmail'),
      require('./outlook'),
      require('./unified'),
      require('./imap'),
      require('./stage1'),
      require('./draft-back')
    );
  } else {
    root.MMSync = factory(
      root.MMSyncContract,
      root.MMSyncGmail,
      root.MMSyncOutlook,
      root.MMSyncUnified,
      root.MMSyncImap,
      root.MMSyncStage1,
      root.MMSyncDraftBack
    );
  }
})(globalThis, function (contract, gmail, outlook, unified, imap, stage1, draftBack) {
'use strict';

return {
  contract,
  gmail,
  outlook,
  unified,
  imap,
  stage1,
  draftBack,
  SYNC_ERROR_CODES: contract.SYNC_ERROR_CODES,
  assertNoSendMethod: contract.assertNoSendMethod,
  verifyAccount: contract.verifyAccount,
  syncIncremental: contract.syncIncremental,
  createStage1State: stage1.createStage1State,
  syncAndCluster: stage1.syncAndCluster,
  modeForProvider: draftBack.modeForProvider,
  deliverFollowUpDraft: draftBack.deliverFollowUpDraft,
  tagClusterThreads: draftBack.tagClusterThreads,
  createGmailAdapter: gmail.createGmailAdapter,
  createOutlookGraphAdapter: outlook.createOutlookGraphAdapter,
  createUnifiedApiAdapter: unified.createUnifiedApiAdapter,
  createImapAdapter: imap.createImapAdapter,
};
});

/* Follow-up draft generation for the AI Order Companion (R5).
   Builds editable FollowUpDrafts for unresolved spec-drift alerts (companion/drift.js),
   open questions the account owner is still waiting on, and overdue commitments.
   Drafts are suggestions only. Nothing here sends mail, opens a network connection,
   or writes to Gmail: delivery adapters only format a draft (mailto URI, JSON, plain text).

   FollowUpDraft = {
     id, account, kind: 'drift' | 'question' | 'overdue', sourceId, status: 'draft',
     to: string[], subject, body,                  // body is plain text the user edits
     threadKey, inReplyTo,                         // source thread and message to reply to
     evidence: [{ quote, threadKey, messageId, attachmentId, filename, date }],
     delivery: { adapters: string[], status: 'not_delivered' }   // adapter hook
   }
   DraftFailure = { ok: false, kind, sourceId, code: 'missing_recipient' | 'missing_thread' | 'missing_message', message }
   DraftDeliveryAdapter = { name, supportsSend: false, deliver(draft, context) -> { ok, mode, target?, error? } } */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { detectDrift } = require('./drift');

let extractLib = null;
function loadExtractor() {
  if (extractLib) return extractLib;
  const ctx = { console }; ctx.self = ctx; vm.createContext(ctx);
  for (const f of ['dates.js', 'extract.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'extension', f), 'utf8'), ctx, { filename: f });
  extractLib = ctx.MMExtract;
  return extractLib;
}

module.exports = require('../extension/order/drafts')(loadExtractor, detectDrift);

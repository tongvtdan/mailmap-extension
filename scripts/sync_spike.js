#!/usr/bin/env node
/* MailSyncAdapter verification spike CLI (Wave 1 / T1).
   Reads credentials ONLY from environment variables; never persists or logs secrets.
   Never sends mail; --create-test-draft saves a Drafts-folder draft only.

   Env vars:
     MAILMAP_GMAIL_TOKEN
     MAILMAP_GRAPH_TOKEN
     MAILMAP_UNIFIED_TOKEN (optional MAILMAP_UNIFIED_URL)
     MAILMAP_IMAP_HOST, MAILMAP_IMAP_PORT, MAILMAP_IMAP_USER, MAILMAP_IMAP_PASS or MAILMAP_IMAP_TOKEN

   Usage:
     node scripts/sync_spike.js --provider <gmail|outlook|unified|imap> --account <email>
       [--query <q>] [--limit <n>] [--cursor <c>] [--strict] [--verify-delta] [--create-test-draft] [--to <email>] [--redact] */
'use strict';

const Sync = require('../extension/sync');
const Attachments = require('../extension/order/attachments');

function parseArgs(argv) {
  const out = { limit: 10, strict: false, verifyDelta: false, createTestDraft: false, redact: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') return { help: true };
    if (a === '--strict') { out.strict = true; continue; }
    if (a === '--verify-delta') { out.verifyDelta = true; continue; }
    if (a === '--create-test-draft') { out.createTestDraft = true; continue; }
    if (a === '--redact') { out.redact = true; continue; }
    const eq = a.indexOf('=');
    const k = eq > 0 ? a.slice(0, eq) : a;
    const take = () => {
      if (eq > 0) return a.slice(eq + 1);
      if (i + 1 >= argv.length) throw new Error(`${k} requires a value`);
      return argv[++i];
    };
    if (k === '--provider') out.provider = take().toLowerCase();
    else if (k === '--account') out.account = take();
    else if (k === '--query') out.query = take();
    else if (k === '--cursor') out.cursor = take();
    else if (k === '--to') out.to = take();
    else if (k === '--limit') {
      const n = Number(take());
      if (!Number.isFinite(n) || n <= 0) throw new Error('--limit must be a positive integer');
      out.limit = Math.floor(n);
    } else {
      throw new Error(`Unknown argument ${k}`);
    }
  }
  return out;
}

function createAdapterFromEnv(provider, account, env = process.env, extra = {}) {
  if (provider === 'gmail') {
    const token = env.MAILMAP_GMAIL_TOKEN;
    if (!token) throw new Error('Missing MAILMAP_GMAIL_TOKEN environment variable');
    return Sync.createGmailAdapter(Object.assign({ account, token }, extra));
  }
  if (provider === 'outlook') {
    const token = env.MAILMAP_GRAPH_TOKEN;
    if (!token) throw new Error('Missing MAILMAP_GRAPH_TOKEN environment variable');
    return Sync.createOutlookGraphAdapter(Object.assign({ account, token }, extra));
  }
  if (provider === 'unified' || provider === 'unified-api') {
    const token = env.MAILMAP_UNIFIED_TOKEN;
    if (!token) throw new Error('Missing MAILMAP_UNIFIED_TOKEN environment variable');
    return Sync.createUnifiedApiAdapter(Object.assign({
      account,
      token,
      baseUrl: env.MAILMAP_UNIFIED_URL || undefined,
    }, extra));
  }
  if (provider === 'imap') {
    const host = env.MAILMAP_IMAP_HOST;
    const password = env.MAILMAP_IMAP_PASS;
    const xoauth2Token = env.MAILMAP_IMAP_TOKEN;
    if (!host) throw new Error('Missing MAILMAP_IMAP_HOST environment variable');
    if (!password && !xoauth2Token) throw new Error('Missing MAILMAP_IMAP_PASS or MAILMAP_IMAP_TOKEN environment variable');
    return Sync.createImapAdapter(Object.assign({
      account,
      host,
      port: env.MAILMAP_IMAP_PORT ? Number(env.MAILMAP_IMAP_PORT) : 993,
      tls: env.MAILMAP_IMAP_TLS !== 'false',
      user: env.MAILMAP_IMAP_USER || account,
      password,
      xoauth2Token,
      draftsMailbox: env.MAILMAP_IMAP_DRAFTS || 'Drafts',
    }, extra));
  }
  throw new Error(`Unsupported provider "${provider}" (expected gmail, outlook, unified, or imap)`);
}

async function runSpike(args, env = process.env, extra = {}) {
  if (!args.provider) throw new Error('--provider is required');
  if (!args.account) throw new Error('--account is required');
  const adapter = createAdapterFromEnv(args.provider, args.account, env, extra);
  Sync.assertNoSendMethod(adapter);

  try {
    const syncRes = await Sync.syncIncremental(adapter, args.account, args.cursor || null, {
      query: args.query,
      limit: args.limit,
      strict: !!args.strict,
    });
    if (!syncRes.ok) {
      if (args.redact) {
        return {
          ok: false,
          provider: adapter.provider,
          account: '<redacted-account>',
          redacted: true,
          cursorPresent: !!syncRes.nextCursor,
          errorCode: (syncRes.error && syncRes.error.code) || 'provider_error',
        };
      }
      return { ok: false, provider: adapter.provider, account: args.account, nextCursor: syncRes.nextCursor, error: syncRes.error };
    }

    let deltaCheck = null;
    if (args.verifyDelta && syncRes.nextCursor) {
      const deltaRes = await Sync.syncIncremental(adapter, args.account, syncRes.nextCursor, {
        query: args.query,
        limit: args.limit,
        strict: !!args.strict,
      });
      deltaCheck = {
        ok: !!deltaRes.ok,
        updatedThreadsCount: Array.isArray(deltaRes.threads) ? deltaRes.threads.length : 0,
        cursorPreservedOrAdvanced: !!deltaRes.nextCursor,
      };
      if (!deltaRes.ok && deltaRes.error) deltaCheck.errorCode = deltaRes.error.code || 'provider_error';
    }

    const attachmentResults = [];
    for (const t of syncRes.threads.slice(0, 5)) {
      for (const m of (t.messages || [])) {
        for (const a of (m.attachments || []).slice(0, 3)) {
          if (args.strict) {
            attachmentResults.push({ filename: a.filename, mimeType: a.mimeType, extractionStatus: 'stripped' });
            continue;
          }
          try {
            const fullAtt = await adapter.getAttachment(args.account, m.id, a.attachmentId || a.id, {
              threadKey: t.key,
              filename: a.filename,
              mimeType: a.mimeType,
              sizeBytes: a.sizeBytes,
            });
            attachmentResults.push({
              filename: fullAtt.filename,
              mimeType: fullAtt.mimeType,
              extractionStatus: fullAtt.extractionStatus,
              chars: fullAtt.extractedText ? fullAtt.extractedText.length : 0,
            });
          } catch (e) {
            attachmentResults.push({ filename: a.filename, extractionStatus: 'error', error: Sync.contract.toSyncError(e) });
          }
        }
      }
    }

    let draftResult = null;
    if (args.createTestDraft) {
      const targetThread = syncRes.threads[0];
      draftResult = await adapter.createDraft(args.account, {
        to: args.to || args.account,
        subject: targetThread ? `Re: ${targetThread.subject || 'Order audit check'}` : 'MailMap Spike Verification Draft',
        threadKey: targetThread ? targetThread.key : undefined,
        body: 'Verification draft created by scripts/sync_spike.js (Drafts folder only, never sent).',
      });
    }

    if (args.redact) {
      return {
        ok: true,
        provider: adapter.provider,
        account: '<redacted-account>',
        redacted: true,
        strict: !!args.strict,
        threadsCount: syncRes.threads.length,
        cursorPresent: !!syncRes.nextCursor,
        deltaCheck,
        attachmentCoverage: Attachments.formatCoverage(attachmentResults),
        draftCreated: !!(draftResult && draftResult.ok),
        supportsSend: false,
      };
    }

    return {
      ok: true,
      provider: adapter.provider,
      account: args.account,
      strict: !!args.strict,
      threadsCount: syncRes.threads.length,
      nextCursor: syncRes.nextCursor,
      deltaCheck,
      attachmentCoverage: Attachments.formatCoverage(attachmentResults),
      draftResult,
    };
  } finally {
    await adapter.disconnect(args.account);
  }
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`sync_spike: ${e.message}\n`);
    process.exit(2);
  }
  if (args.help) {
    process.stdout.write('Usage: node scripts/sync_spike.js --provider <gmail|outlook|unified|imap> --account <email> [--query <q>] [--limit <n>] [--cursor <c>] [--strict] [--verify-delta] [--create-test-draft] [--to <email>] [--redact]\n');
    process.exit(0);
  }
  try {
    const summary = await runSpike(args, process.env);
    process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
    process.exit(summary.ok ? 0 : 1);
  } catch (e) {
    const code = /Missing |Unsupported provider|--provider|--account/.test(e.message) ? 2 : 1;
    process.stderr.write(`sync_spike: ${e.message}\n`);
    process.exit(code);
  }
}

if (require.main === module) main();

module.exports = { parseArgs, createAdapterFromEnv, runSpike };

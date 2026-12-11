// Headless verification for the Microsoft Office.js Outlook Add-in manifest,
// MMCompanion bridge (account isolation, ID resolution, PRD-strict, XSS & URL allowlist),
// and strict no-auto-send guarantees (Wave 3 / T7).
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const MMCompanion = require('../extension/order/companion-bridge');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok  - ' + name);
}

test('outlook-addin/manifest.xml enforces ReadItem least privilege, MinVersion 1.13, NAA WebApplicationInfo, and zero Mail.Send', () => {
  const manifest = fs.readFileSync(path.resolve('outlook-addin/manifest.xml'), 'utf8');
  const taskpaneJs = fs.readFileSync(path.resolve('outlook-addin/taskpane.js'), 'utf8');
  const taskpaneHtml = fs.readFileSync(path.resolve('outlook-addin/taskpane.html'), 'utf8');

  assert.match(manifest, /<\?xml\s+version="1\.0"/);
  assert.match(manifest, /<OfficeApp\b[^>]*xsi:type="MailApp"/);
  assert.match(manifest, /xsi:type="VersionOverridesV1_1"/);
  assert.match(manifest, /<bt:Sets\s+DefaultMinVersion="1\.13">/);
  assert.match(manifest, /<ExtensionPoint\s+xsi:type="MessageReadCommandSurface">/);
  assert.match(manifest, /<SupportsPinning>true<\/SupportsPinning>/);
  assert(!/<TaskpaneId\b/i.test(manifest), 'TaskpaneId is unsupported on MailApp ShowTaskpane');
  assert.match(manifest, /<bt:Image\s+id="Icon80"\s+DefaultValue="https:\/\/[^"]+\/128\.png"\s*\/>/);
  assert.match(manifest, /<WebApplicationInfo>[\s\S]*?<Scopes>[\s\S]*?<Scope>Mail\.Read<\/Scope>/);
  assert.match(manifest, /<Permissions>ReadItem<\/Permissions>/);
  assert(!/<Permissions>ReadWriteMailbox<\/Permissions>/i.test(manifest), 'ReadWriteMailbox must not be requested');

  const urls = [...manifest.matchAll(/DefaultValue="(https?:\/\/[^"]+)"/g)].map((m) => m[1]);
  assert(urls.length >= 4, 'manifest must declare HTTPS resource URLs');
  for (const u of urls) assert(u.startsWith('https://'), `URL must use https://, got ${u}`);

  // Balanced XML tag check
  const stripped = manifest.replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const stack = [];
  for (const m of stripped.matchAll(/<\/?([A-Za-z_][\w:.-]*)(?:\s[^<>]*?)?\s*(\/?)>/g)) {
    const isClose = m[0].startsWith('</');
    const isSelf = m[2] === '/';
    const tag = m[1];
    if (isSelf) continue;
    if (!isClose) stack.push(tag);
    else {
      const top = stack.pop();
      assert.strictEqual(top, tag, `Mismatched XML closing tag: expected ${top}, got ${tag}`);
    }
  }
  assert.strictEqual(stack.length, 0, 'Unclosed XML tags remain: ' + stack.join(', '));

  // No auto-send permissions or API calls in manifest or taskpane
  for (const text of [manifest, taskpaneJs]) {
    assert(!/\bMail\.Send\b/i.test(text), 'Mail.Send permission must not appear');
    assert(!/\bgmail\.send\b/i.test(text), 'gmail.send scope must not appear');
    assert(!/\.sendMail\s*\(/i.test(text), 'Graph sendMail invocation must not appear');
  }
  assert.match(taskpaneJs, /const supportsSend = false;/);
  const scriptTags = [...taskpaneHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert(scriptTags.length >= 2, 'taskpane.html must include bridge and taskpane scripts');
  for (const [, attrs, body] of scriptTags) {
    assert.match(attrs, /\bsrc="/i, 'every script tag must load an external src');
    assert.strictEqual(body.trim(), '', 'taskpane.html must not contain inline scripts');
  }
  assert(!/\bstyle\s*=/i.test(taskpaneHtml), 'taskpane.html must not contain inline style attributes');
  assert(!/\bstyle\s*=/i.test(taskpaneJs), 'taskpane.js must not emit inline style attributes');
});

test('MMCompanion.resolveOrderContext matches threadKey, conversationId, and internetMessageId without subject matching', () => {
  const db = {
    settings: { lastMapId: 'map_rfq' },
    maps: [
      { id: 'map_rfq', name: 'RFQ-2502 Bracket <img src=x>', account: 'ana@northbend-mfg.example' },
    ],
    threads: {
      'outlook:conv_900': {
        key: 'outlook:conv_900',
        conversationId: 'conv_900',
        account: 'ana@northbend-mfg.example',
        subject: 'RFQ-2502 Finish Revision',
        mapIds: ['map_rfq'],
        messages: [{ id: 'm1', messageId: '<Msg-Alpha@northbend-mfg.example>' }],
      },
    },
    orderAudit: {
      map_rfq: {
        coverage: 'Readable attachments: 1 of 2 (1 ocr_needed)',
        alerts: [
          { id: 'a1', type: 'tolerance_conflict', severity: 'high', status: 'open', values: ['±0.05mm', '±0.15mm'] },
          { id: 'a2', type: 'finish_conflict', severity: 'medium', status: 'acknowledged', values: ['matte', 'gloss'] },
        ],
        drafts: [
          { id: 'd1', kind: 'drift', status: 'draft', subject: 'Re: Tolerance' },
          { id: 'd2', kind: 'overdue', status: 'dismissed', subject: 'Dismissed' },
        ],
      },
    },
  };

  for (const q of [
    { account: 'ANA@northbend-mfg.example', threadKey: 'outlook:conv_900' },
    { account: 'ana@northbend-mfg.example', conversationId: 'conv_900' },
    { account: 'ana@northbend-mfg.example', internetMessageId: 'msg-alpha@northbend-mfg.example' },
  ]) {
    const r = MMCompanion.resolveOrderContext(db, q, { strict: false });
    assert.strictEqual(r.matched, true);
    assert.strictEqual(r.mapId, 'map_rfq');
    assert.strictEqual(r.openRiskCount, 1);
    assert.strictEqual(r.highRiskCount, 1);
    assert.strictEqual(r.draftCount, 1);
    assert.strictEqual(r.hasCoverageGap, true);
    assert.deepStrictEqual(r.openRisks[0].values, ['±0.05mm', '±0.15mm']);
  }

  // Never match by subject text alone
  const subjOnly = MMCompanion.resolveOrderContext(db, { account: 'ana@northbend-mfg.example', subject: 'RFQ-2502 Finish Revision' });
  assert.strictEqual(subjOnly.matched, false);
  assert.strictEqual(subjOnly.reason, 'unmapped');

  // Unmapped ID
  const unknown = MMCompanion.resolveOrderContext(db, { account: 'ana@northbend-mfg.example', conversationId: 'conv_other' });
  assert.strictEqual(unknown.matched, false);
  assert.strictEqual(unknown.reason, 'unmapped');
});

test('MMCompanion enforces strict account_mismatch isolation and PRD-strict redaction', () => {
  const db = {
    settings: {},
    maps: [{ id: 'mA', name: 'Secret PO-101', account: 'ana@northbend-mfg.example' }],
    threads: {
      'outlook:conv_shared': {
        key: 'outlook:conv_shared',
        conversationId: 'conv_shared',
        account: 'ana@northbend-mfg.example',
        mapIds: ['mA'],
        messages: [{ id: 'm1', messageId: '<id1@northbend-mfg.example>' }],
      },
    },
    orderAudit: {
      mA: {
        coverage: 'Readable attachments: 0 of 1 (1 encrypted)',
        alerts: [{ id: 'a1', type: 'finish_conflict', severity: 'high', status: 'open', values: ['matte', 'semi-gloss'] }],
        drafts: [{ id: 'd1', kind: 'drift', status: 'draft', subject: 'Chase finish' }],
      },
    },
  };

  // Account B cannot inspect Account A's cluster
  const cross = MMCompanion.resolveOrderContext(db, { account: 'bob@second-factory.example', conversationId: 'conv_shared' });
  assert.strictEqual(cross.matched, false);
  assert.strictEqual(cross.reason, 'account_mismatch');

  // Empty account cannot inspect explicit account-owned thread
  const emptyAcct = MMCompanion.resolveOrderContext(db, { account: '', threadKey: 'outlook:conv_shared' });
  assert.strictEqual(emptyAcct.matched, false);
  assert.strictEqual(emptyAcct.reason, 'account_mismatch');

  // PRD-strict retains counts but redacts text arrays and coverage string
  const strictRes = MMCompanion.resolveOrderContext(db, { account: 'ana@northbend-mfg.example', conversationId: 'conv_shared' }, { strict: true });
  assert.strictEqual(strictRes.matched, true);
  assert.strictEqual(strictRes.strict, true);
  assert.strictEqual(strictRes.openRiskCount, 1);
  assert.strictEqual(strictRes.draftCount, 1);
  assert.strictEqual(strictRes.coverage, '');
  assert.strictEqual(strictRes.hasCoverageGap, false);
  assert.deepStrictEqual(strictRes.openRisks, []);
  assert.deepStrictEqual(strictRes.drafts, []);
});

test('MMCompanion.buildHubDeepLink and escapeHtml reject unsafe URLs and neutralize XSS payloads', () => {
  for (const bad of ['javascript:alert(1)', 'data:text/html,<script>1</script>', 'file:///etc/passwd', 'http://evil.example/viewer.html', '']) {
    assert.strictEqual(MMCompanion.buildHubDeepLink(bad, { mapId: 'm1' }), null, `Unsafe URL must be blocked: ${bad}`);
  }

  const extUrl = MMCompanion.buildHubDeepLink('chrome-extension://abcdef/viewer.html', {
    mapId: 'map_1',
    threadKey: 'th_1',
    messageId: 'm_2',
    view: 'brief',
  });
  assert.strictEqual(extUrl, 'chrome-extension://abcdef/viewer.html?view=brief&thread=th_1&msg=m_2#map_1');

  const httpsUrl = MMCompanion.buildHubDeepLink('https://hub.mailmap.example/viewer.html', {
    mapId: 'map 2',
    threadKey: 'outlook:c1',
    view: 'evil_view',
  });
  assert.strictEqual(httpsUrl, 'https://hub.mailmap.example/viewer.html?view=brief&thread=outlook%3Ac1#map%202');

  const esc = MMCompanion.escapeHtml(`<script>alert("x&y")</script>'`);
  assert(!esc.includes('<') && !esc.includes('>') && !esc.includes('"') && !esc.includes("'"));
  assert.strictEqual(esc, '&lt;script&gt;alert(&quot;x&amp;y&quot;)&lt;/script&gt;&#39;');

  const sanitized = MMCompanion.sanitizeErrorMessage('OAuth Bearer ya29.secret_tok token=abc123');
  assert(!sanitized.includes('secret_tok') && !sanitized.includes('abc123'));
  assert(sanitized.includes('[redacted]'));
});

console.log(`\n${passed} passed, 0 failed`);

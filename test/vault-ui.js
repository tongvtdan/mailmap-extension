// Playwright end-to-end tests for S05 Encrypted Local Vault UI in Standalone Hub (viewer.html).
// Usage: NODE_PATH="$(npm root -g)" node test/vault-ui.js
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const extension = path.resolve('extension');
  const ctx = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 820 },
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-extensions-except=' + extension,
      '--load-extension=' + extension,
    ],
  });

  try {
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));

    // Seed a synthetic map in chrome.storage.local
    await worker.evaluate(async () => {
      await MM.update((db) => {
        Object.assign(db, MM.emptyDb(), { settings: Object.assign(MM.emptyDb().settings, { sampleDismissed: true }) });
        const m = MM.createMap(db, 'PO-9901 Valve', { domains: ['mfg.example'], keywords: ['PO-9901'] });
        m.account = 'ana@mfg.example';
        MM.addThreadToMap(db, {
          key: 'th_valve_1',
          account: 'ana@mfg.example',
          subject: 'PO-9901 Valve Drawing Rev B',
          mapIds: [m.id],
          messages: [{ id: 'm1', from: 'ana@mfg.example', date: '2026-12-01T10:00:00Z', snippet: 'Approved Rev B.' }],
        }, m.id, 'live');
        db.settings.lastMapId = m.id;
      });
    });

    await page.goto(worker.url().replace('background.js', 'viewer.html'));
    await page.waitForSelector('#activeMapHead');
    assert.match(await page.locator('#activeMapHead').innerText(), /PO-9901 Valve/);

    // 1. Open Settings -> short passphrase fails validation
    await page.click('#settingsBtn');
    await page.waitForSelector('#vVaultPass');
    await page.fill('#vVaultPass', 'short');
    await page.click('[data-act="vaultEnable"]');
    await page.waitForSelector('#vVaultErr:not([hidden])');
    assert.match(await page.locator('#vVaultErr').innerText(), /at least 8 characters/i);

    // 2. Enable vault with strong passphrase -> storage is encrypted mailmap-vault/1
    await page.fill('#vVaultPass', 'hub-vault-passphrase');
    await page.click('[data-act="vaultEnable"]');
    await page.waitForSelector('[data-act="vaultLock"]');

    const storedAfterEnable = await worker.evaluate(async () => (await chrome.storage.local.get('mailmap_db_v1')).mailmap_db_v1);
    assert.strictEqual(storedAfterEnable.schema, 'mailmap-vault/1');
    assert.strictEqual(JSON.stringify(storedAfterEnable).includes('PO-9901 Valve'), false, 'plaintext must not remain on disk');

    // 3. Lock vault -> #vaultUnlockCard renders, canvas hides map data, export is blocked
    await page.click('[data-act="vaultLock"]');
    await page.waitForSelector('#vaultUnlockCard');
    assert(!/PO-9901 Valve/.test(await page.locator('#canvas').innerText()), 'locked canvas must hide map data');
    assert(!/PO-9901 Valve/.test(await page.locator('#rail').innerText()), 'locked rail must hide map data');

    await page.click('#exportBtn');
    await page.waitForSelector('#toastRegion .toast-item');
    assert.match(await page.locator('#toastRegion').innerText(), /Unlock the vault before exporting/i);

    // 3b. Background worker syncAlarms / onThread fail safely when locked; sidepanel shows #spVaultUnlockCard
    await worker.evaluate(async () => {
      MM.vault.lock();
      await syncAlarms();
      await onThread(1, null);
    });
    const sp = await ctx.newPage();
    sp.on('pageerror', (err) => errors.push('sidepanel: ' + err.message));
    await sp.goto(worker.url().replace('background.js', 'sidepanel.html'));
    await sp.waitForSelector('#spVaultUnlockCard');
    assert(!/PO-9901 Valve/.test(await sp.locator('#main').innerText()), 'locked sidepanel must hide map data');
    await sp.fill('#spVaultUnlockPass', 'wrong-passphrase');
    await sp.click('[data-act="spVaultUnlock"]');
    await sp.waitForSelector('#spVaultUnlockErr:not([hidden])');
    assert.strictEqual(await sp.locator('#spVaultUnlockCard').count(), 1);
    await sp.fill('#spVaultUnlockPass', 'hub-vault-passphrase');
    await sp.click('[data-act="spVaultUnlock"]');
    await sp.waitForFunction(() => !document.querySelector('#spVaultUnlockCard'));

    // 4. Wrong passphrase keeps vault locked and displays #vaultUnlockErr
    await page.fill('#vaultUnlockPass', 'wrong-passphrase');
    await page.click('[data-act="vaultUnlock"]');
    await page.waitForSelector('#vaultUnlockErr:not([hidden])');
    assert.match(await page.locator('#vaultUnlockErr').innerText(), /Invalid passphrase/i);
    assert.strictEqual(await page.locator('#vaultUnlockCard').count(), 1);

    // 5. Correct passphrase unlocks vault and restores map
    await page.fill('#vaultUnlockPass', 'hub-vault-passphrase');
    await page.click('[data-act="vaultUnlock"]');
    await page.waitForFunction(() => !document.querySelector('#vaultUnlockCard'));
    assert.match(await page.locator('#activeMapHead').innerText(), /PO-9901 Valve/);

    // 5b. Locking vault in Hub immediately locks already-open Side Panel tab
    await page.click('#settingsBtn');
    await page.waitForSelector('[data-act="vaultLock"]');
    await page.click('[data-act="vaultLock"]');
    await page.waitForSelector('#vaultUnlockCard');
    await sp.waitForSelector('#spVaultUnlockCard');
    assert(!/PO-9901 Valve/.test(await sp.locator('#main').innerText()), 'cross-tab lock must hide sidepanel map data');
    await sp.close();
    await page.fill('#vaultUnlockPass', 'hub-vault-passphrase');
    await page.click('[data-act="vaultUnlock"]');
    await page.waitForFunction(() => !document.querySelector('#vaultUnlockCard'));

    // 6. Disable vault via Settings restores plaintext storage cleanly
    await page.click('#settingsBtn');
    await page.waitForSelector('#vVaultDisablePass');
    await page.fill('#vVaultDisablePass', 'hub-vault-passphrase');
    await page.click('[data-act="vaultDisable"]');
    await page.waitForSelector('#vVaultPass');

    const storedAfterDisable = await worker.evaluate(async () => (await chrome.storage.local.get('mailmap_db_v1')).mailmap_db_v1);
    assert.strictEqual(storedAfterDisable.schema, undefined);
    assert.strictEqual(storedAfterDisable.maps[0].name, 'PO-9901 Valve');

    assert.deepStrictEqual(errors, [], 'zero uncaught pageerrors expected: ' + errors.join('; '));
    console.log('VAULT UI OK');
  } finally {
    await ctx.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

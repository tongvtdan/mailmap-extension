/* S05 encrypted local vault tests (WebCrypto AES-256-GCM + PBKDF2-SHA256 + core.js integration).
   Usage: node test/vault.js */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const MMVault = require('../extension/vault');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`ok  - ${name}`);
    passed++;
  } catch (e) {
    console.log(`FAIL- ${name}\n      ${(e && e.stack) || e}`);
    failed++;
  }
}

function makeSandbox() {
  const memStore = {};
  const ctx = {
    console,
    URL,
    TextDecoder,
    TextEncoder,
    Uint8Array,
    crypto: webcrypto,
    setTimeout,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    localStorage: undefined,
    chrome: {
      runtime: { id: 'vault-test-ext' },
      storage: {
        local: {
          get: async (k) => (typeof k === 'string' ? { [k]: memStore[k] } : {}),
          set: async (obj) => Object.assign(memStore, obj),
          remove: async (keys) => { for (const k of [].concat(keys)) delete memStore[k]; },
        },
        onChanged: { addListener: () => {} },
      },
    },
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('extension/vault.js', 'utf8'), ctx);
  vm.runInContext(fs.readFileSync('extension/core.js', 'utf8'), ctx);
  return { ctx, memStore };
}

(async function main() {
  await test('MMVault encrypts with unique IVs, binds schema AAD, and decrypts round-trip', async () => {
    const sample = { version: 1, maps: [{ id: 'm1', name: 'RFQ-2502' }] };
    const keyCtx = await MMVault.createKeyContext('correct-horse-battery');
    const e1 = await MMVault.encrypt(sample, keyCtx);
    const e2 = await MMVault.encrypt(sample, keyCtx);

    assert.strictEqual(e1.schema, MMVault.VAULT_SCHEMA);
    assert.strictEqual(e1.kdf, 'PBKDF2-SHA256');
    assert.strictEqual(e1.alg, 'AES-GCM');
    assert.strictEqual(e1.iterations, MMVault.DEFAULT_ITERATIONS);
    assert.notStrictEqual(e1.iv, e2.iv, 'each encryption must generate a fresh random IV');
    assert.strictEqual(MMVault.isVaultEnvelope(e1), true);

    const out = await MMVault.decrypt(e1, 'correct-horse-battery');
    assert.deepStrictEqual(out, sample);
  });

  await test('MMVault rejects weak passphrases, wrong passphrases, and tampered envelopes', async () => {
    await assert.rejects(
      () => MMVault.createKeyContext('short'),
      (err) => err && err.code === 'vault_weak_passphrase'
    );

    const env = await MMVault.encrypt({ secret: 'tolerance +-0.05mm' }, 'strong-passphrase-1');

    await assert.rejects(
      () => MMVault.decrypt(env, 'wrong-passphrase-1'),
      (err) => err && err.code === 'vault_invalid_passphrase'
    );

    // Tamper ciphertext byte
    const badCt = Buffer.from(env.ct, 'base64');
    badCt[0] ^= 0xff;
    await assert.rejects(
      () => MMVault.decrypt(Object.assign({}, env, { ct: badCt.toString('base64') }), 'strong-passphrase-1'),
      (err) => err && err.code === 'vault_invalid_passphrase'
    );

    // Tamper IV
    const badIv = Buffer.from(env.iv, 'base64');
    badIv[0] ^= 0x01;
    await assert.rejects(
      () => MMVault.decrypt(Object.assign({}, env, { iv: badIv.toString('base64') }), 'strong-passphrase-1'),
      (err) => err && err.code === 'vault_invalid_passphrase'
    );

    // Tamper schema / iterations below minimum
    assert.strictEqual(MMVault.isVaultEnvelope(Object.assign({}, env, { schema: 'wrong/1' })), false);
    assert.strictEqual(MMVault.isVaultEnvelope(Object.assign({}, env, { iterations: 1000 })), false);
    await assert.rejects(
      () => MMVault.decrypt(Object.assign({}, env, { iterations: 1000 }), 'strong-passphrase-1'),
      (err) => err && err.code === 'vault_invalid_envelope'
    );
  });

  await test('core.js MM.vault migrates plaintext -> locked fail-closed -> unlock -> disable -> wipeAll', async () => {
    const { ctx, memStore } = makeSandbox();
    const { MM } = ctx;

    // Seed plaintext DB before enabling vault
    const db = MM.emptyDb();
    const m = MM.createMap(db, 'PO-9012 Chassis');
    m.account = 'ana@mfg.example';
    await MM.save(db);
    assert.strictEqual((await MM.vault.status()).enabled, false);

    // Enable vault: storage replaces plaintext with encrypted envelope
    const stEnabled = await MM.vault.enable('alpha-vault-passphrase');
    assert.strictEqual(stEnabled.enabled, true);
    assert.strictEqual(stEnabled.locked, false);
    assert.strictEqual(MMVault.isVaultEnvelope(memStore.mailmap_db_v1), true);
    assert.strictEqual(JSON.stringify(memStore.mailmap_db_v1).includes('PO-9012 Chassis'), false, 'plaintext must not remain on disk');

    // Lock vault: load and update fail closed without overwriting ciphertext
    MM.vault.lock();
    const stLocked = await MM.vault.status();
    assert.strictEqual(stLocked.available, true);
    assert.strictEqual(stLocked.enabled, true);
    assert.strictEqual(stLocked.locked, true);
    const snapshotBefore = JSON.stringify(memStore.mailmap_db_v1);
    await assert.rejects(() => MM.load(), (e) => e && e.code === 'vault_locked');
    await assert.rejects(() => MM.update((d) => { MM.createMap(d, 'Blocked'); }), (e) => e && e.code === 'vault_locked');
    assert.strictEqual(JSON.stringify(memStore.mailmap_db_v1), snapshotBefore, 'locked write must not alter ciphertext');

    // Wrong passphrase keeps vault locked
    await assert.rejects(() => MM.vault.unlock('wrong-vault-passphrase'), (e) => e && e.code === 'vault_invalid_passphrase');
    assert.strictEqual((await MM.vault.status()).locked, true);

    // Correct passphrase unlocks and restores DB
    const unlocked = await MM.vault.unlock('alpha-vault-passphrase');
    assert.strictEqual(unlocked.maps.length, 1);
    assert.strictEqual(unlocked.maps[0].name, 'PO-9012 Chassis');
    assert.strictEqual((await MM.vault.status()).locked, false);

    // Subsequent writes stay encrypted
    await MM.update((d) => { MM.createMap(d, 'PO-9013 Bracket'); });
    assert.strictEqual(MMVault.isVaultEnvelope(memStore.mailmap_db_v1), true);

    // Disable vault with valid passphrase writes back plaintext DB
    const stDisabled = await MM.vault.disable('alpha-vault-passphrase');
    assert.strictEqual(stDisabled.enabled, false);
    assert.strictEqual(MMVault.isVaultEnvelope(memStore.mailmap_db_v1), false);
    assert.strictEqual((await MM.load()).maps.length, 2);

    // Re-enable, lock, then wipeAll clears ciphertext while preserving PRD-strict
    await MM.vault.enable('alpha-vault-passphrase');
    MM.vault.lock();
    await MM.setPrefs({ strict: true });
    const strictKept = await MM.wipeAll();
    assert.strictEqual(strictKept, true);
    assert.strictEqual(memStore.mailmap_db_v1, undefined);
    assert.strictEqual((await MM.prefs()).strict, true);
    const stWiped = await MM.vault.status();
    assert.strictEqual(stWiped.available, true);
    assert.strictEqual(stWiped.enabled, false);
    assert.strictEqual(stWiped.locked, false);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

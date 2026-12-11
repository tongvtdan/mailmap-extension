/* MailMap S05 encrypted local vault: zero-dependency WebCrypto AES-256-GCM + PBKDF2-SHA256. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMVault = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VAULT_SCHEMA = 'mailmap-vault/1';
  const DEFAULT_ITERATIONS = 310000;
  const MIN_ITERATIONS = 100000;
  const MIN_PASSPHRASE_LENGTH = 8;

  class VaultError extends Error {
    constructor(code, message) {
      super(String(message || code || 'Vault error'));
      this.name = 'VaultError';
      this.code = String(code || 'vault_error');
    }
  }

  function getCrypto() {
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle && typeof globalThis.crypto.getRandomValues === 'function') {
      return globalThis.crypto;
    }
    if (typeof require === 'function') {
      try {
        const nodeCrypto = require('node:crypto');
        if (nodeCrypto && nodeCrypto.webcrypto && nodeCrypto.webcrypto.subtle) return nodeCrypto.webcrypto;
      } catch (e) {}
    }
    throw new VaultError('vault_unsupported', 'WebCrypto API is unavailable in this environment.');
  }

  function utf8Encode(str) {
    if (typeof TextEncoder === 'function') return new TextEncoder().encode(String(str || ''));
    const s = unescape(encodeURIComponent(String(str || '')));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  function utf8Decode(u8) {
    if (typeof TextDecoder === 'function') return new TextDecoder('utf-8', { fatal: true }).decode(u8);
    let s = '';
    for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
    return decodeURIComponent(escape(s));
  }

  function toBase64(u8) {
    if (typeof Buffer === 'function') return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64');
    let bin = '';
    for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
    return btoa(bin);
  }

  function fromBase64(b64) {
    if (typeof b64 !== 'string' || !b64.trim() || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64.trim())) {
      throw new VaultError('vault_invalid_envelope', 'Malformed base64 field in vault envelope.');
    }
    const clean = b64.trim();
    if (typeof Buffer === 'function') {
      const buf = Buffer.from(clean, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function isPlainObj(v) {
    return Boolean(v && typeof v === 'object' && !Array.isArray(v));
  }

  function isNonEmptyBase64(s) {
    return typeof s === 'string' && s.trim().length >= 4 && /^[A-Za-z0-9+/]+={0,2}$/.test(s.trim());
  }

  function isVaultEnvelope(v) {
    return isPlainObj(v)
      && v.schema === VAULT_SCHEMA
      && v.kdf === 'PBKDF2-SHA256'
      && v.alg === 'AES-GCM'
      && Number.isInteger(v.iterations)
      && v.iterations >= MIN_ITERATIONS
      && isNonEmptyBase64(v.salt)
      && isNonEmptyBase64(v.iv)
      && isNonEmptyBase64(v.ct);
  }

  function checkPassphrase(passphrase) {
    if (typeof passphrase !== 'string' || passphrase.length < MIN_PASSPHRASE_LENGTH) {
      throw new VaultError('vault_weak_passphrase', `Passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters.`);
    }
  }

  async function deriveKey(passphrase, saltU8, iterations) {
    checkPassphrase(passphrase);
    const iter = Number.isInteger(iterations) ? iterations : DEFAULT_ITERATIONS;
    if (iter < MIN_ITERATIONS) {
      throw new VaultError('vault_invalid_envelope', `KDF iterations must be at least ${MIN_ITERATIONS}.`);
    }
    const cryptoApi = getCrypto();
    const baseKey = await cryptoApi.subtle.importKey(
      'raw',
      utf8Encode(passphrase),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    return cryptoApi.subtle.deriveKey(
      { name: 'PBKDF2', salt: saltU8, iterations: iter, hash: 'SHA-256' },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function createKeyContext(passphrase, opts = {}) {
    checkPassphrase(passphrase);
    const cryptoApi = getCrypto();
    const iterations = Number.isInteger(opts.iterations) && opts.iterations >= MIN_ITERATIONS
      ? opts.iterations
      : DEFAULT_ITERATIONS;
    const saltU8 = cryptoApi.getRandomValues(new Uint8Array(16));
    const key = await deriveKey(passphrase, saltU8, iterations);
    return { key, salt: toBase64(saltU8), iterations };
  }

  async function encrypt(data, keyCtxOrPassphrase, opts = {}) {
    const cryptoApi = getCrypto();
    const keyCtx = typeof keyCtxOrPassphrase === 'string'
      ? await createKeyContext(keyCtxOrPassphrase, opts)
      : keyCtxOrPassphrase;
    if (!keyCtx || !keyCtx.key || !isNonEmptyBase64(keyCtx.salt) || !Number.isInteger(keyCtx.iterations)) {
      throw new VaultError('vault_locked', 'Valid vault key context or passphrase is required to encrypt.');
    }
    const iv = cryptoApi.getRandomValues(new Uint8Array(12));
    const plaintext = utf8Encode(JSON.stringify(data));
    const aad = utf8Encode(VAULT_SCHEMA);
    const ctBuf = await cryptoApi.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      keyCtx.key,
      plaintext
    );
    return {
      schema: VAULT_SCHEMA,
      kdf: 'PBKDF2-SHA256',
      alg: 'AES-GCM',
      iterations: keyCtx.iterations,
      salt: keyCtx.salt,
      iv: toBase64(iv),
      ct: toBase64(new Uint8Array(ctBuf)),
    };
  }

  async function decryptWithKey(envelope, key) {
    const cryptoApi = getCrypto();
    if (!isVaultEnvelope(envelope)) {
      throw new VaultError('vault_invalid_envelope', 'Malformed encrypted vault envelope.');
    }
    const iv = fromBase64(envelope.iv);
    const ct = fromBase64(envelope.ct);
    if (iv.length !== 12 || ct.length < 16) {
      throw new VaultError('vault_invalid_envelope', 'Invalid IV or ciphertext length in vault envelope.');
    }
    const aad = utf8Encode(VAULT_SCHEMA);
    try {
      const plainBuf = await cryptoApi.subtle.decrypt(
        { name: 'AES-GCM', iv, additionalData: aad },
        key,
        ct
      );
      return JSON.parse(utf8Decode(new Uint8Array(plainBuf)));
    } catch (e) {
      throw new VaultError('vault_invalid_passphrase', 'Invalid passphrase or corrupted vault data.');
    }
  }

  async function decrypt(envelope, keyCtxOrPassphrase) {
    if (!isVaultEnvelope(envelope)) {
      throw new VaultError('vault_invalid_envelope', 'Malformed encrypted vault envelope.');
    }
    if (typeof keyCtxOrPassphrase === 'string') {
      const saltU8 = fromBase64(envelope.salt);
      const key = await deriveKey(keyCtxOrPassphrase, saltU8, envelope.iterations);
      return decryptWithKey(envelope, key);
    }
    if (!keyCtxOrPassphrase || !keyCtxOrPassphrase.key) {
      throw new VaultError('vault_locked', 'Vault is locked.');
    }
    return decryptWithKey(envelope, keyCtxOrPassphrase.key);
  }

  async function unlockKey(envelope, passphrase) {
    if (!isVaultEnvelope(envelope)) {
      throw new VaultError('vault_invalid_envelope', 'Malformed encrypted vault envelope.');
    }
    const saltU8 = fromBase64(envelope.salt);
    const key = await deriveKey(passphrase, saltU8, envelope.iterations);
    const data = await decryptWithKey(envelope, key);
    return {
      data,
      keyCtx: { key, salt: envelope.salt, iterations: envelope.iterations },
    };
  }

  return {
    VAULT_SCHEMA,
    DEFAULT_ITERATIONS,
    MIN_ITERATIONS,
    MIN_PASSPHRASE_LENGTH,
    VaultError,
    isVaultEnvelope,
    createKeyContext,
    encrypt,
    decrypt,
    unlockKey,
  };
});

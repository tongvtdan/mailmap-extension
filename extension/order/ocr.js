/* Pluggable, off-by-default OCR hook registry for scanned PDFs (`ocr_needed`). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMOrderOCR = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULT_MAX_CHARS = 200000;

  function sanitizeErr(msg) {
    return String(msg == null ? 'OCR extraction failed' : msg)
      .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[redacted]')
      .replace(/((?:token|secret|password|authorization|xoauth2|api[_-]?key|x-api-key|x-goog-api-key)[=:\s]+)[^\s,;]+/gi, '$1[redacted]')
      .slice(0, 240);
  }

  function createRegistry() {
    let handler = null;
    let providerName = null;

    function status() {
      return { enabled: typeof handler === 'function', provider: providerName };
    }

    function register(fn, meta = {}) {
      if (typeof fn !== 'function') {
        throw new TypeError('OCR extractor must be a function');
      }
      handler = fn;
      providerName = String((meta && meta.name) || 'custom-ocr').slice(0, 80);
      return status();
    }

    function clear() {
      handler = null;
      providerName = null;
      return status();
    }

    async function extract(bytes, opts = {}) {
      if (opts && opts.strict) {
        return { status: 'stripped', text: null, provider: null };
      }
      const maxChars = Number.isInteger(opts.maxTextChars) && opts.maxTextChars > 0
        ? opts.maxTextChars
        : DEFAULT_MAX_CHARS;
      const fn = typeof opts.ocrExtractor === 'function' ? opts.ocrExtractor : handler;
      const prov = typeof opts.ocrExtractor === 'function'
        ? String(opts.ocrProvider || 'custom-ocr').slice(0, 80)
        : providerName;
      if (typeof fn !== 'function') {
        return { status: 'ocr_needed', text: null, provider: null };
      }
      try {
        const res = await fn(bytes, {
          filename: String(opts.filename || ''),
          mimeType: String(opts.mimeType || ''),
        });
        const rawText = typeof res === 'string'
          ? res
          : (res && typeof res.text === 'string' ? res.text : null);
        if (rawText && rawText.trim()) {
          return { status: 'ok', text: rawText.slice(0, maxChars), provider: prov };
        }
        return { status: 'ocr_needed', text: null, provider: prov };
      } catch (e) {
        return {
          status: 'ocr_needed',
          text: null,
          provider: prov,
          error: { code: 'ocr_failed', message: sanitizeErr(e && e.message || e) },
        };
      }
    }

    return { register, clear, status, extract };
  }

  /**
   * Builds an opt-in AI/Vision OCR callback that fails closed unless explicit consent
   * is granted, PRD-strict is off, and fetch + credentials are provided.
   */
  function createAiVisionExtractor(cfg = {}) {
    return async function aiVisionOcr(bytes, meta = {}) {
      if (cfg.strict === true) {
        const err = new Error('OCR blocked by PRD-strict mode.');
        err.code = 'ocr_strict_blocked';
        throw err;
      }
      if (cfg.consent !== true) {
        const err = new Error('Explicit user consent is required before sending scanned attachments to OCR.');
        err.code = 'ocr_consent_required';
        throw err;
      }
      if (typeof cfg.fetchImpl !== 'function') {
        const err = new Error('No fetch implementation configured for OCR.');
        err.code = 'ocr_fetch_missing';
        throw err;
      }
      if (!cfg.apiKey) {
        const err = new Error('API key is required for OCR.');
        err.code = 'ocr_auth_required';
        throw err;
      }
      const endpoint = String(cfg.endpoint || 'https://ocr.local.invalid/extract');
      let b64 = '';
      if (bytes && bytes.length) {
        if (typeof Buffer === 'function') b64 = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
        else {
          let bin = '';
          for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
          b64 = btoa(bin);
        }
      }
      const res = await cfg.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({
          provider: cfg.provider || 'custom',
          model: cfg.model || 'vision-ocr',
          filename: String(meta.filename || ''),
          mimeType: String(meta.mimeType || 'application/pdf'),
          dataBase64: b64,
        }),
      });
      if (!res || res.ok === false) {
        throw new Error(`OCR endpoint HTTP ${(res && res.status) || 'error'}`);
      }
      const data = typeof res.json === 'function' ? await res.json() : res;
      const text = typeof data === 'string' ? data : (data && typeof data.text === 'string' ? data.text : '');
      return { text };
    };
  }

  const defaultRegistry = createRegistry();

  return {
    register: defaultRegistry.register,
    clear: defaultRegistry.clear,
    status: defaultRegistry.status,
    extract: defaultRegistry.extract,
    createRegistry,
    createAiVisionExtractor,
  };
});

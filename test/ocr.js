/* Pluggable, off-by-default OCR hook verification tests (Phase 4 hardening).
   Usage: node test/ocr.js */
'use strict';

const assert = require('node:assert/strict');
const Attachments = require('../extension/order/attachments');
const OCR = require('../extension/order/ocr');
const SyncContract = require('../extension/sync/contract');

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

function makeScannedPdf() {
  const imgBytes = Buffer.from('\xff\xd8\xff\xe0\x00\x10JFIFfakejpgbytes', 'latin1');
  const objs = [
    { dict: ' /Subtype /Image /Filter /DCTDecode /Width 612 /Height 792', data: imgBytes },
    { dict: '', data: Buffer.from('q 612 0 0 792 0 0 cm /Im1 Do Q', 'latin1') },
  ].map((s, idx) => Buffer.concat([
    Buffer.from(`${idx + 1} 0 obj\n<< /Length ${s.data.length}${s.dict} >>\nstream\n`, 'latin1'),
    s.data,
    Buffer.from('\nendstream\nendobj\n', 'latin1'),
  ]));
  return Buffer.concat([Buffer.from('%PDF-1.4\n', 'latin1'), ...objs, Buffer.from('%%EOF\n', 'latin1')]);
}

(async function main() {
  const scannedPdf = makeScannedPdf();

  await test('Default MMOrderOCR registry is disabled and keeps scanned PDFs at ocr_needed', async () => {
    OCR.clear();
    assert.deepStrictEqual(OCR.status(), { enabled: false, provider: null });

    const res = await Attachments.extract(scannedPdf, { filename: 'scan-quote.pdf', mimeType: 'application/pdf' });
    assert.strictEqual(res.extractionStatus, 'ocr_needed');
    assert.strictEqual(res.extractedText, null);

    const cov = Attachments.formatCoverage([res]);
    assert.strictEqual(cov.summary, 'Readable attachments: 0 of 1 (1 ocr_needed)');
  });

  await test('Registered OCR hook upgrades scanned PDFs through Attachments and SyncContract', async () => {
    OCR.clear();
    try {
      const st = OCR.register(async (bytes, meta) => {
        assert(bytes.length > 0);
        assert.strictEqual(meta.filename, 'scan-quote.pdf');
        return { text: 'RFQ-2502 Tolerance ±0.05mm Finish RAL 7035 matte' };
      }, { name: 'local-tesseract' });
      assert.deepStrictEqual(st, { enabled: true, provider: 'local-tesseract' });

      const attRes = await Attachments.extract(scannedPdf, { filename: 'scan-quote.pdf', mimeType: 'application/pdf' });
      assert.strictEqual(attRes.extractionStatus, 'ok');
      assert.strictEqual(attRes.ocrProvider, 'local-tesseract');
      assert.match(attRes.extractedText, /RAL 7035 matte/);

      const syncRes = await SyncContract.extractAttachmentBytes(scannedPdf, {
        id: 'att1',
        filename: 'scan-quote.pdf',
        mimeType: 'application/pdf',
      }, { strict: false });
      assert.strictEqual(syncRes.extractionStatus, 'ok');
      assert.match(syncRes.extractedText, /RFQ-2502/);

      const cov = Attachments.formatCoverage([syncRes]);
      assert.strictEqual(cov.summary, 'Readable attachments: 1 of 1');
    } finally {
      OCR.clear();
    }
  });

  await test('PRD-strict mode blocks OCR hooks with zero invocations and returns stripped', async () => {
    let calls = 0;
    const reg = OCR.createRegistry();
    reg.register(async () => { calls++; return 'SHOULD NOT RUN'; }, { name: 'blocked-ocr' });

    const direct = await reg.extract(scannedPdf, { filename: 'scan.pdf', mimeType: 'application/pdf', strict: true });
    assert.strictEqual(direct.status, 'stripped');
    assert.strictEqual(calls, 0);

    OCR.register(async () => { calls++; return 'SHOULD NOT RUN'; }, { name: 'blocked-global-ocr' });
    try {
      const attStrict = await Attachments.extract(scannedPdf, { filename: 'scan.pdf', mimeType: 'application/pdf', strict: true });
      assert.strictEqual(attStrict.extractionStatus, 'stripped');
      assert.strictEqual(calls, 0);

      const syncStrict = await SyncContract.extractAttachmentBytes(scannedPdf, {
        id: 'att1',
        filename: 'scan.pdf',
        mimeType: 'application/pdf',
      }, { strict: true });
      assert.strictEqual(syncStrict.extractionStatus, 'stripped');
      assert.strictEqual(calls, 0);
    } finally {
      OCR.clear();
    }
  });

  await test('Throwing OCR hook fails cleanly as ocr_needed and redacts secret tokens', async () => {
    const reg = OCR.createRegistry();
    reg.register(async () => {
      throw new Error('Upstream failed Bearer ya29.secret_ocr_token_123 api_key=sk-secret-999');
    }, { name: 'faulty-ocr' });

    const out = await reg.extract(scannedPdf, { filename: 'scan.pdf', mimeType: 'application/pdf' });
    assert.strictEqual(out.status, 'ocr_needed');
    assert.strictEqual(out.error.code, 'ocr_failed');
    assert(!out.error.message.includes('secret_ocr_token_123'));
    assert(!out.error.message.includes('sk-secret-999'));
    assert(out.error.message.includes('[redacted]'));
  });

  await test('createAiVisionExtractor enforces consent and PRD-strict before calling fetchImpl', async () => {
    let fetchCount = 0;
    const mockFetch = async () => {
      fetchCount++;
      return { ok: true, json: async () => ({ text: 'Vision OCR Finish: matte' }) };
    };

    const noConsent = OCR.createAiVisionExtractor({ consent: false, apiKey: 'test-key', fetchImpl: mockFetch });
    await assert.rejects(() => noConsent(scannedPdf, { filename: 'scan.pdf' }), (e) => e && e.code === 'ocr_consent_required');
    assert.strictEqual(fetchCount, 0);

    const strictBlocked = OCR.createAiVisionExtractor({ consent: true, strict: true, apiKey: 'test-key', fetchImpl: mockFetch });
    await assert.rejects(() => strictBlocked(scannedPdf, { filename: 'scan.pdf' }), (e) => e && e.code === 'ocr_strict_blocked');
    assert.strictEqual(fetchCount, 0);

    const consented = OCR.createAiVisionExtractor({ consent: true, strict: false, apiKey: 'test-key', fetchImpl: mockFetch, endpoint: 'https://ocr.example/v1' });
    const ok = await consented(scannedPdf, { filename: 'scan.pdf', mimeType: 'application/pdf' });
    assert.strictEqual(fetchCount, 1);
    assert.strictEqual(ok.text, 'Vision OCR Finish: matte');
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

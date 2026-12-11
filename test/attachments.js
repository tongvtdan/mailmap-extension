/* AttachmentExtractor verification tests (Wave 1 / T2).
   Zero external dependencies; builds deterministic synthetic fixtures in memory / tmp.
   Usage: node test/attachments.js */
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const PDF = require('../extension/order/pdf');
const Attachments = require('../extension/order/attachments');
const { ingest } = require('../companion/ingest');
const { audit } = require('../scripts/audit_order');

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); console.log(`ok  - ${name}`); pass++; }
  catch (e) { console.log(`FAIL- ${name}\n      ${e && e.stack || e}`); fail++; }
}

function makePdf(streams) {
  const objs = streams.map((s, idx) => {
    const body = typeof s.data === 'string' ? Buffer.from(s.data, 'latin1') : s.data;
    const dict = s.dict || '';
    const hdr = Buffer.from(`${idx + 1} 0 obj\n<< /Length ${body.length}${dict} >>\nstream\n`, 'latin1');
    const ftr = Buffer.from('\nendstream\nendobj\n', 'latin1');
    return Buffer.concat([hdr, body, ftr]);
  });
  return Buffer.concat([Buffer.from('%PDF-1.4\n', 'latin1'), ...objs, Buffer.from('%%EOF\n', 'latin1')]);
}

function makeZip(files, opts = {}) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const raw = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data, 'utf8');
    const method = f.compress ? 8 : 0;
    const comp = method === 8 ? zlib.deflateRawSync(raw) : raw;
    const flag = f.encrypted ? 1 : 0;
    const fakeUncompSize = f.fakeUncompSize != null ? f.fakeUncompSize : raw.length;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(flag, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(comp.length, 18);
    lfh.writeUInt32LE(fakeUncompSize, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);

    localParts.push(lfh, nameBuf, comp);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(flag, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(fakeUncompSize, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);

    cdParts.push(cd, nameBuf);
    offset += lfh.length + nameBuf.length + comp.length;
  }
  const cdBuf = Buffer.concat(cdParts);
  const entryCount = opts.fakeEntryCount != null ? opts.fakeEntryCount : files.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entryCount, 8);
  eocd.writeUInt16LE(entryCount, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function makeSampleXlsx(compress = true) {
  const workbookXml = '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Quote BOM" sheetId="1" r:id="rId1"/><sheet name="Schedule" sheetId="2" r:id="rId2"/></sheets></workbook>';
  const relsXml = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>';
  const sharedStringsXml = '<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Part No</t></si><si><t>Material</t></si><si><t>Spec</t></si><si><t>Qty</t></si><si><t>Unit Price</t></si><si><r><t>BRK-</t></r><r><t>2502</t></r></si><si><t>5052-H32 Aluminum</t></si><si><t>Finish: RAL 7035 &amp; matte</t></si></sst>';
  const sheet1Xml = '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c></row><row r="2"><c r="A2" t="s"><v>5</v></c><c r="B2" t="s"><v>6</v></c><c r="C2" t="s"><v>7</v></c><c r="D2"><v>500</v></c><c r="E2"><v>4.80</v></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>PIN-09</t></is></c><c r="C3" t="inlineStr"><is><t>Tolerance +-0.05mm</t></is></c><c r="E3" t="b"><v>1</v></c></row></sheetData></worksheet>';
  const sheet2Xml = '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Milestone</t></is></c><c r="B1" t="inlineStr"><is><t>Date</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>First Article</t></is></c><c r="B2" t="inlineStr"><is><t>2026-12-18</t></is></c></row></sheetData></worksheet>';
  return makeZip([
    { name: 'xl/workbook.xml', data: workbookXml, compress },
    { name: 'xl/_rels/workbook.xml.rels', data: relsXml, compress },
    { name: 'xl/sharedStrings.xml', data: sharedStringsXml, compress },
    { name: 'xl/worksheets/sheet1.xml', data: sheet1Xml, compress },
    { name: 'xl/worksheets/sheet2.xml', data: sheet2Xml, compress },
  ]);
}

function makeScannedPdf() {
  const imgBytes = Buffer.from('\xff\xd8\xff\xe0\x00\x10JFIFfakejpgbytes', 'latin1');
  return makePdf([
    { dict: ' /Subtype /Image /Filter /DCTDecode /Width 612 /Height 792', data: imgBytes },
    { dict: '', data: 'q 612 0 0 792 0 0 cm /Im1 Do Q' },
  ]);
}

(async function main() {
  await test('PDF: CMap beginbfchar/beginbfrange + FlateDecode + hex & UTF-16BE text', async () => {
    const cmap = [
      '/CIDInit /ProcSet findresource begin',
      '12 dict begin',
      'begincmap',
      '1 begincodespacerange <0001> <00FF> endcodespacerange',
      '3 beginbfrange',
      '<0001> <0003> <0052>', // R S T (Wait: R=0052, S=0053, T=0054)
      '<0010> <0013> [<0037> <0030> <0033> <0035>]', // 7 0 3 5
      'endbfrange',
      '5 beginbfchar',
      '<000A> <0041>', // A
      '<000B> <004C>', // L
      '<000C> <0020>', // space
      '<0020> <0110>', // Vietnamese Đ
      '<0021> <1EAF>', // Vietnamese ắ
      'endbfchar',
      'endcmap',
    ].join('\n');
    // Hex sequence: R(0001) A(000A) L(000B) ' '(000C) 7(0010) 0(0011) 3(0012) 5(0013) ' '(000C) Đ(0020) ắ(0021)
    const content = 'BT\n<0001000A000B000C0010001100120013000C00200021> Tj\n<FEFF00530065006D0069002D0067006C006F00730073> Tj\n(\xfe\xff\x00O\x00K) Tj\nET';
    const pdfBuf = makePdf([
      { dict: ' /Filter /FlateDecode', data: zlib.deflateSync(Buffer.from(cmap, 'latin1')) },
      { dict: ' /Filter /FlateDecode', data: zlib.deflateSync(Buffer.from(content, 'latin1')) },
    ]);
    assert(Attachments.supports('application/pdf', 'spec.pdf'));
    const res = await Attachments.extract(pdfBuf, { filename: 'spec.pdf', mimeType: 'application/pdf' });
    assert.strictEqual(res.extractionStatus, 'ok');
    assert(res.extractedText.includes('RAL 7035 \u0110\u1eaf'), 'decoded CMap + Vietnamese glyphs: ' + res.extractedText);
    assert(res.extractedText.includes('Semi-gloss'), 'decoded UTF-16BE hex string');
    assert(res.extractedText.includes('OK'), 'decoded UTF-16BE literal string');
    const direct = await PDF.extractPdf(pdfBuf);
    assert.strictEqual(direct.status, 'ok');
  });

  await test('XLSX: multi-sheet workbook with sharedStrings, inlineStr, booleans, and numbers', async () => {
    const xlsxBuf = makeSampleXlsx(true);
    assert(Attachments.supports('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'quote.xlsx'));
    const res = await Attachments.extract(xlsxBuf, { filename: 'quote.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    assert.strictEqual(res.extractionStatus, 'ok');
    assert.strictEqual(res.tables.length, 2);
    assert.strictEqual(res.tables[0].name, 'Quote BOM');
    assert.deepStrictEqual(res.tables[0].rows[0], ['Part No', 'Material', 'Spec', 'Qty', 'Unit Price']);
    assert.deepStrictEqual(res.tables[0].rows[1], ['BRK-2502', '5052-H32 Aluminum', 'Finish: RAL 7035 & matte', '500', '4.80']);
    // Sparse row 3: A3, empty B3, C3, empty D3, E3=TRUE
    assert.deepStrictEqual(res.tables[0].rows[2], ['PIN-09', '', 'Tolerance +-0.05mm', '', 'TRUE']);
    assert.strictEqual(res.tables[1].name, 'Schedule');
    assert(res.extractedText.includes('[Sheet: Quote BOM]'));
    assert(res.extractedText.includes('First Article | 2026-12-18'));
  });

  await test('CSV + TXT: RFC-4180 quotes, UTF-8 BOM, and UTF-16LE BOM', async () => {
    const csv = Buffer.from('\ufeff"Vendor, Name",Price,Lead\r\n"Acme ""Precision""",4.50,14d\r\n', 'utf8');
    const csvRes = await Attachments.extract(csv, { filename: 'quotes.csv', mimeType: 'text/csv' });
    assert.strictEqual(csvRes.extractionStatus, 'ok');
    assert.strictEqual(csvRes.tables.length, 1);
    assert.deepStrictEqual(csvRes.tables[0].rows, [['Vendor, Name', 'Price', 'Lead'], ['Acme "Precision"', '4.50', '14d']]);

    const txtStr = 'RFQ-2502 Note: Confirm RAL 7035';
    const utf16le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(txtStr, 'utf16le')]);
    const txtRes = await Attachments.extract(utf16le, { filename: 'note.txt', mimeType: 'text/plain' });
    assert.strictEqual(txtRes.extractionStatus, 'ok');
    assert.strictEqual(txtRes.extractedText, txtStr);
  });

  await test('Scanned PDF: returns ocr_needed without hook, ok with ocrExtractor, stripped in strict mode', async () => {
    const scanned = makeScannedPdf();
    const r1 = await Attachments.extract(scanned, { filename: 'scan.pdf', mimeType: 'application/pdf' });
    assert.strictEqual(r1.extractionStatus, 'ocr_needed');
    assert.strictEqual(r1.extractedText, null);
    assert.strictEqual(r1.error.code, 'ocr_needed');

    let ocrCalls = 0;
    const r2 = await Attachments.extract(scanned, {
      filename: 'scan.pdf',
      mimeType: 'application/pdf',
      ocrExtractor: async () => { ocrCalls++; return 'OCR text: PO RFQ-2502 qty 120 pcs'; },
    });
    assert.strictEqual(r2.extractionStatus, 'ok');
    assert.strictEqual(r2.extractedText, 'OCR text: PO RFQ-2502 qty 120 pcs');
    assert.strictEqual(ocrCalls, 1);

    const r3 = await Attachments.extract(scanned, {
      filename: 'scan.pdf',
      mimeType: 'application/pdf',
      strict: true,
      ocrExtractor: async () => { ocrCalls++; return 'must not run'; },
    });
    assert.strictEqual(r3.extractionStatus, 'stripped');
    assert.strictEqual(r3.extractedText, null);
    assert.strictEqual(ocrCalls, 1, 'ocrExtractor must never run in strict mode');
  });

  await test('Safety limits: encrypted, oversized raw, ZIP bomb XLSX, PDF inflate bomb, unsupported', async () => {
    const encPdf = Buffer.from('%PDF-1.4\ntrailer << /Encrypt 1 0 R >>\n%%EOF', 'latin1');
    assert.strictEqual((await Attachments.extract(encPdf, { filename: 'lock.pdf' })).extractionStatus, 'encrypted');

    const encZip = makeZip([{ name: 'xl/workbook.xml', data: '<workbook/>', encrypted: true }]);
    assert.strictEqual((await Attachments.extract(encZip, { filename: 'lock.xlsx' })).extractionStatus, 'encrypted');

    const tooBig = await Attachments.extract(Buffer.alloc(2048, 65), { filename: 'big.txt', maxBytes: 1024 });
    assert.strictEqual(tooBig.extractionStatus, 'oversized');

    // ZIP bomb: small compressed zeros claiming / inflating past maxUncompressedBytes
    const bigXml = `<worksheet><sheetData><row><c r="A1" t="inlineStr"><is><t>${'A'.repeat(400000)}</t></is></c></row></sheetData></worksheet>`;
    const bombZip = makeZip([{ name: 'xl/worksheets/sheet1.xml', data: bigXml, compress: true }]);
    assert(bombZip.length < 20000);
    const bombRes = await Attachments.extract(bombZip, { filename: 'bomb.xlsx', maxBytes: 50000, maxUncompressedBytes: 100000 });
    assert.strictEqual(bombRes.extractionStatus, 'oversized');

    // PDF inflate bomb
    const hugeStream = `BT (${'X'.repeat(300000)}) Tj ET`;
    const bombPdf = makePdf([{ dict: ' /Filter /FlateDecode', data: zlib.deflateSync(Buffer.from(hugeStream, 'latin1')) }]);
    assert(bombPdf.length < 10000);
    const pdfBombRes = await Attachments.extract(bombPdf, { filename: 'bomb.pdf', maxBytes: 50000, maxUncompressedBytes: 50000 });
    assert.strictEqual(pdfBombRes.extractionStatus, 'oversized');

    const cadRes = await Attachments.extract(Buffer.from('ISO-10303-21;'), { filename: 'part.step', mimeType: 'application/step' });
    assert.strictEqual(cadRes.extractionStatus, 'unsupported');
    assert.strictEqual(Attachments.supports('application/step', 'part.step'), false);
  });

  await test('Ingest & Audit integration + formatCoverage on synthetic MIME email', async () => {
    const boundary = 'B_SYNTH_ATT';
    const cmap = 'begincmap\n1 beginbfchar\n<0001> <0052>\n<0002> <0041>\n<0003> <004C>\nendbfchar\nendcmap';
    const pdfBytes = makePdf([
      { dict: '', data: cmap },
      { dict: '', data: 'BT [<000100020003> ( 7035 spec rev B)] TJ ET' },
    ]);
    const xlsxBytes = makeSampleXlsx(true);
    const scannedBytes = makeScannedPdf();

    const eml = [
      'Message-ID: <bom-test@vendor.example>',
      'From: Quoting Team <quotes@vendor.example>',
      'To: Buyer Ops <ops@buyer.example>',
      'Subject: RFQ-2502 BOM and spec sheet',
      'Date: Tue, 04 Nov 2026 09:00:00 +0000',
      'MIME-Version: 1.0',
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Please see attached BOM workbook, spec PDF, and scanned drawing for RFQ-2502.',
      `--${boundary}`,
      'Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet; name="rfq-2502-bom.xlsx"',
      'Content-Disposition: attachment; filename="rfq-2502-bom.xlsx"',
      'Content-Transfer-Encoding: base64',
      '',
      xlsxBytes.toString('base64'),
      `--${boundary}`,
      'Content-Type: application/pdf; name="finish-cmap.pdf"',
      'Content-Disposition: attachment; filename="finish-cmap.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      pdfBytes.toString('base64'),
      `--${boundary}`,
      'Content-Type: application/pdf; name="drawing-scan.pdf"',
      'Content-Disposition: attachment; filename="drawing-scan.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      scannedBytes.toString('base64'),
      `--${boundary}--`,
      '',
    ].join('\r\n');

    const res = await ingest([{ name: 'bom.eml', data: eml }], {
      account: 'ops@buyer.example',
      attachmentExtractor: Attachments.extract,
    });
    assert.strictEqual(res.threads.length, 1);
    assert.strictEqual(res.attachments.length, 3);
    const byName = Object.fromEntries(res.attachments.map((a) => [a.filename, a]));
    assert.strictEqual(byName['rfq-2502-bom.xlsx'].extractionStatus, 'ok');
    assert(byName['rfq-2502-bom.xlsx'].extractedText.includes('5052-H32 Aluminum'));
    assert.strictEqual(byName['rfq-2502-bom.xlsx'].tables[0].name, 'Quote BOM');
    assert.strictEqual(byName['finish-cmap.pdf'].extractionStatus, 'ok');
    assert(byName['finish-cmap.pdf'].extractedText.includes('RAL 7035 spec rev B'));
    assert.strictEqual(byName['drawing-scan.pdf'].extractionStatus, 'ocr_needed');
    assert.strictEqual(byName['drawing-scan.pdf'].extractedText, null);

    const cov = Attachments.formatCoverage(res.attachments);
    assert.strictEqual(cov.counts.total, 3);
    assert.strictEqual(cov.counts.ok, 2);
    assert.strictEqual(cov.counts.ocr_needed, 1);
    assert.strictEqual(cov.summary, 'Readable attachments: 2 of 3 (1 ocr_needed)');

    // Audit CLI helper end-to-end on the .eml file
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-att-'));
    try {
      const emlPath = path.join(tmp, 'bom.eml');
      const outDir = path.join(tmp, 'out');
      fs.writeFileSync(emlPath, eml);
      const aRes = await audit({ input: emlPath, out: outDir, now: '2026-12-03', account: 'ops@buyer.example' });
      assert.strictEqual(aRes.code, 0, aRes.message);
      const md = fs.readFileSync(aRes.mdPath, 'utf8');
      const auditJson = JSON.parse(fs.readFileSync(aRes.jsonPath, 'utf8')).orderAudit;
      assert(md.includes('rfq-2502-bom.xlsx'));
      assert(md.includes('ocr\\_needed'));
      assert.strictEqual(auditJson.attachments.find((x) => x.filename === 'drawing-scan.pdf').extractionStatus, 'ocr_needed');
      assert.strictEqual(auditJson.attachments.find((x) => x.filename === 'rfq-2502-bom.xlsx').extractionStatus, 'ok');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('UNCAUGHT', e); process.exit(1); });

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    let ocrMod = null;
    try { ocrMod = require('./ocr'); } catch (e) {}
    module.exports = factory(require('./pdf'), ocrMod);
  } else {
    root.MMOrderAttachments = factory(root.MMOrderPDF, root.MMOrderOCR);
  }
})(globalThis, function (PDF, OCR) {
'use strict';

const DEFAULTS = {
  maxBytes: 10 * 1024 * 1024,
  maxUncompressedBytes: 20 * 1024 * 1024,
  maxTextChars: 200000,
  maxZipEntries: 256,
  maxCompressionRatio: 250,
};

function toU8(data) {
  if (!data) return null;
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (typeof data === 'string') {
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) out[i] = data.charCodeAt(i) & 0xff;
    return out;
  }
  return null;
}

function u8ToLatin1(u8) {
  if (!u8 || !u8.length) return '';
  let s = '';
  for (let i = 0; i < u8.length; i += 8192) {
    s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
  }
  return s;
}

function decodeTextBytes(u8) {
  if (!u8 || !u8.length) return '';
  if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) {
    return decodeUtf8(u8.subarray(3));
  }
  if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe) {
    let out = '';
    for (let i = 2; i + 1 < u8.length; i += 2) {
      out += String.fromCharCode(u8[i] | (u8[i + 1] << 8));
    }
    return out;
  }
  if (u8.length >= 2 && u8[0] === 0xfe && u8[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < u8.length; i += 2) {
      out += String.fromCharCode((u8[i] << 8) | u8[i + 1]);
    }
    return out;
  }
  return decodeUtf8(u8);
}

function decodeUtf8(u8) {
  if (typeof TextDecoder === 'function') {
    return new TextDecoder('utf-8', { fatal: false }).decode(u8);
  }
  const s = u8ToLatin1(u8);
  try { return decodeURIComponent(escape(s)); } catch (e) { return s; }
}

function extension(name) {
  const m = String(name || '').match(/(\.[a-z0-9]+)$/i);
  return m ? m[1].toLowerCase() : '';
}

function kindOf(filename, mimeType) {
  const ext = extension(filename);
  const mime = String(mimeType || '').toLowerCase().split(';')[0].trim();
  if (ext === '.pdf' || mime === 'application/pdf') return 'pdf';
  if (ext === '.xlsx' || mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') return 'xlsx';
  if (ext === '.csv' || mime === 'text/csv') return 'csv';
  if (ext === '.txt' || mime === 'text/plain') return 'txt';
  return 'other';
}

function supports(mimeType, filename) {
  return kindOf(filename, mimeType) !== 'other';
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  const src = String(text || '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; }
        else inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r') {
      if (src[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c !== '')) rows.push(row);
  }
  return rows;
}

function u16le(u8, off) { return u8[off] | (u8[off + 1] << 8); }
function u32le(u8, off) { return ((u8[off]) | (u8[off + 1] << 8) | (u8[off + 2] << 16) | (u8[off + 3] << 24)) >>> 0; }

async function defaultInflateRaw(u8, maxBytes) {
  if (typeof require === 'function') {
    const zlib = require('zlib');
    try {
      const out = zlib.inflateRawSync(Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength), { maxOutputLength: maxBytes + 1 });
      if (out.length > maxBytes) {
        const err = new Error('Inflated ZIP entry exceeds size limit');
        err.code = 'oversized_attachment';
        throw err;
      }
      return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
    } catch (e) {
      if (e && (e.code === 'ERR_BUFFER_TOO_LARGE' || e.code === 'oversized_attachment')) {
        const err = new Error('Inflated ZIP entry exceeds size limit');
        err.code = 'oversized_attachment';
        throw err;
      }
      throw e;
    }
  }
  if (typeof DecompressionStream === 'function') {
    const reader = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const parts = [];
    let total = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) {
        await reader.cancel();
        const err = new Error('Inflated ZIP entry exceeds size limit');
        err.code = 'oversized_attachment';
        throw err;
      }
      parts.push(value);
    }
    const out = new Uint8Array(total);
    let pos = 0;
    for (const p of parts) { out.set(p, pos); pos += p.length; }
    return out;
  }
  throw new Error('No inflateRaw implementation available');
}

async function readZipEntries(u8, opts = {}) {
  const maxEntries = opts.maxZipEntries || DEFAULTS.maxZipEntries;
  const maxUncompressed = opts.maxUncompressedBytes || DEFAULTS.maxUncompressedBytes;
  const maxRatio = opts.maxCompressionRatio || DEFAULTS.maxCompressionRatio;
  const inflateRaw = typeof opts.inflateRaw === 'function' ? opts.inflateRaw : (b, rem) => defaultInflateRaw(b, rem);

  if (!u8 || u8.length < 22) {
    const err = new Error('Invalid or truncated ZIP archive');
    err.code = 'corrupt_zip';
    throw err;
  }

  let eocd = -1;
  const minOff = Math.max(0, u8.length - 65557);
  for (let i = u8.length - 22; i >= minOff; i--) {
    if (u8[i] === 0x50 && u8[i + 1] === 0x4b && u8[i + 2] === 0x05 && u8[i + 3] === 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) {
    const err = new Error('Missing ZIP End of Central Directory');
    err.code = 'corrupt_zip';
    throw err;
  }

  const totalEntries = u16le(u8, eocd + 10);
  const cdSize = u32le(u8, eocd + 12);
  const cdOffset = u32le(u8, eocd + 16);
  if (totalEntries > maxEntries) {
    const err = new Error(`ZIP archive has ${totalEntries} entries (limit ${maxEntries})`);
    err.code = 'oversized_attachment';
    throw err;
  }
  if (cdOffset + cdSize > u8.length) {
    const err = new Error('Corrupt ZIP central directory bounds');
    err.code = 'corrupt_zip';
    throw err;
  }

  const entries = new Map();
  let off = cdOffset;
  let totalUncompressed = 0;
  for (let idx = 0; idx < totalEntries; idx++) {
    if (off + 46 > u8.length || u32le(u8, off) !== 0x02014b50) {
      const err = new Error('Corrupt ZIP central directory entry');
      err.code = 'corrupt_zip';
      throw err;
    }
    const flag = u16le(u8, off + 8);
    const method = u16le(u8, off + 10);
    const compSize = u32le(u8, off + 20);
    const uncompSize = u32le(u8, off + 24);
    const nameLen = u16le(u8, off + 28);
    const extraLen = u16le(u8, off + 30);
    const commentLen = u16le(u8, off + 32);
    const lfhOffset = u32le(u8, off + 42);
    const name = decodeUtf8(u8.subarray(off + 46, off + 46 + nameLen));
    off += 46 + nameLen + extraLen + commentLen;

    if (flag & 1) {
      const err = new Error(`Encrypted ZIP entry ${name}`);
      err.code = 'encrypted_attachment';
      throw err;
    }
    if (uncompSize > maxUncompressed || totalUncompressed + uncompSize > maxUncompressed) {
      const err = new Error(`ZIP entry ${name} exceeds uncompressed limit`);
      err.code = 'oversized_attachment';
      throw err;
    }
    if (compSize > 0 && uncompSize > 1024 * 1024 && uncompSize / compSize > maxRatio) {
      const err = new Error(`ZIP entry ${name} exceeds safe compression ratio`);
      err.code = 'oversized_attachment';
      throw err;
    }
    if (lfhOffset + 30 > u8.length || u32le(u8, lfhOffset) !== 0x04034b50) {
      const err = new Error(`Corrupt local file header for ${name}`);
      err.code = 'corrupt_zip';
      throw err;
    }
    const lfhNameLen = u16le(u8, lfhOffset + 26);
    const lfhExtraLen = u16le(u8, lfhOffset + 28);
    const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
    if (dataStart + compSize > u8.length) {
      const err = new Error(`Truncated ZIP entry data for ${name}`);
      err.code = 'corrupt_zip';
      throw err;
    }
    if (name.endsWith('/')) continue;

    const compSlice = u8.subarray(dataStart, dataStart + compSize);
    let data;
    if (method === 0) {
      data = compSlice;
    } else if (method === 8) {
      const rem = Math.max(1, maxUncompressed - totalUncompressed);
      data = toU8(await inflateRaw(compSlice, rem));
    } else {
      const err = new Error(`Unsupported ZIP compression method ${method} for ${name}`);
      err.code = 'unsupported_zip_method';
      throw err;
    }
    if (compSize > 0 && data.length > 1024 * 1024 && data.length / compSize > maxRatio) {
      const err = new Error(`ZIP entry ${name} inflated beyond safe compression ratio`);
      err.code = 'oversized_attachment';
      throw err;
    }
    totalUncompressed += data.length;
    if (totalUncompressed > maxUncompressed) {
      const err = new Error('Cumulative ZIP uncompressed size exceeds limit');
      err.code = 'oversized_attachment';
      throw err;
    }
    entries.set(name.replace(/^\/+/, ''), data);
  }
  return entries;
}

function decodeXml(s) {
  return String(s || '')
    .replace(/&#x([0-9A-Fa-f]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function parseSharedStrings(xml) {
  const list = [];
  const siRe = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = siRe.exec(xml))) {
    const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
    let t;
    let combined = '';
    while ((t = tRe.exec(m[1]))) combined += decodeXml(t[1]);
    list.push(combined);
  }
  return list;
}

function parseWorkbookSheets(workbookXml, relsXml) {
  const relMap = new Map();
  if (relsXml) {
    const relRe = /<Relationship\b([^>]*?)\/?>/g;
    let m;
    while ((m = relRe.exec(relsXml))) {
      const attrs = m[1];
      const id = (attrs.match(/\bId="([^"]+)"/) || [])[1];
      const target = (attrs.match(/\bTarget="([^"]+)"/) || [])[1];
      if (id && target) {
        const norm = target.startsWith('/') ? target.slice(1) : (target.startsWith('xl/') ? target : `xl/${target.replace(/^\.?\//, '')}`);
        relMap.set(id, norm);
      }
    }
  }
  const sheets = [];
  if (workbookXml) {
    const shRe = /<sheet\b([^>]*?)\/?>/g;
    let m;
    while ((m = shRe.exec(workbookXml))) {
      const attrs = m[1];
      const name = decodeXml((attrs.match(/\bname="([^"]*)"/) || [])[1] || `Sheet${sheets.length + 1}`);
      const rid = (attrs.match(/\b(?:r:)?id="([^"]*)"/) || [])[1];
      const target = rid && relMap.get(rid);
      if (target) sheets.push({ name, path: target });
    }
  }
  return sheets;
}

function colRefToIndex(ref) {
  const letters = String(ref || '').replace(/[^A-Za-z]/g, '').toUpperCase();
  if (!letters) return -1;
  let n = 0;
  for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
  return n - 1;
}

function parseWorksheetRows(xml, sharedStrings) {
  const rows = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rm;
  while ((rm = rowRe.exec(xml))) {
    const cells = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm;
    while ((cm = cellRe.exec(rm[1]))) {
      const attrs = cm[1];
      const inner = cm[2] || '';
      const ref = (attrs.match(/\br="([^"]+)"/) || [])[1];
      const type = (attrs.match(/\bt="([^"]+)"/) || [])[1] || '';
      const colIdx = ref ? colRefToIndex(ref) : cells.length;
      const targetIdx = colIdx >= 0 ? colIdx : cells.length;
      while (cells.length < targetIdx) cells.push('');

      let val = '';
      if (type === 's') {
        const vm = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner);
        const idx = vm ? parseInt(vm[1], 10) : -1;
        val = idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : '';
      } else if (type === 'inlineStr') {
        const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
        let t;
        while ((t = tRe.exec(inner))) val += decodeXml(t[1]);
      } else if (type === 'b') {
        const vm = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner);
        val = vm && vm[1] === '1' ? 'TRUE' : 'FALSE';
      } else {
        const vm = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner);
        val = vm ? decodeXml(vm[1]) : '';
      }
      cells[targetIdx] = String(val).trim();
    }
    while (cells.length && cells[cells.length - 1] === '') cells.pop();
    if (cells.length) rows.push(cells);
  }
  return rows;
}

async function extractXlsx(u8, opts) {
  const entries = await readZipEntries(u8, opts);
  const ssEntry = entries.get('xl/sharedStrings.xml');
  const sharedStrings = ssEntry ? parseSharedStrings(decodeUtf8(ssEntry)) : [];
  const wbEntry = entries.get('xl/workbook.xml');
  const relsEntry = entries.get('xl/_rels/workbook.xml.rels');
  let sheets = parseWorkbookSheets(wbEntry ? decodeUtf8(wbEntry) : '', relsEntry ? decodeUtf8(relsEntry) : '');
  if (!sheets.length) {
    sheets = [...entries.keys()]
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort()
      .map((p, i) => ({ name: `Sheet${i + 1}`, path: p }));
  }

  const tables = [];
  const textBlocks = [];
  for (const sh of sheets) {
    const shEntry = entries.get(sh.path);
    if (!shEntry) continue;
    const rows = parseWorksheetRows(decodeUtf8(shEntry), sharedStrings);
    tables.push({ name: sh.name, rows });
    const lines = [`[Sheet: ${sh.name}]`];
    for (const r of rows) lines.push(r.join(' | '));
    textBlocks.push(lines.join('\n'));
  }

  if (!tables.length) {
    return {
      extractedText: null,
      extractionStatus: 'unsupported',
      error: { code: 'xlsx_extract_failed', message: 'Workbook contains no readable worksheets' },
    };
  }
  const text = textBlocks.join('\n\n').slice(0, opts.maxTextChars || DEFAULTS.maxTextChars);
  return { extractedText: text || null, tables, extractionStatus: text ? 'ok' : 'unsupported' };
}

async function extract(bytes, opts = {}) {
  const u8 = toU8(bytes);
  const filename = opts.filename || '';
  const mimeType = opts.mimeType || '';
  const maxBytes = opts.maxBytes || DEFAULTS.maxBytes;
  const maxTextChars = opts.maxTextChars || DEFAULTS.maxTextChars;
  const maxUncompressedBytes = opts.maxUncompressedBytes || Math.max(maxBytes * 2, DEFAULTS.maxUncompressedBytes);

  if (!u8) {
    return { extractedText: null, extractionStatus: 'unsupported', error: { code: 'decode_failed', message: `Attachment ${filename || 'item'} has an undecodable payload` } };
  }
  if (u8.length > maxBytes) {
    return { extractedText: null, extractionStatus: 'oversized', error: { code: 'oversized_attachment', message: `Attachment ${filename || 'item'} is ${u8.length} bytes (limit ${maxBytes})` } };
  }

  const kind = kindOf(filename, mimeType);
  if (kind === 'pdf' && /\/Encrypt\b/.test(u8ToLatin1(u8))) {
    return { extractedText: null, extractionStatus: 'encrypted', error: { code: 'encrypted_attachment', message: `Attachment ${filename || 'PDF'} is encrypted` } };
  }
  if (opts.strict) {
    return { extractedText: null, extractionStatus: 'stripped' };
  }

  if (kind === 'txt') {
    const text = decodeTextBytes(u8).slice(0, maxTextChars);
    return { extractedText: text, extractionStatus: 'ok' };
  }

  if (kind === 'csv') {
    const raw = decodeTextBytes(u8).slice(0, maxTextChars);
    const rows = parseCsv(raw);
    const name = filename ? filename.replace(/\.[^.]+$/, '') : 'CSV';
    return { extractedText: raw, tables: [{ name, rows }], extractionStatus: 'ok' };
  }

  if (kind === 'xlsx') {
    try {
      return await extractXlsx(u8, {
        maxTextChars,
        maxUncompressedBytes,
        maxZipEntries: opts.maxZipEntries || DEFAULTS.maxZipEntries,
        maxCompressionRatio: opts.maxCompressionRatio || DEFAULTS.maxCompressionRatio,
        inflateRaw: opts.inflateRaw,
      });
    } catch (e) {
      const code = (e && e.code) || 'xlsx_extract_failed';
      const status = code === 'oversized_attachment' ? 'oversized' : code === 'encrypted_attachment' ? 'encrypted' : 'unsupported';
      return { extractedText: null, extractionStatus: status, error: { code, message: String(e && e.message || e).slice(0, 200) } };
    }
  }

  if (kind === 'pdf') {
    if (!PDF || typeof PDF.extractPdf !== 'function') {
      return { extractedText: null, extractionStatus: 'unsupported', error: { code: 'pdf_extractor_missing', message: `No PDF text extractor configured for ${filename}` } };
    }
    try {
      const pdfRes = await PDF.extractPdf(u8, { inflate: opts.inflate, maxUncompressedBytes, maxTextChars });
      if (pdfRes.status === 'ok' && pdfRes.text) {
        return { extractedText: pdfRes.text.slice(0, maxTextChars), extractionStatus: 'ok' };
      }
      if (pdfRes.status === 'ocr_needed') {
        if (OCR && typeof OCR.extract === 'function') {
          const ocrRes = await OCR.extract(u8, {
            filename,
            mimeType,
            strict: false,
            maxTextChars,
            ocrExtractor: opts.ocrExtractor,
            ocrProvider: opts.ocrProvider,
          });
          if (ocrRes.status === 'ok' && ocrRes.text) {
            return Object.assign(
              { extractedText: ocrRes.text, extractionStatus: 'ok' },
              ocrRes.provider ? { ocrProvider: ocrRes.provider } : {}
            );
          }
          return {
            extractedText: null,
            extractionStatus: 'ocr_needed',
            error: ocrRes.error || { code: 'ocr_needed', message: `Scanned PDF ${filename || 'file'} requires OCR` },
          };
        }
        if (typeof opts.ocrExtractor === 'function') {
          const ocr = await opts.ocrExtractor(u8, { filename, mimeType });
          const ocrText = typeof ocr === 'string' ? ocr : (ocr && typeof ocr.text === 'string' ? ocr.text : null);
          if (ocrText && ocrText.trim()) {
            return { extractedText: ocrText.slice(0, maxTextChars), extractionStatus: 'ok' };
          }
        }
        return {
          extractedText: null,
          extractionStatus: 'ocr_needed',
          error: { code: 'ocr_needed', message: `Scanned PDF ${filename || 'file'} requires OCR` },
        };
      }
      const st = pdfRes.status || 'unsupported';
      const defaultCode = st === 'encrypted' ? 'encrypted_attachment' : st === 'oversized' ? 'oversized_attachment' : 'pdf_extract_failed';
      const defaultMsg = st === 'unsupported'
        ? `PDF extractor returned no text for ${filename || 'file'}`
        : `${pdfRes.error && pdfRes.error.message ? pdfRes.error.message : `PDF ${st}`}${filename ? ` (${filename})` : ''}`;
      return {
        extractedText: null,
        extractionStatus: st,
        error: { code: (pdfRes.error && pdfRes.error.code) || defaultCode, message: defaultMsg },
      };
    } catch (e) {
      return { extractedText: null, extractionStatus: 'unsupported', error: { code: 'pdf_extract_failed', message: String(e && e.message || e).slice(0, 200) } };
    }
  }

  return { extractedText: null, extractionStatus: 'unsupported', error: { code: 'unsupported_type', message: `Attachment type ${mimeType || extension(filename) || 'unknown'} is not extracted` } };
}

function formatCoverage(attachments) {
  const counts = { total: 0, ok: 0, ocr_needed: 0, encrypted: 0, oversized: 0, unsupported: 0, stripped: 0 };
  const byType = {};
  for (const a of attachments || []) {
    counts.total++;
    const st = a.extractionStatus || 'unsupported';
    counts[st] = (counts[st] || 0) + 1;
    const k = kindOf(a.filename, a.mimeType);
    byType[k] = (byType[k] || 0) + 1;
  }
  const details = [];
  for (const st of ['ocr_needed', 'encrypted', 'oversized', 'unsupported', 'stripped']) {
    if (counts[st]) details.push(`${counts[st]} ${st}`);
  }
  const base = `Readable attachments: ${counts.ok} of ${counts.total}`;
  const summary = details.length ? `${base} (${details.join(', ')})` : base;
  return { counts, byType, summary };
}

return { DEFAULTS, kindOf, supports, parseCsv, readZipEntries, extract, formatCoverage };
});

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMOrderPDF = factory();
})(globalThis, function () {
'use strict';

function toU8(data) {
  if (!data) return new Uint8Array(0);
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (typeof data === 'string') {
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) out[i] = data.charCodeAt(i) & 0xff;
    return out;
  }
  return new Uint8Array(0);
}

function u8ToLatin1(u8) {
  if (!u8 || !u8.length) return '';
  let s = '';
  for (let i = 0; i < u8.length; i += 8192) {
    s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
  }
  return s;
}

function hexToUtf16(hex) {
  const clean = hex.replace(/\s+/g, '');
  if (!clean || clean.length % 2 !== 0) return '';
  if (clean.length === 2) return String.fromCharCode(parseInt(clean, 16));
  let out = '';
  const start = /^FEFF/i.test(clean) ? 4 : 0;
  for (let i = start; i + 3 < clean.length; i += 4) {
    out += String.fromCharCode(parseInt(clean.slice(i, i + 4), 16));
  }
  return out;
}

function decodeUtf16BeLatin1(str) {
  let out = '';
  for (let i = 2; i + 1 < str.length; i += 2) {
    out += String.fromCharCode(((str.charCodeAt(i) & 0xff) << 8) | (str.charCodeAt(i + 1) & 0xff));
  }
  return out;
}

function parseCMap(source) {
  const map = new Map();
  const keyLens = new Set();
  const add = (srcHex, dstText) => {
    const k = srcHex.replace(/\s+/g, '').toUpperCase();
    if (!k) return;
    map.set(k, dstText);
    keyLens.add(k.length);
  };
  let m;
  const charRe = /\bbeginbfchar\b([\s\S]*?)\bendbfchar\b/g;
  while ((m = charRe.exec(source))) {
    const pairRe = /<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>/g;
    let p;
    while ((p = pairRe.exec(m[1]))) add(p[1], hexToUtf16(p[2]));
  }
  const rangeRe = /\bbeginbfrange\b([\s\S]*?)\bendbfrange\b/g;
  while ((m = rangeRe.exec(source))) {
    const block = m[1];
    const lineRe = /<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>\s*(?:<([0-9A-Fa-f\s]+)>|\[([\s\S]*?)\])/g;
    let r;
    while ((r = lineRe.exec(block))) {
      const sHex = r[1].replace(/\s+/g, '');
      const eHex = r[2].replace(/\s+/g, '');
      const start = parseInt(sHex, 16);
      const end = parseInt(eHex, 16);
      const width = sHex.length;
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start > 4096) continue;
      if (r[3] != null) {
        const baseHex = r[3].replace(/\s+/g, '');
        let codePoint = parseInt(baseHex, 16);
        for (let c = start; c <= end; c++, codePoint++) {
          const src = c.toString(16).toUpperCase().padStart(width, '0');
          add(src, codePoint <= 0xffff ? String.fromCharCode(codePoint) : String.fromCodePoint(codePoint));
        }
      } else if (r[4] != null) {
        const items = [...r[4].matchAll(/<([0-9A-Fa-f\s]+)>/g)].map((x) => hexToUtf16(x[1]));
        for (let i = 0; i < items.length && start + i <= end; i++) {
          const src = (start + i).toString(16).toUpperCase().padStart(width, '0');
          add(src, items[i]);
        }
      }
    }
  }
  return { map, keyLens: [...keyLens].sort((a, b) => b - a) };
}

function unescLiteral(s) {
  const raw = s.replace(/\\(\r\n|\r|\n)|\\([nrtbf()\\]|[0-7]{1,3})/g, (x, cont, c) => {
    if (cont != null) return '';
    return ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' }[c] || String.fromCharCode(parseInt(c, 8)));
  });
  if (raw.length >= 2 && raw.charCodeAt(0) === 0xfe && raw.charCodeAt(1) === 0xff) {
    return decodeUtf16BeLatin1(raw);
  }
  return raw;
}

function decodeHexToken(hexRaw, cmapInfo) {
  const hex = hexRaw.replace(/\s+/g, '').toUpperCase();
  if (!hex) return '';
  if (hex.startsWith('FEFF') && hex.length >= 4 && hex.length % 4 === 0) {
    return hexToUtf16(hex);
  }
  if (cmapInfo && cmapInfo.map.size > 0) {
    let out = '';
    let i = 0;
    while (i < hex.length) {
      let matched = false;
      for (const len of cmapInfo.keyLens) {
        if (i + len <= hex.length) {
          const key = hex.slice(i, i + len);
          if (cmapInfo.map.has(key)) {
            out += cmapInfo.map.get(key);
            i += len;
            matched = true;
            break;
          }
        }
      }
      if (!matched) {
        const step = cmapInfo.keyLens.length ? cmapInfo.keyLens[cmapInfo.keyLens.length - 1] : 2;
        const part = hex.slice(i, i + step);
        if (part.length === 4 && part.startsWith('00')) out += String.fromCharCode(parseInt(part.slice(2), 16));
        else if (part.length >= 2) out += String.fromCharCode(parseInt(part.slice(0, 2), 16));
        i += Math.max(2, part.length);
      }
    }
    return out;
  }
  let out = '';
  for (let i = 0; i + 1 < hex.length; i += 2) {
    out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
  }
  return out;
}

function decodeArrayItems(body, cmapInfo) {
  const tokenRe = /\(((?:\\.|[^\\)])*)\)|<([0-9A-Fa-f\s]+)>|(-?\d+(?:\.\d+)?)/g;
  let m;
  const parts = [];
  while ((m = tokenRe.exec(body))) {
    if (m[1] != null) parts.push(unescLiteral(m[1]));
    else if (m[2] != null) parts.push(decodeHexToken(m[2], cmapInfo));
    else if (m[3] != null && parseFloat(m[3]) < -180 && parts.length && !/\s$/.test(parts[parts.length - 1])) {
      parts.push(' ');
    }
  }
  return parts.join('');
}

function textFromStreams(chunks) {
  if (!Array.isArray(chunks) || !chunks.length) return null;
  const combinedCMap = { map: new Map(), keyLens: [] };
  const lenSet = new Set();
  for (const c of chunks) {
    if (typeof c !== 'string') continue;
    if (/\bbegincmap\b|\bbeginbfchar\b|\bbeginbfrange\b/.test(c)) {
      const parsed = parseCMap(c);
      for (const [k, v] of parsed.map.entries()) combinedCMap.map.set(k, v);
      for (const l of parsed.keyLens) lenSet.add(l);
    }
  }
  combinedCMap.keyLens = [...lenSet].sort((a, b) => b - a);

  const lines = [];
  for (const c of chunks) {
    if (typeof c !== 'string' || /\bbegincmap\b/.test(c)) continue;
    const ops = /\[((?:\((?:\\.|[^\\)])*\)|<[0-9A-Fa-f\s]*>|[^\]])*)\]\s*TJ|\(((?:\\.|[^\\)])*)\)\s*(?:Tj|'|")|<([0-9A-Fa-f\s]+)>\s*(?:Tj|'|")/g;
    let o;
    while ((o = ops.exec(c))) {
      if (o[1] != null) lines.push(decodeArrayItems(o[1], combinedCMap));
      else if (o[2] != null) lines.push(unescLiteral(o[2]));
      else if (o[3] != null) lines.push(decodeHexToken(o[3], combinedCMap));
    }
  }
  const nonEmpty = lines.filter((l) => l != null && l !== '');
  return nonEmpty.length ? nonEmpty.join('\n') : null;
}

async function defaultInflate(u8, maxBytes) {
  if (typeof require === 'function') {
    const zlib = require('zlib');
    try {
      const out = zlib.inflateSync(Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength), { maxOutputLength: maxBytes + 1 });
      if (out.length > maxBytes) {
        const err = new Error('Decompressed PDF stream exceeds limit');
        err.code = 'oversized_attachment';
        throw err;
      }
      return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
    } catch (e) {
      if (e && (e.code === 'ERR_BUFFER_TOO_LARGE' || e.code === 'oversized_attachment')) {
        const err = new Error('Decompressed PDF stream exceeds limit');
        err.code = 'oversized_attachment';
        throw err;
      }
      throw e;
    }
  }
  if (typeof DecompressionStream === 'function') {
    const reader = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    const parts = [];
    let total = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) {
        await reader.cancel();
        const err = new Error('Decompressed PDF stream exceeds limit');
        err.code = 'oversized_attachment';
        throw err;
      }
      parts.push(value);
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const p of parts) { out.set(p, off); off += p.length; }
    return out;
  }
  throw new Error('No zlib/DecompressionStream inflate implementation available');
}

function stripTrailingEol(u8) {
  let end = u8.length;
  if (end >= 2 && u8[end - 2] === 13 && u8[end - 1] === 10) return u8.subarray(0, end - 2);
  if (end >= 1 && (u8[end - 1] === 10 || u8[end - 1] === 13)) return u8.subarray(0, end - 1);
  return u8;
}

function parseStreamEntries(bin, u8) {
  const entries = [];
  let hasImage = /\/Subtype\s*\/Image\b/.test(bin) || /\/(?:DCTDecode|JPXDecode|CCITTFaxDecode|JBIG2Decode)\b/.test(bin);
  const re = /<<([\s\S]*?)>>\s*stream(?:\r\n|\n|\r)/g;
  let m;
  while ((m = re.exec(bin))) {
    const start = re.lastIndex;
    const end = bin.indexOf('endstream', start);
    if (end < 0) break;
    const dict = m[1];
    re.lastIndex = end + 9;
    let rawEnd = end;
    const lenMatch = /\/Length\s+(\d+)\b/.exec(dict);
    let usedLen = false;
    if (lenMatch) {
      const declared = parseInt(lenMatch[1], 10);
      if (declared >= 0 && start + declared <= end) {
        const tail = bin.slice(start + declared, end);
        if (/^[\r\n]*$/.test(tail)) {
          rawEnd = start + declared;
          usedLen = true;
        }
      }
    }
    let slice = u8.subarray(start, rawEnd);
    if (!usedLen) slice = stripTrailingEol(slice);
    const isImage = /\/Subtype\s*\/Image\b/.test(dict) || /\/(?:DCTDecode|JPXDecode|CCITTFaxDecode|JBIG2Decode)\b/.test(dict);
    if (isImage) { hasImage = true; continue; }
    entries.push({ dict, slice, flate: /\/FlateDecode\b/.test(dict), otherFilter: /\/Filter\b/.test(dict) && !/\/FlateDecode\b/.test(dict) });
  }
  return { entries, hasImage };
}

function finalizePdfChunks(chunks, hasImage, opts) {
  const rawText = textFromStreams(chunks);
  if (rawText && rawText.trim()) {
    const text = opts && opts.maxTextChars ? rawText.slice(0, opts.maxTextChars) : rawText;
    return { text, status: 'ok' };
  }
  if (hasImage) {
    return { text: null, status: 'ocr_needed', error: { code: 'ocr_needed', message: 'Scanned or image-only PDF requires OCR' } };
  }
  return { text: null, status: 'unsupported', error: { code: 'pdf_extract_failed', message: 'PDF contains no extractable text layer' } };
}

function extractPdfSync(bytes, opts = {}) {
  const u8 = toU8(bytes);
  const bin = u8ToLatin1(u8);
  if (/\/Encrypt\b/.test(bin)) {
    return { text: null, status: 'encrypted', error: { code: 'encrypted_attachment', message: 'PDF is encrypted' } };
  }
  const maxUncompressed = opts.maxUncompressedBytes || 10 * 1024 * 1024;
  const { entries, hasImage } = parseStreamEntries(bin, u8);
  const chunks = [];
  let totalUncompressed = 0;
  const zlib = typeof require === 'function' ? require('zlib') : null;
  for (const e of entries) {
    if (e.flate) {
      if (!zlib) continue;
      const rem = Math.max(1, maxUncompressed - totalUncompressed);
      let inflated;
      try {
        inflated = zlib.inflateSync(Buffer.from(e.slice.buffer, e.slice.byteOffset, e.slice.byteLength), { maxOutputLength: rem + 1 });
      } catch (err) {
        if (err && err.code === 'ERR_BUFFER_TOO_LARGE') {
          return { text: null, status: 'oversized', error: { code: 'oversized_attachment', message: 'Decompressed PDF stream exceeds limit' } };
        }
        continue;
      }
      totalUncompressed += inflated.length;
      if (totalUncompressed > maxUncompressed) {
        return { text: null, status: 'oversized', error: { code: 'oversized_attachment', message: 'Decompressed PDF content exceeds limit' } };
      }
      chunks.push(inflated.toString('latin1'));
    } else if (!e.otherFilter) {
      totalUncompressed += e.slice.length;
      if (totalUncompressed > maxUncompressed) {
        return { text: null, status: 'oversized', error: { code: 'oversized_attachment', message: 'PDF content exceeds limit' } };
      }
      chunks.push(u8ToLatin1(e.slice));
    }
  }
  return finalizePdfChunks(chunks, hasImage, opts);
}

async function extractPdf(bytes, opts = {}) {
  const u8 = toU8(bytes);
  const bin = u8ToLatin1(u8);
  if (/\/Encrypt\b/.test(bin)) {
    return { text: null, status: 'encrypted', error: { code: 'encrypted_attachment', message: 'PDF is encrypted' } };
  }
  const maxUncompressed = opts.maxUncompressedBytes || 10 * 1024 * 1024;
  const inflateFn = typeof opts.inflate === 'function' ? opts.inflate : (b, rem) => defaultInflate(b, rem);
  const { entries, hasImage } = parseStreamEntries(bin, u8);
  const chunks = [];
  let totalUncompressed = 0;
  for (const e of entries) {
    if (e.flate) {
      let inflated;
      try {
        inflated = toU8(await inflateFn(e.slice, Math.max(1, maxUncompressed - totalUncompressed)));
      } catch (err) {
        if (err && err.code === 'oversized_attachment') {
          return { text: null, status: 'oversized', error: { code: 'oversized_attachment', message: err.message || 'PDF stream exceeds decompression limit' } };
        }
        continue;
      }
      totalUncompressed += inflated.length;
      if (totalUncompressed > maxUncompressed) {
        return { text: null, status: 'oversized', error: { code: 'oversized_attachment', message: 'Decompressed PDF content exceeds limit' } };
      }
      chunks.push(u8ToLatin1(inflated));
    } else if (!e.otherFilter) {
      totalUncompressed += e.slice.length;
      if (totalUncompressed > maxUncompressed) {
        return { text: null, status: 'oversized', error: { code: 'oversized_attachment', message: 'PDF content exceeds limit' } };
      }
      chunks.push(u8ToLatin1(e.slice));
    }
  }
  return finalizePdfChunks(chunks, hasImage, opts);
}

return { textFromStreams, parseCMap, extractPdfSync, extractPdf };
});

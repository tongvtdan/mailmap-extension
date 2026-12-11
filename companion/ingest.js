/* Provider-agnostic mail + attachment ingestion for the AI Order Companion.
   Normalizes .mbox, .eml and loose .txt/.csv/.pdf files into NormalizedThread and
   Attachment objects (same shapes as extension/order/ingest.js).
   Offline only: no network calls. MIME/header helpers mirror extension/mbox.js
   and share the extension parser. This adapter reads local files and preserves Node Buffer callbacks. */
'use strict';

const fs = require('fs');
const path = require('path');

const shared = require('../extension/order/ingest');
const { DEFAULTS, MAIL_EXT, ATTACH_EXT, decodeWords, parseAddrs, splitMbox } = shared;
function ingest(files, opts) {
  const pdf = opts && opts.pdfExtractor;
  return shared.ingest(files, pdf ? { ...opts, pdfExtractor: (data, meta) => pdf(Buffer.from(data), meta) } : opts);
}

/* Collect .mbox/.eml/.txt/.csv/.pdf files from a file or directory (sorted, recursive) and ingest them. */
async function ingestPath(target, opts) {
  const files = [];
  const errors = [];
  const walk = (p) => {
    let st; try { st = fs.statSync(p); } catch (e) { errors.push({ severity: 'error', code: 'not_found', message: `Cannot read ${p}`, input: p, account: null }); return; }
    if (st.isDirectory()) { for (const f of fs.readdirSync(p).sort()) if (!f.startsWith('.')) walk(path.join(p, f)); return; }
    const ext = path.extname(p).toLowerCase();
    if (!MAIL_EXT.has(ext) && !(ATTACH_EXT.has(ext) && (opts && opts.includeLooseAttachments !== false))) return;
    if (st.size > ((opts && opts.maxInputBytes) || DEFAULTS.maxInputBytes)) {
      errors.push({ severity: 'error', code: 'oversized_input', message: `Input is ${st.size} bytes`, input: path.relative(target, p) || p, account: null }); return;
    }
    files.push({ name: path.relative(fs.statSync(target).isDirectory() ? target : path.dirname(target), p), data: fs.readFileSync(p) });
  };
  walk(target);
  const r = await ingest(files, opts);
  r.errors = errors.concat(r.errors);
  return r;
}

module.exports = { ingest, ingestPath, decodeWords, parseAddrs, splitMbox, DEFAULTS };

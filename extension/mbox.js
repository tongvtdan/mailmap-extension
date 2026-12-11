/* Streaming mbox reader (Google Takeout, Thunderbird, Apple Mail export).
   Keeps headers plus a short snippet per message; groups into threads by
   X-GM-THRID (Gmail), then References / In-Reply-To, then subject. */
(function (g) {
  'use strict';

  function decodeWords(s) {
    return String(s || '').replace(/=\?([^?]+)\?([bqBQ])\?([^?]*)\?=(\s+(?==\?))?/g, (_, cs, enc, txt) => {
      try {
        let bytes;
        if (enc.toUpperCase() === 'B') bytes = Uint8Array.from(atob(txt), (c) => c.charCodeAt(0));
        else { const t = txt.replace(/_/g, ' '); const arr = []; for (let i = 0; i < t.length; i++) { if (t[i] === '=' && /[0-9a-f]{2}/i.test(t.substr(i + 1, 2))) { arr.push(parseInt(t.substr(i + 1, 2), 16)); i += 2; } else arr.push(t.charCodeAt(i)); } bytes = Uint8Array.from(arr); }
        return new TextDecoder(cs.toLowerCase().replace(/^(utf8)$/, 'utf-8')).decode(bytes);
      } catch (e) { return txt; }
    });
  }
  function parseHeaders(block) {
    const h = {}; const lines = block.replace(/\r/g, '').split('\n');
    let cur = null;
    for (const line of lines) {
      if (/^[ \t]/.test(line) && cur) { h[cur] += ' ' + line.trim(); continue; }
      const m = line.match(/^([\w-]+):\s*(.*)$/); if (!m) continue;
      cur = m[1].toLowerCase(); h[cur] = h[cur] ? h[cur] + ', ' + m[2] : m[2];
    }
    return h;
  }
  function parseAddrs(s) {
    const out = []; if (!s) return out;
    const parts = decodeWords(s).match(/("[^"]*"|[^,])+/g) || [];
    for (const p of parts) {
      const m = p.match(/<([^>]+)>/); const email = (m ? m[1] : p).trim().toLowerCase();
      if (!/@/.test(email)) continue;
      const name = m ? p.replace(/<[^>]+>/, '').replace(/"/g, '').trim() : '';
      out.push({ email, name });
    }
    return out;
  }
  function qp(s) { return s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))); }
  // strings below are 'binary' (one char per byte, read as latin1); decode once as UTF-8, else keep latin1
  function utf8(binStr) { try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binStr, (c) => c.charCodeAt(0) & 255)); } catch (e) { return binStr; } }
  const SCRIPT_RE = new RegExp('<script[\\s\\S]*?<\\/' + 'script>', 'gi');
  const STYLE_RE = new RegExp('<style[\\s\\S]*?<\\/' + 'style>', 'gi');
  function stripHtml(s) {
    return String(s || '')
      .replace(SCRIPT_RE, ' ')
      .replace(STYLE_RE, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/&#(\d+);/g, (_, n) => { const c = Number(n); return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : ' '; })
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => { const c = parseInt(h, 16); return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : ' '; });
  }
  function bodyText(headers, body, depth = 0) {
    if (depth > 10) return '';
    const ct = headers['content-type'] || 'text/plain';
    const bm = ct.match(/boundary="?([^";]+)"?/i);
    const boundary = bm && bm[1] ? bm[1].trim() : '';
    if (/multipart/i.test(ct) && boundary) {
      const parts = body.split('--' + boundary);
      let html = null;
      for (const part of parts) {
        const i = part.search(/\r?\n\r?\n/); if (i < 0) continue;
        const ph = parseHeaders(part.slice(0, i)); const pb = part.slice(i).replace(/^\s+/, '');
        const pct = ph['content-type'] || '';
        if (/multipart/i.test(pct)) { const t = bodyText(ph, pb, depth + 1); if (t) return t; }
        if (/text\/plain/i.test(pct)) return decodeBody(ph, pb);
        if (/text\/html/i.test(pct) && !html) html = stripHtml(decodeBody(ph, pb));
      }
      return html || '';
    }
    const t = decodeBody(headers, body);
    return /text\/html/i.test(ct) ? stripHtml(t) : t;
  }
  function decodeBody(h, b) {
    const enc = (h['content-transfer-encoding'] || '').toLowerCase();
    if (enc.includes('base64')) { try { return atob(b.replace(/[^A-Za-z0-9+/=]/g, '')); } catch (e) { return ''; } }
    if (enc.includes('quoted')) return qp(b);
    return b;
  }
  function snippet(text) {
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    const keep = [];
    for (const l of lines) {
      if (/^\s*>/.test(l)) continue;
      if (/^On .+wrote:\s*$/i.test(l.trim()) || /^-----Original Message-----/i.test(l.trim())) break;
      keep.push(l);
    }
    return keep.join(' ').replace(/\s+/g, ' ').trim().slice(0, 600);
  }

  function parseMessage(raw) {
    const i = raw.search(/\r?\n\r?\n/);
    const head = i < 0 ? raw : raw.slice(0, i);
    const h = parseHeaders(utf8(head.replace(/^From .*\r?\n/, '')));
    const body = i < 0 ? '' : raw.slice(i).replace(/^\s+/, '');
    const d = new Date(h.date || ''); const from = parseAddrs(h.from)[0];
    const refs = ((h.references || '') + ' ' + (h['in-reply-to'] || '')).match(/<[^>]+>/g) || [];
    return {
      messageId: (h['message-id'] || '').trim(), refs, thrid: h['x-gm-thrid'] ? h['x-gm-thrid'].trim() : null,
      labels: h['x-gmail-labels'] || '',
      subject: decodeWords(h.subject || '(no subject)').trim(),
      from, to: parseAddrs(h.to).concat(parseAddrs(h.cc)),
      date: isNaN(d) ? null : d.toISOString(),
      ...(() => { const txt = utf8(bodyText(h, body.slice(0, 400000))); const nm = (from && from.name) || ''; const c = self.MMExtract && !self.__mmStrict ? self.MMExtract.extract(txt, isNaN(d) ? null : d.toISOString(), { fromName: nm }) : []; return { snippet: self.__mmStrict ? '' : snippet(txt), cands: c.length ? c : undefined }; })(),
    };
  }

  function toHex(dec) { try { return BigInt(dec).toString(16); } catch (e) { return null; } }

  /* Read a File in slices so multi-GB Takeout exports don't load at once. */
  async function parseFile(file, onProgress) {
    const CHUNK = 8 * 1024 * 1024; const MAX_MSG_BYTES = 16 * 1024 * 1024;
    const dec = new TextDecoder('latin1'); // bytes preserved; decoded per part
    let buf = ''; let overflowHead = ''; let pos = 0; const msgs = [];
    const flush = (final) => {
      const re = /\r?\nFrom [^\r\n]*\r?\n/g; let last = 0; let m; const starts = [];
      while ((m = re.exec(buf))) starts.push(m.index + (buf[m.index] === '\r' ? 2 : 1));
      let prev = (overflowHead || buf.startsWith('From ')) ? 0 : (starts.length ? starts.shift() : -1);
      if (prev < 0) {
        if (!final && buf.length > MAX_MSG_BYTES) buf = buf.slice(-1024);
        if (final) buf = '';
        return;
      }
      if (overflowHead) {
        const firstEnd = starts.length ? starts.shift() : (final ? buf.length : -1);
        if (firstEnd >= 0) {
          msgs.push(parseMessage(overflowHead));
          overflowHead = '';
          prev = firstEnd;
        } else {
          if (buf.length > 1024) buf = buf.slice(-1024);
          return;
        }
      }
      for (const s of starts) { msgs.push(parseMessage(buf.slice(prev, s))); prev = s; }
      last = prev;
      if (final) {
        if (buf.slice(last).trim()) msgs.push(parseMessage(buf.slice(last)));
        buf = '';
      } else {
        buf = buf.slice(last);
        if (buf.length > MAX_MSG_BYTES) {
          overflowHead = buf.slice(0, 450000);
          buf = buf.slice(-1024);
        }
      }
    };
    while (pos < file.size) {
      const slice = file.slice(pos, pos + CHUNK);
      buf += dec.decode(new Uint8Array(await slice.arrayBuffer()), { stream: true });
      pos += CHUNK; flush(false);
      if (onProgress) onProgress(Math.min(1, pos / file.size), msgs.length);
      await new Promise((r) => setTimeout(r, 0));
    }
    flush(true);
    // header fields were read as latin1; fix UTF-8 that wasn't RFC2047-encoded
    return group(msgs);
  }

  function group(msgs) {
    const byId = new Map(); const threads = new Map();
    const keyFor = (m) => {
      if (m.thrid) { const hex = toHex(m.thrid); if (hex) return hex; }
      for (const r of m.refs) if (byId.has(r)) return byId.get(r);
      if (m.refs[0]) return 'ref:' + m.refs[0];
      return 'subj:' + String(m.subject).replace(/^\s*((re|fw|fwd|aw|sv)\s*:\s*)+/i, '').toLowerCase().trim();
    };
    msgs.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    for (const m of msgs) {
      const k = keyFor(m); if (m.messageId) byId.set(m.messageId, k);
      let t = threads.get(k);
      if (!t) {
        t = { key: k, subject: m.subject, source: 'mbox', participants: new Map(), messages: [], labels: new Set(),
          url: /^[0-9a-f]+$/.test(k) ? 'https://mail.google.com/mail/u/0/#all/' + k : null };
        threads.set(k, t);
      }
      for (const p of [m.from].concat(m.to).filter(Boolean)) if (!t.participants.has(p.email)) t.participants.set(p.email, p);
      m.labels.split(',').map((s) => s.trim()).filter(Boolean).forEach((l) => t.labels.add(l));
      t.messages.push({ id: m.messageId || 'm' + t.messages.length, from: m.from && m.from.email, fromName: m.from && m.from.name, date: m.date, snippet: self.__mmStrict ? undefined : m.snippet, cands: self.__mmStrict ? undefined : m.cands });
    }
    return [...threads.values()].map((t) => Object.assign(t, { participants: [...t.participants.values()], labels: [...t.labels],
      lastDate: (t.messages[t.messages.length - 1] || {}).date })).sort((a, b) => (b.lastDate || '').localeCompare(a.lastDate || ''));
  }

  g.MMmbox = { parseFile, parseMessage, group, decodeWords };
})(typeof self !== 'undefined' ? self : this);

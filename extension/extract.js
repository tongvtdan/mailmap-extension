/* MailMap local extractor: finds decisions, actions / tasks, questions and deadlines
   in email text, on this computer, with rules (no AI, no network).
   Everything it finds is a suggestion until you confirm it.
   extract() has no dependencies so the Gmail content script can use it. */
(function (g) {
  'use strict';

  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };
  const DAYS = { sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6 };
  const MON = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
  const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  function addBiz(d, n) { let x = new Date(d); while (n > 0) { x = addDays(x, 1); if (x.getDay() % 6) n--; } return x; }
  function withYear(ref, m, day, y) {
    if (y) { y = +y; if (y < 100) y += 2000; return new Date(y, m, day); }
    let d = new Date(ref.getFullYear(), m, day);
    if (d < addDays(ref, -45)) d = new Date(ref.getFullYear() + 1, m, day); // "Jan 5" written in December
    return d;
  }

  /* First date in a sentence, resolved against the email's own date. Returns {date:'YYYY-MM-DD', text}. */
  function findDate(s, refDate) {
    const ref = refDate ? new Date(refDate) : new Date(); if (isNaN(ref)) return null;
    ref.setHours(12, 0, 0, 0);
    let m;
    const ok = (d, text) => (d && !isNaN(d) && Math.abs(d - ref) < 400 * 864e5 ? { date: iso(d), text } : null);
    if ((m = s.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/))) return ok(new Date(+m[1], m[2] - 1, +m[3]), m[0]);
    if ((m = s.match(new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s-]+(?:of\\s+)?' + MON + '\\.?(?:[\\s,-]+(\\d{4}|\\d{2})\\b)?', 'i')))) return ok(withYear(ref, MONTHS[m[2].slice(0, 3).toLowerCase()], +m[1], m[3]), m[0]);
    if ((m = s.match(new RegExp('\\b' + MON + '\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?', 'i')))) return ok(withYear(ref, MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2], m[3]), m[0]);
    if ((m = s.match(/\b(\d{1,2})[\/.](\d{1,2})(?:[\/.](\d{4}|\d{2}))?\b/)) && !/\d[\/.]\d+[\/.]\d+[\/.]/.test(s)) {
      let a = +m[1], b = +m[2]; // day/month by default (Asia / Europe); month/day only when it's the only valid reading
      let day = a, mon = b; if (b > 12 && a <= 12) { day = b; mon = a; }
      if (mon >= 1 && mon <= 12 && day >= 1 && day <= 31 && (m[3] || /\b(by|before|on|due|eta|etd|until|till|deadline)\s*$/i.test(s.slice(0, m.index)))) return ok(withYear(ref, mon - 1, day, m[3]), m[0]);
    }
    if ((m = s.match(/\b(today|tonight|eod|end of (?:the )?day|cob|close of business)\b/i))) return ok(ref, m[0]);
    if ((m = s.match(/\btomorrow\b/i))) return ok(addDays(ref, 1), m[0]);
    if ((m = s.match(/\b(?:end of (?:this |the )?week|eow)\b/i))) return ok(addDays(ref, (5 - ref.getDay() + 7) % 7), m[0]);
    if ((m = s.match(/\bend of (?:this |the )?month\b/i))) return ok(new Date(ref.getFullYear(), ref.getMonth() + 1, 0), m[0]);
    if ((m = s.match(/\b(next|this|by|on|before|until)\s+(mon|tues?|wed|thur?s?|fri|sat|sun)[a-z]*\b/i))) {
      const want = DAYS[m[2].toLowerCase().slice(0, 3)];
      const n = (want - ref.getDay() + 7) % 7 || 7;
      return ok(addDays(ref, n), m[0]);
    }
    if ((m = s.match(/\b(?:within|in)\s+(\d{1,3})\s+(business |working )?(day|week)s?\b/i))) { const n = +m[1]; return ok(m[3].toLowerCase() === 'week' ? addDays(ref, n * 7) : m[2] ? addBiz(ref, n) : addDays(ref, n), m[0]); }
    if ((m = s.match(/\b(?:lead time|delivery)\s*(?:is|of|:)?\s*(\d{1,3})\s*(business |working )?(day|week)s?\b/i))) { const n = +m[1]; return ok(m[3].toLowerCase() === 'week' ? addDays(ref, n * 7) : m[2] ? addBiz(ref, n) : addDays(ref, n), m[0]); }
    return null;
  }

  /* Remove quoted history and signatures so we only read what this message adds. */
  function ownText(text) {
    const out = [];
    for (const raw of String(text || '').replace(/\r/g, '').split('\n')) {
      const l = raw.trim();
      if (/^>/.test(l)) continue;
      if (/^(On .{6,200}wrote:|-{2,}\s*Original Message|From:\s.+|Sent from my |-- ?$|_{5,})/i.test(l)) break;
      if (/^(best|kind|warm)?\s*regards,?$|^(thanks|thank you|cheers|sincerely|br),?$|^trân trọng/i.test(l) && out.length) break;
      out.push(raw);
    }
    return out.join('\n');
  }

  const DECISION = /\b(we(?:'ve| have)? (?:decided|agreed|chosen|approved|confirmed|accepted)|(?:is|are|has been|have been) (?:approved|confirmed|accepted|agreed|finali[sz]ed|released|awarded)|approved|go ahead|green light|please proceed|let'?s (?:go with|proceed|use)|we(?:'ll| will) go with|decision(?: is)?:|agreed to|final (?:price|quote|design|drawing|qty|quantity)|po (?:is |has been )?(?:released|issued|placed|confirmed)|order (?:is )?confirmed|đồng ý|chốt|duyệt)\b/i;
  const NOT_DECISION = /\b(not approved|if approved|once approved|pending approval|for (?:your )?approval|to be confirmed|tbc|need(?:s)? (?:your )?approval)\b/i;
  const ACTION = /\b(i(?:'ll| will| shall| am going to)|we(?:'ll| will| shall| are going to)|will (?:send|share|ship|deliver|revert|update|confirm|check|arrange|provide|prepare|issue|follow up|get back)|please (?:send|provide|confirm|quote|advise|arrange|check|update|share|review|sign|return|revise|prepare|ship|deliver|let (?:me|us) know|make sure|note)|kindly (?:\w+)|can you|could you|would you (?:please )?(?:send|check|confirm|provide)|need(?:s)? to|must|action(?: item)?s?:|to ?do:|follow[- ]up|remind|awaiting|waiting for|vui lòng|nhờ|cần)\b/i;
  const DEADLINE = /\b(by|before|no later than|until|till|due|deadline|eta|etd|delivery (?:date|by|on)?|ship(?:ping|ment)? (?:date|by|on)|lead time|within|ready (?:by|on)|expected (?:on|by)|hạn)\b/i;
  const SMALLTALK = /^(hi|hello|dear|thanks|thank you|how are you|hope (?:you|this)|good (?:morning|afternoon|day)|noted|ok|okay|sure|well received)\b.{0,30}$/i;

  /* Candidates in one message. ref = the message's date. */
  function extract(text, refDate, opts) {
    const body = ownText(text).slice(0, 12000);
    const parts = body.replace(/\s*\n\s*\n\s*/g, '\n').split(/\n|(?<=[.!?])\s+(?=[A-Z0-9"“(])/);
    const out = []; const seen = new Set();
    for (let s of parts) {
      s = s.replace(/\s+/g, ' ').replace(/^[-•*·\d.)\s]+/, '').trim();
      if (s.length < 12 || s.length > 320 || SMALLTALK.test(s) || seen.has(s.toLowerCase())) continue;
      if ((s.match(/[a-zÀ-ỹ]/gi) || []).length < s.length * 0.5) continue; // tables, numbers, signatures
      const when = findDate(s, refDate);
      let type = null, kind = '';
      if (DECISION.test(s) && !NOT_DECISION.test(s) && !/\?\s*$/.test(s)) type = 'decision';
      else if (/\?\s*$/.test(s) && s.split(/\s+/).length >= 4) type = 'question';
      else if (ACTION.test(s)) { type = 'commitment'; kind = 'action'; }
      if (when && (DEADLINE.test(s) || type === 'commitment')) { if (type !== 'decision' && type !== 'question') type = 'commitment'; kind = 'deadline'; }
      if (!type) continue;
      seen.add(s.toLowerCase());
      const owner = /^(i|we)(?:'ll| will| shall| am| are going to)\b/i.test(s) && opts && opts.fromName ? opts.fromName : '';
      out.push({ type, kind, text: s, due: when && type !== 'decision' ? when.date : '', dueText: when ? when.text : '', owner });
      if (out.length >= 10) break;
    }
    return out;
  }

  function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
  const candId = (threadKey, msgId, text) => 'cand|' + threadKey + '|' + msgId + '|' + hash(String(text).toLowerCase().replace(/\s+/g, ' ').trim());

  /* Not-yet-confirmed candidates in one thread (rules + Claude). Needs MM. t can be a live thread from Gmail. */
  function forThread(db, mapId, t) {
    const out = []; const dismissed = new Set(db.dismissed || []);
    const items = db.items.filter((i) => i.mapId === mapId && i.evidence && i.evidence.threadKey === t.key);
    const low = (x) => String(x || '').toLowerCase();
    const known = (mid, text) => items.some((i) => i.candId === candId(t.key, mid, text) || low(i.evidence.quote || i.text).includes(low(text).slice(0, 60)) || low(text).includes(low(i.evidence.quote || i.text).slice(0, 60)));
    const push = (c, m, source) => {
      const id = candId(t.key, m.id, c.text); if (dismissed.has(id) || known(m.id, c.text) || out.some((x) => x.id === id)) return;
      out.push(Object.assign({}, c, { id, threadKey: t.key, messageId: m.id, from: m.from, fromName: m.fromName, date: m.date, url: t.url, source }));
    };
    for (const m of t.messages || []) (m.cands || (m.snippet ? extract(m.snippet, m.date, { fromName: m.fromName }) : [])).forEach((c) => push(c, m, 'scan'));
    ((db.aiItems || {})[t.key] || []).forEach((c) => { const m = (t.messages || []).find((x) => x.id === c.messageId) || (t.messages || [])[(t.messages || []).length - 1] || { id: 'ai' }; push(c, m, 'ai'); });
    return out;
  }
  /* All not-yet-confirmed candidates in a map, newest first. */
  function suggestItems(db, mapId) {
    return MM.mapThreads(db, mapId).flatMap((t) => forThread(db, mapId, t)).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }

  g.MMExtract = { extract, findDate, ownText, candId, forThread, suggestItems };
})(typeof self !== 'undefined' ? self : this);

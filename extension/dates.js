/* MailMap date reader for Gmail's on-screen dates, in any display language.
   Gmail shows dates like "Wed, Nov 26, 2025, 10:31 AM" in English but "26 thg 11, 2025, 10:31" in Vietnamese,
   and the browser's Date() only understands the English-style ones. Classic script: sets self.MMDates. */
(function (g) {
  'use strict';
  const cache = new Map();
  // month names (long and short) in the page's language, plus Vietnamese "thg 11" / "tháng 11"
  function monthNames(lang) {
    if (cache.has(lang)) return cache.get(lang);
    const map = new Map();
    for (const loc of [lang, 'en']) {
      for (const style of ['long', 'short']) {
        try {
          const f = new Intl.DateTimeFormat(loc, { month: style, timeZone: 'UTC' });
          for (let m = 0; m < 12; m++) {
            const name = f.format(new Date(Date.UTC(2020, m, 15))).toLowerCase().replace(/\.$/, '');
            if (name && !/^\d+$/.test(name) && !map.has(name)) map.set(name, m + 1);
          }
        } catch (e) { /* unknown locale */ }
      }
    }
    cache.set(lang, map);
    return map;
  }
  // day-before-month or month-before-day for all-number dates, from the locale's own format
  function dayFirst(lang) {
    try {
      const parts = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'numeric', year: 'numeric' }).formatToParts(new Date(2020, 10, 26));
      return parts.findIndex((p) => p.type === 'day') < parts.findIndex((p) => p.type === 'month');
    } catch (e) { return true; }
  }

  function parse(s, lang) {
    if (!s) return null;
    const clean = String(s).replace(/[  ]/g, ' ').replace(/\(.*?\)/g, '').replace(/\s+at\s+/i, ' ').trim();
    if (!clean) return null;
    // English-style text: the browser already reads it
    if (/[a-z]{3}/i.test(clean) && !/thg|tháng/i.test(clean)) {
      const d = new Date(clean);
      if (!isNaN(d) && d.getFullYear() > 1990) return d.toISOString();
    }
    const low = clean.toLowerCase();
    // time: 10:31, 10:31:05, with AM/PM or Vietnamese SA (morning) / CH (afternoon)
    let hh = 0, mi = 0, ss = 0;
    const tm = low.match(/(\d{1,2})[:h.](\d{2})(?::(\d{2}))?\s*(am|pm|sa|ch|a\.m\.|p\.m\.)?/);
    let rest = low;
    if (tm) {
      hh = +tm[1]; mi = +tm[2]; ss = tm[3] ? +tm[3] : 0;
      const ap = tm[4] || '';
      if (/^(pm|ch|p\.m\.)$/.test(ap) && hh < 12) hh += 12;
      if (/^(am|sa|a\.m\.)$/.test(ap) && hh === 12) hh = 0;
      rest = low.replace(tm[0], ' ');
    }
    rest = rest.replace(/(^|[\s,])(th|thứ)\s*[2-7](?=[\s,]|$)/g, ' '); // Vietnamese weekday "Th 4" = Wednesday
    const yearM = rest.match(/\b(19|20)\d{2}\b/);
    let year = yearM ? +yearM[0] : null;
    if (yearM) rest = rest.replace(yearM[0], ' ');
    let month = null, day = null;
    const vi = rest.match(/(?:thg|tháng)\s*(\d{1,2})/);
    if (vi) { month = +vi[1]; rest = rest.replace(vi[0], ' '); }
    if (!month) {
      const names = monthNames(lang || 'en');
      const words = rest.match(/[^\s\d,./-]+/g) || [];
      for (const w of words) { const k = w.replace(/\.$/, ''); if (names.has(k)) { month = names.get(k); rest = rest.replace(w, ' '); break; } }
    }
    const nums = (rest.match(/\b\d{1,2}\b/g) || []).map(Number);
    if (month) day = nums.find((n) => n >= 1 && n <= 31) || null;
    else if (nums.length >= 2) {
      const [a, b] = nums; const df = dayFirst(lang || 'en');
      day = df ? a : b; month = df ? b : a;
      if (month > 12 && day <= 12) [day, month] = [month, day];
    }
    if (!month || !day || month > 12 || day > 31) return null;
    if (!year) { // Gmail drops the year for this year's dates
      const now = new Date(); year = now.getFullYear();
      if (new Date(year, month - 1, day) > new Date(now.getTime() + 2 * 864e5)) year -= 1;
    }
    const d = new Date(year, month - 1, day, hh, mi, ss);
    return isNaN(d) || d.getMonth() !== month - 1 ? null : d.toISOString();
  }
  g.MMDates = { parse };
})(typeof self !== 'undefined' ? self : this);

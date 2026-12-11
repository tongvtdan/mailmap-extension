// Unit test: Gmail dates in English and other display languages
const fs = require('fs'); const vm = require('vm'); const assert = require('assert');
const ctx = { console, Intl, Date }; ctx.self = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync('extension/dates.js', 'utf8'), ctx);
const P = (s, lang) => { const r = ctx.MMDates.parse(s, lang); if (!r) return null; const d = new Date(r); return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()].join('-'); };
const cases = [
  ['Wed, Nov 26, 2025, 10:31 AM', 'en', '2025-11-26-10-31'],
  ['Wed, Nov 26, 2025 at 2:05 PM', 'en', '2025-11-26-14-5'],
  ['Wed, 26 Nov 2025, 10:31', 'en-GB', '2025-11-26-10-31'],
  ['Th 4, 26 thg 11, 2025, 10:31', 'vi', '2025-11-26-10-31'],
  ['10:31 26 thg 11, 2025', 'vi', '2025-11-26-10-31'],
  ['Thứ Tư, 26 tháng 11, 2025 lúc 22:05', 'vi', '2025-11-26-22-5'],
  ['26/11/2025, 10:31', 'vi', '2025-11-26-10-31'],
  ['11/26/2025, 10:31 AM', 'en-US', '2025-11-26-10-31'],
  ['mer. 26 nov. 2025, 10:31', 'fr', '2025-11-26-10-31'],
  ['Mi., 26. Nov. 2025, 10:31', 'de', '2025-11-26-10-31'],
];
for (const [s, lang, want] of cases) assert.strictEqual(P(s, lang), want, s);
assert.strictEqual(ctx.MMDates.parse('', 'vi'), null);
assert.strictEqual(ctx.MMDates.parse('no date here', 'en'), null);
console.log('DATES OK', cases.length, 'formats');

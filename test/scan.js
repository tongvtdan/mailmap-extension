// Unit test: smart scanner on a manufacturing project
const fs = require('fs'); const vm = require('vm');
const ctx = { console, localStorage: undefined }; ctx.self = ctx; vm.createContext(ctx);
for (const f of ['extension/core.js', 'extension/scan.js']) vm.runInContext(fs.readFileSync(f, 'utf8'), ctx);
const { MM, MMScan } = ctx;
console.log('terms:', JSON.stringify(MMScan.terms('Please quote 50 pcs bracket BRK-2231-A in SUS304, PO MKR261118001, SOC 2026709999, 1,200 pcs, AL6061-T6, dated 20261118')));
const db = MM.emptyDb(); db.settings.selfEmails = ['dan@maker.example'];
const m = MM.createMap(db, 'MKR PO');
const T = (key, subject, ppl, snip, date, refs) => MM.addThreadToMap(db, { key, subject, participants: ppl.map((e) => ({ email: e, name: e.split('@')[0] })), messages: [{ id: key + 'm', from: ppl[0], date, snippet: snip, refs }] }, m.id);
T('po', '(REVISED) MKR PO MKR261118001 / PINV & SOC 2026709999', ['lena@buyer.example', 'dan@maker.example'], 'Attached signed PO for 50 pcs bracket BRK-2231-A', '2026-11-25T05:00:00Z');
T('rfq', 'RFQ - fabricate 50 pcs bracket', ['lena@buyer.example', 'dan@maker.example'], 'Please quote 50 pcs per drawing BRK-2231-A, material SUS304', '2026-11-10T02:00:00Z');
T('mat', 'Quote request SUS304 round bar OD40', ['th@metals.example', 'dan@maker.example'], 'For job MKR261118001 we need SUS304 OD40 x 3m', '2026-11-13T07:00:00Z');
T('plat', 'Plating quote zinc nickel', ['sales@plating.example', 'dan@maker.example'], 'Zinc nickel plating for 50 pcs brackets', '2026-11-17T03:00:00Z', { ids: ['BRK-2231-A'], grades: [], qty: ['50 pcs'] });
T('ship', 'DHL AWB 1234567890 for PO MKR261118001', ['ops@buyer.example', 'dan@maker.example'], 'Shipment booked', '2026-12-01T03:00:00Z');
T('noise', 'Lunch on Friday?', ['friend@gmail.com'], 'See you', '2026-11-20T03:00:00Z');
const sl = MMScan.suggestLinks(db, m.id);
sl.forEach((l) => console.log('link:', l.a, '-' + l.label + '->', l.b, l.score, '|', l.reasons.join('; ')));
const want = [['mat', 'po', 'material for'], ['plat', 'po', 'sub-vendor for'], ['rfq', 'po', 'feeds into'], ['po', 'ship', 'feeds into']];
let ok = true; for (const [a, b, label] of want) { const hit = sl.find((l) => l.a === a && l.b === b && l.label === label) || sl.find((l) => (l.a === a || l.b === a) && l.label === label); if (!hit) { ok = false; console.log('MISSING', a, b, label); } }
if (sl.some((l) => l.a === 'noise' || l.b === 'noise')) { ok = false; console.log('noise linked'); }
// dismiss and link remove suggestions
MM.addLink(db, m.id, 'mat', 'po', 'material for'); db.dismissed.push(MMScan.pairKey(m.id, 'plat', 'po'));
const sl2 = MMScan.suggestLinks(db, m.id); if (sl2.some((l) => l.id === MMScan.pairKey(m.id, 'plat', 'po') || l.id === MMScan.pairKey(m.id, 'mat', 'po'))) { ok = false; console.log('dismiss/link not respected'); }
console.log('queries:', MMScan.suggestQueries(db, m.id).map((q) => q.label + ' => ' + q.q).join(' | '));
const prof = MMScan.mapProfile(db, m.id);
const r1 = MMScan.scoreAgainst(prof, { subject: 'Painting quote for BRK-2231-A', snippet: '50 pcs', participants: [{ email: 'x@paintco.com' }] }, db.settings.selfEmails);
const r2 = MMScan.scoreAgainst(prof, { subject: 'Newsletter November', snippet: 'Big sale', participants: [{ email: 'news@shop.com' }] }, db.settings.selfEmails);
console.log('row scores:', r1.score, r1.reasons, '|', r2.score); if (!(r1.score >= 5 && r2.score < 2)) ok = false;
// T3 (R3): revision and finish terms, attachment text in features, finish in link scoring
const chk = (cond, msg) => { if (!cond) { ok = false; console.log('FAIL', msg); } };
const tr = MMScan.terms('Update MM-BRK-2502 to rev C (was Rev. B), REVISION 2; finish RAL 7035 matte, not RAL7035 semi gloss. We rev it up.');
console.log('rev/finish terms:', JSON.stringify({ revs: tr.revs, finishes: tr.finishes }));
chk(JSON.stringify(tr.revs) === JSON.stringify(['REV C', 'REV B', 'REV 2']), 'revs');
chk(JSON.stringify(tr.finishes) === JSON.stringify(['RAL 7035', 'matte', 'semi-gloss']), 'finishes');
chk(MMScan.terms('matt satin high-gloss textured').finishes.join() === 'matte,satin,high-gloss,textured', 'gloss words');
chk(MMScan.terms('review the revenue; format; rev is due').revs.length === 0, 'no false revs');
chk(MMScan.terms('BRK-2231-A').ids.includes('BRK-2231-A') && Array.isArray(MMScan.terms('').revs), 'old fields intact');
const fa = MMScan.features({ subject: 'Coating', participants: [], messages: [{ snippet: 'see attached', attachments: [{ extractedText: 'Part ZX-90210 finish RAL 7035 semi-gloss' }] }] }, []);
const fb = MMScan.features({ subject: 'PO', participants: [], messages: [{ text: 'Order ZX-90210 in RAL 7035 matte, rev C' }] }, []);
chk(fa.ids.has('ZX-90210') && fa.finishes.has('semi-gloss'), 'attachment text feeds features');
chk(fb.revs.has('REV C') && fb.finishes.has('matte'), 'message text feeds features');
const cmp = MMScan.compare(fa, fb, null, 2);
console.log('attachment link:', cmp.score, cmp.reasons);
chk(cmp.reasons.includes('Both mention ZX-90210') && cmp.reasons.includes('Same finish RAL 7035'), 'attachment/finish reasons');
chk(!cmp.reasons.some((x) => /matte|semi-gloss/.test(x)), 'gloss words alone never link threads');
console.log(ok ? 'SCAN OK' : 'SCAN FAIL'); process.exit(ok ? 0 : 1);

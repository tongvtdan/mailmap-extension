const fs = require('fs'); const vm = require('vm');
const ctx = { console }; ctx.self = ctx; vm.createContext(ctx);
for (const f of ['extension/core.js', 'extension/extract.js']) vm.runInContext(fs.readFileSync(f, 'utf8'), ctx);
const X = ctx.MMExtract; const ref = '2026-11-25T05:00:00Z'; // Wednesday
const body = `Hi Dan,

Thank you for your email.
We have decided to go with SUS304 for all 50 pcs.
Please send the revised drawing by Friday.
I will confirm the plating lead time tomorrow.
Delivery date is 12/12/2026 to Singapore.
Can you confirm the packing requirement for export?
Quote valid 30 days. Price USD 12.50/pc.
Lead time 3 weeks after PO.

Best regards,
Lena
> On Mon, Nov 23 Dan wrote:
> Please approve the PO by Nov 24.`;
const r = X.extract(body, ref, { fromName: 'Lena' });
r.forEach((c) => console.log(c.type.padEnd(10), (c.due || '').padEnd(10), c.owner.padEnd(6), c.text));
const dates = ['by Dec 3', 'before 5 Jan', 'on 2026-12-01', 'within 10 business days', 'by EOD', 'next Monday', 'by 30/11', 'end of month'].map((s) => s + ' => ' + (X.findDate('ship ' + s, ref) || {}).date);
console.log(dates.join(' | '));
const want = r.find((c) => c.type === 'decision') && r.find((c) => c.due === '2026-11-27') && r.find((c) => c.due === '2026-11-26' && c.owner === 'Lena') && r.find((c) => c.due === '2026-12-12') && r.find((c) => c.type === 'question') && !r.some((c) => /approve the PO/.test(c.text)) && !r.some((c) => /Thank you/.test(c.text));
console.log(want ? 'EXTRACT OK' : 'EXTRACT FAIL'); process.exit(want ? 0 : 1);

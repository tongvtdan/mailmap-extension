const assert = require('node:assert/strict');
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
(async () => {
  const b = await chromium.launch(); const errors = [];
  const html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>' + fs.readFileSync('dist/artifact/mailmap.html', 'utf8') + '</body></html>';
  fs.writeFileSync('test/out/artifact-wrapped.html', html);
  for (const [w, h, scheme, name] of [[1280, 820, 'light', 'artifact-desktop'], [400, 900, 'dark', 'artifact-phone']]) {
    const p = await b.newPage({ viewport: { width: w, height: h }, colorScheme: scheme }); p.on('pageerror', (e) => errors.push(e.message));
    await p.goto('file://' + path.resolve('test/out/artifact-wrapped.html')); await p.waitForTimeout(500);
    await p.screenshot({ path: `test/out/${name}.png`, fullPage: name.includes('phone') });
    const sw = await p.evaluate(() => document.documentElement.scrollWidth); console.log(name, 'scrollWidth', sw); assert.ok(sw <= w, name + ' overflows');
    if (w > 1000) {
      // mbox import
      await p.click('#mboxBtn'); await p.setInputFiles('#mboxFile', 'test/sample.mbox'); await p.waitForTimeout(800);
      console.log(await p.locator('#mboxBody').innerText());
      await p.click('[data-act="mboxAll"]'); await p.selectOption('#mboxTarget', '__new'); await p.fill('#mboxNewName', 'Falcon (real)');
      await p.click('[data-act="mboxAdd"]'); await p.waitForTimeout(400);
      const db = await p.evaluate(() => JSON.parse(localStorage.getItem('mailmap_db_v1')));
      console.log('maps', db.maps.map((m) => m.name), 'threads', Object.values(db.threads).map((t) => [t.key, t.subject, t.messages.length, t.url, t.messages.map(m=>m.snippet)]));
      assert.deepEqual(db.maps.map((m) => m.name), ['Falcon (real)']); assert.equal(Object.keys(db.threads).length, 2);
      assert.ok(Object.values(db.threads).every((t) => t.messages.every((m) => !isNaN(Date.parse(m.date)))));
      // open thread, select snippet, log decision
      await p.click('[data-act="view"][data-v="timeline"]'); await p.click('.lane'); await p.waitForTimeout(200);
      await p.evaluate(() => { const el = [...document.querySelectorAll('.msg .snip')].find((e) => e.textContent.includes('Approved')); const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
      await p.click('[data-act="log"][data-t="decision"]'); await p.waitForTimeout(300);
      await p.click('[data-act="back"]'); await p.waitForTimeout(200);
      const items = await p.evaluate(() => JSON.parse(localStorage.getItem('mailmap_db_v1')).items); assert.ok(items.some((i) => i.type === 'decision' && /Approved/.test(i.text)), 'decision logged');
      await p.screenshot({ path: 'test/out/artifact-imported.png' });
    }
  }
  assert.deepEqual(errors, []);
  console.log('errors', errors); await b.close();
  console.log('ARTIFACT OK');
})().catch((e) => { console.error(e); process.exit(1); });

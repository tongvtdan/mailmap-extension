const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
(async () => {
  const b = await chromium.launch(); const errors = [];
  const html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>' + fs.readFileSync('dist/artifact/mailmap.html', 'utf8') + '</body></html>';
  fs.writeFileSync('test/out/artifact-wrapped.html', html);
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } }); p.on('pageerror', (e) => errors.push(e.message));
  await p.goto('file://' + path.resolve('test/out/artifact-wrapped.html')); await p.waitForTimeout(400);
  for (const v of ['mindmap', 'flow', 'kanban']) {
    await p.click(`[data-act="view"][data-v="${v}"]`); await p.waitForTimeout(250);
    await p.screenshot({ path: `test/out/view-${v}.png` });
  }
  // drag first To do card to Done
  const before = await p.locator('.kcol[data-col="done"] .kcard').count();
  await p.dragAndDrop('.kcol[data-col="todo"] .kcard >> nth=0', '.kcol[data-col="done"] .kbody');
  await p.waitForTimeout(300);
  console.log('done cards', before, '->', await p.locator('.kcol[data-col="done"] .kcard').count());
  // click thread node in mind map opens drawer
  await p.click('[data-act="view"][data-v="mindmap"]'); await p.waitForTimeout(200);
  await p.click('.lane >> nth=1'); await p.waitForTimeout(200);
  console.log('drawer:', (await p.locator('.rail h2').innerText()));
  // add a custom project role inline and verify Mind map updates
  await p.selectOption('#roleIn', '__custom__'); await p.waitForTimeout(100);
  await p.fill('#customRoleIn', 'RFQ to Vendor');
  await p.click('[data-act="saveCustomRole"]'); await p.waitForTimeout(250);
  const selRole = await p.locator('#roleIn').inputValue();
  const hasCustomInMap = await p.locator('#canvas svg').textContent();
  if (!selRole.startsWith('custom_') || !hasCustomInMap.includes('RFQ to Vendor')) throw new Error('Custom role creation failed in viewer');
  // click item mark in mind map opens related thread with focused evidence message
  await p.click('.mark >> nth=0'); await p.waitForTimeout(250);
  const msgTotal = await p.locator('details.msg').count();
  const focusOpen = await p.locator('details.msg.evidence-focus[open]').count();
  const hlItems = await p.locator('.rail .item.hl').count();
  console.log('mindmap item thread:', { msgTotal, focusOpen, hlItems });
  if (msgTotal < 1 || focusOpen !== 1 || hlItems !== 1) throw new Error('Clicking .mark did not open thread with focused evidence message');
  await p.screenshot({ path: 'test/out/view-mindmap-thread.png' });
  const toggleBtn = p.locator('[command="--toggle-all"]');
  if (await toggleBtn.count()) {
    const expBefore = await toggleBtn.getAttribute('aria-expanded');
    await toggleBtn.click(); await p.waitForTimeout(150);
    const expAfter = await toggleBtn.getAttribute('aria-expanded');
    if (expBefore === expAfter) throw new Error('Toggle-all button did not update aria-expanded');
    if (expAfter === 'false' && (await p.locator('details.msg[open]').count()) !== 0) throw new Error('Collapse all did not close all messages');
    if (expAfter === 'true' && (await p.locator('details.msg[open]').count()) !== msgTotal) throw new Error('Expand all did not open all messages');
  }
  await p.reload(); await p.waitForTimeout(300);
  console.log('view remembered:', await p.getAttribute('[data-act="view"][aria-pressed="true"]', 'data-v'));
  // sidebar: create map, switch maps, collapse/expand persistence, rename & delete in settings
  await p.click('#newMapBtn'); await p.waitForTimeout(100);
  await p.fill('#newMapName', 'Beta build');
  await p.click('#newMapSave'); await p.waitForTimeout(250);
  const activeAfterNew = await p.locator('#activeMapHead .active-map-name').innerText();
  const mapCountAfterNew = await p.locator('#mapList .map-item').count();
  if (activeAfterNew !== 'Beta build' || mapCountAfterNew !== 2) throw new Error('Sidebar new map failed: ' + activeAfterNew + ' / ' + mapCountAfterNew);
  await p.locator('#mapList .map-item').first().click(); await p.waitForTimeout(200);
  const switchedName = await p.locator('#activeMapHead .active-map-name').innerText();
  if (!switchedName.includes('Falcon')) throw new Error('Sidebar map switch failed: ' + switchedName);
  const canvasWExpanded = (await p.locator('#canvas').boundingBox()).width;
  await p.click('#sidebarCloseBtn'); await p.waitForTimeout(200);
  const canvasWCollapsed = (await p.locator('#canvas').boundingBox()).width;
  if (!(await p.locator('#appShell').evaluate((el) => el.classList.contains('sidebar-collapsed'))) || canvasWCollapsed <= canvasWExpanded) {
    throw new Error('Sidebar collapse failed: ' + canvasWExpanded + ' -> ' + canvasWCollapsed);
  }
  await p.reload(); await p.waitForTimeout(300);
  if (!(await p.locator('#appShell').evaluate((el) => el.classList.contains('sidebar-collapsed')))) throw new Error('Sidebar collapse state did not persist');
  await p.click('#sidebarOpenBtn'); await p.waitForTimeout(200);
  await p.locator('#mapList .map-item').nth(1).click(); await p.waitForTimeout(200);
  await p.click('#settingsBtn'); await p.waitForTimeout(150);
  await p.fill('#vMapName', 'Beta v2');
  await p.click('[data-act="renameViewerMap"]'); await p.waitForTimeout(200);
  if (!(await p.locator('#mapList .map-item[aria-current="page"]').innerText()).includes('Beta v2')) throw new Error('Viewer rename map failed');
  await p.click('[data-act="delViewerMap"]'); await p.waitForTimeout(100);
  await p.click('[data-act="delViewerMapYes"]'); await p.waitForTimeout(250);
  if ((await p.locator('#mapList .map-item').count()) !== 1) throw new Error('Viewer delete map failed');

  const ph = await b.newPage({ viewport: { width: 400, height: 900 }, colorScheme: 'dark' }); ph.on('pageerror', (e) => errors.push(e.message));
  await ph.goto('file://' + path.resolve('test/out/artifact-wrapped.html')); await ph.waitForTimeout(300);
  await ph.click('#sidebarOpenBtn'); await ph.waitForTimeout(350);
  if ((await ph.getAttribute('#mapSidebar', 'aria-modal')) !== 'true') throw new Error('Mobile drawer did not open');
  await ph.click('#sidebarCloseBtn'); await ph.waitForTimeout(450);
  if ((await ph.getAttribute('#mapSidebar', 'aria-modal')) !== null) throw new Error('Mobile drawer did not close');
  await ph.click('[data-act="view"][data-v="kanban"]'); await ph.waitForTimeout(200);
  const phScrollW = await ph.evaluate(() => document.documentElement.scrollWidth);
  console.log('phone scrollWidth', phScrollW);
  if (phScrollW > 400) throw new Error('Phone scrollWidth overflow: ' + phScrollW);
  await ph.screenshot({ path: 'test/out/view-phone-kanban.png' });
  // T7 (R4-R6): Brief risk cards and follow-up drafts from an AI Order Audit export
  {
    const os = require('os');
    const { audit } = require('../scripts/audit_order');
    const res = await audit({ input: path.join(__dirname, 'fixtures', 'rfq-2502'), out: fs.mkdtempSync(path.join(os.tmpdir(), 'mm-brief-')), now: '2026-12-03', account: 'ana.ruiz@northbend-mfg.example' });
    if (res.code) throw new Error('audit failed: ' + res.message);
    const dbJson = JSON.stringify(res.db);
    const ctxA = await b.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
    const pa = await ctxA.newPage(); pa.on('pageerror', (e) => errors.push('brief: ' + e.message));
    const url = 'file://' + path.resolve('test/out/artifact-wrapped.html');
    await pa.goto(url); await pa.evaluate((j) => { localStorage.setItem('mailmap_db_v1', j); localStorage.setItem('mailmap_view_v6', 'brief'); }, dbJson);
    await pa.reload(); await pa.waitForSelector('#auditRisks');
    const toastHas = async (t) => { await pa.waitForFunction((x) => [...document.querySelectorAll('.toast-item')].some((e) => e.textContent.includes(x)), t, { timeout: 3000 }); };
    const announced = async (t) => pa.evaluate((x) => typeof document.ariaNotify === 'function' || (document.querySelector('#srAnnounce').textContent || '').includes(x), t);
    let n = await pa.locator('#auditRisks .risk').count();
    if (n !== 3) throw new Error('expected 3 risk cards, got ' + n);
    const riskText = await pa.locator('#auditRisks').innerText();
    for (const q of ['Finish: RAL 7035 semi-gloss', 'RAL 7035 matte on all 120 pcs', 'Return date for your coated parts is now 2026-11-19', 'Rework would finish by 2026-12-11', 'coating-spec-KC-7035-B.pdf']) if (!riskText.includes(q)) throw new Error('risk text missing ' + q);
    if ((await pa.locator('#auditRisks .risk').first().locator('blockquote.quote').count()) !== 2) throw new Error('risk card is not two-sided');
    if ((await pa.locator('#auditDrafts .draft').count()) !== 6) throw new Error('expected 6 drafts');
    // thread link in a quote opens the thread
    await pa.locator('#auditRisks .risk').first().locator('[data-act="thread"]').first().click(); await pa.waitForTimeout(200);
    if (!(await pa.locator('.rail h2').innerText())) throw new Error('quote thread link did not open the thread');
    // busy state then success + announcement
    await pa.evaluate(() => { const orig = MM.update; window.__origUpdate = orig; MM.update = (fn) => new Promise((r, j) => setTimeout(() => orig(fn).then(r, j), 400)); });
    await pa.locator('#auditRisks .risk >> nth=0').locator('[data-status="acknowledged"]').click();
    await pa.waitForTimeout(100);
    if ((await pa.locator('#auditRisks .risk[aria-busy="true"]').count()) !== 1 || !(await pa.locator('#auditRisks .risk[aria-busy="true"] button[data-status="dismissed"]').isDisabled())) throw new Error('busy state not shown');
    await toastHas('Risk acknowledged');
    if (!(await announced('Risk acknowledged'))) throw new Error('acknowledge not announced in #srAnnounce');
    if (!(await pa.locator('#auditRisks .risk >> nth=0').innerText()).includes('Acknowledged')) throw new Error('acknowledged pill missing');
    await pa.evaluate(() => { MM.update = window.__origUpdate; });
    // dismiss with undo
    await pa.locator('#auditRisks .risk >> nth=1').locator('[data-status="dismissed"]').click();
    await toastHas('Risk dismissed');
    if ((await pa.locator('#auditRisks .risk').count()) !== 2 || !(await pa.locator('#auditRisks').innerText()).includes('1 dismissed')) throw new Error('dismiss failed');
    await pa.locator('.toast-item', { hasText: 'Risk dismissed' }).locator('button', { hasText: 'Undo' }).click(); await pa.waitForTimeout(250);
    if ((await pa.locator('#auditRisks .risk').count()) !== 3) throw new Error('undo dismiss failed');
    // failure leaves data intact
    await pa.evaluate(() => { MM.update = async () => { throw new Error('disk full'); }; });
    await pa.locator('#auditRisks .risk >> nth=2').locator('[data-status="dismissed"]').click();
    await toastHas('Could not save: disk full. Nothing was changed.');
    if ((await pa.locator('#auditRisks .risk').count()) !== 3) throw new Error('failed save changed the view');
    await pa.evaluate(() => { MM.update = window.__origUpdate; });
    // review state persists across reload
    await pa.reload(); await pa.waitForSelector('#auditRisks');
    if (!(await pa.locator('#auditRisks .risk >> nth=0').innerText()).includes('Acknowledged')) throw new Error('acknowledge did not persist');
    // drafts: edit updates mailto, copy never sends, dismiss
    const d0 = pa.locator('#auditDrafts .draft >> nth=0');
    await d0.locator('textarea').fill('Edited body & thanks');
    const href = await d0.locator('a[data-mailto]').getAttribute('href');
    if (!href.startsWith('mailto:sales@kestrelcoat.example?subject=Re%3A%20') || !href.endsWith('&body=Edited%20body%20%26%20thanks')) throw new Error('mailto not updated: ' + href);
    await d0.locator('[data-act="draftCopy"]').click();
    await pa.waitForFunction(() => [...document.querySelectorAll('.toast-item')].some((e) => /Draft copied|Copy was blocked/.test(e.textContent)), null, { timeout: 3000 });
    const copied = await pa.evaluate(async () => { try { return await navigator.clipboard.readText(); } catch (e) { return null; } });
    if (copied !== null && !(copied.startsWith('To: sales@kestrelcoat.example\nSubject: Re: ') && copied.endsWith('Edited body & thanks'))) throw new Error('copied text wrong: ' + copied);
    await pa.locator('#auditDrafts .draft >> nth=5').locator('[data-act="draftDismiss"]').click();
    await toastHas('Draft dismissed');
    if ((await pa.locator('#auditDrafts .draft').count()) !== 5) throw new Error('draft dismiss failed');
    if ((await d0.locator('textarea').inputValue()) !== 'Edited body & thanks') throw new Error('edit lost on re-render');
    await pa.screenshot({ path: 'test/out/view-brief-audit.png', fullPage: true });
    // PRD-strict hides quotes and drafts without wiping the map or stored audit
    await pa.evaluate(() => localStorage.setItem('mailmap_prefs_v1', JSON.stringify({ strict: true })));
    await pa.reload(); await pa.waitForSelector('#auditRisks');
    const strictText = await pa.locator('#canvas').innerText();
    if (!strictText.includes('Hidden in PRD-strict mode') || strictText.includes('semi-gloss') || (await pa.locator('#auditDrafts, .draft-body, .risk').count())) throw new Error('strict mode did not hide audit text');
    if (!strictText.includes('10 threads')) throw new Error('strict mode lost map threads');
    if (!(await pa.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('mailmap_db_v1')).orderAudit || {}).length))) throw new Error('strict render wiped stored audit');
    // empty state
    await pa.evaluate(() => { localStorage.setItem('mailmap_prefs_v1', JSON.stringify({ strict: false })); const d = JSON.parse(localStorage.getItem('mailmap_db_v1')); d.orderAudit = {}; localStorage.setItem('mailmap_db_v1', JSON.stringify(d)); });
    await pa.reload(); await pa.waitForSelector('#auditRisks');
    if (!(await pa.locator('#auditRisks').innerText()).includes('No order audit for this map yet') || (await pa.locator('#auditDrafts').count())) throw new Error('empty state wrong');
    // dark, narrow layout does not overflow
    const pn = await b.newPage({ viewport: { width: 400, height: 900 }, colorScheme: 'dark' }); pn.on('pageerror', (e) => errors.push('brief-narrow: ' + e.message));
    await pn.goto(url); await pn.evaluate((j) => { localStorage.setItem('mailmap_db_v1', j); localStorage.setItem('mailmap_view_v6', 'brief'); }, dbJson);
    await pn.reload(); await pn.waitForSelector('#auditDrafts');
    const w = await pn.evaluate(() => document.documentElement.scrollWidth);
    if (w > 400) throw new Error('Brief audit overflows on narrow screens: ' + w);
    await pn.screenshot({ path: 'test/out/view-brief-audit-phone.png', fullPage: true });
    console.log('brief audit: risks, drafts, busy, success, failure, undo, persist, strict, empty and narrow OK');
    await ctxA.close();
  }
  // Top-header KPI summary pills: click each pill -> shows list & details, filters, navigates, updates counts, obeys strict mode
  {
    const ps = await b.newPage({ viewport: { width: 1280, height: 900 } });
    ps.on('pageerror', (e) => errors.push('summary: ' + e.message));
    await ps.goto('file://' + path.resolve('test/out/artifact-wrapped.html'));
    await ps.waitForSelector('#summary button.tile');
    const pillCount = await ps.locator('#summary button.tile').count();
    if (pillCount !== 4) throw new Error('expected 4 clickable KPI pills, got ' + pillCount);

    // 1. Threads pill -> 5 threads
    await ps.click('#summary button.tile[data-tab="threads"]');
    await ps.waitForSelector('#summaryDlg[open]');
    if ((await ps.getAttribute('#summary button.tile[data-tab="threads"]', 'aria-expanded')) !== 'true') throw new Error('threads pill aria-expanded not true');
    if ((await ps.locator('#summaryDlg .sum-row').count()) !== 5) throw new Error('expected 5 threads in summary modal');
    // Search in threads filters live without losing focus
    await ps.fill('#summarySearch', 'Quote');
    if ((await ps.locator('#summaryDlg .sum-row').count()) !== 1) throw new Error('expected 1 thread matching Quote');
    if (!(await ps.evaluate(() => document.activeElement && document.activeElement.id === 'summarySearch'))) throw new Error('summarySearch lost focus on input');
    await ps.fill('#summarySearch', '');

    // 2. People pill -> 4 people, clicking thread chip opens thread in rail and closes modal
    await ps.click('#summaryDlg .summary-tabs [data-tab="people"]');
    if ((await ps.locator('#summaryDlg .sum-person').count()) !== 4) throw new Error('expected 4 people in summary modal');
    await ps.locator('#summaryDlg .sum-thread-chip').first().click();
    await ps.waitForTimeout(200);
    if (await ps.locator('#summaryDlg[open]').count()) throw new Error('summary modal did not close after opening thread');
    if (!(await ps.locator('.rail h2').innerText())) throw new Error('clicking person thread chip did not open thread');

    // 3. Decisions pill -> 4 decisions, clicking decision opens thread + highlights item + focuses evidence message
    await ps.click('#summary button.tile[data-tab="decisions"]');
    await ps.waitForSelector('#summaryDlg[open]');
    if ((await ps.locator('#summaryDlg .sum-row').count()) !== 4) throw new Error('expected 4 decisions in summary modal');
    await ps.locator('#summaryDlg .sum-title').first().click();
    await ps.waitForTimeout(200);
    if (await ps.locator('#summaryDlg[open]').count()) throw new Error('summary modal did not close after clicking decision');
    if ((await ps.locator('.rail .item.hl').count()) !== 1) throw new Error('clicking decision did not highlight item in rail');
    if ((await ps.locator('details.msg.evidence-focus[open]').count()) !== 1) throw new Error('clicking decision did not focus evidence message');

    // 4. Open pill -> 3 open, Overdue filter -> 2, checkbox marks item done & updates header pill
    await ps.click('#summary button.tile[data-tab="open"]');
    await ps.waitForSelector('#summaryDlg[open]');
    if ((await ps.locator('#summaryDlg .sum-row').count()) !== 3) throw new Error('expected 3 open items in summary modal');
    await ps.click('#summaryDlg [data-act="summaryOpenFilter"][data-f="overdue"]');
    if ((await ps.locator('#summaryDlg .sum-row').count()) !== 2) throw new Error('expected 2 overdue items when filtered');
    await ps.click('#summaryDlg [data-act="summaryOpenFilter"][data-f="all"]');
    await ps.locator('#summaryDlg .sum-check').first().click();
    await ps.waitForTimeout(200);
    if ((await ps.locator('#summaryDlg .sum-row').count()) !== 2) throw new Error('checking open item did not update modal open list');
    if ((await ps.locator('#summary button.tile[data-tab="open"] b').innerText()) !== '2') throw new Error('checking open item did not update header open count');

    // 5. Escape closes dialog and resets aria-expanded
    await ps.keyboard.press('Escape');
    await ps.waitForTimeout(150);
    if (await ps.locator('#summaryDlg[open]').count()) throw new Error('Escape did not close summaryDlg');
    if ((await ps.getAttribute('#summary button.tile[data-tab="open"]', 'aria-expanded')) !== 'false') throw new Error('aria-expanded not reset on close');

    // 6. PRD-strict hides email quotes/snippets inside summary modal
    await ps.evaluate(() => localStorage.setItem('mailmap_prefs_v1', JSON.stringify({ strict: true })));
    await ps.reload();
    await ps.waitForSelector('#summary button.tile');
    await ps.click('#summary button.tile[data-tab="threads"]');
    await ps.waitForSelector('#summaryDlg[open]');
    if ((await ps.locator('#summaryDlg .sum-snip').count()) !== 0) throw new Error('strict mode leaked thread snippet in summary modal');
    await ps.click('#summaryDlg .summary-tabs [data-tab="decisions"]');
    if ((await ps.locator('#summaryDlg .quote').count()) !== 0) throw new Error('strict mode leaked decision quote in summary modal');
    await ps.keyboard.press('Escape');

    // 7. Narrow viewport (400px) has no horizontal overflow with summary modal open
    const psm = await b.newPage({ viewport: { width: 400, height: 900 }, colorScheme: 'dark' });
    psm.on('pageerror', (e) => errors.push('summary-mobile: ' + e.message));
    await psm.goto('file://' + path.resolve('test/out/artifact-wrapped.html'));
    await psm.waitForSelector('#summary button.tile');
    await psm.click('#summary button.tile[data-tab="people"]');
    await psm.waitForSelector('#summaryDlg[open]');
    const psmW = await psm.evaluate(() => document.documentElement.scrollWidth);
    if (psmW > 400) throw new Error('summary modal overflows on 400px mobile: ' + psmW);
    await psm.close();
    await ps.close();
    console.log('summary header pills: threads, people, decisions, open, search, toggle, strict, mobile OK');
  }
  // P02 Detach thread with evidence review modal (#detachDlg): Cancel, Detach & remove + Undo restoring items
  {
    const pd = await b.newPage({ viewport: { width: 1280, height: 900 } });
    pd.on('pageerror', (e) => errors.push('detach: ' + e.message));
    await pd.goto('file://' + path.resolve('test/out/artifact-wrapped.html'));
    await pd.waitForSelector('[data-act="view"][data-v="mindmap"]');
    await pd.click('[data-act="view"][data-v="mindmap"]');
    await pd.waitForTimeout(200);
    await pd.click('.lane >> nth=0');
    await pd.waitForSelector('.rail [data-act="unmap"]');
    const initThreads = await pd.locator('#summary button.tile[data-tab="threads"] b').innerText();
    const initDecs = await pd.locator('#summary button.tile[data-tab="decisions"] b').innerText();
    await pd.click('.rail [data-act="unmap"]');
    await pd.waitForSelector('#detachDlg[open]');
    const dlgTxt = await pd.locator('#detachDlgBody').innerText();
    if (!dlgTxt.includes('logged item') || !dlgTxt.includes('Detach & remove')) throw new Error('detachDlg missing item review: ' + dlgTxt);
    await pd.click('#detachDlg [data-act="closeDetach"]');
    await pd.waitForTimeout(150);
    if (await pd.locator('#detachDlg[open]').count()) throw new Error('Cancel did not close #detachDlg');
    await pd.click('.rail [data-act="unmap"]');
    await pd.waitForSelector('#detachDlg[open]');
    await pd.click('#detachDlg [data-act="confirmUnmap"][data-remove-items="1"]');
    await pd.waitForTimeout(250);
    if ((await pd.locator('#summary button.tile[data-tab="threads"] b').innerText()) === initThreads) throw new Error('Detach did not decrement threads');
    if ((await pd.locator('#summary button.tile[data-tab="decisions"] b').innerText()) === initDecs) throw new Error('Detach & remove did not remove cited decisions');
    await pd.click('.toast-item button:has-text("Undo")');
    await pd.waitForTimeout(250);
    if ((await pd.locator('#summary button.tile[data-tab="threads"] b').innerText()) !== initThreads) throw new Error('Undo did not restore detached thread');
    if ((await pd.locator('#summary button.tile[data-tab="decisions"] b').innerText()) !== initDecs) throw new Error('Undo did not restore removed items');
    await pd.close();
    console.log('detach modal P02: review, cancel, remove+undo OK');
  }
  // P05 Declarative prerequisite readiness (Blocked -> Ready; descriptive links stay neutral)
  {
    const pr = await b.newPage({ viewport: { width: 1280, height: 900 } });
    pr.on('pageerror', (e) => errors.push('readiness: ' + e.message));
    await pr.goto('file://' + path.resolve('test/out/artifact-wrapped.html'));
    await pr.waitForSelector('#briefBlocked', { state: 'detached' });
    const setupRes = await pr.evaluate(() => {
      const db = JSON.parse(localStorage.getItem('mailmap_db_v1'));
      const mid = db.maps[0].id;
      const openItem = db.items.find((i) => i.mapId === mid && (i.type === 'commitment' || i.type === 'question') && i.status !== 'done' && i.evidence && i.evidence.threadKey);
      const aKey = openItem.evidence.threadKey;
      const bThread = Object.values(db.threads).find((t) => (t.mapIds || []).includes(mid) && t.key !== aKey && db.items.some((i) => i.mapId === mid && (i.type === 'commitment' || i.type === 'question') && i.status !== 'done' && i.evidence && i.evidence.threadKey === t.key))
        || Object.values(db.threads).find((t) => (t.mapIds || []).includes(mid) && t.key !== aKey);
      const bKey = bThread.key;
      const descriptiveOnly = MM.readinessOf(db, mid, bKey).state;
      MM.addLink(db, mid, aKey, bKey, 'blocks');
      const blockedState = MM.readinessOf(db, mid, bKey);
      localStorage.setItem('mailmap_db_v1', JSON.stringify(db));
      return { mid, aKey, bKey, descriptiveOnly, blockedState };
    });
    if (setupRes.descriptiveOnly !== 'none') throw new Error('descriptive links should not trigger readiness: ' + setupRes.descriptiveOnly);
    if (setupRes.blockedState.state !== 'blocked') throw new Error('blocks link with open blocker should yield blocked');
    await pr.reload();
    await pr.waitForSelector('#briefBlocked');
    if (!(await pr.locator('#briefBlocked').innerText()).includes('Blocked')) throw new Error('Brief missing Blocked section');
    await pr.click('#briefBlocked a[data-act="thread"]');
    await pr.waitForSelector('#railReadiness');
    if (!(await pr.locator('#railReadiness').innerText()).includes('Blocked')) throw new Error('Rail missing Blocked readiness badge');
    await pr.evaluate(({ aKey, mid }) => {
      const db = JSON.parse(localStorage.getItem('mailmap_db_v1'));
      for (const i of db.items) if (i.mapId === mid && i.evidence && i.evidence.threadKey === aKey && (i.type === 'commitment' || i.type === 'question')) i.status = 'done';
      localStorage.setItem('mailmap_db_v1', JSON.stringify(db));
    }, { aKey: setupRes.aKey, mid: setupRes.mid });
    await pr.reload();
    await pr.waitForSelector('#summary');
    if (await pr.locator('#briefBlocked').count()) throw new Error('#briefBlocked should disappear once blocking items are done');
    await pr.evaluate((bKey) => {
      const db = JSON.parse(localStorage.getItem('mailmap_db_v1'));
      window.__readyAfter = MM.readinessOf(db, db.maps[0].id, bKey).state;
    }, setupRes.bKey);
    if ((await pr.evaluate(() => window.__readyAfter)) !== 'ready') throw new Error('Thread should transition to ready after blocker items complete');
    await pr.close();
    console.log('prerequisite readiness P05: Blocked -> Ready + neutral descriptive links OK');
  }
  if (errors.length) throw new Error('page errors: ' + errors.join(' | '));
  console.log('errors', errors); await b.close();
})();

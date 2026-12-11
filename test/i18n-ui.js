// Playwright: En/Vi language switch in the side panel and the full-map viewer.
// Usage: NODE_PATH="$(npm root -g)" node test/i18n-ui.js
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const extension = path.resolve('extension');
  const ctx = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 820 },
    args: ['--host-resolver-rules=MAP * ~NOTFOUND', '--disable-extensions-except=' + extension, '--load-extension=' + extension],
  });
  try {
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
    const base = worker.url().replace('background.js', '');
    const errors = [];
    await worker.evaluate(() => MM.setPrefs({ lang: 'vi' }));

    // Side panel: stored Vietnamese applies on load; En switches back live; Vi switches forward again.
    const sp = await ctx.newPage();
    sp.on('pageerror', (e) => errors.push('panel: ' + e.message));
    await sp.setViewportSize({ width: 380, height: 920 });
    await sp.goto(base + 'sidepanel.html');
    await sp.waitForSelector('#spLangEn');
    assert.equal(await sp.locator('#tabMap').innerText(), 'Bản đồ');
    assert.equal(await sp.locator('#spSettingsBtn').getAttribute('aria-label'), 'Cài đặt');
    assert.equal(await sp.locator('#spLangVi').getAttribute('aria-pressed'), 'true');
    assert.equal(await sp.evaluate(() => document.documentElement.lang), 'vi');

    await sp.click('#spLangEn');
    await sp.waitForFunction(() => document.querySelector('#tabMap').innerText === 'Map');
    assert.equal(await sp.locator('#spSettingsBtn').getAttribute('aria-label'), 'Settings');
    assert.equal((await worker.evaluate(() => MM.prefs())).lang, 'en');

    await sp.click('#spLangVi');
    await sp.waitForFunction(() => document.querySelector('#tabMap').innerText === 'Bản đồ');
    assert.equal((await worker.evaluate(() => MM.prefs())).lang, 'vi');

    // Viewer: stored Vietnamese applies on load; a change made in the side panel reaches the open viewer live.
    const vw = await ctx.newPage();
    vw.on('pageerror', (e) => errors.push('viewer: ' + e.message));
    await vw.goto(base + 'viewer.html');
    await vw.waitForSelector('#vLangEn');
    await vw.waitForFunction(() => document.querySelector('#newMapBtn').innerText === '+ Bản đồ mới');
    assert.equal(await vw.evaluate(() => document.documentElement.lang), 'vi');
    await sp.click('#spLangEn');
    await vw.waitForFunction(() => document.querySelector('#newMapBtn').innerText === '+ New map');
    assert.equal(await vw.locator('#vLangEn').getAttribute('aria-pressed'), 'true');
    await vw.click('#vLangVi');
    await vw.waitForFunction(() => document.querySelector('#newMapBtn').innerText === '+ Bản đồ mới');
    await sp.waitForFunction(() => document.querySelector('#tabMap').innerText === 'Bản đồ');

    // A button whose label JS changes must not carry data-i18n, or apply() would reset it on a language change.
    assert.equal(await vw.locator('#orderSubmit').getAttribute('data-i18n'), null);
    await vw.evaluate(() => { document.querySelector('#orderSubmit').textContent = 'Create order map'; MMi18n.apply(document); });
    assert.equal(await vw.locator('#orderSubmit').innerText(), 'Create order map');

    // notifyTab must swallow a failing message builder instead of leaving an unhandled rejection.
    await worker.evaluate(() => notifyTab(999999, () => { throw new Error('boom'); }));

    assert.deepEqual(errors, []);
    console.log('i18n-ui: side panel + viewer OK');
  } finally {
    await ctx.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });

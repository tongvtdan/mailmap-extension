/* Release readiness & Chrome Web Store manifest/package audit (Track 1).
   Zero external dependencies. Usage: node test/release.js */
'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

let passed = 0;
function test(name, fn) {
  fn();
  console.log(`ok  - ${name}`);
  passed++;
}

function walkJs(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkJs(full));
    else if (ent.isFile() && ent.name.endsWith('.js')) out.push(full);
  }
  return out;
}

function pngDimensions(filePath) {
  const buf = fs.readFileSync(filePath);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert(buf.length >= 24 && buf.subarray(0, 8).equals(sig), `Invalid PNG signature: ${filePath}`);
  assert.strictEqual(buf.subarray(12, 16).toString('ascii'), 'IHDR', `Missing IHDR chunk: ${filePath}`);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

const extDir = path.resolve('extension');
const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));

test('manifest.json satisfies MV3, CWS listing bounds, and least-privilege host_permissions', () => {
  assert.strictEqual(manifest.manifest_version, 3);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert(typeof manifest.name === 'string' && manifest.name.length > 0 && manifest.name.length <= 75);
  assert(typeof manifest.description === 'string' && manifest.description.length > 0 && manifest.description.length <= 132);
  assert(manifest.action && typeof manifest.action === 'object', 'manifest.action is required');
  assert(manifest.side_panel && typeof manifest.side_panel.default_path === 'string');
  assert(fs.existsSync(path.join(extDir, manifest.side_panel.default_path)), 'side_panel.default_path must exist');

  const allHosts = [...(manifest.host_permissions || []), ...(manifest.optional_host_permissions || [])];
  for (const h of allHosts) {
    assert(!/<all_urls>|\*:\/\/\*\//i.test(h), `Overly broad host permission forbidden: ${h}`);
  }
});

test('version parity matches across manifest.json, core.js, READMEs, outlook-addin, test/v8.js, and optional guides', () => {
  const v = manifest.version;
  assert.match(fs.readFileSync('extension/core.js', 'utf8'), new RegExp(`const VERSION = '${v.replace(/\./g, '\\.')}'`));
  assert.match(fs.readFileSync('README.md', 'utf8'), new RegExp(`v${v.replace(/\./g, '\\.')}\\b`));
  assert.match(fs.readFileSync('docs/README.md', 'utf8'), new RegExp(`v${v.replace(/\./g, '\\.')}\\b`));
  assert.match(fs.readFileSync('outlook-addin/manifest.xml', 'utf8'), new RegExp(`<Version>${v.replace(/\./g, '\\.')}\\.0</Version>`));
  assert.match(fs.readFileSync('test/v8.js', 'utf8'), new RegExp(`'${v.replace(/\./g, '\\.')}'`));
  // Optional files: the public source export ships Vietnamese guides and omits the agent guide.
  for (const f of ['AGENTS.md', 'README.vi.md', 'docs/README.vi.md']) {
    if (fs.existsSync(f)) assert.match(fs.readFileSync(f, 'utf8'), new RegExp(`v${v.replace(/\./g, '\\.')}\\b`), `${f} must mention v${v}`);
  }
});

test('all declared manifest icons exist on disk and match exact PNG pixel dimensions', () => {
  const iconSets = [manifest.icons || {}, (manifest.action && manifest.action.default_icon) || {}];
  for (const icons of iconSets) {
    for (const [sizeStr, relPath] of Object.entries(icons)) {
      const expected = Number(sizeStr);
      const full = path.join(extDir, relPath);
      assert(fs.existsSync(full), `Missing icon file: ${relPath}`);
      const dims = pngDimensions(full);
      assert.strictEqual(dims.width, expected, `${relPath} width expected ${expected}, got ${dims.width}`);
      assert.strictEqual(dims.height, expected, `${relPath} height expected ${expected}, got ${dims.height}`);
    }
  }
});

test('all service worker, content, sidepanel, and viewer scripts are local files with zero remote/inline JS', () => {
  const swPath = path.join(extDir, manifest.background.service_worker);
  assert(fs.existsSync(swPath), 'Missing background.service_worker');
  const swSrc = fs.readFileSync(swPath, 'utf8');
  for (const m of swSrc.matchAll(/importScripts\(([^)]+)\)/g)) {
    for (const s of m[1].matchAll(/['"]([^'"]+)['"]/g)) {
      assert(fs.existsSync(path.join(extDir, s[1])), `Missing importScripts target: ${s[1]}`);
    }
  }

  for (const cs of manifest.content_scripts || []) {
    for (const f of cs.js || []) {
      assert(fs.existsSync(path.join(extDir, f)), `Missing content script: ${f}`);
    }
  }

  for (const htmlRel of ['sidepanel.html', 'viewer.html']) {
    const html = fs.readFileSync(path.join(extDir, htmlRel), 'utf8');
    const tags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    assert(tags.length > 0, `${htmlRel} must load local scripts`);
    for (const [, attrs, body] of tags) {
      const srcMatch = attrs.match(/\bsrc="([^"]+)"/i);
      assert(srcMatch, `${htmlRel} <script> must have external src`);
      assert(!/^(https?:|\/\/)/i.test(srcMatch[1]), `${htmlRel} must not load remote script: ${srcMatch[1]}`);
      assert(fs.existsSync(path.join(extDir, srcMatch[1])), `${htmlRel} missing local script: ${srcMatch[1]}`);
      assert.strictEqual(body.trim(), '', `${htmlRel} must not contain inline script body`);
    }
  }

  for (const jsFile of walkJs(extDir)) {
    const src = fs.readFileSync(jsFile, 'utf8');
    assert(!/\beval\s*\(/.test(src), `Forbidden eval() in ${jsFile}`);
    assert(!/\bnew\s+Function\s*\(/.test(src), `Forbidden new Function() in ${jsFile}`);
  }
});

test('CHROMEWEBSTORE.md (when present) and docs/privacy-policy.md align with manifest.json', () => {
  const pp = fs.readFileSync('docs/privacy-policy.md', 'utf8');
  if (fs.existsSync('CHROMEWEBSTORE.md')) {
    const cws = fs.readFileSync('CHROMEWEBSTORE.md', 'utf8');
    assert(cws.includes(manifest.name), 'CHROMEWEBSTORE.md must reference manifest.name');
    assert(cws.includes(manifest.version), 'CHROMEWEBSTORE.md must reference manifest.version');
    assert(cws.includes(manifest.description), 'CHROMEWEBSTORE.md must include manifest.description');
  }
  assert(pp.includes(manifest.name), 'docs/privacy-policy.md must reference manifest.name');
  assert(pp.includes('chrome.storage.local'), 'docs/privacy-policy.md must disclose local storage');
});

test('scripts/stage_cws.py produces clean CWS unpacked output excluding non-extension files', () => {
  execFileSync('python3', ['scripts/stage_cws.py', '--no-build'], { encoding: 'utf8' });
  const stagedDir = path.resolve('dist/cws/extension');
  const stagedManifest = JSON.parse(fs.readFileSync(path.join(stagedDir, 'manifest.json'), 'utf8'));
  assert.strictEqual(stagedManifest.version, manifest.version);

  for (const excluded of ['AGENTS.md', 'viewer.body.html', 'sync', '.DS_Store']) {
    assert(!fs.existsSync(path.join(stagedDir, excluded)), `Staged CWS output must exclude ${excluded}`);
  }

  for (const required of [
    'background.js',
    'content.js',
    'core.js',
    'vault.js',
    'sidepanel.html',
    'sidepanel-views.js',
    'viewer.html',
    'viewer-nav.js',
    'icons/128.png',
    'order/ingest.js',
  ]) {
    assert(fs.existsSync(path.join(stagedDir, required)), `Staged CWS output missing runtime file: ${required}`);
  }
});

console.log(`\n${passed} passed, 0 failed`);

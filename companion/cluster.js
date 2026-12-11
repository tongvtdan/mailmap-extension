/* Account-isolated order auto-clustering for the AI Order Companion.
   Reuses MailMap's dependency-free scanner (extension/scan.js + extension/core.js helpers)
   so cluster evidence matches the extension's link scoring. Output is always a
   suggestion (status 'proposed'); nothing here confirms links or mutates map state. */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let lib = null;
function loadScanner() {
  if (lib) return lib;
  const ctx = { console, localStorage: undefined }; ctx.self = ctx; vm.createContext(ctx);
  for (const f of ['core.js', 'scan.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'extension', f), 'utf8'), ctx, { filename: f });
  lib = { MM: ctx.MM, MMScan: ctx.MMScan };
  return lib;
}

module.exports = Object.assign({ loadScanner }, require('../extension/order/cluster')(loadScanner));

/* MailMap interface translation. English text is the key; Vietnamese lives in i18n-vi.js.
   Classic script: sets self.MMi18n (also module.exports under Node). Missing translations fall back to English. */
(function (g) {
  'use strict';
  // A re-injected copy must not replace the live instance (it would reset the language and drop listeners).
  if (g.MMi18n) { if (typeof module !== 'undefined' && module.exports) module.exports = g.MMi18n; return; }
  const dicts = { vi: {} };
  const listeners = [];
  let lang = 'en';
  const ATTRS = [['data-i18n', null], ['data-i18n-title', 'title'], ['data-i18n-placeholder', 'placeholder'], ['data-i18n-aria', 'aria-label']];

  function normLang(x) { return x === 'vi' ? 'vi' : 'en'; }
  function register(l, dict) { if (l === 'vi' && dict && typeof dict === 'object') Object.assign(dicts.vi, dict); }
  function getLang() { return lang; }
  function setLang(x) {
    const next = normLang(x);
    if (next === lang) return lang;
    lang = next;
    for (const cb of listeners) { try { cb(lang); } catch (e) { /* listener errors must not block others */ } }
    return lang;
  }
  function onChange(cb) { if (typeof cb === 'function') listeners.push(cb); }
  function lookup(text) {
    const d = dicts[lang];
    return d && Object.prototype.hasOwnProperty.call(d, text) && d[text] ? d[text] : text;
  }
  // one pass over {name} tokens; a function replacer keeps "$&" and "{n}" inside values literal
  function t(text, params) {
    const s = lookup(String(text));
    if (!params) return s;
    return s.replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(params, k) ? String(params[k]) : m));
  }
  // re-translate static markup; the English source is saved on first use so switching back works
  function apply(root) {
    if (!root || !root.querySelectorAll) return;
    for (const [attr, target] of ATTRS) {
      const src = 'data-i18n-src-' + attr.replace('data-i18n', 'x').replace(/-/g, '');
      for (const el of root.querySelectorAll('[' + attr + ']')) {
        if (!el.hasAttribute(src)) el.setAttribute(src, target ? (el.getAttribute(target) || '') : el.textContent);
        const out = t(el.getAttribute(src));
        if (target) el.setAttribute(target, out); else el.textContent = out;
      }
    }
  }

  const api = { register, normLang, setLang, getLang, t, apply, onChange };
  g.MMi18n = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);

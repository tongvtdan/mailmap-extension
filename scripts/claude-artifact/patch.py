"""Patch MailMap's built standalone viewer (dist/artifact/mailmap.html) into the Claude artifact build."""
import pathlib, sys
src = pathlib.Path(sys.argv[1]).read_text(); here = pathlib.Path(__file__).parent
bridge = (here/'bridge.js').read_text()
def rep(old, new, s, count=1):
    assert s.count(old) == count, (old[:60], s.count(old)); return s.replace(old, new)
s = src
# AI: add the "your Claude plan" provider, used automatically inside a Claude artifact
s = rep("  const available = typeof chrome !== 'undefined' && !!(chrome.storage && chrome.storage.local && chrome.runtime && chrome.runtime.id);",
  "  const extAvail = typeof chrome !== 'undefined' && !!(chrome.storage && chrome.storage.local && chrome.runtime && chrome.runtime.id);\n  const inArtifact = !extAvail && !!(g.claude && g.claude.use);\n  const available = extAvail || inArtifact;", s)
s = rep("    vertex: { name: 'Gemini (Vertex AI)'",
  "    plan: { name: 'Claude', long: 'Claude, on your Claude plan (no API key)', model: 'claude', cloud: true,\n      privacy: 'Runs on your own Claude account from inside this Claude artifact. No API key, and nothing goes to a MailMap server.' },\n    vertex: { name: 'Gemini (Vertex AI)'", s)
s = rep("  async function settings() {\n", "  async function settings() {\n    if (inArtifact) return normalize({ enabled: true, provider: 'plan' });\n", s)
s = rep("  async function notReady(s) {\n", "  async function notReady(s) {\n    if (s && s.provider === 'plan') return (g.MM && MM.prefs && (await MM.prefs()).strict) ? 'PRD-strict mode is on, so AI is off.' : '';\n", s)
s = rep("    if (p === 'nano') {\n      const session",
  "    if (p === 'plan') {\n      const sample = await g.claude.use('sample'); if (!sample) throw new Error('Claude is not available in this view.');\n      let r; try { r = await sample(system + '\\n\\n' + build(0) + (schema ? '\\n\\nReply with only one JSON object matching this schema: ' + JSON.stringify(schema) : ''), { modelTier: 'default' }); }\n      catch (e) { throw new Error(e && e.code === 'not_granted' ? 'Claude is not allowed for this page.' : e && e.code === 'rate_limited' ? 'Claude usage limit reached. Try later.' : 'Claude could not answer (' + ((e && e.code) || 'error') + ').'); }\n      return { out: parseJson(r.text, s), model: 'Claude (your plan)', by: 'Claude' };\n    }\n    if (p === 'nano') {\n      const session", s)
s = rep("  function requestPermission(s) {", "  function requestPermission(s) { if (inArtifact) return Promise.resolve(true);", s)
s = rep("  function hasPermission(s) {", "  function hasPermission(s) { if (inArtifact) return Promise.resolve(true);", s)
# viewer: no chrome.storage listener outside the extension
s = rep("chrome.storage.onChanged.addListener(async (c) => { if (c.mailmap_ai_v1)", "if (inExt) chrome.storage.onChanged.addListener(async (c) => { if (c.mailmap_ai_v1)", s)
# import dialog: sample inbox + Gmail search, fed into the existing mbox importer
s = rep('<button class="primary" data-act="pickMbox">${te(\'Choose .mbox file\')}</button></div>`;',
  '<button class="primary" data-act="pickMbox">${te(\'Choose .mbox file\')}</button></div>` + (self.MMBridge && MMBridge.on ? MMBridge.html() : \'\');', s)
s = rep("    mbox: openMbox,", "    mbox: openMbox,\n    bridgeSample: () => MMBridge.sample(readMbox),\n    bridgeGmail: () => MMBridge.gmail(readMbox, ($('#bridgeQ') || {}).value),", s)
s = rep("<script>\n", "<script>\n" + bridge.replace('</script', '<\\/script') + "\n", s)
s = rep("<title>MailMap</title>", "<title>MailMap</title>\n<link rel=\"artifact-thumbnail\" href=\"thumb.png\">", s) if '--thumb' in sys.argv else s
pathlib.Path(sys.argv[2]).write_text(s); print('patched', len(s))

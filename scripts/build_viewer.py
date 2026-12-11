import pathlib
import re

E = pathlib.Path('extension'); body = (E/'viewer.body.html').read_text()
scripts = ['vault.js', 'core.js', 'i18n.js', 'i18n-vi.js', 'dates.js', 'scan.js', 'extract.js', 'mbox.js', 'views.js', 'ai.js',
           'order/ingest.js', 'order/cluster.js', 'order/drift.js', 'order/ai-reader.js', 'order/drafts.js',
           'order/companion-bridge.js',
           'order/export.js', 'order/pdf.js', 'order/ocr.js', 'order/attachments.js', 'order/import.js',
           'viewer-sync.js', 'viewer-audit.js', 'viewer-rail.js', 'viewer-nav.js', 'viewer-canvas.js', 'viewer-modals.js', 'viewer.js']
script_tags = ''.join(f'<script src="{name}"></script>' for name in scripts)
# extension page
(E/'viewer.html').write_text(f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark">
<title>MailMap</title><link rel="stylesheet" href="ui.css"><link rel="stylesheet" href="viewer.css"></head>
<body>
{body}
{script_tags}
</body></html>
''')
# standalone artifact page (skeleton is added at publish time)
css = re.sub(r'</style', r'<\\/style', (E/'ui.css').read_text() + '\n' + (E/'viewer.css').read_text(), flags=re.IGNORECASE)
raw_js = '\n'.join((E/f).read_text() for f in scripts)
js = re.sub(r'</script', r'<\\/script', raw_js, flags=re.IGNORECASE)
out = pathlib.Path('dist/artifact'); out.mkdir(parents=True, exist_ok=True)
(out/'mailmap.html').write_text(f'''<title>MailMap</title>
<meta name="color-scheme" content="light dark">
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com" referrerpolicy="no-referrer">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Space+Grotesk:wght@500;600&display=swap" referrerpolicy="no-referrer">
<style>
{css}
</style>
{body}
<script>
{js}
</script>
''')
print('ok')

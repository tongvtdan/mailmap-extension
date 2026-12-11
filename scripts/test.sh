#!/usr/bin/env bash
# Run all tests. Needs Node and Playwright with Chromium.
set -uo pipefail
cd "$(dirname "$0")/.."
python3 scripts/build_viewer.py >/dev/null
mkdir -p test/out
fail=0
for t in dates scan extract security ingest cluster drift drafts audit i18n i18n-ui views artifact run robust project smart v6 v7 v8 flows watch reply quicklog order-review attachments sync stage1 ai-reader draft-back hub outlook-addin thin-companion vault ocr vault-ui release; do
  echo "=== $t"
  if ! node "test/$t.js"; then echo "FAILED: $t"; fail=1; fi
done
exit $fail

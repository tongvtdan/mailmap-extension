# Contributing to MailMap

MailMap is open source under the [MIT License](LICENSE). By submitting a contribution, you agree that it is licensed under the same terms.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md). Report security or privacy issues through [SECURITY.md](SECURITY.md), not public issues.

Issues and pull requests are welcome in English or Vietnamese.

## What helps most

- Bug reports with a small, synthetic reproduction.
- Synthetic fixtures (`.example` domains, fictional people). Never share or commit real customer emails, Takeout `.mbox` dumps, exported MailMap JSON, or API keys.
- Regression cases for the scanner (`extension/scan.js`), rule-based extraction (`extension/extract.js`), XSS and prototype-pollution hygiene (`test/security.js`), and Gmail page capture.
- Corrections to the English or Vietnamese interface text (`extension/i18n-vi.js`) and user guides (`docs/`).

## Ground rules

1. **Local-first and opt-in AI.** Never add background network calls. Cloud AI sends data only on an explicit Ask action when the user has enabled it, and PRD-strict mode must block every provider and clear stored text.
2. **The user confirms.** Scanner and AI outputs stay suggestions until the user confirms them with source evidence.
3. **Account isolation.** Keep maps, auto-add rules, watched-map flags and Gmail reply verification scoped to one Gmail account. Never treat subject text alone as thread identity.
4. **No dependencies in the scanner.** `extension/scan.js` and `extension/extract.js` must run unchanged in Chrome and in plain Node.
5. **Build sync.** Edit `extension/viewer.body.html`, not the generated `extension/viewer.html`, and run `python3 scripts/build_viewer.py`.
6. **No private data.** Never commit API keys, `.env` files, personal mail or exported maps.

## Workflow

1. For anything larger than a small fix, open an issue first so the scope can be agreed.
2. Fork the repository and branch from `main`.
3. Run the checks:

   ```bash
   python3 scripts/build_viewer.py
   node test/dates.js && node test/scan.js && node test/extract.js && node test/security.js
   node test/ingest.js && node test/cluster.js && node test/drift.js && node test/drafts.js && node test/audit.js && node test/i18n.js && node test/release.js
   ./scripts/test.sh   # full suite; needs Playwright with Chromium
   git diff --check
   ```

4. Open a pull request using the template. Say what you tested, which commands you ran, and which checks against real Chrome and Gmail are still pending.

# Security policy

## Reporting a vulnerability

Do not open a public issue for a security or privacy problem. Report findings directly to Dan Tong, the project owner, via [GitHub private vulnerability reporting](https://github.com/tongvtdan/mailmap-extension/security/advisories/new) or email hello@dantino.vn with `"MailMap security"` in the subject.

Expect an acknowledgement within 7 days. Please allow a fix to ship before disclosing publicly.

## Supported versions

Only the latest tagged release on `main` receives security fixes. Older tags are not patched; update to the newest release.

## What matters most here

MailMap handles sensitive email metadata and optional message snippets inside a Chrome MV3 extension. Reports touching the following boundaries are highest priority:

- Any path where email content, subjects, participants, or API keys leave the browser without explicit user opt-in and an Ask action, or while PRD-strict mode is active.
- Cross-account leakage between Gmail mailboxes (auto-add rules, watched-map flags, `Reply in Gmail` mailbox verification).
- Cross-site scripting (XSS), HTML injection, or prototype pollution via crafted email subjects, snippets, `.mbox` headers, or JSON imports.
- Privilege escalation or overly broad `manifest.json` host/extension permissions beyond `https://mail.google.com/*` and explicitly approved optional AI endpoints.
- Secrets, API keys, `.mbox` files, or real user exports committed to the repository or history.

## For contributors

- Never commit API keys, `.env` files, real `.mbox` corpora, or exported `mailmap-export*.json` / `mailmap_db*.json` files.
- Use synthetic `.example` fixtures for all tests and follow [the contribution ground rules](CONTRIBUTING.md#ground-rules).

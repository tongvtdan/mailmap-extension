# Privacy Policy for MailMap

**English** · [Tiếng Việt](privacy-policy.vi.md)

Last updated: 7 December 2026

MailMap is a local-first Chrome extension that helps you organize related Gmail conversations into project maps with decisions, commitments, deadlines, and source evidence.

## What Data Is Handled

MailMap reads only the Gmail conversation you open and the visible Gmail thread rows on your screen when you inspect or watch a project map:

- Project map names, colors, and auto-matching domain/keyword rules you configure
- Email thread subjects, participant names and email addresses, message dates, and (unless PRD-strict mode is enabled) short message snippets and extracted candidate quotes
- Decisions, commitments, open questions, notes, owners, due dates, and optional follow-up reminder timestamps you save
- Optional AI provider settings and API keys that you explicitly enter

## How Data Is Stored

- **Local-only storage:** All MailMap project data, preferences, and optional API keys are stored locally in Chrome's on-device extension storage (`chrome.storage.local`).
- **No MailMap backend or sync servers:** MailMap has no developer-operated servers, does not use `chrome.storage.sync`, and never uploads your mailbox or maps to MailMap infrastructure.
- **Optional at-rest encryption:** You can enable the passphrase-locked AES-256-GCM local vault in MailMap Settings so stored project data stays encrypted at rest on your computer while locked.

## Optional AI Features (Off by Default)

AI assistance is completely **off by default**. MailMap never runs background AI requests over your inbox.

- **On-device AI (`Gemini Nano`):** Runs locally on your computer with zero network requests.
- **User-configured cloud AI (`Claude`, `Gemini API`, or `Vertex AI`):** Only if you explicitly turn on an AI provider, grant the browser permission for that provider's host, enter your own API credentials, and click an **Ask AI** button does the extension send the selected thread or order excerpt directly from your browser to that provider:
  - Anthropic Claude API (`https://api.anthropic.com/*`) — [Anthropic Privacy Policy](https://www.anthropic.com/legal/privacy)
  - Google Gemini API (`https://generativelanguage.googleapis.com/*`) — [Google Privacy Policy](https://policies.google.com/privacy)
  - Google Cloud Vertex AI (`https://*.aiplatform.googleapis.com/*`) — [Google Cloud Privacy Notice](https://cloud.google.com/terms/cloud-privacy-notice)
- **No analytics or tracking:** MailMap uses zero analytics SDKs, cookies, advertising trackers, or third-party telemetry.

## Data Sharing

MailMap does not sell, rent, or share user data with third parties, except for the explicit user-initiated AI requests described above when you choose to enable a cloud AI provider with your own key.

## User Controls, Retention, and Deletion

- **PRD-strict mode:** Strips stored email snippets, candidate text, and order audit quotes from local storage, stores metadata only, and disables all AI features.
- **Lock or wipe data:** Lock the encrypted vault from Settings at any time, delete an individual project map, or use **Wipe all data** (`MM.wipeAll`) to erase all stored maps, keys, and reminders (while preserving your PRD-strict choice) and revoke optional permissions.
- **Export:** You can export your project maps as local JSON files (`API keys` are excluded from exports).
- **Uninstall:** Removing the extension from Chrome deletes all local extension storage.

## Changes to This Policy

Updates to this policy will be published with a revised "Last updated" date in this document and in the repository release notes.

## Contact

For privacy questions or support, open an issue in [tongvtdan/mailmap-extension](https://github.com/tongvtdan/mailmap-extension) or email hello@dantino.vn. Report security problems through [SECURITY.md](../SECURITY.md), not public issues.

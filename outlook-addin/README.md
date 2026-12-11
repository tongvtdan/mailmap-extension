# MailMap `Office.js` Outlook Add-in

Thin in-inbox order companion for **Outlook Windows Classic, New Outlook, Outlook for Mac, and Outlook on the Web** using Nested App Authentication (NAA) and Microsoft Graph (`R7`).

## Security & permission invariants

- **Manifest permission (`manifest.xml`):** `<Permissions>ReadItem</Permissions>` only (zero `ReadWriteMailbox`).
- **Graph delegated scopes (`WebApplicationInfo`):** `Mail.Read` and `Mail.ReadWrite` (Native Drafts & non-destructive categories only; **zero `Mail.Send`**).
- **Taskpane contract (`taskpane.js`):** Exports `supportsSend: false`, renders synced cluster state via `MMCompanion.resolveOrderContext` with `MMCompanion.escapeHtml`, announces updates in `#srAnnounce`, enforces strict per-`account` isolation and `PRD-strict` redaction, and deep-links to the Standalone Order Companion Hub via `MMCompanion.buildHubDeepLink`.

## Entra ID NAA setup & sideloading

1. Register an Entra ID Single-Page Application (SPA) with broker redirect URI `brk-multihub://localhost` (or Microsoft's standard Office NAA redirect URIs) and API permissions `Mail.Read` and `Mail.ReadWrite` (delegated, zero `Mail.Send`).
2. Replace `https://hub.mailmap.example` and `00000000-0000-0000-0000-000000000000` in [manifest.xml](manifest.xml) with your hosted TLS 1.2+ domain and Entra ID `<application-id>`.
3. Serve `extension/order/companion-bridge.js` and `outlook-addin/` over HTTPS with strict Content Security Policy (no inline scripts required).
4. Sideload [manifest.xml](manifest.xml) via **Microsoft 365 Admin Center -> Settings -> Integrated apps** or Outlook desktop/web **Manage Add-ins -> Custom Add-ins**.
5. Supply dedicated `64x64` / `80x80` PNG icon assets (replacing the `128.png` placeholder on `Icon80`) before submitting to Microsoft AppSource.

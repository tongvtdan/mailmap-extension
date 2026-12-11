# MailMap

**English** · [Tiếng Việt](README.vi.md)

MailMap is a Chrome extension that turns scattered Gmail threads into one project map. Put the customer RFQ, the purchase order, the material purchase, the sub-vendors and the shipping emails for an order side by side, then track the decisions, commitments, deadlines and open questions in them. Every item links back to the email it came from.

Version v0.27.1. Released under the [MIT License](LICENSE).

- **Local-first.** Maps are stored in your browser (`chrome.storage.local`). There is no MailMap server, no Gmail OAuth and no analytics.
- **You confirm everything.** MailMap suggests links, roles, decisions and deadlines. Nothing is saved until you click.
- **AI is optional and off by default.** Use Gemini Nano on your computer, or your own Gemini, Vertex AI or Claude key. A provider is called only when you press an **Ask** button.
- **English and Vietnamese interface.** Switch with **EN / VI** in the side panel or the full map.

![MailMap side panel next to a Gmail thread, showing the thread's map, role and related-email search](docs/images/gmail-sidepanel.png)

## Screenshots

All screenshots use the synthetic demo project in [`examples/demo-order`](examples/demo-order/README.md).

**Brief:** where the project stands, stage by stage, with *Your move*, *Waiting on others*, blocked prerequisites and the evidence ledger.

![Full map Brief view for order PO-2026-4108](docs/images/brief.png)

**Timeline:** one lane per thread, with decisions, commitments, links and deadline flags.

![Full map Timeline view](docs/images/timeline.png)

**Mind map:** project → roles → threads → decisions and commitments.

![Full map Mind map view](docs/images/mindmap.png)

## Install (2 minutes)

1. Download this repository (**Code → Download ZIP**, or the source archive from the latest release) and unzip it.
2. Move the **`extension`** folder somewhere permanent, for example `Documents/MailMap/extension`. Don't leave it in Downloads: Chrome loads it from there every time.
3. Open `chrome://extensions`, turn on **Developer mode** (top right), click **Load unpacked** and select the **`extension`** folder (the one containing `manifest.json`).
4. Pin MailMap from the puzzle-piece menu, then open or reload Gmail.

Works in Chrome, Edge, Brave and Arc. The [user guide](docs/README.md) covers updating, troubleshooting and daily use.

## Try it without your inbox

The [`examples/`](examples/README.md) folder has four synthetic projects (an order, a product pilot, a trade show and a company event). Open **Full map ↗** from the MailMap icon, click **Import mbox** and pick one of the `.mbox` files.

## Documentation

| Read | English | Tiếng Việt |
| --- | --- | --- |
| User guide: install, daily use, AI, privacy, troubleshooting | [docs/README.md](docs/README.md) | [docs/README.vi.md](docs/README.vi.md) |
| Privacy policy | [docs/privacy-policy.md](docs/privacy-policy.md) | [docs/privacy-policy.vi.md](docs/privacy-policy.vi.md) |
| Example projects | [examples/README.md](examples/README.md) | |

## Repository layout

| Path | Contents |
| --- | --- |
| `extension/` | The Chrome MV3 extension. Load this folder with **Load unpacked**. Order-review modules live in `extension/order/`. |
| `companion/` | Node adapters for the order modules, used by the CLI and tests. |
| `outlook-addin/` | Experimental Outlook add-in task pane (not needed for the Chrome extension). |
| `scripts/` | Build, packaging, test and offline order-audit scripts. |
| `test/` | Unit tests and Playwright browser tests with synthetic fixtures. |
| `examples/` | Synthetic demo mailboxes. |

## Build and test

You need Python 3.9+ and Node.js 18+. Full browser tests also need Playwright with Chromium.

```bash
python3 scripts/build_viewer.py   # rebuild extension/viewer.html and dist/artifact/mailmap.html
node test/dates.js && node test/scan.js && node test/extract.js && node test/security.js
./scripts/test.sh                  # every suite, including Playwright browser tests
python3 scripts/stage_cws.py       # clean extension folder in dist/cws/extension/
```

Edit `extension/viewer.body.html`, not the generated `extension/viewer.html`, then run the build.

## Contributing and security

Read [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Report security or privacy problems privately as described in [SECURITY.md](SECURITY.md), not in public issues. Never attach real emails, `.mbox` exports or API keys to an issue; use synthetic data with `.example` domains.

## License

[MIT](LICENSE) © 2026 Dan Tong

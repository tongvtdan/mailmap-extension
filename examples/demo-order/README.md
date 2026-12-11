# Synthetic Demo Order Pack (`PO-2026-4108` / `RFQ-882`)

Strictly synthetic manufacturing order correspondence (made-up people and `.example` domains only; zero real email data) for testing, onboarding, and demonstrating MailMap.

- **Coordinator mailbox:** `Maya Lin <maya.lin@kestrel-mfg.example>`
- **Order:** `PO-2026-4108` (`RFQ-882`) — 120 pcs 3mm SUS304 mounting brackets (`$4,860`)

## Included files

- `demo-order-po-4108.mbox` — All 5 threads (11 messages) combined in Gmail/Takeout `.mbox` format with `X-GM-THRID` and `References` headers.
- `eml/` — 5 standalone RFC-5322 `.eml` snapshots (one per thread) for multi-file order import demos.

## Threads and roles

| # | Role | Subject | Counterparty | Key items surfaced |
| --- | --- | --- | --- | --- |
| 1 | Customer / RFQ | `RFQ-882: 120 pcs SUS304 mounting brackets` | `david.park@harbor-robotics.example` | Open question on finish; agreed on passivated finish & `$4,860` |
| 2 | Customer PO | `PO-2026-4108: 120 pcs SUS304 mounting brackets (RFQ-882)` | `david.park@harbor-robotics.example` | PO released; hard delivery deadline `Dec 18, 2026` |
| 3 | Material purchase | `Material order SUS304 3mm sheet for PO-2026-4108 (120 pcs)` | `hana.sato@pacific-alloys.example` | Waiting on Hana for SUS304 mill test certificate (MTC) by `Dec 10, 2026` |
| 4 | Sub-vendor / finishing | `Passivation booking for PO-2026-4108 (120 pcs SUS304)` | `tomasz@brightcoat-finish.example` | Blocked until Material Purchase MTC arrives |
| 5 | Shipping & billing | `Shipping pickup window for PO-2026-4108 (120 pcs)` | `nadia@meridian-freight.example` | Your move: send invoice & packing list by `Dec 15, 2026`; insurance question |

## How to load in MailMap

1. Open MailMap **Full map** (either from the Chrome extension or the standalone `mailmap-standalone.html` viewer).
2. Click **Import mbox** (to load `demo-order-po-4108.mbox` directly into a map) or **Import order emails** (enter `maya.lin@kestrel-mfg.example` as the mailbox and select `demo-order-po-4108.mbox` or the `eml/*.eml` files).
3. Select the `PO-2026-4108` cluster and explore **Brief**, **Timeline**, **Mind map**, **Flow**, **Connections**, and **Kanban**.

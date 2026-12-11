# MailMap Example Project Maps

Strictly synthetic email corpora (made-up people and `.example` domains only; zero real mail) showing how MailMap organizes different kinds of projects across a manufacturing company—from customer orders and engineering pilots to marketing trade shows and internal company events.

| Folder | Project / Scenario | Threads | What it demonstrates | Import file |
| --- | --- | --- | --- | --- |
| [demo-order/](demo-order/README.md) | **Manufacturing Order (`PO-2026-4108` / `RFQ-882`)** — 120 pcs SUS304 mounting brackets | 5 threads (11 msgs) | Full RFQ → PO → Material → Sub-vendor → Shipping chain, `blocks` prerequisite, *Your move* vs. *Waiting on others* | `demo-order/demo-order-po-4108.mbox` |
| [demo-npi-launch/](demo-npi-launch/README.md) | **New Product Pilot (`NPI-2027-V2`)** — Gen-2 Servo Actuator (10 pilot units) | 4 threads (9 msgs) | R&D drawing freeze, CNC prototyping, bearing sourcing, and QA endurance testing blocked on hardware | `demo-npi-launch/demo-npi-2027-v2.mbox` |
| [demo-tradeshow-expo/](demo-tradeshow-expo/README.md) | **Marketing Trade Show (`EXP-2027`)** — PrecisionTech Expo Booth B-412 | 4 threads (9 msgs) | Venue contract, booth graphics & catalog printing, demo crate drayage shipping, and VIP customer demos | `demo-tradeshow-expo/demo-tradeshow-exp-2027.mbox` |
| [demo-company-event/](demo-company-event/README.md) | **Company Event (`EVT-2026-YEP`)** — Annual Town Hall & Plant Safety Day | 4 threads (8 msgs) | Operations agenda, plant safety tour PPE kits, catering headcount, and AV/photography load-in | `demo-company-event/demo-company-event-2026.mbox` |


## How to load any example in MailMap

1. Open MailMap **Full map** (from the extension toolbar icon or `mailmap-standalone.html`).
2. Click **Import mbox** and select any `.mbox` file above (or click **Import order emails**, enter `maya.lin@kestrel-mfg.example`, and select the `.mbox` or `eml/*.eml` files).
3. Switch maps in the left **Maps** sidebar and explore **Brief**, **Timeline**, **Mind map**, **Flow**, **Connections**, and **Kanban**.

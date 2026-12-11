# RFQ-2502 synthetic fixture

Strictly synthetic manufacturing order corpus (made-up people, `.example` domains only, no real data) for Bundle 1 `ai-order-companion-core`.

- `rfq-2502.mbox`: 8 threads (T01-T05 order, N1-N2 noise) with Gmail `X-GM-THRID` headers.
- `eml/`: T06-T10 as one `.eml` per message, linked by `In-Reply-To`/`References` only.
- `attachments/`: standalone copies of attachments embedded as MIME parts (RFQ `.txt`, PO and flatness `.csv`, coating spec `.pdf`).
- `expected.json`: ground truth (order and noise threads, finish conflict, schedule slip, rework-after-PO risk, open questions, proposed cluster). Every drift quote is an exact substring of its source message or attachment.

Mailbox account: `ana.ruiz@northbend-mfg.example`.

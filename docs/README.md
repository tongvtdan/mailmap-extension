# MailMap user guide (v0.27.1)

**English** · [Tiếng Việt](README.vi.md)

MailMap turns Gmail threads into project maps: a timeline of related threads, the links between them, and a ledger of decisions, commitments and open questions, each tied to the email it came from.

Everything stays on your computer. The extension reads only the Gmail thread you have open, from the page itself. There is no Google API, no OAuth and no server. AI is optional and off by default.

- [1. Install](#1-install)
- [2. Try it with sample emails](#2-try-it-with-sample-emails)
- [3. Your first project in Gmail](#3-your-first-project-in-gmail)
- [4. Daily use](#4-daily-use)
- [5. Full map views](#5-full-map-views)
- [6. Suggestions MailMap finds for you](#6-suggestions-mailmap-finds-for-you)
- [7. Watch a map for new replies](#7-watch-a-map-for-new-replies)
- [8. Review a supplier order](#8-review-a-supplier-order)
- [9. Optional AI](#9-optional-ai)
- [10. Privacy and your data](#10-privacy-and-your-data)
- [11. Language](#11-language)
- [12. Troubleshooting](#12-troubleshooting)
- [13. Known limits](#13-known-limits)

## 1. Install

MailMap is installed as an unpacked extension. You don't need the Chrome Web Store or any developer tools. It works in Google Chrome, Microsoft Edge, Brave and Arc.

1. Download the repository (**Code → Download ZIP**, or the source archive of the latest release) and unzip it.
2. Find the **`extension`** folder inside and move it somewhere permanent, for example `Documents/MailMap/extension`.
   > Don't leave it in Downloads or the Trash. Chrome loads MailMap from that folder every time it starts. If the folder moves or is deleted, MailMap stops working.
3. Open `chrome://extensions` (Edge: `edge://extensions`, Brave: `brave://extensions`).
4. Turn on **Developer mode** in the top-right corner.
5. Click **Load unpacked** and select the **`extension`** folder itself (the one that contains `manifest.json`).
6. A **MailMap** card appears with its switch on.
7. Click the puzzle-piece icon (🧩) in the toolbar and pin **MailMap**.
8. Open Gmail (`https://mail.google.com/`), or reload it if it was already open. Open an email, then click the MailMap icon to open the side panel.

### Update to a newer version

Your maps are kept in the browser's storage. Updating does not delete them as long as you reuse the same folder.

1. Copy the files from the newer `extension` folder into your existing folder and choose **Replace**.
2. On `chrome://extensions`, click the reload icon (↻) on the MailMap card.
3. Reload any open Gmail and Full map tabs.

### Uninstall

1. Optional: back up your maps first with **Export** in the full map, or erase them with **Settings (⚙) → Delete all MailMap data**.
2. On `chrome://extensions`, click **Remove** on the MailMap card. Removing the extension deletes its stored data.

## 2. Try it with sample emails

Before using your real inbox, load one of the synthetic demo projects in [`examples/`](../examples/README.md):

| Project | What it shows | File |
| --- | --- | --- |
| Manufacturing order (`PO-2026-4108`) | Customer RFQ and PO, material, a finishing sub-vendor, freight | `examples/demo-order/demo-order-po-4108.mbox` |
| New product pilot (`NPI-2027-V2`) | Drawing freeze, CNC prototype, bearings, QA testing | `examples/demo-npi-launch/demo-npi-2027-v2.mbox` |
| Trade show (`EXP-2027`) | Booth contract, graphics and catalogs, crate shipping, VIP demos | `examples/demo-tradeshow-expo/demo-tradeshow-exp-2027.mbox` |
| Company event (`EVT-2026-YEP`) | Town hall agenda, safety PPE, catering, AV and photography | `examples/demo-company-event/demo-company-event-2026.mbox` |

1. Click the MailMap icon and choose **Full map ↗**.
2. Click **Import mbox** and select one of the files above. For order review, click **Import order emails** instead, enter `maya.lin@kestrel-mfg.example`, and select the `.mbox` file or the files in its `eml/` folder.
3. Switch maps in the **Maps** sidebar and look at **Brief**, **Timeline**, **Mind map**, **Flow**, **Connections** and **Kanban**.

## 3. Your first project in Gmail

A project such as "RFQ for 50 pcs" spans several threads: the customer RFQ and PO, the material purchase, sub-vendors for plating or painting, and shipping. To pull them into one map:

1. **Create a map from the main thread.** Open the main thread (for example the PO) and click **Create map** in the side panel. MailMap removes `RE:`, `FW:` and similar prefixes from the name (press `Tab` in the name field to accept the suggestion) and saves the reference numbers it finds (PO, RFQ, SOC numbers) as auto-add keywords. From then on, any email you open that mentions them joins the map.
2. **Find related threads.** Under **Find related emails**, click **Search Gmail**, or click one of the search chips for a reference number, material grade, quantity or vendor domain. You can edit the search, for example `plating MKR261118001`.
3. **Check the roles.** The panel ranks the results, pre-ticks strong matches and guesses a **role** for each: *Customer / RFQ*, *Customer PO*, *Internal*, *Material purchase*, *Sub-vendor / finishing*, *Shipping & billing*. Fix any role and click **Add N threads to map**. Any Gmail search or label page works the same way.
4. **Log decisions, commitments and questions.** In **Found in this email**, click **Add** on a detected decision, task, deadline or question. Or select a sentence in an email and click **◆ Decision**, **● Commitment** or **? Question** in the bar that appears. Each item keeps the exact quote, the sender, the date and a link back to the message.
5. **Link the threads.** Connect threads with labels such as *material for*, *sub-vendor for*, *feeds into* or *blocks*, from the side panel or the **Suggestions** tab. When thread A *blocks* thread B, items in B show **Blocked** until A's open items are done, then **Ready**.

Threads added from a search store only a preview. Open each one once in Gmail to capture all of its messages. Expanding all messages (the ⤢ icon in Gmail) gives MailMap the most detail.

## 4. Daily use

- **Open a thread and click the MailMap icon.** The side panel shows the thread. Click **Create map** or pick an existing map.
- **Auto-add rules.** In the panel's **Map** tab, set email domains (`vendor.example`) or keywords (`PO-2231`). Any thread you open that matches joins the map, and Gmail shows a short notice.
- **Shortcut.** `Alt+Shift+M` adds the open thread to your most recently used map. Change it at `chrome://extensions/shortcuts`.
- **Commitments** get an owner and a due date (**Edit** in the panel), show *Overdue* in red, and can be ticked off when done.
- **Waiting for a reply.** A commitment moves from *Waiting* to **Needs review** when someone else replies on that thread. Mark it **Resolved by this reply** (the reply is saved as evidence) or **Still waiting**.
- **Follow-up reminders.** Edit an item and set *Follow up* with a date and time. Chrome asks once for notification permission. At that time you get a generic "A project follow-up is due." notice with no names or subjects, and **Brief** lists the follow-ups due.
- **Reply in Gmail.** In the full map, expand a message and choose **Reply in Gmail**. MailMap opens Gmail, checks the mailbox, conversation and message, and then opens the reply editor. You review and send the reply yourself.
- **Start related email.** Starts a new follow-up email in Gmail. When the sent thread is opened later, MailMap offers **Bind to map** to add and link it in one click.
- **Remove a thread.** If the thread has logged items or links, MailMap shows what is affected and lets you **Detach & keep items** or remove them too. **Undo** restores everything.

## 5. Full map views

Click **Full map ↗** in the side panel. Switch views at the top left; your choice is remembered.

- **Brief** (default): where the project stands. One tile per stage (Customer, PO, Material, Sub-vendor, Shipping) says *Your move*, *Waiting on them* or *Up to date*. Below it: **Your move** (someone else wrote last, oldest first), **Waiting on others** (you wrote last 2+ days ago with no reply), deadlines in the next 3 weeks (overdue in red), decisions so far, open questions and tasks.
- **Timeline:** one lane per thread with message dots, decision and commitment markers, links and a line for today. Suggested deadlines appear as flags on their due date.
- **Mind map:** project → roles → threads → decisions and commitments. Fold branches with **+/−**, and use **Search map** to highlight matches.
- **Flow:** one column per stage with arrows for the links.
- **Connections:** one thread in the centre, what feeds it on the left and what it feeds on the right.
- **Kanban:** *Open questions*, *To do*, *Done* and *Decisions*, plus a *Suggested from email* column. Drag a card to *Done* to close it.

Mind map, Flow and Connections support zoom (− / % / + / **Fit**), Ctrl/⌘ + scroll, and dragging empty space to pan. Click any thread to open its messages, or any item to find it in the ledger, where each item has **Open in Gmail**.

## 6. Suggestions MailMap finds for you

MailMap reads emails on your computer, without AI and without the network, and suggests what to add. You always confirm; nothing is added automatically.

**In each email** (quoted history and signatures are skipped):

- **Decisions:** "we decided / agreed / approved", "PO released", "please proceed", "go with"…
- **Tasks and commitments:** "I will…", "please send / confirm / quote…", "can you…", "need to…"
- **Deadlines:** dates resolved against the email's date, such as "by Friday", "Dec 3", "12/12/2026" (read as day/month), "within 10 business days", "lead time 3 weeks", "EOD", "end of month".
- **Open questions:** sentences that end in "?".

Add them from the side panel (**Found in this email**) or from **Full map → Suggestions → Found in email contents**, where you can change the type, date or owner first. **Not Apply** hides a suggestion for good. Only the matched sentences are stored (up to 10 per message), not the full email.

**Across threads**, MailMap looks for what ties a project together: PO, RFQ, SOC and part numbers, material grades (SUS304, 6061-T6…), quantities (50 pcs), people and companies. It then suggests:

- **Links between threads**, with a direction and a reason ("Both mention MKR261118001 · Same quantity 50 pcs"). Click **Link them** or **Not related**. ⇅ reverses the direction. Suggested links appear as orange dashed lines in Mind map, Flow and Connections.
- **Ranked search results** after a Gmail search, with the reason shown in green.
- **Smart searches:** one-click chips for each reference number, material grade, quantity and vendor domain.
- **Threads from your other maps** that clearly belong to this one.

## 7. Watch a map for new replies

Turn on **Watch this map** in the full map header or in the side panel's **Map** tab. When a mapped thread appears in a Gmail inbox, label or search list, MailMap records its date and message count. A later change flags the thread in the **Map** tab and in **Brief**, even with the side panel closed.

Choose **Open thread** to capture the reply; the flag clears once MailMap matches the new messages. Turning the watch off clears its flags. Watching works while Gmail shows the relevant list rows for that account.

## 8. Review a supplier order

Use this to check one order across buyer and supplier correspondence from exported email files. It is also a way to fill a map from older mail.

1. In the full map, choose **Import order emails**, enter the mailbox the files came from, and select the order's `.eml` and `.mbox` files together.
2. Preview the thread groups, choose one and create the order map.
3. In **Brief**, look at *Spec-drift & schedule risks*. Each risk quotes both sources; follow the thread links for context. The attachment count shows what MailMap could read. A missing attachment or a scanned PDF can leave a difference undetected.
4. Acknowledge or dismiss each risk yourself, then edit or copy a suggested follow-up draft.

With an AI provider set up, **Review with AI** on a risk shares only the two quoted sources, their dates, attachment names and the flagged values with that provider. PRD-strict mode turns order review off.

**From Gmail history:** go to <https://takeout.google.com>, select only **Mail** and the labels you need, download and unzip. In the full map, click **Import mbox**, filter by subject, person or label, tick threads and add them to a map. Imported threads keep Gmail's thread IDs, so the same thread opened later in Gmail is the same entry and **Open in Gmail** works.

## 9. Optional AI

AI is **off by default**, and MailMap's own scanner works without it. To turn it on, open the side panel's **✦ AI** tab, tick *Use AI*, pick one provider and click **Save**. A provider receives a request only when you press **✦ Ask** or **Review with AI**, and every AI suggestion still waits for your click. PRD-strict mode blocks every provider.

| Provider | What you need | Where your data goes |
| --- | --- | --- |
| **Gemini Nano**, on this computer (most private) | Desktop Chrome 138+, about 22 GB free disk, a GPU with more than 4 GB memory or 16 GB RAM and 4+ cores. No key. | Nowhere. It runs inside Chrome. The model is small, so suggestions are simpler. |
| **Gemini API** | A key from Google AI Studio | Google's Gemini API. On the free tier Google may use prompts to improve its products; with billing on it doesn't. |
| **Gemini on Vertex AI** | A Google Cloud project with the Vertex AI API on, plus an API key or access token | Vertex AI in your own project under Google Cloud terms. Best fit for a business on Google Workspace. |
| **Claude** | An Anthropic API key | Anthropic's API, billed to your account. API inputs are not used for training by default. |

Chrome asks once to allow the one website your provider uses (nothing for Nano). Keys stay in this browser and are never included in exports.

**Setup**

- **Gemini Nano (try first):** ✦ AI tab → *Gemini Nano*. The card says whether this computer supports it. Click **Download model** if asked (one time, a few GB; keep the panel open), tick *Use AI*, then **Save**. If it says *not available*, check `chrome://on-device-internals` or choose another provider.
- **Gemini API:** at aistudio.google.com choose *Get API key* and create a key. In the ✦ AI tab choose *Gemini API*, paste the key, keep the suggested model or type another, tick *Use AI*, **Save**, and allow the site when Chrome asks. For private use, turn on billing for the key's project.
- **Vertex AI:** in console.cloud.google.com pick your project, enable the *Vertex AI API*, then *APIs & Services → Credentials → Create API key* (restrict it to the Vertex AI API). In the ✦ AI tab choose *Gemini on Vertex AI* and enter the project ID, location (`global` or a region such as `us-central1`), the key and the model. Without a key, run `gcloud auth print-access-token` and paste the token; it lasts about an hour.
- **Claude:** at console.anthropic.com create an API key. In the ✦ AI tab choose *Claude*, paste it and **Save**.

**Where the ✦ Ask buttons are:** side panel → *This thread* → **Found in this email**; side panel → search results; and in the full map, **✦ Ask AI** in the top bar and in the **Suggestions** tab.

**What is sent:** only when you press Ask with a cloud provider, MailMap sends that map's subjects, roles, participant names and company domains, dates, stored previews (up to 280 characters per message) and reference numbers, plus the search results on screen. "Ask … to read this thread" sends the open thread's text with quoted history removed. Nothing is sent otherwise.

## 10. Privacy and your data

- Data is stored in `chrome.storage.local` in this browser profile. MailMap has no server and no analytics.
- The only website permission is `mail.google.com`. If you turn on cloud AI, Chrome also asks for your provider's site (`api.anthropic.com`, `generativelanguage.googleapis.com` or your Vertex AI endpoint).
- For each mapped thread MailMap keeps the subject, Gmail thread and message IDs, participant names and emails, message dates, a 280-character preview per message, and the reference numbers, material grades and quantities found. Only threads you add to a map are stored.
- **Account isolation:** a map belongs to the Gmail account it was made in. The side panel shows only that account's maps, and auto-add rules only fire there.
- **Privacy switch** (side panel → **Map → Privacy**): **PRD-strict mode** stores metadata only (subject, people, dates, IDs). It keeps no previews or sentences, turns AI off and deletes text already stored. *Personal mode*, the default, reads email text on this computer.
- **Encrypted local vault:** in **Settings (⚙) → Encrypted local vault**, set a passphrase (at least 8 characters) to encrypt stored maps with AES-256-GCM while locked.
- **Back up and move:** **Export** saves your maps as JSON (API keys are never included). **Import** restores them on another computer. Sync between devices is export and import only.
- **Delete all MailMap data** removes maps, items, links, reminders and saved API keys from this browser.

See the full [privacy policy](privacy-policy.md).

## 11. Language

The interface is available in English and Vietnamese. Use the **EN / VI** switch in the side panel or the full map; the choice is saved and applies to both. Email text, quotes and subjects stay as written. Built-in role names, link reasons and generated follow-up drafts remain in English, and the scanner recognises English phrasing.

## 12. Troubleshooting

The side panel's **This thread** tab tells you what it sees:

| Message or problem | What to do |
| --- | --- |
| *Gmail isn't open* | Click **Open Gmail**. |
| *Open one email conversation* | You're on the inbox list. Click an email. |
| *Reload your Gmail tab once* | Gmail was open before you installed or updated MailMap. Click the button or reload the tab. |
| *MailMap can't read this conversation* | Click **Copy diagnostics** and include the result in a bug report. It contains page structure only, no email content. |
| "Manifest file is missing or unreadable" | You selected the outer folder. Click **Load unpacked** again and choose the inner **`extension`** folder. |
| MailMap stopped working after cleaning up Downloads | Put `extension` in a permanent folder, remove the broken card on `chrome://extensions`, and load it again. |
| Chrome shows a "Developer mode extensions" notice | Click **Cancel** (not *Disable*) to keep MailMap. |
| Maps from another account appear missing | Maps are per Gmail account. Check which account is open in the tab. |

The side panel follows your most recent Gmail tab, so it keeps working while you look at the full map.

## 13. Known limits

- The email reader uses rules. It misses phrasing it has no rule for and sometimes flags a sentence that isn't a real task, which is why everything waits for your click. Dates like 03/04 are read as day/month.
- MailMap reads Gmail's page. If Google changes the page, thread capture can break until MailMap is updated; the rest of the app keeps working.
- Collapsed messages show less detail, so dates and previews can be missing until you expand them.
- Gmail only in the browser. Other mail clients work through `.mbox` or `.eml` import.
- One device at a time. Move data with export and import.

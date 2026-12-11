/* MailMap artifact bridge: Claude (your plan, no key) + Gmail connector + sample inbox, fed through MailMap's own mbox importer. */
(function (g) {
  'use strict';
  const inExt = typeof chrome !== 'undefined' && !!(chrome.runtime && chrome.runtime.id);
  const on = !inExt && !!(g.claude && g.claude.use);
  const SAMPLE = [
    ['s01','RFQ-2502 Cover CV-200, 200 pcs, powder coated',[['Linh Pham','purchasing@kobe-instruments.example','2026-10-01T09:10','Dear team,\nPlease quote 200 pcs cover P/N CV-200 rev C, material AL5052-H32 1.5t, powder coat RAL 7035 matte, 60-80 micron. Required delivery 2026-11-28 to our Binh Duong plant. Please include the coating spec sheet.\nRegards, Linh']]],
    ['s02','RE: RFQ-2502 Cover CV-200 quotation Q-2502',[['Dan','sales@ourshop.example','2026-10-04T10:00','Hi Linh, our quotation Q-2502 is attached: 7.85 USD/pc, lead time 5 weeks after PO. Coating by our sub-vendor, RAL 7035 matte.'],['Linh Pham','purchasing@kobe-instruments.example','2026-10-06T14:20','Thanks Dan. Can you hold 7.85 if we change to semi-gloss? Our end customer prefers it. Please confirm by Friday.'],['Dan','sales@ourshop.example','2026-10-07T08:30','Confirmed: we will change to semi-gloss RAL 7035 at the same 7.85 USD/pc.']]],
    ['s03','PO-2502 for CV-200 x 200 pcs',[['Linh Pham','purchasing@kobe-instruments.example','2026-10-10T11:00','Please find PO-2502: CV-200 rev C, 200 pcs, 7.85 USD, RAL 7035 semi-gloss. Delivery no later than 2026-11-28, DAP Binh Duong. Please send first article photos before mass coating.']]],
    ['s04','AL5052-H32 1.5t sheet order for PO-2502',[['Dan','purchasing@ourshop.example','2026-10-11T09:00','Hi Hoa, please supply 6 sheets AL5052-H32 1.5t 1220x2440 with mill cert, for job PO-2502.'],['Hoa Tran','sales@vietal.example','2026-10-13T15:00','Confirmed, we will deliver on 2026-10-17. Mill cert will come with the goods.']]],
    ['s05','Powder coating CV-200 200 pcs RAL 7035 semi-gloss',[['Dan','purchasing@ourshop.example','2026-10-20T08:00','Hi Minh, 200 pcs CV-200 ready for coating on 2026-10-30. RAL 7035 semi-gloss, 60-80 micron. We need them back by 2026-11-10.'],['Minh Le','ops@phuocthanh-coating.example','2026-10-22T16:40','Sorry, our line is down for maintenance until 2026-11-12. Earliest return 2026-11-19.']]],
    ['s06','Urgent: coating quote CV-200, need by 11/10',[['Dan','purchasing@ourshop.example','2026-10-23T08:15','Hi Quang, can you coat 200 pcs RAL 7035 semi-gloss and return by 2026-11-10? Our original vendor is down.'],['Quang Vo','quang@sonhai-paint.example','2026-10-24T09:30','Yes, 0.95 USD/pc, return 2026-11-08. We will send a test panel with thickness report first.'],['Dan','purchasing@ourshop.example','2026-10-24T10:05','OK, we decided to go with Son Hai. Please send the test panel by 2026-10-31. We are cancelling with Phuoc Thanh.']]],
    ['s07','CV-200 first article photos',[['Dan','sales@ourshop.example','2026-11-03T13:00','Hi Linh, first article photos and coating thickness report (avg 72 micron) attached. Note the coating vendor changed to Son Hai because of capacity; same RAL and spec.'],['Linh Pham','purchasing@kobe-instruments.example','2026-11-04T09:45','Approved. Can you also mark the lot number on the carton label? We will confirm the label format next week.']]],
    ['s08','QC: CV-200 flatness issue 6 pcs',[['Tuan','qc@ourshop.example','2026-11-09T17:00','6 pcs are out of flatness 0.5mm after coating. Proposal: rework 6 pcs, ship 194 on time and 6 pcs by 2026-12-03. Sales needs to confirm with the customer.']]],
    ['s09','Booking: PO-2502 delivery Binh Duong 11/26',[['Nga','booking@saoviet-logistics.example','2026-11-18T10:00','Truck booked for 2026-11-26 08:00 pickup, 1 pallet, DAP Binh Duong. Please send the packing list by 2026-11-25.']]],
    ['s10','Invoice INV-2502 for PO-2502',[['Dan','accounts@ourshop.example','2026-11-26T15:00','Invoice INV-2502 for 194 pcs CV-200 attached. Balance of 6 pcs to follow on 2026-12-03 as agreed.']]],
    ['s11','RFQ-2511 bracket 30 pcs',[['Peter','buyer@other-customer.example','2026-11-12T08:00','Please quote 30 pcs bracket BK-30, SS400, zinc plated.']]],
    ['s12','Your November metals price newsletter',[['Steel Market','news@steelmarket.example','2026-11-15T06:00','Aluminium prices rose 2% this month.']]],
  ];
  const hdr = (s) => String(s || '').replace(/[\r\n]+/g, ' ');
  const addr = (name, email) => (name ? '"' + hdr(name).replace(/"/g, '') + '" ' : '') + '<' + hdr(email) + '>';
  const toDec = (hex) => { try { return BigInt('0x' + hex).toString(); } catch (e) { return null; } };
  /* threads: [{id, subject, messages:[{id, name, email, to, date, body}]}] -> mbox text */
  function toMbox(threads) {
    const out = [];
    for (const t of threads) for (const m of t.messages) {
      const d = new Date(m.date); const dec = /^[0-9a-f]+$/i.test(t.id) ? toDec(t.id) : null;
      out.push('From mailmap@artifact ' + (isNaN(d) ? new Date() : d).toUTCString(),
        'Message-ID: <' + hdr(m.id) + '@mailmap>', dec ? 'X-GM-THRID: ' + dec : 'References: <' + hdr(t.id) + '@thread>',
        'Subject: ' + hdr(t.subject), 'From: ' + addr(m.name, m.email), 'To: ' + hdr(m.to || ''),
        'Date: ' + (isNaN(d) ? '' : d.toUTCString()), 'Content-Type: text/plain; charset=utf-8', '',
        String(m.body || '').replace(/\r/g, '').replace(/^From /gm, '>From '), '');
    }
    return out.join('\n');
  }
  function sampleThreads() {
    return SAMPLE.map(([id, subject, msgs]) => ({ id, subject, messages: msgs.map((x, i) => ({ id: id + '_' + i, name: x[0], email: x[1], date: x[2] + ':00+07:00', body: x[3], to: '' })) }));
  }
  const status = (msg, bad) => { const b = document.getElementById('mboxBody'); if (b) { b.innerHTML = ''; const p = document.createElement('p'); p.textContent = msg; if (bad) p.style.color = 'var(--bad)'; b.append(p); } };
  function copy(e) {
    switch (e && e.code) {
      case 'server_not_connected': return 'Gmail isn\'t connected. Add Gmail in claude.ai Settings → Connectors, then try again.';
      case 'needs_reauth': return 'Your Gmail sign-in expired. Reconnect Gmail in claude.ai Settings → Connectors.';
      case 'selection_required': return 'You have more than one Gmail connector. Pick one when Claude asks, then try again.';
      case 'not_in_manifest': case 'approval_required': case 'consent_required': return 'This page needs your OK to read Gmail. Press Search Gmail again and allow it.';
      case 'blocked_by_policy': return 'Your organization blocks Gmail for this page.';
      case 'server_unavailable': return 'Gmail didn\'t answer. Try again in a moment.';
      case 'tool_error': return 'Gmail reported an error: ' + String(e.message || '').slice(0, 160);
      default: return 'Couldn\'t reach Gmail (' + ((e && e.code) || (e && e.message) || 'unknown') + ').';
    }
  }
  const str = (v) => v == null ? '' : typeof v === 'string' ? v : (v.email || v.name || '');
  const emailOf = (s) => { const m = String(s || '').match(/<([^>]+)>/); return (m ? m[1] : String(s || '')).trim(); };
  const nameOf = (s) => { const m = String(s || '').match(/^\s*"?([^"<]+?)"?\s*</); return m ? m[1].trim() : ''; };
  async function gmail(readMbox, q) {
    q = String(q || '').trim(); if (!q) { status('Type a Gmail search first.', true); return; }
    const mcp = await g.claude.use('mcp');
    if (!mcp) { status('Gmail access isn\'t available in this view. Open this page in claude.ai with the Gmail connector on.', true); return; }
    try {
      status('Searching your Gmail…');
      const r = await mcp.callTool('Gmail', 'search_threads', { query: q, pageSize: 25, view: 'THREAD_VIEW_MINIMAL' }, { cache: false });
      const list = ((r.payload && r.payload.threads) || []).filter((t) => t && t.id);
      if (!list.length) { status('No threads matched. Try a PO, RFQ or part number in quotes.', true); return; }
      const threads = [];
      for (let i = 0; i < list.length; i++) {
        status('Reading thread ' + (i + 1) + ' of ' + list.length + '…');
        try {
          const tr = await mcp.callTool('Gmail', 'get_thread', { threadId: String(list[i].id), messageFormat: 'PLAIN_TEXT' });
          const msgs = ((tr.payload && tr.payload.messages) || []);
          threads.push({ id: String(list[i].id), subject: str(msgs[0] && msgs[0].subject) || str(list[i].messages && list[i].messages[0] && list[i].messages[0].subject),
            messages: msgs.map((m, j) => ({ id: String(m.id || list[i].id + '_' + j), name: nameOf(str(m.sender)), email: emailOf(str(m.sender)),
              to: (m.toRecipients || []).map(str).join(', '), date: str(m.date) || (m.internalDate ? new Date(+m.internalDate).toISOString() : ''), body: str(m.plaintextBody || m.snippet).slice(0, 20000) })) });
        } catch (e) { if (i === 0) throw e; }
      }
      await readMbox(new File([toMbox(threads)], 'Gmail: ' + q.slice(0, 40) + '.mbox', { type: 'text/plain' }));
    } catch (e) { status(copy(e), true); }
  }
  function sample(readMbox) { return readMbox(new File([toMbox(sampleThreads())], 'Sample inbox, RFQ-2502 painted cover.mbox', { type: 'text/plain' })); }
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function html() {
    return `<div class="bridge-src" style="display:grid;gap:10px;margin-top:12px;padding-top:12px;border-top:1px solid var(--line)">
      <div><b>Try it with sample email</b><div class="small muted">12 made-up emails for a painted-cover order (RFQ-2502), with some noise mixed in.</div></div>
      <div class="row"><button class="primary" data-act="bridgeSample">Load sample inbox</button></div>
      <div><b>Or search your Gmail</b><div class="small muted">Uses your own Gmail connector in Claude. Nothing goes to a MailMap server.</div></div>
      <div class="row"><input id="bridgeQ" class="grow" value="${esc('"RFQ-" OR "PO-" newer_than:3m')}" aria-label="Gmail search"><button data-act="bridgeGmail">Search Gmail</button></div></div>`;
  }
  g.MMBridge = { on, html, sample, gmail, toMbox };
  if (on) document.addEventListener('DOMContentLoaded', () => { const b = document.getElementById('mboxBtn'); if (b) { b.textContent = 'Import email'; b.title = 'Load the sample inbox, search your Gmail, or import an mbox file'; } });
})(self);

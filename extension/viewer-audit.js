/* Order audit review, risk triage, draft copy, and .eml/.mbox Backfill/Demo import dialog. */
(function (root) {
  'use strict';

  const tr = (k, p) => MMi18n.t(k, p);
  const te = (k, p) => MM.esc(tr(k, p));
  const auditEntry = (S) => (S.db.orderAudit || {})[S.mapId] || null;

  function draftText(S, d) {
    const body = Object.prototype.hasOwnProperty.call(S.draftEdits, d.id) ? S.draftEdits[d.id] : d.body;
    return `To: ${d.to.join(', ')}\nSubject: ${d.subject}\n\n${body}`;
  }

  async function saveAuditStatus(S, { flash, renderCanvas, refresh }, kind, id, status, done) {
    if (S.strict) { flash(tr('PRD-strict mode hides order audit results')); return; }
    const mid = S.mapId;
    let prev = null;
    S.auditBusy = id;
    renderCanvas();
    try {
      await MM.update((db) => {
        prev = MM.setAuditStatus(db, mid, kind, id, status);
        if (prev == null) return MM.NO_CHANGE;
      });
      S.auditBusy = null;
      await refresh();
      if (prev == null) { flash(tr('That item is no longer in this audit')); return; }
      flash(done, status === 'dismissed' ? {
        actionLabel: tr('Undo'),
        onAction: async () => {
          await MM.update((db) => { MM.setAuditStatus(db, mid, kind, id, prev); });
          await refresh();
          flash(tr('Restored'));
        },
      } : {});
    } catch (err) {
      S.auditBusy = null;
      renderCanvas();
      flash(tr('Could not save: {message}. Nothing was changed.', { message: (err && err.message || err) }));
    }
  }

  async function reviewRisk(S, el) {
    const alert = auditEntry(S)?.alerts.find((a) => a.id === el.dataset.aid);
    if (!alert || S.strict || el.disabled) return;
    const output = el.closest('article').querySelector('[data-review-result]');
    el.disabled = true;
    output.textContent = tr('Reviewing the two quoted sources…');
    try {
      const sources = alert.sides.map((side, i) => ({ ...side, id: 'S' + (i + 1), text: side.quote }));
      const result = await MMAI.verifyDrift([alert], sources);
      const check = result.checks.find((c) => c.alertId === alert.id);
      if (!check) throw new Error(tr('The provider returned no assessment. You can review the evidence or try again.'));
      const labels = { confirmed: tr('Likely conflict'), not_a_conflict: tr('Likely consistent'), uncertain: tr('Uncertain') };
      output.textContent = tr('{by} assessment: {label}. {reason}', { by: result.by, label: labels[check.verdict], reason: check.reason });
    } catch (e) {
      output.textContent = e.message;
    } finally {
      el.disabled = false;
    }
  }

  async function auditAlert(S, el, deps) {
    const st = el.dataset.status;
    const label = { acknowledged: tr('Risk acknowledged'), dismissed: tr('Risk dismissed'), open: tr('Risk reopened') }[st];
    if (label) await saveAuditStatus(S, deps, 'alert', el.dataset.aid, st, label);
  }

  async function draftDismiss(S, el, deps) {
    await saveAuditStatus(S, deps, 'draft', el.dataset.aid, 'dismissed', tr('Draft dismissed'));
  }

  async function auditRestore(S, el, { flash, refresh }) {
    const kind = el.dataset.kind === 'draft' ? 'draft' : 'alert';
    const mid = S.mapId;
    let n = 0;
    try {
      await MM.update((db) => {
        const e = (db.orderAudit || {})[mid];
        if (!e) return MM.NO_CHANGE;
        for (const x of kind === 'draft' ? e.drafts : e.alerts) {
          if (x.status === 'dismissed') {
            x.status = kind === 'draft' ? 'draft' : 'open';
            n++;
          }
        }
        if (!n) return MM.NO_CHANGE;
      });
      await refresh();
      flash(kind === 'draft' ? (n === 1 ? tr('{n} draft restored', { n }) : tr('{n} drafts restored', { n })) : (n === 1 ? tr('{n} risk restored', { n }) : tr('{n} risks restored', { n })));
    } catch (err) {
      flash(tr('Could not restore: {message}', { message: (err && err.message || err) }));
    }
  }

  async function draftCopy(S, el, { flash }) {
    const e = auditEntry(S);
    const d = e && e.drafts.find((x) => x.id === el.dataset.aid);
    if (!d || S.strict) { flash(tr('That draft is not available')); return; }
    try {
      await navigator.clipboard.writeText(draftText(S, d));
      flash(tr('Draft copied. MailMap did not send anything.'));
    } catch (err) {
      flash(tr('Copy was blocked by the browser. Select the draft text and copy it yourself.'));
    }
  }

  function wireOrderImportDialog(S, { $, esc, map, flash, refresh }) {
    const orderDialog = $('#orderDialog');
    const orderForm = $('#orderForm');
    const orderSubmit = $('#orderSubmit');
    if (!orderDialog || !orderForm || !orderSubmit) return null;

    let orderPreview = null;
    let previewVersion = 0;
    function resetOrderPreview() {
      previewVersion++;
      orderPreview = null;
      $('#orderGroups').replaceChildren();
      $('#orderStatus').textContent = '';
      orderSubmit.disabled = false;
      orderSubmit.textContent = tr('Preview orders');
    }
    MMi18n.onChange(() => { orderSubmit.textContent = tr(orderPreview ? 'Create order map' : 'Preview orders'); });
    $('#orderBtn').onclick = async () => {
      if ((await MM.prefs()).strict) { flash(tr('Order review requires email text. PRD-strict mode is on.')); return; }
      orderForm.reset();
      resetOrderPreview();
      $('#orderAccount').value = map()?.account || '';
      orderDialog.showModal();
    };
    $('#orderClose').onclick = () => orderDialog.close();
    orderDialog.onclose = () => { resetOrderPreview(); orderForm.reset(); };
    $('#orderAccount').oninput = $('#orderFiles').onchange = resetOrderPreview;
    orderForm.onsubmit = async (event) => {
      event.preventDefault();
      const version = previewVersion;
      orderSubmit.disabled = true;
      const status = $('#orderStatus');
      try {
        if ((await MM.prefs()).strict) throw new Error(tr('Order review is disabled in PRD-strict mode.'));
        if (!orderPreview) {
          status.textContent = tr('Reading order emails on this device…');
          const result = await MMOrderImport.preview(Array.from($('#orderFiles').files), $('#orderAccount').value.trim().toLowerCase());
          if (version !== previewVersion || !orderDialog.open) return;
          orderPreview = result;
          const subjects = new Map(result.data.threads.map((t) => [t.key, t.subject]));
          $('#orderGroups').innerHTML = '<fieldset><legend>' + te('Choose an order map') + '</legend>' + result.clusters.map((c, i) =>
            `<label><input type="radio" name="orderGroup" value="${i}" ${i === 0 ? 'checked' : ''}> <b>${esc(c.label)}</b></label>
            <ul>${c.threadKeys.map((k) => '<li>' + esc(subjects.get(k)) + '</li>').join('')}</ul>`).join('') + '</fieldset>';
          const warnings = result.data.errors.map((e) => e.message);
          status.textContent = warnings.length ? tr('Import warnings: {list}', { list: warnings.join(' · ') }) : tr('Choose the related threads above, then create the map.');
          orderSubmit.textContent = tr('Create order map');
        } else {
          const selected = orderPreview.clusters[Number(orderForm.elements.orderGroup.value)];
          const incoming = await MMOrderImport.build(orderPreview, selected);
          const id = incoming.maps[0].id;
          await MM.update(async (db) => {
            if (version !== previewVersion || !orderDialog.open) return MM.NO_CHANGE;
            if ((await MM.prefs()).strict) throw new Error(tr('Order review is disabled in PRD-strict mode.'));
            if (db.settings.sample) Object.assign(db, MM.emptyDb());
            const account = incoming.maps[0].account;
            for (const key of Object.keys(incoming.threads)) {
              if (db.threads[key] && db.threads[key].account !== account) throw new Error(tr('A thread already belongs to another or unknown mailbox. Check the mailbox address.'));
            }
            MM.mergeImport(db, incoming);
            db.settings.lastMapId = id;
          });
          if (version !== previewVersion) return;
          S.mapId = id;
          S.view = 'brief';
          S.threadKey = null;
          S.stageFilter = null;
          history.replaceState(null, '', '#' + encodeURIComponent(id));
          orderDialog.close();
          await refresh();
          flash(tr('Order map ready'));
        }
      } catch (e) {
        if (version === previewVersion) status.textContent = e.message;
      } finally {
        if (version === previewVersion) orderSubmit.disabled = false;
      }
    };
    return orderDialog;
  }

  root.MMViewerAudit = {
    auditEntry,
    draftText,
    saveAuditStatus,
    reviewRisk,
    auditAlert,
    draftDismiss,
    auditRestore,
    draftCopy,
    wireOrderImportDialog,
  };
})(typeof self !== 'undefined' ? self : this);

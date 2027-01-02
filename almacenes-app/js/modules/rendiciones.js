/* Módulo: Rendiciones de cuentas parciales por pedido autorizado, respaldos, saldo y firmas */
(function () {
  'use strict';
  const A = () => window.MLApp, API = () => window.MLApi, Auth = () => window.MLAuth;
  const $ = id => document.getElementById(id);
  const esc = s => A().esc(s), money = n => A().moneyFmt(n), num = n => A().num(n);
  const canEdit = () => {
    if (!Auth().canWrite()) return false;
    if (Auth().can('*') || Auth().can('orders.approve')) return true;
    // compras: solo si tiene pedidos asignados (se valida también en servidor)
    if (Auth().can('payments.create')) return true;
    return false;
  };
  const isViewerOnlyPending = () => {
    const p = Auth().perms ? Auth().perms() : [];
    if (p.includes('*')) return false;
    const isWarehouse = p.includes('orders.receive') && !p.includes('orders.approve');
    const isRequester = p.includes('orders.create') && !p.includes('orders.approve');
    return isWarehouse || isRequester;
  };
  const readFile = file => new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result); fr.onerror = reject; fr.readAsDataURL(file);
  });
  let draftExpenses = [];
  let sigSetup = false;

  function scopeOptions() {
    const db = A().getDB();
    const base = [
      { id: 'GENERAL', label: 'ALMACÉN GENERAL' },
      { id: 'OFICINA', label: 'ALMACÉN OFICINA' }
    ].filter(s => Auth().scopeObra(s.id));
    const obras = (db.obras || []).filter(o => Auth().scopeObra(o.id)).map(o => ({ id: o.id, label: `${o.code} · ${o.name}` }));
    return [...base, ...obras];
  }
  function scopeName(id, db = A().getDB()) {
    if (id === 'GENERAL' || id === 'OFICINA') return (db.warehouses || []).find(w => w.system && w.code === id)?.name || id;
    return db.obras.find(o => o.id === id)?.name || '-';
  }
  function fillScopes() {
    const el = $('renObra'); if (!el) return;
    const prev = el.value;
    el.innerHTML = scopeOptions().map(s => `<option value="${esc(s.id)}">${esc(s.label)}</option>`).join('');
    if (prev && Array.from(el.options).some(o => o.value === prev)) el.value = prev;
    fillOrders();
  }
  function fillOrders() {
    const el = $('renOrder'); if (!el) return;
    const scopeId = $('renObra')?.value || '';
    const prev = el.value;
    const orders = (A().getDB().orders || []).filter(o => (o.scopeId || o.obraId || (o.origin === 'OFICINA' ? 'OFICINA' : '')) === scopeId && o.status !== 'Solicitado' && o.status !== 'Anulado');
    el.innerHTML = orders.map(o => `<option value="${esc(o.id)}">${esc(o.number)} · ${esc(o.date || '')} · ${esc(o.requester || '')}</option>`).join('') || '<option value="">Sin pedidos autorizados para esta obra</option>';
    if (prev && Array.from(el.options).some(o => o.value === prev)) el.value = prev;
    const order = orders.find(o => o.id === el.value);
    if (order) {
      if (!$('renBuyer').value && order.approval?.buyer) $('renBuyer').value = order.approval.buyer;
      if (!$('renBuyerCi').value && order.approval?.buyerCi) $('renBuyerCi').value = order.approval.buyerCi;
      if (!$('renDelivered').value) {
        const prevRens = (A().getDB().rendiciones || []).filter(r => r.orderId === order.id);
        const totalEntregado = prevRens.reduce((s, r) => s + num(r.deliveredAmount), 0);
        if (totalEntregado > 0) $('renDelivered').value = totalEntregado.toFixed(2);
      }
    }
  }

  async function uploadRespaldo(file, obraId, type, reference) {
    if (!file) return '';
    if (file.size > 10 * 1024 * 1024) throw new Error('El archivo supera 10 MB.');
    const base64 = await readFile(file);
    const folderKey = type === 'Personal' ? 'PAGOS/PERSONAL' : 'PAGOS/PROVEEDORES';
    const res = await API().post('/api/attachments', {
      obraId, folderKey, entityType: 'respaldo',
      notes: `${type} · ${reference || ''}`.trim(),
      fileName: file.name, mime: file.type || 'application/pdf', base64
    });
    return res.attachment.id;
  }

  function refreshDraft() {
    const tbody = $('tblDraftExpenses')?.querySelector('tbody');
    if (!tbody) return;
    tbody.innerHTML = draftExpenses.length ? draftExpenses.map((e, i) => `<tr>
      <td>${esc(e.type)}</td><td>${esc(e.date)}</td><td>${esc(e.beneficiary)}</td>
      <td>${e.noSupport ? `<span class="status warn">Sin respaldo · firmado por ${esc(e.approvedBy)}</span>` : `<a href="${Auth().attachmentUrl(e.attachmentId)}" target="_blank" rel="noopener">📎 Ver respaldo</a>`}</td>
      <td style="text-align:right"><strong>Bs. ${money(e.amount)}</strong></td>
      <td><button type="button" class="action-link danger" data-del-expense="${i}">Quitar</button></td>
    </tr>`).join('') : '<tr><td colspan="6" class="muted">Agregue los gastos con sus facturas, depósitos o comprobantes de pago.</td></tr>';
    const delivered = num($('renDelivered')?.value);
    const spent = draftExpenses.reduce((s, e) => s + num(e.amount), 0);
    const balance = delivered - spent;
    const prev = $('renBalancePreview');
    if (prev) prev.innerHTML = `
      <div class="kpill"><strong>Monto entregado:</strong> Bs. ${money(delivered)}</div>
      <div class="kpill"><strong>Total gastado:</strong> Bs. ${money(spent)}</div>
      <div class="kpill"><strong>${balance > 0 ? 'Saldo a devolver' : balance < 0 ? 'Saldo a reembolsar' : 'Rendido'}:</strong> Bs. ${money(Math.abs(balance))}</div>`;
  }

  function toggleNoSupport() {
    const checked = !!$('expNoSupport')?.checked;
    $('expNoSupportBox')?.classList.toggle('hidden', !checked);
    $('expFileLabel')?.classList.toggle('hidden', checked);
    if (checked && !sigSetup) {
      window.MLApp.setupSignature?.('sigNoSupport');
      qsa('[data-clear-sig="sigNoSupport"]').forEach(b => b.addEventListener('click', () => window.MLApp.clearSignature?.('sigNoSupport')));
      sigSetup = true;
    }
  }

  async function addExpense() {
    if (!canEdit()) return A().toast('Su rol no permite registrar gastos.', 'error');
    const amount = num($('expAmount').value);
    const beneficiary = $('expBeneficiary').value.trim();
    const date = $('expDate').value || new Date().toISOString().slice(0, 10);
    const type = $('expType').value;
    const method = $('expMethod').value;
    const reference = $('expRef').value.trim();
    const noSupport = !!$('expNoSupport').checked;
    if (amount <= 0 || !beneficiary) return A().toast('Ingrese beneficiario y monto del gasto.', 'error');
    const exp = { type, date, beneficiary, amount, method, reference, noSupport, attachmentId: '', justification: '', approvedBy: '', approvedAt: '', approvalSig: '' };
    try {
      if (noSupport) {
        exp.justification = $('expJustification').value.trim();
        if (!exp.justification) return A().toast('Ingrese la justificación del gasto sin respaldo.', 'error');
        if (Auth().role()?.id !== 'ROL_JEFE_LOG' && !Auth().can('*')) return A().toast('Solo el Jefe de Logística puede aprobar gastos sin respaldo.', 'error');
        const sig = window.MLApp.getSignature?.('sigNoSupport') || '';
        if (!sig) return A().toast('El Jefe de Logística debe firmar digitalmente la aprobación.', 'error');
        exp.approvedBy = Auth().user()?.fullName || Auth().user()?.username || 'Jefe de Logística';
        exp.approvedAt = new Date().toISOString();
        exp.approvalSig = sig;
      } else {
        const file = $('expFile').files[0];
        if (!file) return A().toast('Adjunte la factura, depósito o comprobante de pago (o marque gasto sin respaldo).', 'error');
        exp.attachmentId = await uploadRespaldo(file, $('renObra').value, type, reference);
      }
      draftExpenses.push(exp);
      ['expBeneficiary', 'expAmount', 'expRef', 'expJustification', 'expFile'].forEach(id => { if ($(id)) $(id).value = ''; });
      $('expNoSupport').checked = false;
      window.MLApp.clearSignature?.('sigNoSupport');
      toggleNoSupport();
      refreshDraft();
      A().toast('Gasto agregado a la rendición.');
    } catch (err) { A().toast(err.message, 'error'); }
  }

  function clearForm() {
    draftExpenses = [];
    $('rendicionForm')?.reset();
    $('renDate').value = new Date().toISOString().slice(0, 10);
    $('expDate').value = new Date().toISOString().slice(0, 10);
    window.MLApp.clearSignature?.('sigNoSupport');
    toggleNoSupport();
    refreshDraft();
    fillOrders();
  }

  async function submitRendicion(e) {
    e.preventDefault();
    if (!canEdit()) return A().toast('Su rol no permite registrar rendiciones.', 'error');
    const scopeId = $('renObra').value;
    const orderId = $('renOrder').value;
    if (!scopeId || !orderId) return A().toast('Seleccione obra y pedido autorizado.', 'error');
    const delivered = num($('renDelivered').value);
    const purchaseDate = $('renDate').value;
    if (!purchaseDate) return A().toast('Ingrese la fecha de compra.', 'error');
    const payload = {
      obraId: scopeId, orderId, deliveredAmount: delivered, purchaseDate,
      buyer: $('renBuyer').value.trim(), buyerCi: $('renBuyerCi').value.trim(),
      method: $('renMethod').value, notes: $('renNotes').value.trim(),
      expenses: draftExpenses
    };
    try {
      const preview = {
        ...payload, code: '(PDF)', orderNumber: (A().getDB().orders || []).find(o => o.id === orderId)?.number || '',
        totalSpent: draftExpenses.reduce((s, x) => s + num(x.amount), 0),
        balance: delivered - draftExpenses.reduce((s, x) => s + num(x.amount), 0),
        balanceText: '',
        createdBy: Auth().user()?.fullName || '',
        createdAt: new Date().toISOString()
      };
      preview.balanceText = preview.balance > 0 ? 'Saldo a devolver' : preview.balance < 0 ? 'Saldo a reembolsar' : 'Rendido';
      payload.pdfBase64 = window.MLDocuments?.rendicion(preview) || '';
      const res = await API().post('/api/rendiciones', payload);
      const fresh = await API().get('/api/db');
      A().setDB(fresh.db); A().saveRaw(false);
      clearForm();
      render();
      A().toast(`Rendición ${res.rendicion.code} registrada · ${res.rendicion.balanceText} Bs. ${money(Math.abs(res.rendicion.balance))}.`);
    } catch (err) { A().toast(err.message, 'error'); }
  }

  function render() {
    const db = A().getDB();
    const rends = (db.rendiciones || []).filter(r => Auth().scopeObra(r.obraId));
    const payments = (db.payments || []).filter(p => Auth().scopeObra(p.obraId));
    const delivered = rends.reduce((s, r) => s + num(r.deliveredAmount), 0);
    const spent = rends.reduce((s, r) => s + num(r.totalSpent), 0);
    const balance = delivered - spent;
    const sumEl = $('rendicionesSummary');
    if (sumEl) sumEl.innerHTML = `<div class="grid-3">
      <div class="mini-card"><h4>Monto entregado</h4><div style="font-size:22px;font-weight:700;color:var(--primary)">Bs. ${money(delivered)}</div></div>
      <div class="mini-card"><h4>Total rendido / gastado</h4><div style="font-size:20px;font-weight:700">Bs. ${money(spent)}</div></div>
      <div class="mini-card"><h4>${balance > 0 ? 'Saldo a devolver' : balance < 0 ? 'Saldo a reembolsar' : 'Sin saldo'}</h4><div style="font-size:20px;font-weight:700;color:${balance > 0 ? '#a05a00' : '#1f6b34'}">Bs. ${money(Math.abs(balance))}</div></div>
    </div>`;

    const rtbody = $('tblRendiciones')?.querySelector('tbody');
    if (rtbody) rtbody.innerHTML = rends.slice().sort((a, b) => String(b.code).localeCompare(String(a.code))).map(r => `<tr>
      <td><strong>${esc(r.code)}</strong><br><span class="muted">Compra: ${esc(r.purchaseDate || '-')}</span></td>
      <td>${esc(r.orderNumber || '-')}<br><span class="muted">${esc(scopeName(r.obraId, db))}</span></td>
      <td style="text-align:right">Bs. ${money(r.deliveredAmount)}</td>
      <td style="text-align:right">Bs. ${money(r.totalSpent)}</td>
      <td style="text-align:right;color:${num(r.balance) > 0 ? '#a05a00' : '#1f6b34'}"><strong>${esc(r.balanceText || '')}</strong><br>Bs. ${money(Math.abs(r.balance || 0))}</td>
      <td>${r.pdfAttachmentId ? `<a class="btn small secondary" href="${Auth().attachmentUrl(r.pdfAttachmentId)}" target="_blank" rel="noopener">Ver PDF</a>` : '<span class="muted">-</span>'}</td>
    </tr>`).join('') || '<tr><td colspan="6" class="muted">Sin rendiciones registradas.</td></tr>';

    const ptbody = $('tblPayments')?.querySelector('tbody');
    if (ptbody) ptbody.innerHTML = payments.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).map(p => {
      const order = (db.orders || []).find(o => o.id === p.orderId);
      const att = (db.attachments || []).find(a => a.id === p.attachmentId);
      return `<tr><td>${esc(p.date || '-')}</td><td>${esc(scopeName(p.obraId, db))}</td>
        <td>${esc(order?.number || p.orderId || '-')}</td>
        <td><span class="pill">${esc(p.type || 'Proveedor')}</span>${p.noSupport ? ' <span class="status warn">Sin respaldo aprobado</span>' : ''}</td>
        <td>${esc(p.beneficiary || '')}<br><span class="muted">${esc(p.method || '')} ${esc(p.reference || '')}</span></td>
        <td>${att ? `<a href="${Auth().attachmentUrl(att.id)}" target="_blank" rel="noopener">📎 ${esc(att.fileName.slice(0, 22))}</a>` : (p.noSupport ? 'Aprobado por ' + esc(p.approvedBy || '-') : '<span class="muted">Sin respaldo</span>')}</td>
        <td style="text-align:right"><strong>Bs. ${money(p.amount)}</strong></td></tr>`;
    }).join('') || '<tr><td colspan="7" class="muted">Aún no se registran gastos/pagos.</td></tr>';
    if ($('paymentsCountBadge')) $('paymentsCountBadge').textContent = String(payments.length);
    fillScopes();
    ['renObra', 'renOrder', 'renDate', 'renDelivered', 'btnAddExpense', 'btnSaveRendicion'].forEach(id => { if ($(id)) $(id).disabled = !canEdit(); });
    refreshDraft();
  }

  function init() {
    $('rendicionForm')?.addEventListener('submit', submitRendicion);
    $('btnAddExpense')?.addEventListener('click', addExpense);
    $('btnClearRendicion')?.addEventListener('click', clearForm);
    $('renObra')?.addEventListener('change', fillOrders);
    $('renOrder')?.addEventListener('change', fillOrders);
    $('renDelivered')?.addEventListener('input', refreshDraft);
    $('expNoSupport')?.addEventListener('change', toggleNoSupport);
    document.addEventListener('click', e => {
      const del = e.target.closest('[data-del-expense]');
      if (del) { draftExpenses.splice(Number(del.dataset.delExpense), 1); refreshDraft(); }
    });
    clearForm();
    render();
  }
  window.MLModules = window.MLModules || {};
  window.MLModules.rendiciones = { init, render, uploadRespaldo, fillScopes, fillOrders };
  document.addEventListener('DOMContentLoaded', init);
})();

/* Módulo: Rendiciones de cuentas, pagos a proveedores/personal y respaldos digitales */
(function () {
  'use strict';
  const A = () => window.MLApp, API = () => window.MLApi, Auth = () => window.MLAuth;
  const $ = id => document.getElementById(id);
  const esc = s => A().esc(s), money = n => A().moneyFmt(n), num = n => A().num(n);
  const canEdit = () => Auth().canWrite() && (Auth().can('payments.create') || Auth().can('*'));
  const readFile = file => new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result); fr.onerror = reject; fr.readAsDataURL(file);
  });

  function pedidosDeObra(obraId, db) {
    return (db.orders || []).filter(o => !obraId || (o.origin === 'OBRA' ? o.workId === obraId : true));
  }
  function fillPedidos() {
    const obraId = $('payObra')?.value || '', el = $('payPedido'); if (!el) return;
    const prev = el.value;
    el.innerHTML = '<option value="">Sin pedido / pago general</option>' +
      pedidosDeObra(obraId, A().getDB()).map(o => `<option value="${esc(o.id)}">${esc(o.num || o.code || o.id)} · ${esc(o.date || '')} · ${esc(o.requester || '')}</option>`).join('');
    if (prev && Array.from(el.options).some(x => x.value === prev)) el.value = prev;
  }

  async function uploadFile(file, meta) {
    if (!file) return null;
    if (file.size > 10 * 1024 * 1024) throw new Error('El archivo supera 10 MB.');
    const base64 = await readFile(file);
    const res = await API().post('/api/attachments', { ...meta, fileName: file.name, mime: file.type, base64 });
    return res.attachment;
  }

  function render() {
    const db = A().getDB();
    const payments = (db.payments || []).filter(p => Auth().scopeObra(p.obraId));
    const obras = (db.obras || []).filter(o => Auth().scopeObra(o.id));
    const obraName = id => db.obras.find(o => o.id === id)?.name || (db.warehouses.find(w => w.id === id)?.name || '-');
    const pedidoNum = id => { const o = (db.orders || []).find(x => x.id === id); return o ? (o.num || o.code || o.id) : '-'; };
    const attOf = (entityType, entityId) => (db.attachments || []).filter(a => a.entityType === entityType && a.entityId === entityId);

    if ($('paymentsCountBadge')) $('paymentsCountBadge').textContent = String(payments.length);
    const totalPagado = payments.reduce((s, p) => s + num(p.amount), 0);
    const porProveedor = payments.filter(p => p.type === 'Proveedor').reduce((s, p) => s + num(p.amount), 0);
    const porPersonal = payments.filter(p => p.type === 'Personal').reduce((s, p) => s + num(p.amount), 0);
    const sumEl = $('rendicionesSummary');
    if (sumEl) sumEl.innerHTML = `<div class="grid-3"><div class="mini-card"><h4>Total pagado</h4><div style="font-size:22px;font-weight:700;color:var(--primary)">Bs. ${money(totalPagado)}</div></div>
      <div class="mini-card"><h4>Proveedores</h4><div style="font-size:20px;font-weight:700">Bs. ${money(porProveedor)}</div></div>
      <div class="mini-card"><h4>Personal</h4><div style="font-size:20px;font-weight:700">Bs. ${money(porPersonal)}</div></div></div>`;

    const pedidos = pedidosDeObra('', db).filter(o => Auth().scopeObra(o.origin === 'OBRA' ? o.workId : ''));
    const rtbody = $('tblRendiciones')?.querySelector('tbody');
    if (rtbody) {
      rtbody.innerHTML = pedidos.map(o => {
        const pagado = payments.filter(p => p.orderId === o.id).reduce((s, p) => s + num(p.amount), 0);
        const entregado = num(o.deliveredAmount || o.delivered || o.total || 0);
        const saldo = entregado - pagado;
        const atts = [...attOf('pedido', o.id), ...attOf('rendicion', o.id), ...payments.filter(p => p.orderId === o.id).flatMap(p => attOf('pago', p.id))];
        return `<tr><td><strong>${esc(o.num || o.code || o.id)}</strong><br><span class="muted">${esc(o.date || '')}</span></td>
          <td>${esc(o.origin === 'OBRA' ? obraName(o.workId) : 'OFICINA')}</td>
          <td>Bs. ${money(entregado)}</td><td>Bs. ${money(pagado)}</td>
          <td style="color:${saldo > 0 ? '#a05a00' : '#1f6b34'}">Bs. ${money(saldo)}</td>
          <td>${atts.length ? atts.map(a => `<a href="${esc(a.url || '/api/attachments/' + a.id)}" target="_blank" rel="noopener" title="${esc(a.fileName)}">📎 ${esc(a.fileName.slice(0, 18))}</a>`).join('<br>') : '-'}</td></tr>`;
      }).join('') || '<tr><td colspan="6" class="muted">Sin pedidos registrados para rendir.</td></tr>';
    }

    const ptbody = $('tblPayments')?.querySelector('tbody');
    if (ptbody) {
      ptbody.innerHTML = payments.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).map(p => {
        const att = (db.attachments || []).find(a => a.entityType === 'pago' && a.entityId === p.id);
        return `<tr><td>${esc(p.date || '-')}</td><td>${esc(obraName(p.obraId))}</td><td>${esc(pedidoNum(p.orderId))}</td>
          <td><span class="pill">${esc(p.type)}</span></td><td>${esc(p.beneficiary)}<br><span class="muted">${esc(p.method || '')} ${esc(p.reference || '')}</span></td>
          <td>${att ? `<a href="/api/attachments/${esc(att.id)}" target="_blank" rel="noopener">📎 ${esc(att.fileName.slice(0, 22))}</a>` : '<span class="muted">Sin respaldo</span>'}</td>
          <td><strong>Bs. ${money(p.amount)}</strong></td>
          <td>${canEdit() ? `<button class="btn small secondary" data-edit-payment="${esc(p.id)}">Editar</button> <button class="btn small" data-del-payment="${esc(p.id)}">Eliminar</button>` : ''}</td></tr>`;
      }).join('') || '<tr><td colspan="8" class="muted">Aún no se registran pagos.</td></tr>';
    }
    ['payObra', 'fileObra'].forEach(id => {
      const el = $(id); if (!el) return; const prev = el.value;
      el.innerHTML = obras.map(o => `<option value="${esc(o.id)}">${esc(o.code)} · ${esc(o.name)}</option>`).join('');
      if (prev && Array.from(el.options).some(o => o.value === prev)) el.value = prev;
    });
    fillPedidos();
    ['btnSavePayment', 'payAmount', 'payBeneficiary', 'payDate', 'payFile'].forEach(id => { if ($(id)) $(id).disabled = !canEdit(); });
  }

  function clearForm() {
    ['payId', 'payAmount', 'payBeneficiary', 'payRef', 'payNotes', 'payFile'].forEach(id => { if ($(id)) $(id).value = ''; });
    $('payDate').value = new Date().toISOString().slice(0, 10);
    $('btnSavePayment').textContent = 'Guardar pago y respaldo';
    fillPedidos();
  }

  function editPayment(id) {
    const p = A().getDB().payments.find(x => x.id === id); if (!p) return;
    $('payId').value = p.id; $('payObra').value = p.obraId || ''; fillPedidos();
    $('payPedido').value = p.orderId || ''; $('payType').value = p.type || 'Proveedor';
    $('payAmount').value = p.amount; $('payDate').value = p.date || '';
    $('payMethod').value = p.method || 'Efectivo'; $('payBeneficiary').value = p.beneficiary || '';
    $('payRef').value = p.reference || ''; $('payNotes').value = p.notes || '';
    $('btnSavePayment').textContent = 'Actualizar pago';
    document.querySelector('#nav button[data-view="rendiciones"]')?.click();
  }

  async function submitPayment(e) {
    e.preventDefault();
    if (!canEdit()) return A().toast('Su rol no permite registrar pagos.', 'error');
    const db = A().getDB();
    const amount = num($('payAmount').value);
    if (amount <= 0) return A().toast('Ingrese un monto válido.', 'error');
    const payload = {
      obraId: $('payObra').value, orderId: $('payPedido').value || '',
      type: $('payType').value, amount, date: $('payDate').value,
      method: $('payMethod').value, beneficiary: $('payBeneficiary').value.trim(),
      reference: $('payRef').value.trim(), notes: $('payNotes').value.trim()
    };
    if (!payload.obraId || !payload.beneficiary) return A().toast('Seleccione obra e ingrese beneficiario.', 'error');
    const file = $('payFile').files[0];
    try {
      const id = $('payId').value;
      let saved;
      if (id) {
        const r = await API().put(`/api/payments/${id}`, payload);
        saved = r.payment;
      } else {
        const r = await API().post('/api/payments', payload);
        saved = r.payment;
      }
      if (file && !id) {
        await uploadFile(file, {
          obraId: payload.obraId, folderKey: payload.type === 'Personal' ? 'PAGOS/PERSONAL' : 'PAGOS/PROVEEDORES',
          entityType: 'pago', entityId: saved.id,
          notes: `${payload.type} · ${payload.beneficiary} · ${payload.reference || ''}`
        });
        saved.hasAttachment = true;
      }
      const fresh = await API().get('/api/db');
      A().setDB(fresh.db); A().saveRaw(false);
      clearForm();
      A().toast(id ? 'Pago actualizado.' : 'Pago y respaldo registrados.');
      render();
    } catch (err) { A().toast(err.message, 'error'); }
  }

  async function deletePayment(id) {
    if (!canEdit() || !confirm('¿Eliminar este pago? El respaldo quedará archivado.')) return;
    try {
      await API().del(`/api/payments/${id}`);
      const fresh = await API().get('/api/db'); A().setDB(fresh.db); A().saveRaw(false);
      A().toast('Pago eliminado.'); render();
    } catch (err) { A().toast(err.message, 'error'); }
  }

  function init() {
    $('paymentForm')?.addEventListener('submit', submitPayment);
    $('btnClearPayment')?.addEventListener('click', clearForm);
    $('payObra')?.addEventListener('change', fillPedidos);
    document.addEventListener('click', e => {
      const edit = e.target.closest('[data-edit-payment]'); if (edit) return editPayment(edit.dataset.editPayment);
      const del = e.target.closest('[data-del-payment]'); if (del) return deletePayment(del.dataset.delPayment);
    });
    clearForm();
    render();
  }
  window.MLModules = window.MLModules || {};
  window.MLModules.rendiciones = { init, render, uploadFile, fillPedidos };
  document.addEventListener('DOMContentLoaded', init);
})();

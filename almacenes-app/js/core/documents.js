/* Generación de documentos PDF institucionales (sin RUC/NIT) para archivo automático */
(function () {
  'use strict';
  const A = () => window.MLApp;
  const COMPANY = 'MORALES LARRAZABAL M.L. CONSULTORÍA Y CONSTRUCCIONES S.R.L.';
  const num = v => A().num(v);
  const qty = v => A().qtyFmt(v);
  const money = v => A().moneyFmt(v);
  const whName = id => A().getDB().warehouses.find(w => w.id === id)?.name || '-';
  const base = () => ({
    company: A().getDB().company?.name || COMPANY,
    footer: 'Sistema de Control de Almacenes · MORALES LARRAZABAL M.L. CONSULTORÍA Y CONSTRUCCIONES S.R.L.'
  });

  function pdfBase64(doc) {
    if (!window.MLPdf) return '';
    try {
      const bytes = window.MLPdf.buildPdf(doc);
      return window.MLPdf.encodeBase64(bytes);
    } catch (e) {
      console.warn('No se pudo generar PDF:', e);
      return '';
    }
  }
  function dateStr(v) { return String(v || '').slice(0, 16).replace('T', ' ') || '-'; }

  function movement(m) {
    const isIn = m.type === 'INGRESO';
    const titleMap = {
      INGRESO: 'COMPROBANTE DE INGRESO A ALMACÉN',
      SALIDA: 'COMPROBANTE DE SALIDA DE MATERIALES',
      TRANSFERENCIA: 'COMPROBANTE DE TRANSFERENCIA ENTRE ALMACENES',
      DEVOLUCION: 'COMPROBANTE DE DEVOLUCIÓN DE MATERIALES',
      BAJA: 'COMPROBANTE DE BAJA DE INSUMO / EQUIPO / MAQUINARIA',
      AJUSTE: 'COMPROBANTE DE AJUSTE DE INVENTARIO'
    };
    const meta = [
      ['Fecha / hora', dateStr(m.date)],
      ['Tipo de movimiento', m.type],
      ['Obra / Almacén', m.workName || m.scopeCode || '-'],
      ['Documento respaldo', m.docRef || '-'],
      [isIn ? 'Proveedor / Origen' : 'Almacén de origen', isIn ? (m.supplier || 'Proveedor / Externo') : whName(m.originWarehouseId)],
      ['Almacén receptor', m.destWarehouseId ? whName(m.destWarehouseId) : (m.type === 'BAJA' || m.type === 'SALIDA' ? 'Sin destino (baja/consumo)' : '-')],
      ['Responsable de entrega', m.deliverer || '-'],
      ['Responsable de recepción', m.receiver || '-']
    ];
    if (m.rendicionCode) meta.push(['Rendición de cuentas', `${m.rendicionCode} · Compra ${dateStr(m.purchaseDate)}`]);
    meta.push(['Motivo / referencia', m.reason || '-']);
    meta.push(['Observaciones', m.notes || '-']);
    const cols = ['N°', 'Código', 'Descripción / Material', 'Und.', isIn ? 'Cant.' : 'Stock origen', 'Cantidad', 'Obs.'];
    const rows = (m.lines || []).map((l, i) => [
      String(i + 1), l.code || '', l.name || '', l.unit || '',
      isIn ? '' : String(qty(l.stockOrigin ?? '')),
      String(qty(l.qty)), l.note || '-'
    ]);
    return pdfBase64({
      ...base(),
      title: titleMap[m.type] || 'COMPROBANTE DE MOVIMIENTO',
      code: m.number || '',
      subtitle: `${m.format || ''}${m.rendicionCode ? ' · Rendición ' + m.rendicionCode : ''}`,
      meta,
      columns: cols,
      rows,
      notes: [`Generado por: ${m.createdBy || 'Sistema'} · ${dateStr(m.createdAt || m.date)}`],
      signatures: ['RESPONSABLE DE ENTREGA', 'RESPONSABLE DE RECEPCIÓN']
    });
  }

  function order(o) {
    const db = A().getDB();
    const obra = db.obras.find(x => x.id === o.obraId);
    const meta = [
      ['Fecha del pedido', dateStr(o.date)],
      ['Origen', o.origin === 'OFICINA' ? 'OFICINA' : 'OBRA'],
      ['Obra / Almacén', obra ? `${obra.code} · ${obra.name}` : (o.scopeCode || 'OFICINA')],
      ['Responsable del pedido', o.requester || '-'],
      ['Área / referencia', o.area || '-'],
      ['Estado', o.status || 'Solicitado'],
      ['Revisado en almacén', o.review ? `${o.review.by} · ${dateStr(o.review.at)}` : 'Pendiente'],
      ['Autorizado por', o.approval ? `${o.approval.by} · ${dateStr(o.approval.at)}` : 'Pendiente'],
      ['Comprador / Despacho', o.approval?.buyer || '-'],
      ['Almacén de llegada', whName(o.warehouseId)],
      ['Observaciones', o.notes || '-']
    ];
    const cols = ['N°', 'Código', 'Material', 'Und.', 'Disponible', 'Reservado', 'Solicitado', 'Autorizado', 'Recibido'];
    const rows = (o.lines || []).map((l, i) => [
      String(i + 1), l.code || '', l.name || '', l.unit || '',
      String(qty(l.availableQty ?? l.stock ?? 0)),
      String(qty(l.reservedQty ?? 0)),
      String(qty(l.qty)), String(qty(l.authorizedQty ?? 0)), String(qty(l.receivedQty ?? 0))
    ]);
    return pdfBase64({
      ...base(),
      title: 'PEDIDO DE MATERIAL · PASO 1',
      code: o.number || '',
      subtitle: 'FOR-ALM-04 · Catálogo maestro de ítems',
      meta,
      columns: cols,
      rows,
      notes: [`Responsable de registro: ${o.createdBy || 'Sistema'}`],
      signatures: ['RESPONSABLE DEL PEDIDO', 'REVISIÓN ALMACÉN', 'AUTORIZACIÓN LOGÍSTICA']
    });
  }

  function rendicion(r) {
    const db = A().getDB();
    const obra = db.obras.find(x => x.id === r.obraId);
    const order = (db.orders || []).find(o => o.id === r.orderId);
    const meta = [
      ['Fecha de compra', dateStr(r.purchaseDate)],
      ['Obra / Almacén', obra ? `${obra.code} · ${obra.name}` : (r.scopeCode || '-')],
      ['Pedido autorizado', r.orderNumber || order?.number || '-'],
      ['Responsable de compra', r.buyer || '-'],
      ['C.I. responsable', r.buyerCi || '-'],
      ['Monto entregado (Bs.)', money(r.deliveredAmount)],
      ['Total gastado (Bs.)', money(r.totalSpent)],
      ['Saldo', `${r.balanceText || ''} · Bs. ${money(Math.abs(r.balance || 0))}`],
      ['Forma de entrega', r.method || 'Efectivo'],
      ['Observaciones', r.notes || '-']
    ];
    const cols = ['N°', 'Fecha', 'Tipo', 'Beneficiario', 'Forma / Referencia', 'Respaldo', 'Monto Bs.'];
    const rows = (r.expenses || []).map((e, i) => [
      String(i + 1), dateStr(e.date), e.type || 'Proveedor', e.beneficiary || '-',
      [e.method, e.reference].filter(Boolean).join(' / ') || '-',
      e.noSupport ? `SIN RESPALDO · Aprobado: ${e.approvedBy || ''}` : 'Adjunto',
      money(e.amount)
    ]);
    const notes = [`Generado por: ${r.createdBy || 'Sistema'} · ${dateStr(r.createdAt)}`];
    (r.expenses || []).filter(e => e.noSupport).forEach(e => notes.push(`Gasto sin respaldo justificado: ${e.justification} (Aprobado por ${e.approvedBy} el ${dateStr(e.approvedAt)})`));
    return pdfBase64({
      ...base(),
      title: 'RENDICIÓN DE CUENTAS Y PAGOS',
      code: r.code || '',
      subtitle: 'FOR-ALM-10 · Identificada por código y fecha de compra',
      meta, columns: cols, rows, notes,
      signatures: ['RESPONSABLE DE COMPRA / RENDICIÓN', 'REVISIÓN Y APROBACIÓN DE LOGÍSTICA']
    });
  }

  function assetFicha(a) {
    const db = A().getDB();
    const dest = db.warehouses.find(w => w.id === a.location);
    const meta = [
      ['Código activo', a.code || '-'],
      ['Categoría', a.category || '-'],
      ['Nombre / descripción', a.name || '-'],
      ['Marca / modelo', [a.brand, a.model].filter(Boolean).join(' ') || '-'],
      ['Serie / placa', a.serial || '-'],
      ['Destino', dest?.name || a.location || '-'],
      ['Responsable / custodio', a.custodian || '-'],
      ['Estado actual', a.status || '-'],
      ['Fecha adquisición', dateStr(a.acquisitionDate)],
      ['Vida útil (años)', a.lifeYears != null ? String(a.lifeYears) : '-'],
      ['Horómetro / Km', a.meter != null ? String(a.meter) : '-'],
      ['Vida útil (horas/km)', a.lifeMeter != null ? String(a.lifeMeter) : '-'],
      ['Próximo mantenimiento', dateStr(a.nextMaint)],
      ['Estado físico', a.condition || '-'],
      ['Plan de mantenimiento', a.maintPlan || '-'],
      ['Observaciones', a.notes || '-']
    ];
    return pdfBase64({
      ...base(),
      title: 'FICHA TÉCNICA DE ACTIVO',
      code: a.code || '',
      subtitle: 'FOR-ALM-06 · Tiempo de vida y mantenimiento',
      meta, columns: [], rows: [],
      notes: [`Registrado por: ${a.createdBy || 'Sistema'}`],
      signatures: ['CUSTODIO / RESPONSABLE', 'SUPERVISIÓN DE MANTENIMIENTO']
    });
  }

  function kardex(it, whLabel, rows, summary) {
    return pdfBase64({
      ...base(),
      title: 'KARDEX DE ÍTEM',
      code: it.code || '',
      subtitle: 'FOR-ALM-11 · Movimientos y saldos',
      meta: [
        ['Ítem', it.name || ''],
        ['Unidad', it.unit || '-'],
        ['Almacén', whLabel || 'Todos'],
        ['Emitido', dateStr(new Date().toISOString())],
        ['Entradas', qty(summary.totalIn)],
        ['Salidas', qty(summary.totalOut)],
        ['Stock actual', qty(summary.currentStock)]
      ],
      columns: ['Fecha', 'Comprobante', 'Tipo', 'Origen', 'Destino', 'Entrada', 'Salida', 'Saldo', 'Responsable'],
      rows: rows.map(r => [dateStr(r.date), r.number, r.type, r.origin, r.dest, r.entry ? qty(r.entry) : '', r.exit ? qty(r.exit) : '', qty(r.saldo), r.responsible || '']),
      notes: ['Saldo inicial calculado a partir del stock actual y los movimientos registrados.'],
      signatures: ['ALMACENERO', 'AUDITOR / SUPERVISOR']
    });
  }

  window.MLDocuments = { pdfBase64, movement, order, rendicion, assetFicha, kardex };
})();

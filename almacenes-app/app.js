/* Control de Almacenes - MORALES LARRAZABAL M.L. CONSULTORÍA Y CONSTRUCCIONES S.R.L.
   Catálogo maestro único · operaciones atómicas contra API · PDF autoguardado.
*/
(function () {
  'use strict';

  const DB_KEY = 'almacenes_cicec_db_v1'; // se conserva la clave para no perder datos existentes
  const COMPANY_NAME = 'MORALES LARRAZABAL M.L. CONSULTORÍA Y CONSTRUCCIONES S.R.L.';
  const COMPANY_PREFIX = 'ML';
  const MATERIAL_BASE = window.MATERIAL_BASE || { groups: {}, items: [] };
  const PRICE_REF = window.MATERIALES_ABRIL_2023 || { title: 'MATERIALES ABRIL 2023', period: '2023-04', items: [] };
  const BASE_GROUPS = Object.values(MATERIAL_BASE.groups || {});
  const CATEGORIES = Array.from(new Set([...BASE_GROUPS, 'Sin grupo'])).sort((a, b) => a.localeCompare(b, 'es'));
  const ASSET_CATEGORIES = ['Herramientas y equipos', 'Maquinaria pesada', 'Vehículos livianos'];
  const ASSET_CATEGORY_PREFIX = { 'Herramientas y equipos': 'HER', 'Maquinaria pesada': 'MAQ', 'Vehículos livianos': 'VEH' };
  const DEFAULT_LIFE_YEARS = { 'Herramientas y equipos': 8, 'Maquinaria pesada': 15, 'Vehículos livianos': 10 };
  const ITEMS_PAGE_SIZE = 50;
  const MOVEMENT_TITLES = {
    INGRESO: 'COMPROBANTE DE INGRESO A ALMACÉN',
    SALIDA: 'COMPROBANTE DE SALIDA DE MATERIALES',
    TRANSFERENCIA: 'COMPROBANTE DE TRANSFERENCIA / SALIDA A OBRA',
    DEVOLUCION: 'COMPROBANTE DE DEVOLUCIÓN DE MATERIALES',
    BAJA: 'COMPROBANTE DE BAJA DE INSUMO / EQUIPO / MAQUINARIA',
    AJUSTE: 'COMPROBANTE DE AJUSTE DE INVENTARIO'
  };
  const FORMAT_BY_TYPE = { INGRESO: 'FOR-ALM-01', SALIDA: 'FOR-ALM-02', TRANSFERENCIA: 'FOR-ALM-02', DEVOLUCION: 'FOR-ALM-05', BAJA: 'FOR-ALM-08', AJUSTE: 'FOR-ALM-12' };
  const ORDER_STATUS = {
    Solicitado: 'info', 'Revisado en almacén': 'info', Autorizado: 'warn',
    'Recibido parcial': 'warn', Recibido: 'ok', Anulado: 'bad'
  };

  // ---------- Utilities ----------
  const uid = () => 'id_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const todayISO = () => {
    const d = new Date(); const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };
  const nowLocalInput = () => {
    const d = new Date(); const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  const fmtDate = (v) => {
    if (!v) return '';
    const d = new Date(v);
    if (isNaN(d.getTime())) return String(v);
    return d.toLocaleString('es-BO', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  };
  const fmtDateShort = (v) => {
    if (!v) return '';
    const s = String(v);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s.split('-').reverse().join('/');
    const d = new Date(v);
    if (isNaN(d.getTime())) return s.slice(0, 10);
    return d.toLocaleDateString('es-BO');
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
  const qtyFmt = (n) => {
    const v = num(n);
    return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
  };
  const moneyFmt = (n) => num(n).toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
  const byId = (id) => document.getElementById(id);
  const qsa = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));
  const dash = (v) => esc(v || '-');

  function toast(msg, type = 'success') {
    const t = byId('toast');
    if (!t) return;
    t.textContent = msg;
    t.className = `toast ${type}`;
    t.classList.remove('hidden');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => t.classList.add('hidden'), 3200);
  }
  function clone(obj) { return JSON.parse(JSON.stringify(obj)); }

  // ---------- Codificación automática ----------
  function nextCode(prefix, usedCodes) {
    const re = new RegExp('^' + prefix + '-(\\d+)$');
    const used = new Set();
    (usedCodes || []).forEach(c => { const m = String(c || '').match(re); if (m) used.add(parseInt(m[1], 10)); });
    let n = 1;
    while (used.has(n)) n++;
    return `${prefix}-${String(n).padStart(4, '0')}`;
  }
  function nextItemCode(excludeId = '') {
    const used = db.items.filter(it => it.id !== excludeId).map(it => String(it.code || '').match(/^MC-(\d+)$/)?.[1]).filter(Boolean).map(Number);
    let n = 1;
    while (used.includes(n)) n++;
    return 'MC-' + String(n).padStart(4, '0');
  }
  function nextAssetCode(category, excludeId = '') {
    const prefix = ASSET_CATEGORY_PREFIX[category] || 'ACT';
    return nextCode(prefix, [...db.assets, ...db.items].filter(a => a.id !== excludeId).map(a => a.code));
  }

  // ---------- Catálogo maestro único (MATERIAL_BASE + MATERIALES-ABRIL-2023 unificados por nombre) ----------
  function buildMasterItems() {
    const baseByNorm = new Map();
    (MATERIAL_BASE.items || []).forEach(b => { const k = norm(b.name); if (k && !baseByNorm.has(k)) baseByNorm.set(k, b); });
    const groups = MATERIAL_BASE.groups || {};
    const groupOf = b => (b?.group || groups[b?.groupId] || 'Sin grupo');
    const seen = new Set();
    const out = [];
    (PRICE_REF.items || []).forEach(r => {
      const k = norm(r.name);
      if (!k || seen.has(k)) return;
      seen.add(k);
      const b = baseByNorm.get(k) || null;
      out.push({
        id: 'id_mc_' + String(out.length + 1).padStart(4, '0'), code: 'MC-' + String(out.length + 1).padStart(4, '0'),
        name: r.name, category: groupOf(b), unit: r.unit || b?.unit || 'PZA',
        minStock: 0, location: '', notes: '', active: true,
        baseCode: b?.code || '', priceRefId: String(r.id), refPrice: num(r.price),
        refPeriod: PRICE_REF.period || '2023-04'
      });
    });
    (MATERIAL_BASE.items || []).forEach(b => {
      const k = norm(b.name);
      if (!k || seen.has(k)) return;
      seen.add(k);
      out.push({
        id: 'id_mc_' + String(out.length + 1).padStart(4, '0'), code: 'MC-' + String(out.length + 1).padStart(4, '0'),
        name: b.name, category: groupOf(b), unit: b.unit || 'PZA',
        minStock: 0, location: '', notes: '', active: true,
        baseCode: b.code, priceRefId: '', refPrice: 0, refPeriod: ''
      });
    });
    return out;
  }
  function seedDB() {
    const warehouses = [
      { id: uid('wh'), name: 'ALMACÉN GENERAL', type: 'GENERAL', code: 'GENERAL', folderScope: 'GENERAL', system: true, project: 'Almacén General' },
      { id: uid('wh'), name: 'ALMACÉN OFICINA', type: 'OFICINA', code: 'OFICINA', folderScope: 'OFICINA', system: true, project: 'Oficina Central' }
    ];
    return {
      version: 4,
      company: { name: COMPANY_NAME, id: '', address: 'Bolivia', prefix: COMPANY_PREFIX },
      session: { user: 'Administrador', role: 'Administrador', warehouseId: warehouses[0].id },
      counters: {}, warehouses, items: buildMasterItems(), stock: {},
      movements: [], assets: [], orders: [], rendiciones: [], reservations: {},
      priceHistory: [], priceLinks: {},
      revision: 0
    };
  }

  // ---------- Persistence & Cloud Sync ----------
  function migrateDB(data) {
    if (!data || !Array.isArray(data.items) || !Array.isArray(data.warehouses)) return null;
    data.company = data.company || {};
    if (!data.company.name || /CICEC|Empresa Constructora/i.test(data.company.name)) data.company.name = COMPANY_NAME;
    data.company.prefix = COMPANY_PREFIX;
    data.company.id = '';
    data.counters = data.counters || {};
    data.assets = data.assets || [];
    data.orders = data.orders || [];
    data.rendiciones = data.rendiciones || [];
    data.reservations = data.reservations || {};
    data.priceHistory = data.priceHistory || [];
    data.priceLinks = data.priceLinks || {};
    data.stock = data.stock || {};
    data.movements = data.movements || [];
    data.obras = data.obras || [];
    data.workFolders = data.workFolders || [];
    data.attachments = data.attachments || [];
    data.payments = data.payments || [];
    data.session = data.session || { user: 'Administrador', role: 'Administrador' };
    data.version = 4;

    // Asegurar los dos almacenes base (General y Oficina), sin duplicados
    [
      { code: 'GENERAL', name: 'ALMACÉN GENERAL', type: 'GENERAL', folderScope: 'GENERAL', project: 'Almacén General' },
      { code: 'OFICINA', name: 'ALMACÉN OFICINA', type: 'OFICINA', folderScope: 'OFICINA', project: 'Oficina Central' }
    ].forEach(b => {
      let w = data.warehouses.find(x => x.code === b.code || x.folderScope === b.code);
      if (!w) { w = { id: uid('wh'), ...b, system: true }; data.warehouses.push(w); }
      else Object.assign(w, { ...b, system: true });
    });
    // Quitar almacenes de demo huérfanos (sin obra, sin movimientos, sin stock)
    const used = new Set();
    data.movements.forEach(m => { if (m.originWarehouseId) used.add(m.originWarehouseId); if (m.destWarehouseId) used.add(m.destWarehouseId); });
    data.orders.forEach(o => { if (o.workId) used.add(o.workId); });
    data.assets.forEach(a => { if (a.location) used.add(a.location); });
    Object.keys(data.stock).forEach(k => used.add(String(k).split('__')[0]));
    data.warehouses = data.warehouses.filter(w => w.system || w.obraId || used.has(w.id) || data.obras.some(o => o.warehouseId === w.id));

    data.movements.forEach(m => {
      m.period = String(m.date || '').slice(0, 7);
      m.scopeCode = m.scopeCode || (data.warehouses.find(w => w.id === (m.workId || m.destWarehouseId || m.originWarehouseId))?.code || 'GENERAL');
    });
    data.orders.forEach(o => { o.period = String(o.date || '').slice(0, 7); });
    return data;
  }
  function loadDB() {
    try {
      const raw = localStorage.getItem(DB_KEY);
      if (!raw) return seedDB();
      return migrateDB(JSON.parse(raw)) || seedDB();
    } catch (e) { console.error('Error cargando BD, usando seed', e); return seedDB(); }
  }

  let db = loadDB();
  window.MLApp = {
    getDB: () => db,
    setDB: (next) => { clearTimeout(syncTimer); pendingAuditChanges = []; db = next; lastDBSnapshot = snapshotForAudit(); localStorage.setItem(DB_KEY, JSON.stringify(db)); },
    save: (changes) => saveTrackedDB(changes),
    saveRaw: (push = true) => saveDB(push),
    toast,
    esc,
    uid,
    num,
    moneyFmt,
    qtyFmt,
    sessionResponsible,
    setupSignature,
    clearSignature,
    getSignature: getSignatureData
  };
  let syncEnabled = false;
  let syncTimer = null;
  const SYNC_URL_KEY = 'almacenes_api_url_v1';

  function apiBase() {
    const custom = (localStorage.getItem(SYNC_URL_KEY) || '').trim().replace(/\/+$/, '');
    if (custom) return custom;
    return /^https?:$/.test(location.protocol) ? '' : null;
  }
  function setSyncStatus(text, online = false) {
    ['syncStatus', 'sidebarSync'].forEach(id => {
      const el = byId(id);
      if (!el) return;
      el.textContent = text;
      el.classList.toggle('online', online);
    });
  }
  async function pullCloud(silent = true) {
    const base = apiBase();
    if (base === null) { setSyncStatus('BD local (sin servidor API).'); syncEnabled = false; return false; }
    try {
      const r = await fetch(`${base}/api/db`, { headers: window.MLAuth?.headers() || {} });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const payload = await r.json();
      const incoming = migrateDB(payload.db);
      if (!incoming) throw new Error('BD inválida');
      const localRev = num(db.revision);
      const serverRawItems = Array.isArray(payload.db?.items) ? payload.db.items : [];
      const serverUntouched = !incoming.movements.length && !incoming.orders.length && !(incoming.rendiciones || []).length;
      const serverNeedsMaster = !serverRawItems.length && serverUntouched;
      const serverEmpty = !incoming.warehouses.length && !serverRawItems.length;
      const localHasData = Array.isArray(db.warehouses) && db.warehouses.length > 0 && Array.isArray(db.items) && db.items.length > 0;
      syncEnabled = true;
      if (localHasData && (serverEmpty || serverNeedsMaster)) {
        // Primer arranque con API vacía o sin catálogo maestro: publicar la BD inicial (seed o importación local)
        localStorage.setItem(DB_KEY, JSON.stringify(db));
        setSyncStatus(`BD compartida conectada · rev. ${payload.revision}`, true);
        await pushCloud();
        return true;
      }
      const catalogMatches = incoming.items.length === db.items.length && incoming.items.every((x, i) => x.id === db.items[i]?.id);
      const shouldAdopt = num(payload.revision) > localRev || !localStorage.getItem(DB_KEY)
        || (!pendingAuditChanges.length && (num(payload.revision) < localRev || !catalogMatches));
      if (shouldAdopt) {
        db = incoming;
        db.revision = num(payload.revision);
        pendingAuditChanges = [];
        lastDBSnapshot = snapshotForAudit();
        localStorage.setItem(DB_KEY, JSON.stringify(db));
        if (typeof renderAll === 'function') renderAll();
      }
      setSyncStatus(`BD compartida conectada · rev. ${payload.revision}`, true);
      return true;
    } catch (e) {
      syncEnabled = false;
      setSyncStatus('BD local (API no disponible).');
      if (!silent) toast('No se pudo conectar con la base de datos compartida.', 'error');
      return false;
    }
  }
  let pushingCloud = false;
  async function pushCloud(pendingChanges = []) {
    const base = apiBase();
    if (!syncEnabled || base === null || pushingCloud) return;
    pushingCloud = true;
    const snapshot = JSON.parse(JSON.stringify(db));
    try {
      const r = await fetch(`${base}/api/db`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...(window.MLAuth?.headers() || {}) },
        body: JSON.stringify({ db: snapshot, baseRevision: num(snapshot.revision), changes: pendingChanges })
      });
      if (r.status === 409) {
        const conflict = await r.json();
        snapshot.revision = num(conflict.revision);
        const retry = await fetch(`${base}/api/db`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...(window.MLAuth?.headers() || {}) },
          body: JSON.stringify({ db: snapshot, baseRevision: num(conflict.revision), changes: pendingChanges })
        });
        if (!retry.ok) { await pullCloud(true); return; }
        const res = await retry.json();
        if (num(res.revision) > num(db.revision)) await pullCloud(true);
      } else if (!r.ok) throw new Error('HTTP ' + r.status);
      else {
        const res = await r.json();
        db.revision = num(res.revision);
        snapshot.revision = db.revision;
        localStorage.setItem(DB_KEY, JSON.stringify(snapshot));
        setSyncStatus(`BD compartida conectada · rev. ${db.revision}`, true);
      }
    } catch (e) {
      console.warn('Sync push error', e);
      syncEnabled = false;
      setSyncStatus('BD local (error de sincronización).');
    } finally { pushingCloud = false; }
  }
  let pendingAuditChanges = [];
  function saveDB(push = true, changes = null) {
    const tracked = push && syncEnabled
      ? (Array.isArray(changes) && changes.length ? changes : (lastDBSnapshot ? changesSince(lastDBSnapshot) : []))
      : (Array.isArray(changes) ? changes : []);
    if (tracked.length) pendingAuditChanges.push(...tracked);
    if (push) lastDBSnapshot = snapshotForAudit();
    localStorage.setItem(DB_KEY, JSON.stringify(db));
    if (push && syncEnabled) {
      clearTimeout(syncTimer);
      syncTimer = setTimeout(async () => {
        const batch = pendingAuditChanges.splice(0);
        await pushCloud(batch);
      }, 700);
    }
  }
  function saveTrackedDB(changes) { saveDB(true, changes); }
  function snapshotForAudit() {
    return JSON.stringify({
      items: db.items, stock: db.stock, movements: db.movements, assets: db.assets,
      orders: db.orders, priceHistory: db.priceHistory, priceLinks: db.priceLinks,
      warehouses: db.warehouses, obras: db.obras, company: db.company
    });
  }
  let lastDBSnapshot = '';

  // ---------- Lookups & Indexing ----------
  const getWarehouse = (id) => db.warehouses.find(w => w.id === id);
  const getItem = (id) => db.items.find(it => it.id === id);
  const warehouseName = (id) => getWarehouse(id)?.name || (id ? '(no encontrado)' : '-');
  const originDisplay = (m) => m.type === 'INGRESO'
    ? ('Compra externa / Proveedor' + (m.supplier ? ' · ' + m.supplier : ''))
    : warehouseName(m.originWarehouseId);
  function stockKey(whId, itemId) { return `${whId}__${itemId}`; }
  function getStock(whId, itemId) { return num(db.stock[stockKey(whId, itemId)]); }
  function getReserved(whId, itemId) { return num(db.reservations?.[stockKey(whId, itemId)]); }
  function getAvailable(whId, itemId) { return Math.max(0, getStock(whId, itemId) - getReserved(whId, itemId)); }
  function getInOrder(itemId) {
    return (db.orders || []).filter(o => !['Anulado', 'Recibido'].includes(o.status))
      .reduce((s, o) => s + (o.lines || []).filter(l => l.itemId === itemId)
        .reduce((x, l) => x + Math.max(0, num(l.qty) - num(l.reservedQty) - num(l.receivedQty)), 0), 0);
  }
  function setStock(whId, itemId, qty) { db.stock[stockKey(whId, itemId)] = Math.round((num(qty) + Number.EPSILON) * 100) / 100; }
  function addStock(whId, itemId, delta) { setStock(whId, itemId, getStock(whId, itemId) + num(delta)); }
  function totalStock(itemId) { return db.warehouses.reduce((sum, w) => sum + getStock(w.id, itemId), 0); }
  function formatFor(type) { return FORMAT_BY_TYPE[type] || 'FOR-ALM'; }
  function baseWarehouse(code) { return db.warehouses.find(w => w.system && w.code === code) || null; }
  function scopeOf(scopeId) {
    const id = String(scopeId || '');
    if (id === 'GENERAL' || id === 'OFICINA') return baseWarehouse(id);
    const obra = (db.obras || []).find(o => o.id === id);
    if (obra) return (db.warehouses || []).find(w => w.id === obra.warehouseId) || null;
    return (db.warehouses || []).find(w => w.id === id) || null;
  }
  function scopeLabel(scopeId) {
    if (scopeId === 'GENERAL' || scopeId === 'OFICINA') return baseWarehouse(scopeId)?.name || scopeId;
    const o = (db.obras || []).find(x => x.id === scopeId);
    return o ? `${o.code} · ${o.name}` : (db.warehouses.find(w => w.id === scopeId)?.name || scopeId || '-');
  }

  // ---------- Registro de precios vigentes manuales (precio referencial abril 2023 en el maestro) ----------
  function latestManualPrice(itemId) {
    if (!itemId) return null;
    return (db.priceHistory || []).filter(p => p.itemId === itemId).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0] || null;
  }
  function openPriceModal(itemId = null) {
    const it = itemId ? getItem(itemId) : null;
    byId('priceItemId').value = it?.id || '';
    byId('priceRefId').value = it?.priceRefId || '';
    byId('priceItemHeader').innerHTML = it
      ? `<strong>${esc(it.code)} · ${esc(it.name)}</strong> (${esc(it.unit)})${it.baseCode ? ` · Base ${esc(it.baseCode)}` : ''}${it.refPrice ? ` · Referencia ${esc(it.refPeriod || '2023-04')}: Bs. ${moneyFmt(it.refPrice)}` : ''}`
      : 'Registro de precios';
    const current = it ? latestManualPrice(it.id) : null;
    byId('priceValue').value = current?.price ?? '';
    byId('priceSupplier').value = current?.supplier || '';
    byId('priceDate').value = current?.date || todayISO();
    byId('priceDoc').value = current?.doc || '';
    byId('priceNotes').value = current?.notes || '';
    const hist = it ? (db.priceHistory || []).filter(p => p.itemId === it.id).sort((a,b)=>String(b.date||'').localeCompare(String(a.date||''))) : [];
    byId('priceHistoryList').innerHTML = hist.length ? `<table class="table"><thead><tr><th>Fecha</th><th>Precio vigente</th><th>Proveedor</th><th>Documento</th><th>Obs.</th></tr></thead><tbody>` + hist.map(h => `<tr><td>${esc(fmtDateShort(h.date))}</td><td style="text-align:right"><strong>Bs. ${moneyFmt(h.price)}</strong></td><td>${dash(h.supplier)}</td><td>${dash(h.doc)}</td><td>${dash(h.notes)}</td></tr>`).join('') + `</tbody></table>` : `<p class="muted small-note">Aún no se registra un precio vigente manual para este insumo.</p>`;
    byId('priceModal').classList.remove('hidden');
  }
  function saveManualPrice(e) {
    e.preventDefault();
    const itemId = byId('priceItemId').value;
    if (!itemId) return toast('Seleccione un insumo del catálogo maestro.', 'error');
    const price = num(byId('priceValue').value);
    if (price <= 0) return toast('Ingrese un precio vigente mayor a 0.', 'error');
    db.priceHistory = db.priceHistory || [];
    db.priceHistory.push({
      id: uid(), itemId, refId: byId('priceRefId').value,
      price,
      supplier: byId('priceSupplier').value.trim(),
      date: byId('priceDate').value || todayISO(),
      doc: byId('priceDoc').value.trim(),
      notes: byId('priceNotes').value.trim(),
      createdBy: sessionResponsible(),
      createdAt: new Date().toISOString()
    });
    saveDB(); renderItems(); openPriceModal(itemId);
    toast('Precio vigente registrado manualmente.');
  }

  // ---------- Navigation / UI ----------
  const views = ['dashboard','items','movements','receipts','stock','assets','orders','rendiciones','archivos','obras','reports','admin','settings'];
  const viewMeta = {
    dashboard: ['Dashboard', 'Resumen general de almacenes y movimientos.'],
    items: ['Catálogo maestro de ítems', 'Unificación de Material Base y MATERIALES-ABRIL-2023 · códigos MC-0001… · precio referencial y vigente manual.'],
    movements: ['Ingresos / Salidas', 'Comprobantes con stock del almacén origen, BAJA (FOR-ALM-08) e INGRESO ligado a rendición.'],
    receipts: ['Comprobantes', 'Consulta rápida por obra, mes y tipo, con impresión de comprobantes firmados.'],
    stock: ['Stock por almacén', 'Solo existencias > 0 · Disponible = Stock − Reservado · En pedido.'],
    assets: ['Activos / Fichas', 'Herramientas, equipos, maquinaria pesada y vehículos con destino obra/oficina y tiempo de vida.'],
    orders: ['Pedidos · Compras · Llegada', 'Paso 1 pedido del Catálogo maestro → Paso 2 revisión y aprobación → Paso 3 compra y llegada al almacén de la obra.'],
    rendiciones: ['Rendiciones y pagos', 'Rendiciones parciales por pedido autorizado, con respaldos, saldo y firma del Jefe de Logística.'],
    archivos: ['Carpetas y respaldos', 'Historial de PDF autoguardados por obra, oficina y almacén general, con visor y descarga.'],
    obras: ['Obras en desarrollo', 'Registro de obras con ubicación compartible, mapa y creación automática de almacén y carpetas.'],
    reports: ['Reportes / Kardex', 'Kardex por ítem, alertas y resumen para decisiones.'],
    admin: ['Usuarios, Roles y Auditoría', 'Gestión de usuarios, cargos, roles, permisos y registro de cambios en tiempo real.'],
    settings: ['Configuración', 'Almacenes automáticos, datos de empresa y sincronización con base de datos.']
  };

  function showView(name) {
    views.forEach(v => byId(`view-${v}`).classList.toggle('hidden', v !== name));
    qsa('#nav button').forEach(b => b.classList.toggle('active', b.dataset.view === name));
    byId('viewTitle').textContent = viewMeta[name][0];
    byId('viewSubtitle').textContent = viewMeta[name][1];
    db.session.lastView = name;
    if (window.MLPermissions && !window.MLPermissions.canView(name)) { showView('dashboard'); return; }
    saveDB(false);
    renderAll();
  }
  function renderAll() {
    refreshSessionUI();
    renderDashboard();
    renderItems();
    renderMovementSelectors();
    renderRecentReceipts();
    renderReceiptsTable();
    renderStock();
    renderAssets();
    renderOrders();
    renderReports();
    renderSettings();
    if (window.MLModules) Object.values(window.MLModules).forEach(m => m.render?.());
    updateClock();
  }
  function updateClock() {
    byId('clock').textContent = new Date().toLocaleString('es-BO', { weekday:'short', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' });
  }

  // ---------- Session ----------
  function refreshSessionUI() {
    byId('sessionUser').value = db.session.user || '';
    byId('sessionRole').value = db.session.role || 'Administrador';
    const sel = byId('sessionWarehouse');
    sel.innerHTML = db.warehouses.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join('');
    if (db.session.warehouseId && getWarehouse(db.session.warehouseId)) sel.value = db.session.warehouseId;
    else if (db.warehouses[0]) { db.session.warehouseId = db.warehouses[0].id; sel.value = db.session.warehouseId; }
  }
  function changesSince(beforeSnapshot) {
    const b = snapshotForAudit();
    if (beforeSnapshot === b) return [];
    let before;
    try { before = typeof beforeSnapshot === 'string' ? JSON.parse(beforeSnapshot) : beforeSnapshot; } catch (e) { return []; }
    if (!before || typeof before !== 'object') return [];
    const keys = ['items', 'stock', 'movements', 'assets', 'orders', 'priceHistory', 'priceLinks', 'warehouses', 'obras', 'company'];
    const changed = keys.filter(k => JSON.stringify(db[k]) !== JSON.stringify(before[k]));
    if (!changed.length) return [];
    const labels = {
      orders: ['Pedido / orden de compra', 'order', (o) => `${o.num || o.code || o.id} · ${o.requester || ''}`],
      movements: ['Comprobante de movimiento', 'movement', (m) => `${m.num || m.code || m.id} · ${m.type || ''}`],
      assets: ['Ficha de activo', 'asset', (a) => `${a.code || ''} · ${a.name || ''}`],
      priceHistory: ['Registro de precio', 'price', (p) => `${p.itemId || ''} · Bs. ${p.price || ''}`],
      obras: ['Obra', 'obra', (o) => `${o.code || ''} · ${o.name || ''}`],
      items: ['Ítem de catálogo', 'item', (i) => `${i.code || ''} · ${i.name || ''}`],
      warehouses: ['Almacén / obra', 'warehouse', (w) => w.name || ''],
      stock: ['Existencias', 'stock', () => 'Actualización de stock'],
      priceLinks: ['Enlace de precio', 'price_link', () => 'Enlace de referencia'],
      company: ['Configuración de empresa', 'company', () => 'Datos generales']
    };
    return changed.map(k => {
      const [entity, ent, describe] = labels[k] || [k, k, () => ''];
      const arr = Array.isArray(db[k]) ? db[k] : [];
      const prev = Array.isArray(before[k]) ? before[k] : [];
      const added = arr.length > prev.length ? arr[arr.length - 1] : null;
      const action = added ? 'CREATE' : 'UPDATE';
      const obraId = added?.workId || added?.obraId || (k === 'movements' ? (arr[arr.length - 1]?.workId || '') : '');
      return {
        action, entity, entityId: added?.id || '', obraId: obraId || '',
        label: added ? describe(added) : `${entity} actualizado`,
        before: null, after: added || null, clientOnly: true
      };
    });
  }
  function sessionResponsible() {
    const u = window.MLAuth?.user?.();
    return u ? (u.fullName || u.username) : (db.session?.user || 'Administrador');
  }
  function saveSessionFromUI() {
    db.session.user = byId('sessionUser').value.trim() || 'Usuario';
    db.session.role = byId('sessionRole').value;
    db.session.warehouseId = byId('sessionWarehouse').value;
    saveDB();
    toast('Sesión guardada.');
  }
  function notifyRealtime(ev, payload) {
    if (ev === 'auth' || ev === 'admin') { window.MLAuth?.verify(); return; }
    pullCloud(true).then(ok => {
      if (ok) {
        setSyncStatus(`BD compartida en vivo · rev. ${db.revision} · ${payload?.actor?.fullName || payload?.actor?.username || 'cambio remoto'}`, true);
        if (window.MLModules?.admin) window.MLModules.admin.renderAudit();
      }
    });
  }

  // ---------- Dashboard ----------
  function renderDashboard() {
    byId('statItems').textContent = db.items.length;
    const allStock = db.items.reduce((s, it) => s + totalStock(it.id), 0);
    byId('statStock').textContent = qtyFmt(allStock);
    byId('statReceipts').textContent = db.movements.length;
    const alerts = computeAlerts();
    byId('statAlerts').textContent = alerts.length;

    const tbody = byId('tblRecent').querySelector('tbody');
    const rows = [...db.movements].sort((a,b)=> new Date(b.date)-new Date(a.date)).slice(0,10);
    tbody.innerHTML = rows.length ? rows.map(m => `
      <tr>
        <td>${esc(fmtDate(m.date))}</td>
        <td>${typeBadge(m.type)}</td>
        <td><button class="action-link" data-open-receipt="${m.id}">${esc(m.number)}</button></td>
        <td>${esc(originDisplay(m))}</td>
        <td>${esc(warehouseName(m.destWarehouseId))}</td>
        <td>${esc(m.receiver || m.deliverer || '')}</td>
      </tr>`).join('') : `<tr><td colspan="6" class="empty">Sin movimientos registrados.</td></tr>`;

    const catTotals = {};
    CATEGORIES.forEach(c => catTotals[c] = 0);
    db.items.forEach(it => { catTotals[it.category] = (catTotals[it.category] || 0) + totalStock(it.id); });
    const max = Math.max(1, ...Object.values(catTotals));
    byId('categoryBars').innerHTML = Object.entries(catTotals).map(([cat, val]) => `
      <div class="bar-row">
        <div>${esc(cat)}</div>
        <div class="bar-track"><div class="bar-fill" style="width:${(val/max*100).toFixed(1)}%"></div></div>
        <div class="bar-val">${esc(qtyFmt(val))}</div>
      </div>`).join('');

    const at = byId('tblAlerts').querySelector('tbody');
    at.innerHTML = alerts.length ? alerts.slice(0,12).map(a => `
      <tr>
        <td>${esc(a.code)}</td>
        <td>${esc(a.name)}</td>
        <td>${esc(a.category)}</td>
        <td>${esc(a.warehouse)}</td>
        <td>${esc(qtyFmt(a.stock))}</td>
        <td>${esc(qtyFmt(a.min))}</td>
        <td>${statusPill(a.stock <= 0 ? 'Agotado' : 'Bajo mínimo', a.stock <= 0 ? 'bad' : 'warn')}</td>
      </tr>`).join('') : `<tr><td colspan="7" class="empty">Sin alertas de stock mínimo.</td></tr>`;
  }
  function typeBadge(type) {
    const map = { INGRESO:'ok', SALIDA:'warn', TRANSFERENCIA:'info', DEVOLUCION:'info', BAJA:'bad', AJUSTE:'bad' };
    return `<span class="status ${map[type]||'info'}">${esc(type)}</span>`;
  }
  function statusPill(text, kind) { return `<span class="status ${kind}">${esc(text)}</span>`; }
  function computeAlerts() {
    const alerts = [];
    db.items.forEach(it => {
      if (it.active === false) return;
      db.warehouses.forEach(w => {
        const st = getStock(w.id, it.id);
        const min = num(it.minStock);
        if (min > 0 && st <= min) alerts.push({ code: it.code, name: it.name, category: it.category, warehouse: w.name, stock: st, min });
      });
    });
    return alerts.sort((a,b) => (a.stock - a.min) - (b.stock - b.min));
  }

  // ---------- Catálogo maestro de ítems (búsqueda + paginación) ----------
  let itemsPage = 1;
  function renderItems() {
    const catSel = byId('itemCategoryFilter');
    const selected = catSel.value || '';
    catSel.innerHTML = `<option value="">Todas las categorías</option>` + CATEGORIES.map(c => `<option ${c===selected?'selected':''}>${esc(c)}</option>`).join('');
    const q = norm(byId('itemSearch').value);
    const cat = catSel.value;
    const rows = db.items.filter(it => {
      const matchQ = !q || norm([it.code,it.name,it.category,it.unit,it.location,it.baseCode].join(' ')).includes(q);
      return matchQ && (!cat || it.category === cat);
    }).sort((a,b)=> a.category.localeCompare(b.category, 'es') || a.code.localeCompare(b.code));
    const pages = Math.max(1, Math.ceil(rows.length / ITEMS_PAGE_SIZE));
    if (itemsPage > pages) itemsPage = pages;
    const slice = rows.slice((itemsPage - 1) * ITEMS_PAGE_SIZE, itemsPage * ITEMS_PAGE_SIZE);
    const tbody = byId('tblItems').querySelector('tbody');
    tbody.innerHTML = slice.length ? slice.map(it => {
      const total = totalStock(it.id);
      const min = num(it.minStock);
      const st = min > 0 && total <= min ? statusPill(total <= 0 ? 'Agotado' : 'Bajo mínimo', total <= 0 ? 'bad':'warn') : statusPill('OK','ok');
      const manual = latestManualPrice(it.id);
      const refPrice = num(it.refPrice);
      const priceCell = manual
        ? `<strong>Bs. ${moneyFmt(manual.price)}</strong><div class="muted" style="font-size:10px">Vigente · ${esc(fmtDateShort(manual.date))}</div>`
        : (refPrice > 0 ? `<span class="muted">Bs. ${moneyFmt(refPrice)}</span><div class="muted" style="font-size:10px">Ref. ${esc(it.refPeriod || '2023-04')}</div>` : '<span class="muted">Sin precio</span>');
      return `<tr>
        <td><strong>${esc(it.code)}</strong>${it.baseCode ? `<div class="muted" style="font-size:10px">Base: ${esc(it.baseCode)}</div>` : ''}</td>
        <td>${esc(it.name)}</td>
        <td>${esc(it.category)}</td>
        <td>${esc(it.unit)}</td>
        <td>${esc(qtyFmt(min))}</td>
        <td>${esc(qtyFmt(total))}</td>
        <td>${priceCell}</td>
        <td>${st}</td>
        <td class="actions-cell">
          <button class="action-link" data-price-of-item="${it.id}">Precios</button>
          <button class="action-link" data-edit-item="${it.id}">Editar</button>
          <button class="action-link danger" data-del-item="${it.id}">Eliminar</button>
        </td>
      </tr>`;
    }).join('') : `<tr><td colspan="9" class="empty">No hay ítems para mostrar.</td></tr>`;
    byId('itemsCountLabel').textContent = `${rows.length} de ${db.items.length} ítems`;
    byId('itemsPageLabel').textContent = `Página ${itemsPage} de ${pages}`;
    byId('btnItemsPrev').disabled = itemsPage <= 1;
    byId('btnItemsNext').disabled = itemsPage >= pages;
  }
  function openItemModal(itemId = null) {
    const it = itemId ? getItem(itemId) : null;
    const catSel = byId('itemCategory');
    catSel.innerHTML = CATEGORIES.map(c => `<option>${esc(c)}</option>`).join('');
    const cat = it?.category || CATEGORIES[0];
    byId('itemModalTitle').textContent = it ? 'Editar ítem' : 'Nuevo ítem (código automático MC-)' ;
    byId('itemId').value = it?.id || '';
    catSel.value = cat;
    byId('itemCode').value = it?.code || nextItemCode();
    byId('itemName').value = it?.name || '';
    byId('itemUnit').value = it?.unit || '';
    byId('itemMin').value = it?.minStock ?? 0;
    byId('itemLocation').value = it?.location || '';
    byId('itemNotes').value = it?.notes || '';
    byId('itemModal').classList.remove('hidden');
  }
  function closeModal(id) { byId(id).classList.add('hidden'); }
  function saveItem(e) {
    e.preventDefault();
    const id = byId('itemId').value;
    const data = {
      code: byId('itemCode').value.trim() || nextItemCode(id),
      category: byId('itemCategory').value,
      name: byId('itemName').value.trim(),
      unit: byId('itemUnit').value.trim(),
      minStock: num(byId('itemMin').value),
      location: byId('itemLocation').value.trim(),
      notes: byId('itemNotes').value.trim(),
      active: true
    };
    if (!data.name || !data.unit) { toast('Complete nombre y unidad.', 'error'); return; }
    const dup = db.items.find(it => it.code.toLowerCase() === data.code.toLowerCase() && it.id !== id);
    if (dup) { toast('Ya existe un ítem con ese código.', 'error'); return; }
    if (id) { Object.assign(getItem(id), data); toast('Ítem actualizado.'); }
    else { db.items.push({ id: uid('it'), ...data }); toast(`Ítem creado con código ${data.code}.`); }
    saveDB(); closeModal('itemModal'); renderItems();
  }
  function deleteItem(id) {
    const it = getItem(id); if (!it) return;
    const used = db.movements.some(m => m.lines.some(l => l.itemId === id));
    if (used) { toast('No se puede eliminar: el ítem tiene movimientos. Puede editarlo.', 'error'); return; }
    if (!confirm(`¿Eliminar ítem ${it.code} - ${it.name}?`)) return;
    db.items = db.items.filter(x => x.id !== id);
    Object.keys(db.stock).forEach(k => { if (k.endsWith('__'+id)) delete db.stock[k]; });
    saveDB(); renderItems(); toast('Ítem eliminado.');
  }

  // ---------- Movimientos (atómicos contra /api/movements) ----------
  const REAL_ORIGIN_TYPES = ['SALIDA', 'TRANSFERENCIA', 'DEVOLUCION', 'BAJA'];
  function hasRealOrigin(type = byId('movType')?.value) { return REAL_ORIGIN_TYPES.includes(type); }
  function renderMovementSelectors() {
    const origin = byId('movOrigin');
    const dest = byId('movDest');
    const whOptions = db.warehouses.map(w => `<option value="${w.id}">${esc(w.name)} (${esc(w.type)})</option>`).join('');
    origin.innerHTML = `<option value="">-- Seleccionar --</option><option value="EXTERNAL_PURCHASE">Compra externa / Proveedor</option>` + whOptions;
    dest.innerHTML = `<option value="">-- Seleccionar --</option>` + whOptions + `<option value="EXTERNAL">Externo / Consumo</option>`;
    const ren = byId('movRendicion');
    if (ren) {
      const prev = ren.value;
      const list = [...(db.rendiciones || [])].sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
      ren.innerHTML = `<option value="">-- Seleccionar rendición --</option>` + list.map(r => `<option value="${r.id}">${esc(r.code)} · Compra ${esc(fmtDateShort(r.purchaseDate))} · ${esc(r.orderNumber || '')}</option>`).join('');
      if (prev && list.some(r => r.id === prev)) ren.value = prev;
    }
    byId('movDate').value = byId('movDate').value || nowLocalInput();
    syncMovementTypeUI(true);
    refreshLineItemOptions();
  }
  function syncMovementTypeUI(forceDefaults = false) {
    const type = byId('movType').value;
    const labels = { INGRESO: 'Ingreso', SALIDA: 'Salida', TRANSFERENCIA: 'Transferencia', DEVOLUCION: 'Devolución', BAJA: 'Baja (FOR-ALM-08)', AJUSTE: 'Ajuste' };
    byId('movementCodePreview').textContent = formatFor(type) + ' / ' + (labels[type] || type);
    const origin = byId('movOrigin');
    const dest = byId('movDest');
    const generalWh = baseWarehouse('GENERAL')?.id || db.warehouses[0]?.id || '';
    const oficinaWh = baseWarehouse('OFICINA')?.id || generalWh;
    const obraWh = db.warehouses.find(w => w.obraId)?.id || '';
    byId('movOriginLabel').firstChild.textContent = 'Origen ';
    byId('movDestLabel').firstChild.textContent = 'Almacén / Obra destino ';
    const renLabel = byId('movRendicionLabel');
    renLabel?.classList.toggle('hidden', type !== 'INGRESO');
    if (renLabel) byId('movRendicion').required = type === 'INGRESO';

    if (type === 'INGRESO') {
      origin.value = 'EXTERNAL_PURCHASE';
      origin.required = true;
      dest.required = true;
      if (forceDefaults || !dest.value || dest.value === 'EXTERNAL') dest.value = generalWh;
    } else if (type === 'SALIDA') {
      origin.required = true; dest.required = false;
      if (forceDefaults || !origin.value || origin.value === 'EXTERNAL_PURCHASE') origin.value = generalWh;
      if (forceDefaults || !dest.value || dest.value === origin.value) dest.value = 'EXTERNAL';
    } else if (type === 'TRANSFERENCIA') {
      origin.required = true; dest.required = true;
      if (forceDefaults || !origin.value || origin.value === 'EXTERNAL_PURCHASE') origin.value = generalWh;
      if (forceDefaults || !dest.value || dest.value === 'EXTERNAL' || dest.value === origin.value) dest.value = obraWh || oficinaWh;
    } else if (type === 'DEVOLUCION' || type === 'BAJA') {
      origin.required = true; dest.required = false;
      if (forceDefaults || !origin.value || origin.value === 'EXTERNAL_PURCHASE') origin.value = type === 'BAJA' ? generalWh : (obraWh || generalWh);
      if (type === 'DEVOLUCION' && (forceDefaults || !dest.value || dest.value === 'EXTERNAL' || dest.value === origin.value)) dest.value = generalWh;
      if (type === 'BAJA') dest.value = '';
    } else if (type === 'AJUSTE') {
      origin.required = false; dest.required = true;
      const target = (forceDefaults || !dest.value || dest.value === 'EXTERNAL') ? (db.session.warehouseId || generalWh) : dest.value;
      dest.value = target;
      origin.value = '';
    }
    refreshLineItemOptions();
  }
  function addLineRow(data = {}) {
    const tbody = byId('tblLines').querySelector('tbody');
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><select class="line-item"><option value="">Seleccionar ítem...</option></select></td>
      <td class="line-code muted"></td>
      <td class="line-unit muted"></td>
      <td class="line-stock muted">-</td>
      <td><input class="line-qty" type="number" step="0.01" value="${esc(data.qty ?? 1)}" /></td>
      <td><input class="line-note" type="text" placeholder="Estado / obs." value="${esc(data.note||'')}" /></td>
      <td><button type="button" class="line-remove" title="Quitar">×</button></td>`;
    tbody.appendChild(tr);
    populateLineItemSelect(tr.querySelector('.line-item'), data.itemId || '');
    bindLineRow(tr);
    refreshLineRow(tr);
  }
  let lineItemsKey = '', lineItemsOptions = '';
  function populateLineItemSelect(select, selectedId) {
    const current = selectedId || select.value;
    const key = `${db.items.length}:${db.items[0]?.id || ''}:${db.items[db.items.length - 1]?.id || ''}`;
    if (key !== lineItemsKey) {
      lineItemsOptions = `<option value="">Seleccionar ítem...</option>` + db.items
        .slice().sort((a,b)=> a.code.localeCompare(b.code))
        .map(it => `<option value="${it.id}">${esc(it.code)} - ${esc(it.name)} (${esc(it.unit)})</option>`).join('');
      lineItemsKey = key;
    }
    select.innerHTML = lineItemsOptions;
    if (current) select.value = current;
  }
  function refreshLineItemOptions() {
    qsa('.line-item', byId('tblLines')).forEach(sel => populateLineItemSelect(sel));
    qsa('#tblLines tbody tr').forEach(refreshLineRow);
  }
  function bindLineRow(tr) {
    tr.querySelector('.line-item').addEventListener('change', () => refreshLineRow(tr));
    tr.querySelector('.line-qty').addEventListener('input', () => refreshLineRow(tr));
    tr.querySelector('.line-remove').addEventListener('click', () => { tr.remove(); if (!byId('tblLines').querySelector('tbody').children.length) addLineRow(); });
  }
  function originStockForLine(itemId) {
    const type = byId('movType').value;
    if (hasRealOrigin(type)) return getStock(byId('movOrigin').value, itemId);
    if (type === 'AJUSTE') return getStock(byId('movDest').value, itemId);
    return null;
  }
  function refreshLineRow(tr) {
    const itemId = tr.querySelector('.line-item').value;
    const it = getItem(itemId);
    tr.querySelector('.line-code').textContent = it?.code || '';
    tr.querySelector('.line-unit').textContent = it?.unit || '';
    const stock = it ? originStockForLine(it.id) : null;
    const stockCell = tr.querySelector('.line-stock');
    stockCell.textContent = stock === null ? '-' : qtyFmt(stock);
    const qty = num(tr.querySelector('.line-qty').value);
    const type = byId('movType').value;
    const isOut = hasRealOrigin(type) || (type === 'AJUSTE' && qty < 0);
    stockCell.style.color = (isOut && stock !== null && qty > stock) ? '#a52727' : '';
  }
  function collectLines() {
    const includeOrigin = hasRealOrigin();
    const originId = byId('movOrigin').value;
    return qsa('#tblLines tbody tr').map(tr => {
      const itemId = tr.querySelector('.line-item').value;
      const it = getItem(itemId);
      const qty = num(tr.querySelector('.line-qty').value);
      return {
        itemId, code: it?.code || '', name: it?.name || '', unit: it?.unit || '', qty,
        stockOrigin: includeOrigin && originId && it ? getStock(originId, it.id) : '',
        note: tr.querySelector('.line-note').value.trim()
      };
    }).filter(l => l.itemId && (byId('movType').value === 'AJUSTE' ? l.qty !== 0 : l.qty > 0));
  }
  function clearMovementForm(keepType = true) {
    const currentType = byId('movType').value;
    byId('movementForm').reset();
    if (keepType) byId('movType').value = currentType;
    byId('movDate').value = nowLocalInput();
    byId('tblLines').querySelector('tbody').innerHTML = '';
    addLineRow();
    clearSignature('sigDeliver');
    clearSignature('sigReceive');
    renderMovementSelectors();
  }
  async function submitMovement(e) {
    e.preventDefault();
    if (!window.MLApi) return toast('Se requiere conexión con el servidor para registrar comprobantes.', 'error');
    const type = byId('movType').value;
    const date = byId('movDate').value;
    const originWarehouseId = byId('movOrigin').value;
    const destWarehouseId = byId('movDest').value;
    const rendicionId = type === 'INGRESO' ? byId('movRendicion').value : '';
    const docRef = byId('movDoc').value.trim();
    const supplier = byId('movSupplier').value.trim();
    const deliverer = byId('movDeliverer').value.trim();
    const receiver = byId('movReceiver').value.trim();
    const reason = byId('movReason').value.trim();
    const notes = byId('movNotes').value.trim();
    const lines = collectLines();

    if (!date) return toast('Ingrese la fecha.', 'error');
    if (!deliverer || !receiver) return toast('Ingrese responsable de entrega y recepción.', 'error');
    if (!lines.length) return toast('Agregue al menos un ítem con cantidad.', 'error');
    if (type === 'INGRESO') {
      if (originWarehouseId !== 'EXTERNAL_PURCHASE') return toast('Seleccione «Compra externa / Proveedor» como Origen del ingreso.', 'error');
      if (!destWarehouseId || destWarehouseId === 'EXTERNAL') return toast('Seleccione el almacén receptor.', 'error');
      if (!rendicionId) return toast('Todo INGRESO por compra debe ligarse a una Rendición de cuentas (código y fecha de compra).', 'error');
    }
    if (hasRealOrigin(type)) {
      if (!originWarehouseId || originWarehouseId === 'EXTERNAL' || originWarehouseId === 'EXTERNAL_PURCHASE') return toast('Seleccione un almacén de origen válido.', 'error');
      for (const l of lines) {
        if (l.qty > Number(l.stockOrigin)) return toast(`Stock insuficiente en almacén origen para ${l.code}. Disponible: ${qtyFmt(l.stockOrigin)}.`, 'error');
      }
    }
    if (type === 'TRANSFERENCIA' || type === 'DEVOLUCION') {
      if (!destWarehouseId || destWarehouseId === 'EXTERNAL' || destWarehouseId === originWarehouseId) return toast('Seleccione un destino distinto del origen.', 'error');
    }
    if (type === 'AJUSTE') {
      if (!destWarehouseId || destWarehouseId === 'EXTERNAL') return toast('Seleccione el almacén a ajustar.', 'error');
      for (const l of lines) {
        if (getStock(destWarehouseId, l.itemId) + l.qty < 0) return toast(`El ajuste dejaría stock negativo para ${l.code}.`, 'error');
      }
    }

    const rendicion = (db.rendiciones || []).find(r => r.id === rendicionId) || null;
    const scopeWh = db.warehouses.find(w => w.id === (hasRealOrigin(type) || type === 'AJUSTE' ? (type === 'AJUSTE' ? destWarehouseId : originWarehouseId) : destWarehouseId));
    const preview = {
      type, date: new Date(date).toISOString(), number: `${formatFor(type)} (preview)`,
      format: formatFor(type), workName: scopeWh?.name || '', docRef, supplier, deliverer, receiver, reason, notes,
      rendicionCode: rendicion?.code || '', purchaseDate: rendicion?.purchaseDate || '',
      originWarehouseId: hasRealOrigin(type) ? originWarehouseId : '',
      destWarehouseId: type === 'BAJA' || (type === 'SALIDA' && destWarehouseId === 'EXTERNAL') ? '' : destWarehouseId,
      lines, createdBy: sessionResponsible(), createdAt: new Date().toISOString()
    };
    try {
      const res = await window.MLApi.post('/api/movements', {
        type, date: new Date(date).toISOString(),
        originWarehouseId: type === 'INGRESO' ? '' : (type === 'AJUSTE' ? '' : originWarehouseId),
        destWarehouseId: type === 'BAJA' || (type === 'SALIDA' && destWarehouseId === 'EXTERNAL') ? '' : destWarehouseId,
        rendicionId, docRef, supplier, deliverer, receiver, reason, notes,
        delivererSig: getSignatureData('sigDeliver'),
        receiverSig: getSignatureData('sigReceive'),
        lines,
        pdfBase64: window.MLDocuments?.movement(preview) || ''
      });
      await pullCloud(true);
      clearMovementForm();
      renderAll();
      toast(`Comprobante ${res.movement.number} generado, PDF archivado y stock actualizado.`);
      openReceipt(res.movement.id);
    } catch (err) { toast(err.message || 'No se pudo registrar el movimiento.', 'error'); }
  }

  // ---------- Signatures ----------
  const sigState = {};
  function setupSignature(canvasId) {
    const c = byId(canvasId);
    if (!c) return;
    if (sigState[canvasId]) { sigState[canvasId].drawing = false; sigState[canvasId].hasInk = false; return; }
    const ctx = c.getContext('2d');
    ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.strokeStyle = '#5c1515';
    sigState[canvasId] = { drawing: false, hasInk: false };
    function pos(e) {
      const r = c.getBoundingClientRect();
      const src = e.touches ? e.touches[0] : e;
      return { x: (src.clientX - r.left) * (c.width / r.width), y: (src.clientY - r.top) * (c.height / r.height) };
    }
    function start(e){ e.preventDefault(); sigState[canvasId].drawing = true; const p=pos(e); ctx.beginPath(); ctx.moveTo(p.x,p.y); }
    function move(e){ if(!sigState[canvasId].drawing) return; e.preventDefault(); const p=pos(e); ctx.lineTo(p.x,p.y); ctx.stroke(); sigState[canvasId].hasInk = true; }
    function end(){ sigState[canvasId].drawing = false; }
    c.addEventListener('mousedown', start); c.addEventListener('mousemove', move); window.addEventListener('mouseup', end);
    c.addEventListener('touchstart', start, {passive:false}); c.addEventListener('touchmove', move, {passive:false}); c.addEventListener('touchend', end);
  }
  function clearSignature(canvasId) {
    const c = byId(canvasId); if (!c) return;
    const ctx = c.getContext('2d'); ctx.clearRect(0,0,c.width,c.height);
    if (sigState[canvasId]) sigState[canvasId].hasInk = false;
  }
  function getSignatureData(canvasId) {
    const c = byId(canvasId); if (!c) return '';
    if (!sigState[canvasId]?.hasInk) return '';
    return c.toDataURL('image/png');
  }

  // ---------- Receipts & fast filters ----------
  const receiptScope = (m) => m.scopeId || m.workId || '';
  function renderRecentReceipts() {
    const tbody = byId('tblRecentReceipts').querySelector('tbody');
    const rows = [...db.movements].sort((a,b)=> new Date(b.date)-new Date(a.date)).slice(0,8);
    tbody.innerHTML = rows.length ? rows.map(m => `
      <tr>
        <td><strong>${esc(m.number)}</strong></td>
        <td>${typeBadge(m.type)}</td>
        <td>${esc(fmtDateShort(m.date))}</td>
        <td>${esc(originDisplay(m))}</td>
        <td>${esc(warehouseName(m.destWarehouseId))}</td>
        <td><button class="action-link" data-open-receipt="${m.id}">Ver/Imprimir</button></td>
      </tr>`).join('') : `<tr><td colspan="6" class="empty">Aún no hay comprobantes.</td></tr>`;
  }
  function populateReceiptWorkFilter() {
    const sel = byId('receiptWorkFilter');
    const prev = sel.value;
    const obras = db.obras || [];
    sel.innerHTML = `<option value="">Todas las obras / almacenes</option>` +
      `<optgroup label="Obras">` + obras.map(o => `<option value="${esc(o.id)}">${esc(o.code)} · ${esc(o.name)}</option>`).join('') + `</optgroup>` +
      `<optgroup label="Almacenes base">` +
        `<option value="GENERAL">ALMACÉN GENERAL</option><option value="OFICINA">ALMACÉN OFICINA</option>` +
      `</optgroup>`;
    if (prev) sel.value = prev;
  }
  function filterReceipts() {
    const q = norm(byId('receiptSearch').value);
    const type = byId('receiptTypeFilter').value;
    const work = byId('receiptWorkFilter').value;
    const month = byId('receiptMonthFilter').value;
    return [...db.movements]
      .filter(m => !type || m.type === type)
      .filter(m => !month || (m.period || String(m.date || '').slice(0, 7)) === month)
      .filter(m => !work || receiptScope(m) === work)
      .filter(m => !q || norm([m.number,m.type,m.docRef,m.supplier,m.reason,m.notes,m.deliverer,m.receiver,m.workName,m.rendicionCode,originDisplay(m),warehouseName(m.destWarehouseId)].join(' ')).includes(q))
      .sort((a,b)=> new Date(b.date)-new Date(a.date));
  }
  function renderReceiptsTable() {
    populateReceiptWorkFilter();
    const rows = filterReceipts();
    byId('receiptCountBadge').textContent = rows.length;
    const tbody = byId('tblReceipts').querySelector('tbody');
    tbody.innerHTML = rows.length ? rows.map(m => `
      <tr>
        <td><strong>${esc(m.number)}</strong></td>
        <td>${typeBadge(m.type)}</td>
        <td>${esc(fmtDate(m.date))}</td>
        <td>${esc(m.workName || scopeLabel(receiptScope(m)))}</td>
        <td>${esc(originDisplay(m))}</td>
        <td>${esc(warehouseName(m.destWarehouseId))}</td>
        <td>${esc(m.deliverer)}</td>
        <td>${esc(m.receiver)}</td>
        <td>${statusPill(m.status || 'Emitido','ok')}</td>
        <td class="actions-cell">
          <button class="action-link" data-open-receipt="${m.id}">Ver/Imprimir</button>
        </td>
      </tr>`).join('') : `<tr><td colspan="10" class="empty">No se encontraron comprobantes para el filtro seleccionado.</td></tr>`;
  }
  function exportFilteredReceipts() {
    const rows = filterReceipts();
    const blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `comprobantes_${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast(`${rows.length} comprobante(s) exportados.`);
  }
  function openReceipt(id) {
    const m = db.movements.find(x => x.id === id);
    if (!m) return;
    byId('receiptPrintArea').innerHTML = buildReceiptHTML(m);
    byId('receiptModal').classList.remove('hidden');
  }
  function companyHeaderHTML() {
    const c = db.company || {};
    return `<div class="receipt-company">
      <img src="assets/Logo ML.jpg" alt="Logo ML" class="receipt-logo" />
      <div>
        <h2>${esc(c.name || COMPANY_NAME)}</h2>
        <p>${esc(c.address || '')}</p>
        <p><strong>Sistema de Control de Almacenes</strong></p>
      </div>
    </div>`;
  }
  function buildReceiptHTML(m) {
    const title = MOVEMENT_TITLES[m.type] || 'COMPROBANTE DE MOVIMIENTO';
    const isIngreso = m.type === 'INGRESO';
    const showOriginStock = REAL_ORIGIN_TYPES.includes(m.type);
    const originLabel = 'Origen';
    const originValue = originDisplay(m);
    const destLabel = (m.type === 'SALIDA' || m.type === 'TRANSFERENCIA') ? 'Obra / Destino' : 'Almacén receptor';
    const destValue = m.destWarehouseId ? warehouseName(m.destWarehouseId) : (m.type === 'SALIDA' ? 'Externo/Consumo' : (m.type === 'BAJA' ? 'Sin destino (baja)' : '-'));
    const docLabel = isIngreso ? 'Factura / Guía / OC' : 'Doc. respaldo / Ref.';
    const rows = m.lines.map((l, idx) => `
      <tr>
        <td style="text-align:center">${idx + 1}</td>
        <td>${esc(l.code)}</td>
        <td>${esc(l.name)}</td>
        <td style="text-align:center">${esc(l.unit)}</td>
        ${showOriginStock ? `<td style="text-align:right">${esc(qtyFmt(l.stockOrigin ?? ''))}</td>` : ''}
        <td style="text-align:right">${esc(qtyFmt(l.qty))}</td>
        <td>${dash(l.note)}</td>
      </tr>`).join('');
    const totalQty = m.lines.reduce((s,l)=>s+num(l.qty),0);
    const deliverSig = m.delivererSig ? `<img src="${m.delivererSig}" alt="Firma entrega" />` : '';
    const receiveSig = m.receiverSig ? `<img src="${m.receiverSig}" alt="Firma recepción" />` : '';
    const colCount = showOriginStock ? 7 : 6;

    return `
      <div class="receipt-doc">
        <div class="receipt-top">
          ${companyHeaderHTML()}
          <div class="receipt-box">
            <div class="box-title">${esc(title)}</div>
            <div class="box-num">${esc(m.number)}</div>
            <div class="box-code">${esc(m.format || '')}</div>
          </div>
        </div>
        <div class="receipt-meta">
          <div class="meta-item"><span class="k">Fecha / hora</span><span class="v">${esc(fmtDate(m.date))}</span></div>
          <div class="meta-item"><span class="k">Tipo de movimiento</span><span class="v">${esc(m.type)}</span></div>
          <div class="meta-item"><span class="k">Obra / Almacén</span><span class="v">${dash(m.workName || scopeLabel(receiptScope(m)))}</span></div>
          <div class="meta-item"><span class="k">Estado</span><span class="v">${esc(m.status || 'Emitido')}</span></div>
          <div class="meta-item"><span class="k">${esc(docLabel)} (opcional)</span><span class="v">${dash(m.docRef)}</span></div>
          <div class="meta-item"><span class="k">${esc(originLabel)}</span><span class="v">${dash(originValue)}</span></div>
          <div class="meta-item"><span class="k">${esc(destLabel)}</span><span class="v">${dash(destValue)}</span></div>
          ${m.rendicionCode ? `<div class="meta-item"><span class="k">Rendición de cuentas</span><span class="v">${esc(m.rendicionCode)} · Compra ${esc(fmtDateShort(m.purchaseDate))}</span></div>` : ''}
          <div class="meta-item"><span class="k">Responsable de entrega</span><span class="v">${dash(m.deliverer)}</span></div>
          <div class="meta-item"><span class="k">Responsable de recepción</span><span class="v">${dash(m.receiver)}</span></div>
          <div class="meta-item" style="grid-column: span 2;"><span class="k">Motivo / Área de trabajo / Referencia (opcional)</span><span class="v">${dash(m.reason)}</span></div>
          ${isIngreso ? '' : `<div class="meta-item" style="grid-column: span 2;"><span class="k">Proveedor / Procedencia (opcional)</span><span class="v">${dash(m.supplier)}</span></div>`}
        </div>
        <table class="receipt-table">
          <thead><tr>
            <th style="width:40px">N°</th><th style="width:120px">Código</th><th>Descripción / Material</th>
            <th style="width:70px">Unidad</th>
            ${showOriginStock ? '<th style="width:90px">Stock en origen</th>' : ''}
            <th style="width:90px">Cantidad</th><th style="width:180px">Observación / Estado</th>
          </tr></thead>
          <tbody>${rows || `<tr><td colspan="${colCount}">Sin detalle</td></tr>`}</tbody>
          <tfoot><tr>
            <td colspan="${colCount - 3}" style="text-align:right"><strong>TOTAL ÍTEMS / CANTIDAD</strong></td>
            <td style="text-align:right"><strong>${esc(qtyFmt(totalQty))}</strong></td>
            <td><strong>${m.lines.length} ítem(s)</strong></td>
          </tr></tfoot>
        </table>
        <div class="receipt-notes"><span class="k">OBSERVACIONES / COMENTARIOS (opcional)</span>${dash(m.notes)}</div>
        <div class="sig-grid">
          <div class="sig-col">
            <div class="sig-img-wrap">${deliverSig}</div>
            <div class="sig-line">RESPONSABLE DE ENTREGA</div>
            <div class="sig-name">${esc(m.deliverer || '')}</div>
            <div class="sig-sub">Nombre / Cargo / Firma / Fecha</div>
          </div>
          <div class="sig-col">
            <div class="sig-img-wrap">${receiveSig}</div>
            <div class="sig-line">RESPONSABLE DE RECEPCIÓN</div>
            <div class="sig-name">${esc(m.receiver || '')}</div>
            <div class="sig-sub">Nombre / Cargo / Firma / Fecha</div>
          </div>
        </div>
        <div class="receipt-footer">
          <span>Generado por: ${esc(m.createdBy || 'Sistema')} | ${esc(fmtDate(m.createdAt || m.date))}</span>
          <span>Formato ${esc(m.format || '')} - ${esc((db.company && db.company.name) || COMPANY_NAME)}</span>
        </div>
      </div>`;
  }
  function printModal(modalId, bodyClass) {
    qsa('.modal').forEach(m => m.classList.add('hidden'));
    byId(modalId).classList.remove('hidden');
    document.body.classList.add(bodyClass);
    window.print();
    setTimeout(() => document.body.classList.remove(bodyClass), 400);
  }
  function printReceipt() { printModal('receiptModal', 'printing-receipt'); }

  // ---------- Stock (siempre solo filas con stock > 0) ----------
  function renderStock() {
    const whSel = byId('stockWarehouseFilter');
    const catSel = byId('stockCategoryFilter');
    const prevWh = whSel.value;
    const prevCat = catSel.value;
    whSel.innerHTML = `<option value="">Todos los almacenes</option>` + db.warehouses.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join('');
    catSel.innerHTML = `<option value="">Todas las categorías</option>` + CATEGORIES.map(c => `<option>${esc(c)}</option>`).join('');
    if (prevWh) whSel.value = prevWh;
    if (prevCat) catSel.value = prevCat;
    const q = norm(byId('stockSearch').value);
    const whFilter = whSel.value;
    const catFilter = catSel.value;
    const rows = [];
    db.warehouses.forEach(w => {
      if (whFilter && w.id !== whFilter) return;
      db.items.forEach(it => {
        if (catFilter && it.category !== catFilter) return;
        const st = getStock(w.id, it.id);
        if (st <= 0) return;
        if (q && !norm([w.name,it.code,it.name,it.category,it.unit].join(' ')).includes(q)) return;
        rows.push({
          warehouse: w.name, code: it.code, name: it.name, category: it.category, unit: it.unit,
          stock: st, reserved: getReserved(w.id, it.id), available: getAvailable(w.id, it.id),
          inOrder: getInOrder(it.id), min: num(it.minStock)
        });
      });
    });
    rows.sort((a,b)=> a.warehouse.localeCompare(b.warehouse, 'es') || a.code.localeCompare(b.code));
    const tbody = byId('tblStock').querySelector('tbody');
    tbody.innerHTML = rows.length ? rows.map(r => {
      const st = r.min > 0 && r.available <= r.min ? statusPill('Bajo mínimo', 'warn') : statusPill('OK', 'ok');
      return `<tr>
        <td>${esc(r.warehouse)}</td><td><strong>${esc(r.code)}</strong></td><td>${esc(r.name)}</td>
        <td>${esc(r.category)}</td><td>${esc(r.unit)}</td>
        <td>${esc(qtyFmt(r.stock))}</td><td>${esc(qtyFmt(r.reserved))}</td>
        <td><strong>${esc(qtyFmt(r.available))}</strong></td><td>${esc(qtyFmt(r.inOrder))}</td>
        <td>${esc(qtyFmt(r.min))}</td><td>${st}</td>
      </tr>`;
    }).join('') : `<tr><td colspan="11" class="empty">No hay existencias (&gt; 0) para los filtros seleccionados.</td></tr>`;
  }

  // ---------- Assets & Expandable/Printable Fichas ----------
  function destLabel(a) {
    const t = a.destType || 'OFICINA';
    const label = t === 'OBRA' ? 'OBRA' : t === 'ALMACEN' ? 'ALMACÉN' : 'OFICINA';
    return `${label}: ${warehouseName(a.location)}`;
  }
  function lifeInfo(a) {
    const now = new Date();
    const lifeYears = num(a.lifeYears) || DEFAULT_LIFE_YEARS[a.category] || 0;
    let elapsedYears = 0;
    if (a.acquisitionDate) {
      const d = new Date(a.acquisitionDate);
      if (!isNaN(d.getTime())) elapsedYears = Math.max(0, (now - d) / (365.25 * 86400000));
    }
    const remainYears = Math.max(0, lifeYears - elapsedYears);
    const pctYears = lifeYears > 0 ? Math.min(100, (elapsedYears / lifeYears) * 100) : 0;
    const meter = num(a.meter), lifeMeter = num(a.lifeMeter);
    const meterRemain = lifeMeter > 0 ? Math.max(0, lifeMeter - meter) : null;
    const pctMeter = lifeMeter > 0 ? Math.min(100, (meter / lifeMeter) * 100) : null;
    const daysToMaint = a.nextMaint ? Math.ceil((new Date(a.nextMaint) - now) / 86400000) : null;
    const lifePct = pctMeter !== null ? Math.max(pctYears, pctMeter) : pctYears;
    return { lifeYears, elapsedYears, remainYears, pctYears, meter, lifeMeter, meterRemain, pctMeter, daysToMaint, lifePct };
  }
  function lifeStatusPill(a, info) {
    if (a.status === 'Dado de baja') return statusPill('Baja', 'bad');
    if (a.status === 'En mantenimiento' || a.status === 'En reparación') return statusPill(a.status, 'warn');
    if (info.lifeYears && info.remainYears <= 0) return statusPill('Vida útil cumplida', 'bad');
    if (info.lifePct >= 80) return statusPill('Vida útil ≥80%', 'warn');
    return statusPill(a.status || 'Operativo', 'ok');
  }
  function renderAssets() {
    const q = (byId('assetSearch').value || '').toLowerCase().trim();
    const tbody = byId('tblAssets').querySelector('tbody');
    const rows = db.assets.filter(a => {
      if (!q) return true;
      return [a.code,a.name,a.category,a.brand,a.model,a.serial,destLabel(a),a.status,a.custodian,a.condition].join(' ').toLowerCase().includes(q);
    }).sort((a,b)=> a.category.localeCompare(b.category) || a.code.localeCompare(b.code));

    tbody.innerHTML = rows.length ? rows.map(a => {
      const info = lifeInfo(a);
      const maint = info.daysToMaint === null ? '-' : info.daysToMaint < 0 ? `<span class="status bad">Vencido ${Math.abs(info.daysToMaint)}d</span>` : info.daysToMaint <= 15 ? `<span class="status warn">${info.daysToMaint}d</span>` : esc(fmtDateShort(a.nextMaint));
      const life = info.lifeYears ? `${qtyFmt(info.remainYears)} años rest. <span class="muted">(${Math.round(info.lifePct)}% usado)</span>` : 'Sin dato';
      return `<tr>
        <td><strong>${esc(a.code)}</strong></td>
        <td>${esc(a.name)}<div class="muted" style="font-size:11px">${esc([a.brand,a.model,a.serial].filter(Boolean).join(' / '))}</div></td>
        <td>${esc(a.category)}</td>
        <td>${esc(destLabel(a))}</td>
        <td>${lifeStatusPill(a, info)}</td>
        <td>${life}</td>
        <td>${maint}</td>
        <td class="actions-cell">
          <button class="action-link" data-ficha-asset="${a.id}">Ver ficha</button>
          <button class="action-link" data-edit-asset="${a.id}">Editar</button>
          <button class="action-link danger" data-del-asset="${a.id}">Eliminar</button>
        </td>
      </tr>`;
    }).join('') : `<tr><td colspan="8" class="empty">No hay activos registrados.</td></tr>`;

    const loc = byId('assetLocation');
    const val = loc.value;
    loc.innerHTML = assetLocationOptionsHTML();
    if (val) loc.value = val;
    syncAssetDestinationOptions();

    const mt = byId('tblMaint').querySelector('tbody');
    const maintRows = db.assets
      .filter(a => a.nextMaint && a.status !== 'Dado de baja')
      .sort((a,b)=> new Date(a.nextMaint) - new Date(b.nextMaint))
      .slice(0,8);
    mt.innerHTML = maintRows.length ? maintRows.map(a => {
      const info = lifeInfo(a);
      const st = info.daysToMaint < 0 ? statusPill('Vencido','bad') : info.daysToMaint <= 15 ? statusPill('Próximo','warn') : statusPill('Programado','ok');
      return `<tr><td>${esc(a.code)} - ${esc(a.name)}</td><td>${esc(destLabel(a))}</td><td>${st}</td><td>${esc(fmtDateShort(a.nextMaint))}</td></tr>`;
    }).join('') : `<tr><td colspan="4" class="empty">Sin mantenimientos programados.</td></tr>`;
  }
  const assetScopeType = w => w.type === 'OBRA' ? 'OBRA' : (w.code === 'OFICINA' ? 'OFICINA' : 'ALMACEN');
  function assetLocationOptionsHTML() {
    return db.warehouses.map(w => `<option value="${w.id}" data-type="${esc(assetScopeType(w))}">${esc(w.name)} (${esc(w.type)})</option>`).join('');
  }
  function syncAssetDestinationOptions() {
    const dt = byId('assetDestType').value;
    const loc = byId('assetLocation');
    const prev = loc.value;
    qsa('option', loc).forEach(opt => {
      let show = true;
      if (dt === 'OFICINA') show = opt.dataset.type === 'OFICINA' || opt.dataset.type === 'ALMACEN';
      else if (dt === 'OBRA') show = opt.dataset.type === 'OBRA';
      else if (dt === 'ALMACEN') show = opt.dataset.type === 'ALMACEN' || opt.dataset.type === 'GENERAL';
      opt.hidden = !show;
    });
    const firstVisible = qsa('option', loc).find(o => !o.hidden);
    if (firstVisible && (loc.value !== prev || qsa('option', loc).find(o => o.value === prev && o.hidden))) loc.value = firstVisible.value;
  }
  function clearAssetForm() {
    byId('assetForm').reset();
    byId('assetId').value = '';
    byId('assetDestType').value = 'OFICINA';
    byId('assetCategory').value = 'Herramientas y equipos';
    byId('assetCode').value = nextAssetCode('Herramientas y equipos');
    byId('assetFormTitle').textContent = 'Registro de activo (FOR-ALM-06)';
    syncAssetDestinationOptions();
    const loc = byId('assetLocation');
    if (loc.options.length) loc.value = loc.options[0].value;
  }
  function editAsset(id) {
    const a = db.assets.find(x => x.id === id); if (!a) return;
    byId('assetFormTitle').textContent = 'Editar ficha de activo (FOR-ALM-06)';
    byId('assetId').value = a.id;
    byId('assetCode').value = a.code || nextAssetCode(a.category, a.id);
    byId('assetCategory').value = a.category || 'Herramientas y equipos';
    byId('assetName').value = a.name || '';
    byId('assetBrand').value = [a.brand, a.model].filter(Boolean).join(' / ');
    byId('assetSerial').value = a.serial || '';
    byId('assetDestType').value = a.destType || 'OFICINA';
    const loc = byId('assetLocation');
    loc.innerHTML = assetLocationOptionsHTML();
    syncAssetDestinationOptions();
    if (a.location) loc.value = a.location;
    byId('assetCustodian').value = a.custodian || '';
    byId('assetStatus').value = a.status || 'Operativo';
    byId('assetDate').value = a.acquisitionDate || '';
    byId('assetLifeYears').value = a.lifeYears ?? DEFAULT_LIFE_YEARS[a.category] ?? '';
    byId('assetMeter').value = a.meter ?? '';
    byId('assetLifeMeter').value = a.lifeMeter ?? '';
    byId('assetNextMaint').value = a.nextMaint || '';
    byId('assetCondition').value = a.condition || '';
    byId('assetNotes').value = a.notes || '';
    byId('assetMaintPlan').value = a.maintPlan || '';
    showView('assets');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function saveAsset(e) {
    e.preventDefault();
    const id = byId('assetId').value;
    const category = byId('assetCategory').value;
    const brandModel = byId('assetBrand').value.trim();
    let brand = brandModel, model = '';
    if (brandModel.includes('/')) { const parts = brandModel.split('/'); brand = parts[0].trim(); model = parts.slice(1).join('/').trim(); }
    const loc = byId('assetLocation');
    const destType = byId('assetDestType').value;
    const data = {
      code: byId('assetCode').value.trim() || nextAssetCode(category, id),
      category,
      name: byId('assetName').value.trim(),
      brand, model,
      serial: byId('assetSerial').value.trim(),
      destType,
      location: loc.value,
      custodian: byId('assetCustodian').value.trim(),
      status: byId('assetStatus').value,
      acquisitionDate: byId('assetDate').value,
      lifeYears: num(byId('assetLifeYears').value) || DEFAULT_LIFE_YEARS[category] || 0,
      meter: num(byId('assetMeter').value),
      lifeMeter: num(byId('assetLifeMeter').value),
      nextMaint: byId('assetNextMaint').value,
      condition: byId('assetCondition').value.trim(),
      notes: byId('assetNotes').value.trim(),
      maintPlan: byId('assetMaintPlan').value.trim()
    };
    if (!data.name) return toast('Nombre del activo obligatorio.', 'error');
    const dup = db.assets.find(a => a.code.toLowerCase() === data.code.toLowerCase() && a.id !== id);
    if (dup) return toast('Ya existe un activo con ese código.', 'error');
    let saved;
    if (id) { saved = db.assets.find(a=>a.id===id); Object.assign(saved, data); toast('Ficha de activo actualizada.'); }
    else { saved = { id: uid('ast'), ...data, createdBy: sessionResponsible() }; db.assets.push(saved); toast(`Activo registrado con código ${data.code}.`); }
    saveDB(); renderAll(); clearAssetForm();
    const wh = getWarehouse(data.location);
    const scopeId = wh?.obraId || (wh?.code === 'OFICINA' ? 'OFICINA' : 'GENERAL');
    const pdf = window.MLDocuments?.assetFicha(saved);
    if (pdf && window.MLApi) {
      window.MLApi.post('/api/attachments', {
        obraId: scopeId, folderKey: 'ACTIVOS', fileName: `FICHA_${data.code}.pdf`, base64: pdf,
        entityType: 'activo', entityId: saved.id, notes: `Ficha técnica ${data.code} · ${data.name}`
      }).then(() => pullCloud(true)).catch(err => console.warn('No se archivó PDF de activo:', err));
    }
  }
  function deleteAsset(id) {
    const a = db.assets.find(x=>x.id===id); if(!a) return;
    if (!confirm(`¿Eliminar ficha ${a.code} - ${a.name}?`)) return;
    db.assets = db.assets.filter(x=>x.id!==id); saveDB(); renderAssets(); toast('Activo eliminado.');
  }
  function buildAssetFichaHTML(a) {
    const info = lifeInfo(a);
    const maintAlert = info.daysToMaint === null ? 'Sin fecha programada'
      : info.daysToMaint < 0 ? `VENCIDO hace ${Math.abs(info.daysToMaint)} días`
      : `En ${info.daysToMaint} días (${esc(fmtDateShort(a.nextMaint))})`;
    const usedBar = Math.round(info.lifePct);
    return `
      <div class="ficha-doc">
        <div class="receipt-top">
          ${companyHeaderHTML()}
          <div class="receipt-box">
            <div class="box-title">FICHA DE ACTIVO / HOJA DE VIDA</div>
            <div class="box-num">${esc(a.code)}</div>
            <div class="box-code">FOR-ALM-06 · ${esc(a.category)}</div>
          </div>
        </div>
        <div class="receipt-meta">
          <div class="meta-item"><span class="k">Nombre / descripción</span><span class="v">${esc(a.name)}</span></div>
          <div class="meta-item"><span class="k">Marca / Modelo</span><span class="v">${dash([a.brand,a.model].filter(Boolean).join(' / '))}</span></div>
          <div class="meta-item"><span class="k">Serie / Placa</span><span class="v">${dash(a.serial)}</span></div>
          <div class="meta-item"><span class="k">Categoría</span><span class="v">${esc(a.category)}</span></div>
          <div class="meta-item"><span class="k">Destino asignado</span><span class="v"><strong>${esc(a.destType || 'OFICINA')}</strong></span></div>
          <div class="meta-item"><span class="k">Obra / Almacén / Oficina</span><span class="v">${esc(warehouseName(a.location))}</span></div>
          <div class="meta-item"><span class="k">Responsable / Custodio</span><span class="v">${dash(a.custodian)}</span></div>
          <div class="meta-item"><span class="k">Estado actual</span><span class="v">${esc(a.status || 'Operativo')}</span></div>
          <div class="meta-item"><span class="k">Fecha adquisición</span><span class="v">${dash(fmtDateShort(a.acquisitionDate))}</span></div>
          <div class="meta-item"><span class="k">Próximo mantenimiento</span><span class="v">${esc(fmtDateShort(a.nextMaint)) || '-'} (${maintAlert})</span></div>
        </div>
        <h3>TIEMPO DE VIDA Y DESGASTE</h3>
        <div class="ficha-life">
          <div class="life-box"><span class="k">Tiempo transcurrido</span><span class="v">${qtyFmt(info.elapsedYears)} años</span></div>
          <div class="life-box"><span class="k">Vida útil estimada</span><span class="v">${info.lifeYears ? qtyFmt(info.lifeYears) + ' años' : '-'}</span></div>
          <div class="life-box"><span class="k">Tiempo de vida restante</span><span class="v">${info.lifeYears ? qtyFmt(info.remainYears) + ' años' : '-'}</span></div>
          <div class="life-box"><span class="k">Horómetro / Km</span><span class="v">${info.lifeMeter ? `${qtyFmt(info.meter)} / ${qtyFmt(info.lifeMeter)}` : (info.meter ? qtyFmt(info.meter) : '-')}</span></div>
        </div>
        <div class="life-bar"><div style="width:${usedBar}%"></div></div>
        <p class="muted">Vida consumida: <strong>${usedBar}%</strong>${info.meterRemain !== null ? ` · Restante por horómetro/km: <strong>${qtyFmt(info.meterRemain)}</strong>` : ''}</p>
        <div class="receipt-notes"><span class="k">EXPLICACIÓN DEL ESTADO ACTUAL</span>${esc(a.condition || 'Sin explicación registrada.')}</div>
        <div class="receipt-notes"><span class="k">RECOMENDACIONES / OBSERVACIONES</span>${dash(a.notes)}</div>
        <div class="receipt-notes"><span class="k">PLAN / PROGRAMACIÓN DE MANTENIMIENTO</span>${dash(a.maintPlan)}</div>
        <table class="receipt-table">
          <thead><tr><th>Fecha</th><th>Movimiento / Destino</th><th>Custodio</th><th>Estado</th><th>Mantenimiento / Incidente</th></tr></thead>
          <tbody>
            <tr><td>${dash(fmtDateShort(a.acquisitionDate))}</td><td>Adquisición · ${esc(destLabel(a))}</td><td>${dash(a.custodian)}</td><td>Ingreso</td><td>Alta de activo en ${esc(a.code)}</td></tr>
            <tr><td>${esc(fmtDateShort(a.nextMaint)) || '-'}</td><td>Próxima programación</td><td>${dash(a.custodian)}</td><td>Programado</td><td>${dash(a.maintPlan)}</td></tr>
          </tbody>
        </table>
        <div class="sig-grid">
          <div class="sig-col"><div class="sig-sp" style="height:60px"></div><div class="sig-line">CUSTODIO / RESPONSABLE DE ACTIVO</div><div class="sig-name">${esc(a.custodian || '')}</div></div>
          <div class="sig-col"><div class="sig-sp" style="height:60px"></div><div class="sig-line">CONFORMIDAD ALMACÉN / LOGÍSTICA</div></div>
        </div>
        <div class="receipt-footer"><span>Registro individual obligatorio por activo</span><span>FOR-ALM-06 · ${esc((db.company && db.company.name) || COMPANY_NAME)}</span></div>
      </div>`;
  }
  function openAssetFicha(id) {
    const a = db.assets.find(x => x.id === id); if (!a) return;
    byId('assetFichaArea').innerHTML = buildAssetFichaHTML(a);
    byId('assetModal').classList.remove('hidden');
  }

  // ---------- Pedidos por 3 pasos (Catálogo maestro · /api/orders) ----------
  function orderScopeLabel(o) {
    if (o.origin === 'OFICINA') return 'OFICINA · Almacén Oficina';
    const obra = (db.obras || []).find(x => x.id === o.obraId);
    return obra ? `${obra.code} · ${obra.name}` : scopeLabel(o.scopeId);
  }
  function orderPdfPreview(o) {
    const dbLocal = db;
    return {
      ...o,
      createdBy: o.createdBy || sessionResponsible(),
      scopeCode: o.scopeCode || (o.origin === 'OFICINA' ? 'OFICINA' : (dbLocal.obras.find(x => x.id === o.obraId)?.code || 'OBRA')),
      warehouseId: o.warehouseId || (o.origin === 'OFICINA' ? baseWarehouse('OFICINA')?.id : (dbLocal.obras.find(x => x.id === o.obraId)?.warehouseId || ''))
    };
  }
  function addOrderLine(data = {}) {
    const tbody = byId('tblOrderLines').querySelector('tbody');
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><select class="ol-item"><option value="">Seleccionar...</option></select></td>
      <td class="ol-name muted"></td>
      <td class="ol-unit muted"></td>
      <td class="ol-stock muted">0 / 0</td>
      <td><input class="ol-qty" type="number" min="0.01" step="0.01" value="${esc(data.qty ?? 1)}" /></td>
      <td><input class="ol-note" placeholder="Obs." value="${esc(data.note || '')}" /></td>
      <td><button type="button" class="line-remove ol-remove" title="Quitar">×</button></td>`;
    tbody.appendChild(tr);
    tr.querySelector('.ol-item').innerHTML = `<option value="">Seleccionar...</option>` + db.items.slice().sort((a,b)=>a.code.localeCompare(b.code))
      .map(it => `<option value="${it.id}" ${it.id === data.itemId ? 'selected' : ''}>${esc(it.code)}</option>`).join('');
    if (data.itemId) tr.querySelector('.ol-item').value = data.itemId;
    tr.querySelector('.ol-qty').value = data.qty ?? 1;
    tr.querySelector('.ol-note').value = data.note || '';
    tr.querySelector('.ol-item').addEventListener('change', () => refreshOrderLine(tr));
    tr.querySelector('.ol-qty').addEventListener('input', () => refreshOrderLine(tr));
    tr.querySelector('.ol-remove').addEventListener('click', () => {
      tr.remove();
      if (!tbody.children.length) addOrderLine();
      updateOrderTotals();
    });
    refreshOrderLine(tr);
    updateOrderTotals();
  }
  function refreshOrderLine(tr) {
    const it = getItem(tr.querySelector('.ol-item').value);
    tr.querySelector('.ol-name').textContent = it?.name || '';
    tr.querySelector('.ol-unit').textContent = it?.unit || '';
    const wh = orderReserveWarehouse();
    tr.querySelector('.ol-stock').textContent = it && wh
      ? `${qtyFmt(getAvailable(wh.id, it.id))} / ${qtyFmt(getInOrder(it.id))}` : '0 / 0';
    updateOrderTotals();
  }
  function orderReserveWarehouse() {
    return byId('orderOrigin')?.value === 'OFICINA' ? baseWarehouse('OFICINA') : baseWarehouse('GENERAL');
  }
  let orderItemsKey = '';
  function refreshOrderLineOptions() {
    const sels = qsa('#tblOrderLines .ol-item');
    const itemsKey = `${db.items.length}:${db.items[0]?.id || ''}:${db.items[db.items.length - 1]?.id || ''}`;
    if (sels.length && orderItemsKey !== itemsKey) {
      const options = `<option value="">Seleccionar...</option>` + db.items.slice().sort((a,b)=>a.code.localeCompare(b.code))
        .map(it => `<option value="${it.id}">${esc(it.code)}</option>`).join('');
      sels.forEach(sel => { const v = sel.value; sel.innerHTML = options; sel.value = v; });
      orderItemsKey = itemsKey;
    }
    qsa('#tblOrderLines tbody tr').forEach(refreshOrderLine);
    updateOrderTotals();
  }
  function collectOrderLines() {
    return qsa('#tblOrderLines tbody tr').map(tr => {
      const it = getItem(tr.querySelector('.ol-item').value);
      if (!it) return null;
      const wh = orderReserveWarehouse();
      return {
        itemId: it.id, code: it.code, name: it.name, unit: it.unit,
        availableQty: wh ? getAvailable(wh.id, it.id) : 0,
        inOrder: getInOrder(it.id),
        qty: num(tr.querySelector('.ol-qty').value),
        note: tr.querySelector('.ol-note').value.trim()
      };
    }).filter(l => l && l.qty > 0);
  }
  function updateOrderTotals() {
    const box = byId('orderTotals');
    if (!box) return;
    const lines = collectOrderLines();
    box.innerHTML = `
      <div class="kpill"><strong>Líneas:</strong> ${lines.length}</div>
      <div class="kpill"><strong>Total solicitado:</strong> ${qtyFmt(lines.reduce((s,l)=>s+l.qty,0))}</div>
      <div class="kpill"><strong>Stock disponible reservable:</strong> ${qtyFmt(lines.reduce((s,l)=>s+l.availableQty,0))}</div>
      <div class="kpill"><strong>En pedido:</strong> ${qtyFmt(lines.reduce((s,l)=>s+l.inOrder,0))}</div>`;
  }
  function clearOrderForm() {
    byId('orderForm').reset();
    byId('orderDate').value = todayISO();
    syncOrderOriginUI();
    byId('tblOrderLines').querySelector('tbody').innerHTML = '';
    addOrderLine();
    byId('orderSuggestions').classList.add('hidden');
    updateOrderTotals();
  }
  function orderSearchMatches(q) {
    const k = norm(q);
    if (!k) return [];
    return db.items.filter(it => norm(it.code).includes(k) || norm(it.name).includes(k) || norm(it.baseCode).includes(k))
      .sort((a,b)=> (norm(a.code).startsWith(k) ? 0 : 1) - (norm(b.code).startsWith(k) ? 0 : 1) || a.code.localeCompare(b.code))
      .slice(0, 12);
  }
  function renderOrderSuggestions() {
    const box = byId('orderSuggestions');
    const q = byId('orderQuickSearch').value.trim();
    if (!q) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    const matches = orderSearchMatches(q);
    box.innerHTML = matches.length
      ? matches.map((m, idx) => `<div class="sug-item" data-sug="${idx}"><span><strong>${esc(m.code)}</strong> · ${esc(m.name)} <small>${esc(m.unit)}${m.baseCode ? ' · Base ' + esc(m.baseCode) : ''}</small></span><small>+ Pedido</small></div>`).join('')
      : `<div class="sug-item sug-new" data-new-item="${esc(q)}"><span><strong>+ Registrar «${esc(q)}»</strong> en el Catálogo maestro de ítems</span><small>Agregar al pedido</small></div>`;
    box.classList.remove('hidden');
  }
  function addQuickSuggestion(idx) {
    const m = orderSearchMatches(byId('orderQuickSearch').value.trim())[idx];
    if (!m) return;
    const existing = qsa('#tblOrderLines tbody tr').find(tr => tr.querySelector('.ol-item').value === m.id && !num(tr.querySelector('.ol-qty').value));
    if (existing) {
      existing.querySelector('.ol-qty').value = 1;
      refreshOrderLine(existing);
    } else addOrderLine({ itemId: m.id, qty: 1 });
    byId('orderQuickSearch').value = '';
    renderOrderSuggestions();
    byId('orderQuickSearch').focus();
  }
  function openNewOrderItemModal(name = '') {
    if (!window.MLApi) return toast('Se requiere conexión con el servidor para incrementar el catálogo maestro.', 'error');
    const catSel = byId('newOrderItemCategory');
    catSel.innerHTML = CATEGORIES.map(c => `<option>${esc(c)}</option>`).join('');
    catSel.value = CATEGORIES.includes('Sin grupo') ? 'Sin grupo' : CATEGORIES[0];
    byId('newOrderItemName').value = String(name || '').replace(/\s+/g, ' ').trim();
    byId('newOrderItemUnit').value = 'PZA';
    byId('newOrderItemQty').value = 1;
    byId('newOrderItemNotes').value = '';
    byId('newOrderItemModal').classList.remove('hidden');
    byId('newOrderItemName').focus();
  }
  async function saveNewCatalogItem(e) {
    e.preventDefault();
    const name = byId('newOrderItemName').value.replace(/\s+/g, ' ').trim();
    const unit = byId('newOrderItemUnit').value.trim();
    const category = byId('newOrderItemCategory').value;
    const qty = num(byId('newOrderItemQty').value);
    const notes = byId('newOrderItemNotes').value.trim();
    if (!name || !unit) return toast('Complete el nombre y la unidad del material.', 'error');
    if (!(qty > 0)) return toast('Ingrese una cantidad válida para el pedido.', 'error');
    const btn = byId('btnSaveNewCatalogItem');
    btn.disabled = true;
    try {
      let item;
      try {
        const res = await window.MLApi.post('/api/items', { name, unit, category, notes });
        item = res.item;
      } catch (err) {
        if (!/ya existe/i.test(err.message || '')) throw err;
        await pullCloud(true);
        item = db.items.find(it => norm(it.name) === norm(name));
        if (!item) throw err;
        toast(err.message);
      }
      await pullCloud(true);
      orderItemsKey = '';
      refreshOrderLineOptions();
      const existing = qsa('#tblOrderLines tbody tr').find(tr => tr.querySelector('.ol-item').value === item.id && !num(tr.querySelector('.ol-qty').value));
      if (existing) {
        existing.querySelector('.ol-qty').value = qty;
        refreshOrderLine(existing);
      } else addOrderLine({ itemId: item.id, qty });
      closeModal('newOrderItemModal');
      byId('orderQuickSearch').value = '';
      renderOrderSuggestions();
      toast(`Ítem ${item.code} · ${item.name} incorporado al Catálogo maestro y agregado al pedido.`);
    } catch (err) {
      toast(err.message || 'No se pudo registrar el material en el catálogo maestro.', 'error');
    } finally { btn.disabled = false; }
  }
  function syncOrderOriginUI() {
    const origin = byId('orderOrigin').value || 'OBRA';
    const label = byId('orderWorkLabel');
    if (label) label.style.display = origin === 'OFICINA' ? 'none' : '';
    byId('orderWork').required = origin === 'OBRA';
    refreshOrderLineOptions();
  }
  async function saveOrder(e) {
    e.preventDefault();
    if (!window.MLApi) return toast('Se requiere conexión con el servidor para registrar pedidos.', 'error');
    const origin = byId('orderOrigin').value || 'OBRA';
    const obraId = origin === 'OFICINA' ? '' : byId('orderWork').value;
    const date = byId('orderDate').value || todayISO();
    const requester = byId('orderRequester').value.trim();
    const area = byId('orderArea').value.trim();
    const notes = byId('orderNotes').value.trim();
    const lines = collectOrderLines();
    if (origin === 'OBRA' && !obraId) return toast('Seleccione la obra solicitante.', 'error');
    if (!requester) return toast('Ingrese el responsable del pedido.', 'error');
    if (!lines.length) return toast('Agregue al menos un material del Catálogo maestro.', 'error');
    const scopeCode = origin === 'OFICINA' ? 'OFICINA' : (db.obras.find(o => o.id === obraId)?.code || 'OBRA');
    const nextN = (num(db.counters[`PEDIDO:${scopeCode}`]) + 1);
    const preview = {
      id: '', number: `${scopeCode}-PED-${String(nextN).padStart(4, '0')}`, date, origin, obraId,
      scopeCode, requester, area, notes, status: 'Solicitado', lines,
      warehouseId: origin === 'OFICINA' ? baseWarehouse('OFICINA')?.id : (db.obras.find(o => o.id === obraId)?.warehouseId || '')
    };
    try {
      const res = await window.MLApi.post('/api/orders', {
        date, origin, obraId, requester, area, notes, lines,
        pdfBase64: window.MLDocuments?.order(orderPdfPreview(preview)) || ''
      });
      await pullCloud(true);
      clearOrderForm();
      renderAll();
      toast(`Pedido ${res.order.number} registrado (Paso 1). PDF archivado automáticamente.`);
      openOrderSteps(res.order.id);
    } catch (err) { toast(err.message || 'No se pudo registrar el pedido.', 'error'); }
  }
  function buildOrderHTML(o) {
    const review = o.review || {}, approval = o.approval || {}, delivery = o.delivery || {};
    const rows = (o.lines || []).map((l, idx) => `
      <tr>
        <td style="text-align:center">${idx + 1}</td>
        <td>${esc(l.code)}</td>
        <td><strong>${esc(l.name)}</strong>${l.characteristics ? `<div style="font-size:10px;color:#555">${esc(l.characteristics)}</div>` : ''}</td>
        <td style="text-align:center">${esc(l.unit)}</td>
        <td style="text-align:right">${esc(qtyFmt(l.availableQty ?? 0))}</td>
        <td style="text-align:right">${esc(qtyFmt(l.reservedQty ?? 0))}</td>
        <td style="text-align:right">${esc(qtyFmt(l.qty))}</td>
        <td style="text-align:right">${esc(qtyFmt(l.authorizedQty ?? 0))}</td>
        <td style="text-align:right">${esc(qtyFmt(l.receivedQty ?? 0))}</td>
        <td>${dash(l.note)}</td>
      </tr>`).join('');
    return `
      <div class="receipt-doc">
        <div class="receipt-top">
          ${companyHeaderHTML()}
          <div class="receipt-box">
            <div class="box-title">PEDIDO DE MATERIAL · PASO 1</div>
            <div class="box-num">${esc(o.number)}</div>
            <div class="box-code">FOR-ALM-04 · Catálogo maestro</div>
          </div>
        </div>
        <div class="receipt-meta">
          <div class="meta-item"><span class="k">Fecha del pedido</span><span class="v">${esc(fmtDateShort(o.date))}</span></div>
          <div class="meta-item"><span class="k">Origen / Obra</span><span class="v">${esc(orderScopeLabel(o))}</span></div>
          <div class="meta-item"><span class="k">Responsable del pedido</span><span class="v">${esc(o.requester)}</span></div>
          <div class="meta-item"><span class="k">Área / referencia</span><span class="v">${dash(o.area)}</span></div>
          <div class="meta-item"><span class="k">Estado</span><span class="v">${esc(o.status || 'Solicitado')}</span></div>
          <div class="meta-item"><span class="k">Almacén de llegada</span><span class="v">${esc(warehouseName(o.warehouseId))}</span></div>
          <div class="meta-item"><span class="k">Revisión en almacén</span><span class="v">${review.by ? `${esc(review.by)} · ${esc(fmtDateShort(review.at))}` : 'Pendiente'}</span></div>
          <div class="meta-item"><span class="k">Autorización Logística</span><span class="v">${approval.by ? `${esc(approval.by)} · ${esc(fmtDateShort(approval.at))}` : 'Pendiente'}</span></div>
          <div class="meta-item"><span class="k">Comprador / Despachador</span><span class="v">${dash(approval.buyer)}</span></div>
          <div class="meta-item"><span class="k">Comprobante de llegada</span><span class="v">${dash(delivery.movementNumber)}</span></div>
        </div>
        <table class="receipt-table">
          <thead><tr>
            <th style="width:26px">N°</th><th style="width:80px">Código</th><th>Material</th><th style="width:45px">Und.</th>
            <th style="width:60px">Dispon.</th><th style="width:60px">Reserv.</th><th style="width:60px">Solic.</th>
            <th style="width:60px">Autoriz.</th><th style="width:60px">Recib.</th><th style="width:90px">Obs.</th>
          </tr></thead>
          <tbody>${rows || '<tr><td colspan="10">Sin detalle</td></tr>'}</tbody>
        </table>
        <div class="receipt-notes"><span class="k">OBSERVACIONES GENERALES</span>${dash(o.notes)}</div>
        <div class="sig-grid">
          <div class="sig-col"><div class="sig-sp" style="height:55px"></div><div class="sig-line">RESPONSABLE DEL PEDIDO</div><div class="sig-name">${esc(o.requester || '')}</div></div>
          <div class="sig-col"><div class="sig-sp" style="height:55px"></div><div class="sig-line">REVISIÓN EN ALMACÉN</div><div class="sig-name">${esc(review.by || '')}</div></div>
          <div class="sig-col"><div class="sig-sp" style="height:55px"></div><div class="sig-line">APROBACIÓN · JEFE DE LOGÍSTICA</div><div class="sig-name">${esc(approval.by || '')}</div></div>
        </div>
        <div class="receipt-footer"><span>Generado por: ${esc(o.createdBy || 'Sistema')} | ${esc(fmtDate(o.createdAt))}</span><span>FOR-ALM-04 · ${esc((db.company && db.company.name) || COMPANY_NAME)}</span></div>
      </div>`;
  }
  function viewOrder(id) {
    const o = db.orders.find(x => x.id === id);
    if (!o) return;
    byId('orderPrintArea').innerHTML = buildOrderHTML(o);
    byId('orderModal').classList.remove('hidden');
  }
async function submitOrderStep(id, action) {
    const o = db.orders.find(x => x.id === id); if (!o) return;
    const payload = { action };
    if (action === 'approve') {
      const sel = byId('stepBuyerUsers');
      const buyerUserIds = sel ? Array.from(sel.selectedOptions).map(op => op.value).filter(Boolean) : [];
      if (!buyerUserIds.length) return toast('Seleccione al menos un comprador (usuario).', 'error');
      payload.buyerUserIds = buyerUserIds;
      payload.dispatchWarehouseId = byId('stepDispatchWarehouse')?.value || '';
      payload.notes = (byId('stepApprovalNotes')?.value || '').trim();
      payload.signature = signatureData('stepApproveSig');
      payload.lines = (o.lines||[]).map(l => ({
        itemId: l.itemId,
        authorizedQty: num(document.querySelector('[data-auth-line="'+CSS.escape(l.itemId)+'"]')?.value),
        fromStockQty: num(document.querySelector('[data-from-line="'+CSS.escape(l.itemId)+'"]')?.value)
      }));
    }
    if (action === 'review') {
      payload.notes = (byId('stepReviewNotes')?.value || '').trim();
      payload.signature = signatureData('stepReviewSig');
    }
    if (action === 'purchase') {
      payload.purchaseDate = byId('stepPurchaseDate')?.value || todayISO();
      payload.deliveredAmount = num(byId('stepDeliveredAmount')?.value);
      payload.method = byId('stepPurchaseMethod')?.value || 'Efectivo';
      payload.notes = (byId('stepPurchaseNotes')?.value || '').trim();
      payload.expenses = Array.from(document.querySelectorAll('#stepPurchaseExpenses .form-grid')).map(row => ({
        date: payload.purchaseDate,
        beneficiary: row.querySelector('[data-exp-beneficiary]')?.value?.trim() || '',
        amount: num(row.querySelector('[data-exp-amount]')?.value),
        type: row.querySelector('[data-exp-type]')?.value || 'Proveedor',
        method: payload.method,
        reference: '',
        attachmentId: '',
        noSupport: true,
        justification: row.querySelector('[data-exp-just]')?.value?.trim() || 'Sin respaldo adjunto en Paso 3A.'
      })).filter(e => e.amount > 0);
      if (!payload.expenses.length) return toast('Agregue al menos un gasto con monto.', 'error');
      payload.approvalSig = 'STEP3A';
    }
    if (action === 'receive') {
      payload.date = byId('stepReceiveDate')?.value || todayISO();
      payload.notes = (byId('stepReceiveNotes')?.value || '').trim();
      payload.signature = signatureData('stepReceiveSig');
    }
    try {
      const res = await window.MLApi.post('/api/orders/' + encodeURIComponent(id), payload);
      await pullCloud(true);
      renderAll();
      toast('Pedido actualizado.');
      openOrderSteps(id);
    } catch (err) { toast(err.message || 'No se pudo actualizar el pedido.', 'error'); }
  }function renderOrders() {
    byId('baseCatalogBadge').textContent = `Catálogo maestro: ${db.items.length}`;
    const workSel = byId('orderWork');
    const prev = workSel.value;
    const obras = (db.obras || []).filter(o => !window.MLAuth || window.MLAuth.scopeObra(o.id));
    workSel.innerHTML = obras.map(o => `<option value="${esc(o.id)}">${esc(o.code)} · ${esc(o.name)}</option>`).join('') || '<option value="">(Sin obras registradas)</option>';
    if (prev && obras.some(o => o.id === prev)) workSel.value = prev;
    const filterSel = byId('orderWorkFilter');
    const prevFilter = filterSel.value;
    filterSel.innerHTML = `<option value="">Todos los pedidos</option><option value="OFICINA">Pedidos de oficina</option>` + obras.map(o => `<option value="${esc(o.id)}">${esc(o.code)} · ${esc(o.name)}</option>`).join('');
    if (prevFilter) filterSel.value = prevFilter;
    syncOrderOriginUI();
    byId('orderDate').value = byId('orderDate').value || todayISO();
    const all = [...db.orders].sort((a,b)=> String(b.createdAt || b.date).localeCompare(String(a.createdAt || a.date)));
    const f = filterSel.value;
    const rows = !f ? all : all.filter(o => f === 'OFICINA' ? o.origin === 'OFICINA' : o.obraId === f);
    byId('ordersCountBadge').textContent = `${rows.length} / ${all.length}`;
    const tbody = byId('tblOrders').querySelector('tbody');
    tbody.innerHTML = rows.length ? rows.map(o => `
      <tr>
        <td><strong>${esc(o.number)}</strong>${o.delivery?.movementNumber ? `<div class="muted" style="font-size:10px">${esc(o.delivery.movementNumber)}</div>` : ''}</td>
        <td>${esc(fmtDateShort(o.date))}</td>
        <td>${o.origin === 'OFICINA' ? statusPill('OFICINA', 'info') : statusPill('OBRA', 'ok')}<div class="muted" style="font-size:10px">${esc(orderScopeLabel(o))}</div></td>
        <td>${esc(o.requester)}</td>
        <td>${(o.lines || []).length}</td>
        <td>${statusPill(o.status || 'Solicitado', ORDER_STATUS[o.status] || 'info')}</td>
        <td class="actions-cell">
          <button class="action-link" data-order-steps="${o.id}">Gestionar pasos</button>
          <button class="action-link" data-view-order="${o.id}">Ver / PDF</button>
        </td>
      </tr>`).join('') : `<tr><td colspan="7" class="empty">No hay pedidos para este filtro.</td></tr>`;
    if (!byId('tblOrderLines').querySelector('tbody').children.length) addOrderLine();
    refreshOrderLineOptions();
  }

  // Pasos 2 y 3: revisión en almacén, aprobación de Logística y llegada al almacén de la obra
  function orderStepsSignature(canvasId) {
    setupSignature(canvasId);
  }
  function openOrderSteps(id) {
    const o = db.orders.find(x => x.id === id);
    if (!o) return;
    const area = byId('orderStepsArea');
    const lines = (o.lines || []).map((l, idx) => `
      <tr>
        <td style="text-align:center">${idx + 1}</td><td>${esc(l.code)}</td><td>${esc(l.name)}</td><td>${esc(l.unit)}</td>
        <td style="text-align:right">${esc(qtyFmt(l.reservedQty || 0))}</td>
        <td style="text-align:right">${esc(qtyFmt(l.qty))}</td>
        <td style="text-align:right">${esc(qtyFmt(l.authorizedQty || 0))}</td>
        <td style="text-align:right">${esc(qtyFmt(l.receivedQty || 0))}</td>
      </tr>`).join('');
    let actions = '';
    if (o.status === 'Solicitado') {
      actions = `
        <div class="sub-section-title">PASO 2A · Revisión en Almacén</div>
        <div class="form">
          <label>Observaciones de la revisión <input id="stepReviewNotes" placeholder="Cantidades, disponibilidad, observaciones..." /></label>
          <div class="sig-box"><div class="sig-head"><span>Firma del responsable de almacén</span><button type="button" class="btn ghost small" data-clear-sig="sigOrderReview">Limpiar</button></div><canvas id="sigOrderReview" width="420" height="120" class="sig-canvas"></canvas></div>
          <div class="form-actions">
            <button type="button" class="btn primary" data-order-action="review" data-order-id="${o.id}">Confirmar revisión en almacén</button>
            <button type="button" class="btn danger" data-order-action="cancel" data-order-id="${o.id}">Anular pedido</button>
          </div>
        </div>`;
    } else if (o.status === 'Revisado en almacén') {
      const whOpts = db.warehouses.map(w => `<option value="${w.id}" ${w.id === o.reserveWarehouseId ? 'selected' : ''}>${esc(w.name)} (${esc(w.type)})</option>`).join('');
      actions = `
        <div class="sub-section-title">PASO 2B · Aprobación de Logística y designación de comprador / despachador</div>
        <div class="form">
          <div class="form-grid">
            <label>Comprador / despachador designado <input id="stepBuyer" required placeholder="Nombre completo" /></label>
            <label>C.I. del responsable <input id="stepBuyerCi" placeholder="N° de identificación" /></label>
            <label>Almacén de despacho / reserva <select id="stepDispatchWh">${whOpts}</select></label>
            <label>Observaciones de autorización <input id="stepApproveNotes" placeholder="Autorización, condiciones..." /></label>
          </div>
          <div class="sig-box"><div class="sig-head"><span>Firma digital · Jefe de Logística</span><button type="button" class="btn ghost small" data-clear-sig="sigOrderApprove">Limpiar</button></div><canvas id="sigOrderApprove" width="420" height="120" class="sig-canvas"></canvas></div>
          <div class="form-actions">
            <button type="button" class="btn primary" data-order-action="approve" data-order-id="${o.id}">Autorizar pedido</button>
            <button type="button" class="btn danger" data-order-action="cancel" data-order-id="${o.id}">Anular pedido</button>
          </div>
        </div>`;
    } else if (o.status === 'Autorizado' || o.status === 'Recibido parcial') {
      const renOpts = (db.rendiciones || []).filter(r => r.orderId === o.id).map(r => `<option value="${r.id}">${esc(r.code)} · Compra ${esc(fmtDateShort(r.purchaseDate))}</option>`).join('');
      const recvRows = (o.lines || []).filter(l => num(l.qty) - num(l.receivedQty) > 0).map(l => `
        <tr>
          <td>${esc(l.code)}</td><td>${esc(l.name)}</td><td>${esc(l.unit)}</td>
          <td style="text-align:right">${esc(qtyFmt(l.qty))}</td><td style="text-align:right">${esc(qtyFmt(l.receivedQty || 0))}</td>
          <td><input class="step-recv-qty" data-item-id="${esc(l.itemId)}" type="number" min="0" max="${qtyFmt(num(l.qty) - num(l.receivedQty))}" step="0.01" value="${qtyFmt(num(l.qty) - num(l.receivedQty))}" /></td>
        </tr>`).join('');
      actions = `
        <div class="sub-section-title">PASO 3 · Compra, registro y llegada al almacén de ${esc(orderScopeLabel(o))}</div>
        <div class="form">
          <div class="form-grid">
            <label>Rendición de cuentas (código y fecha de compra) <select id="stepRendicion"><option value="">-- Seleccionar rendición --</option>${renOpts}</select></label>
            <label>Fecha de llegada <input type="date" id="stepReceiveDate" value="${todayISO()}" /></label>
            <label>Proveedor <input id="stepSupplier" placeholder="Nombre del proveedor" value="${esc(o.approval?.buyer || '')}" /></label>
            <label>Entregado por <input id="stepDeliverer" value="${esc(o.approval?.buyer || '')}" /></label>
            <label>Recibido por <input id="stepReceiver" value="${esc(o.requester || '')}" /></label>
            <label>Observaciones <input id="stepReceiveNotes" placeholder="Estado de llegada, factura..." /></label>
          </div>
          <label><input type="checkbox" id="stepDispatch" /> Despacho directo desde almacén (sin compra nueva; libera reserva)</label>
          <div class="table-wrap"><table class="table"><thead><tr><th>Código</th><th>Material</th><th>Und.</th><th>Solicitado</th><th>Recibido</th><th>Llegada ahora</th></tr></thead><tbody>${recvRows}</tbody></table></div>
          <div class="sig-box"><div class="sig-head"><span>Firma de recepción en almacén / obra</span><button type="button" class="btn ghost small" data-clear-sig="sigOrderReceive">Limpiar</button></div><canvas id="sigOrderReceive" width="420" height="120" class="sig-canvas"></canvas></div>
          <div class="form-actions">
            <button type="button" class="btn primary" data-order-action="receive" data-order-id="${o.id}">Registrar llegada y generar INGRESO</button>
            <button type="button" class="btn danger" data-order-action="cancel" data-order-id="${o.id}">Anular pedido</button>
          </div>
          <p class="muted small-note">Para compras, registre primero la <strong>Rendición de cuentas</strong> (FOR-ALM-10) con código y fecha de compra; el INGRESO quedará ligado a ella.</p>
        </div>`;
    }
    area.innerHTML = `
      <div class="receipt-meta">
        <div class="meta-item"><span class="k">Pedido</span><span class="v"><strong>${esc(o.number)}</strong></span></div>
        <div class="meta-item"><span class="k">Estado</span><span class="v">${statusPill(o.status || 'Solicitado', ORDER_STATUS[o.status] || 'info')}</span></div>
        <div class="meta-item"><span class="k">Origen / Obra</span><span class="v">${esc(orderScopeLabel(o))}</span></div>
        <div class="meta-item"><span class="k">Responsable del pedido</span><span class="v">${esc(o.requester)}</span></div>
        <div class="meta-item"><span class="k">Almacén de llegada</span><span class="v">${esc(warehouseName(o.warehouseId))}</span></div>
        <div class="meta-item"><span class="k">Revisión / Aprobación</span><span class="v">${esc(o.review?.by || 'Pendiente')} / ${esc(o.approval?.by || 'Pendiente')}</span></div>
        ${o.approval?.buyer ? `<div class="meta-item"><span class="k">Comprador / Despachador</span><span class="v">${esc(o.approval.buyer)} ${o.approval.buyerCi ? '· C.I. ' + esc(o.approval.buyerCi) : ''}</span></div>` : ''}
        ${o.delivery?.movementNumber ? `<div class="meta-item"><span class="k">Comprobante de llegada</span><span class="v"><strong>${esc(o.delivery.movementNumber)}</strong>${o.delivery.rendicionCode ? ' · Rendición ' + esc(o.delivery.rendicionCode) : ''}</span></div>` : ''}
      </div>
      <div class="table-wrap" style="margin:12px 0"><table class="table"><thead><tr><th>N°</th><th>Código</th><th>Material</th><th>Und.</th><th>Reservado</th><th>Solicitado</th><th>Autorizado</th><th>Recibido</th></tr></thead><tbody>${lines}</tbody></table></div>
      ${actions}
      <div class="form-actions"><button type="button" class="btn" data-view-order="${o.id}">Ver / imprimir pedido (FOR-ALM-04)</button></div>`;
    ['sigOrderReview', 'sigOrderApprove', 'sigOrderReceive'].forEach(orderStepsSignature);
    byId('orderStepsModal').classList.remove('hidden');
  }
  async function orderAction(action, id, btn) {
    const o = db.orders.find(x => x.id === id);
    if (!o) return;
    const payload = { action };
    try {
      if (action === 'review') {
        payload.notes = byId('stepReviewNotes').value.trim();
        payload.signature = getSignatureData('sigOrderReview');
      } else if (action === 'approve') {
        payload.buyer = byId('stepBuyer').value.trim();
        payload.buyerCi = byId('stepBuyerCi').value.trim();
        payload.dispatchWarehouseId = byId('stepDispatchWh').value;
        payload.notes = byId('stepApproveNotes').value.trim();
        payload.signature = getSignatureData('sigOrderApprove');
        if (!payload.buyer) return toast('Designe el comprador / despachador.', 'error');
      } else if (action === 'receive') {
        const lines = qsa('.step-recv-qty').map(inp => ({ itemId: inp.dataset.itemId, qty: num(inp.value) })).filter(l => l.qty > 0);
        if (!lines.length) return toast('Ingrese al menos una cantidad recibida.', 'error');
        const dispatch = !!byId('stepDispatch').checked;
        const rendicionId = byId('stepRendicion').value;
        if (!dispatch && !rendicionId) return toast('Seleccione la Rendición de cuentas (código y fecha de compra), o marque despacho directo.', 'error');
        const rendicion = (db.rendiciones || []).find(r => r.id === rendicionId);
        const date = byId('stepReceiveDate').value || todayISO();
        const period = date.slice(0, 7).replace('-', '');
        const scopeCode = o.scopeCode || 'GENERAL';
        const seq = (num(db.counters[`INGRESO:${scopeCode}:${period}`]) + 1);
        const preview = {
          type: 'INGRESO', format: 'FOR-ALM-01', date: new Date(date).toISOString(),
          number: `ING-${scopeCode}-${period}-${String(seq).padStart(4, '0')}`,
          workName: orderScopeLabel(o), docRef: `Pedido ${o.number}`,
          supplier: byId('stepSupplier').value.trim(),
          deliverer: byId('stepDeliverer').value.trim(), receiver: byId('stepReceiver').value.trim(),
          reason: `Llegada de pedido ${o.number}`, notes: byId('stepReceiveNotes').value.trim(),
          rendicionCode: rendicion?.code || '', purchaseDate: rendicion?.purchaseDate || '',
          destWarehouseId: o.warehouseId, createdBy: sessionResponsible(), createdAt: new Date().toISOString(),
          lines: lines.map(r => {
            const l = o.lines.find(x => x.itemId === r.itemId) || {};
            return { itemId: r.itemId, code: l.code, name: l.name, unit: l.unit, qty: r.qty, note: 'Llegada a ' + scopeCode };
          })
        };
        payload.lines = lines;
        payload.rendicionId = rendicionId;
        payload.dispatch = dispatch;
        payload.date = new Date(date).toISOString();
        payload.supplier = preview.supplier;
        payload.deliverer = preview.deliverer;
        payload.receiver = preview.receiver;
        payload.notes = preview.notes;
        payload.signature = getSignatureData('sigOrderReceive');
        payload.pdfBase64 = window.MLDocuments?.movement(preview) || '';
      } else if (action === 'cancel') {
        if (!confirm(`¿Anular el pedido ${o.number}? Se liberarán las reservas de stock.`)) return;
      }
      btn.disabled = true;
      const res = await window.MLApi.put(`/api/orders/${encodeURIComponent(id)}`, payload);
      await pullCloud(true);
      renderAll();
      openOrderSteps(id);
      toast(action === 'receive'
        ? `Llegada registrada: ${res.movement?.number || 'INGRESO'}${res.movement?.pdfAttachmentId ? ' · PDF archivado' : ''}.`
        : `Pedido ${res.order.number} actualizado: ${res.order.status}.`);
    } catch (err) { toast(err.message || 'No se pudo completar la acción.', 'error'); }
    finally { btn.disabled = false; }
  }

  // ---------- Reports / Kardex ----------
  let kardexItemsKey = '';
  function renderReports() {
    const itemSel = byId('kardexItem');
    const whSel = byId('kardexWarehouse');
    const prevWh = whSel.value;
    const itemsKey = `${db.items.length}:${db.items[0]?.id || ''}:${db.items[db.items.length - 1]?.id || ''}`;
    if (kardexItemsKey !== itemsKey) {
      const prevItem = itemSel.value;
      itemSel.innerHTML = db.items.slice().sort((a,b)=>a.code.localeCompare(b.code)).map(it => `<option value="${it.id}">${esc(it.code)} - ${esc(it.name)}</option>`).join('');
      if (prevItem && db.items.some(i=>i.id===prevItem)) itemSel.value = prevItem;
      kardexItemsKey = itemsKey;
    }
    whSel.innerHTML = `<option value="">Todos los almacenes</option>` + db.warehouses.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join('');
    if (prevWh) whSel.value = prevWh;
    renderKardex();

    const byWork = {};
    db.movements.filter(m => (m.type === 'SALIDA' || m.type === 'TRANSFERENCIA') && m.destWarehouseId).forEach(m => {
      const name = warehouseName(m.destWarehouseId);
      byWork[name] = (byWork[name] || 0) + m.lines.reduce((s,l)=>s+num(l.qty),0);
    });
    const workEntries = Object.entries(byWork).sort((a,b)=>b[1]-a[1]);
    byId('reportByWork').innerHTML = workEntries.length ? `<div class="mini-list">${workEntries.map(([k,v])=>`<div class="rowline"><span>${esc(k)}</span><strong>${esc(qtyFmt(v))}</strong></div>`).join('')}</div>` : '<div class="muted">Sin salidas registradas.</div>';

    const low = computeAlerts().slice(0,8);
    byId('reportLow').innerHTML = low.length ? `<div class="mini-list">${low.map(a=>`<div class="rowline"><span>${esc(a.code)} (${esc(a.warehouse)})</span><strong>${esc(qtyFmt(a.stock))}/${esc(qtyFmt(a.min))}</strong></div>`).join('')}</div>` : '<div class="muted">Sin alertas.</div>';

    const byStatus = {};
    db.assets.forEach(a => { byStatus[a.status] = (byStatus[a.status]||0)+1; });
    const stEntries = Object.entries(byStatus).sort((a,b)=>b[1]-a[1]);
    byId('reportAssets').innerHTML = stEntries.length ? `<div class="mini-list">${stEntries.map(([k,v])=>`<div class="rowline"><span>${esc(k)}</span><strong>${v}</strong></div>`).join('')}</div>` : '<div class="muted">Sin activos.</div>';
  }
  function renderKardex() {
    const itemId = byId('kardexItem').value;
    const whId = byId('kardexWarehouse').value;
    const it = getItem(itemId);
    const tbody = byId('tblKardex').querySelector('tbody');
    if (!it) { tbody.innerHTML = `<tr><td colspan="9" class="empty">Seleccione un ítem.</td></tr>`; byId('kardexSummary').innerHTML=''; return; }
    const relevant = [];
    db.movements.forEach(m => {
      m.lines.forEach(l => {
        if (l.itemId !== itemId) return;
        if (whId) {
          let entry = 0, exit = 0;
          if (m.type === 'INGRESO' && m.destWarehouseId === whId) entry = num(l.qty);
          else if (m.type === 'AJUSTE' && m.destWarehouseId === whId) { if (num(l.qty) >= 0) entry = num(l.qty); else exit = Math.abs(num(l.qty)); }
          else if ((m.type === 'SALIDA' || m.type === 'TRANSFERENCIA' || m.type === 'DEVOLUCION' || m.type === 'BAJA')) {
            if (m.originWarehouseId === whId) exit = num(l.qty);
            if (m.destWarehouseId === whId) entry = num(l.qty);
          }
          if (entry === 0 && exit === 0) return;
          relevant.push({ date: m.date, number: m.number, type: m.type, origin: originDisplay(m), dest: warehouseName(m.destWarehouseId), entry, exit, responsible: m.receiver || m.deliverer || '' });
        } else {
          let entry=0, exit=0;
          if (m.type === 'INGRESO') entry = num(l.qty);
          else if (m.type === 'AJUSTE') { if (num(l.qty) >= 0) entry = num(l.qty); else exit = Math.abs(num(l.qty)); }
          else { exit = num(l.qty); entry = (m.destWarehouseId ? num(l.qty) : 0); }
          relevant.push({ date: m.date, number: m.number, type: m.type, origin: originDisplay(m), dest: warehouseName(m.destWarehouseId), entry, exit, responsible: m.receiver || m.deliverer || '', global:true });
        }
      });
    });
    relevant.sort((a,b)=> new Date(a.date) - new Date(b.date));
    const currentStock = whId ? getStock(whId, itemId) : totalStock(itemId);
    const totalIn = relevant.reduce((s,r)=>s+r.entry,0);
    const totalOut = relevant.reduce((s,r)=>s+r.exit,0);
    let saldo = currentStock - (totalIn - totalOut);
    const openingRow = `<tr style="background:#fdf4f4">
      <td>-</td><td><strong>SALDO INICIAL</strong></td><td>Apertura</td>
      <td>-</td><td>-</td><td></td><td></td>
      <td><strong>${esc(qtyFmt(saldo))}</strong></td><td></td>
    </tr>`;
    const rowsHtml = relevant.map(r => {
      saldo = saldo + r.entry - r.exit;
      return `<tr>
        <td>${esc(fmtDate(r.date))}</td>
        <td><button class="action-link" data-open-receipt="${esc(getMovementIdByNumber(r.number))}">${esc(r.number)}</button></td>
        <td>${esc(r.type)}</td><td>${esc(r.origin)}</td><td>${esc(r.dest)}</td>
        <td>${r.entry ? esc(qtyFmt(r.entry)) : ''}</td>
        <td>${r.exit ? esc(qtyFmt(r.exit)) : ''}</td>
        <td><strong>${esc(qtyFmt(saldo))}</strong></td>
        <td>${esc(r.responsible)}</td>
      </tr>`;
    }).join('');
    tbody.innerHTML = openingRow + (rowsHtml || `<tr><td colspan="9" class="empty">Sin movimientos para este ítem/filtro.</td></tr>`);
    byId('kardexSummary').innerHTML = `
      <div class="kpill"><strong>Ítem:</strong> ${esc(it.code)} - ${esc(it.name)}</div>
      <div class="kpill"><strong>Unidad:</strong> ${esc(it.unit)}</div>
      <div class="kpill"><strong>Almacén:</strong> ${esc(whId ? warehouseName(whId) : 'Todos')}</div>
      <div class="kpill"><strong>Entradas:</strong> ${esc(qtyFmt(totalIn))}</div>
      <div class="kpill"><strong>Salidas:</strong> ${esc(qtyFmt(totalOut))}</div>
      <div class="kpill"><strong>Stock actual:</strong> ${esc(qtyFmt(currentStock))}</div>`;
  }
  function getMovementIdByNumber(number) { return db.movements.find(m => m.number === number)?.id || ''; }
  function printKardex() {
    const itemId = byId('kardexItem').value; const it = getItem(itemId);
    const whId = byId('kardexWarehouse').value;
    if (!it) return toast('Seleccione un ítem para imprimir el kardex.', 'error');
    renderKardex();
    const tableHTML = byId('tblKardex').outerHTML.replace('class="table"', 'class="receipt-table"');
    const html = `
      <div class="receipt-doc">
        <div class="receipt-top">
          ${companyHeaderHTML()}
          <div class="receipt-box">
            <div class="box-title">KARDEX DE ÍTEM</div>
            <div class="box-num">${esc(it.code)}</div>
            <div class="box-code">FOR-ALM-11</div>
          </div>
        </div>
        <div class="receipt-meta">
          <div class="meta-item"><span class="k">Ítem</span><span class="v">${esc(it.name)}</span></div>
          <div class="meta-item"><span class="k">Unidad</span><span class="v">${esc(it.unit)}</span></div>
          <div class="meta-item"><span class="k">Almacén</span><span class="v">${esc(whId ? warehouseName(whId) : 'Todos')}</span></div>
          <div class="meta-item"><span class="k">Emitido</span><span class="v">${esc(new Date().toLocaleString('es-BO'))}</span></div>
        </div>
        ${tableHTML}
        <div class="receipt-footer"><span>Kardex de movimientos y saldos</span><span>FOR-ALM-11 · ${esc((db.company && db.company.name) || COMPANY_NAME)}</span></div>
      </div>`;
    byId('receiptPrintArea').innerHTML = html;
    printModal('receiptModal', 'printing-receipt');
  }

  // ---------- Settings (almacenes automáticos, solo lectura) ----------
  function renderSettings() {
    const tbody = byId('tblWarehouses').querySelector('tbody');
    tbody.innerHTML = db.warehouses.map(w => `
      <tr>
        <td>${esc(w.name)}</td>
        <td>${esc(w.type)}</td>
        <td>${esc(w.project || scopeLabel(w.obraId || w.code) || '')}</td>
      </tr>`).join('') || `<tr><td colspan="3" class="empty">Sin almacenes.</td></tr>`;
    byId('companyName').value = db.company.name || COMPANY_NAME;
    byId('companyId').value = db.company.id || '';
    byId('companyAddress').value = db.company.address || '';
    byId('companyPrefix').value = db.company.prefix || COMPANY_PREFIX;
    byId('syncUrl').value = localStorage.getItem(SYNC_URL_KEY) || '';
  }
  function saveCompany(e) {
    e.preventDefault();
    db.company.name = byId('companyName').value.trim() || COMPANY_NAME;
    db.company.id = byId('companyId').value.trim();
    db.company.address = byId('companyAddress').value.trim();
    db.company.prefix = byId('companyPrefix').value.trim();
    saveDB(); renderAll(); toast('Configuración guardada.');
  }

  // ---------- Export / Import / Reset ----------
  function exportData() {
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `almacenes_backup_${todayISO()}.json`;
    a.click(); URL.revokeObjectURL(a.href);
    toast('Datos exportados.');
  }
  function importData(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = migrateDB(JSON.parse(reader.result));
        if (!data) throw new Error('Formato inválido');
        db = data;
        saveDB(); renderAll(); toast('Datos importados correctamente.');
      } catch (err) { console.error(err); toast('No se pudo importar el archivo JSON.', 'error'); }
    };
    reader.readAsText(file);
  }
  async function reloadFromServer() {
    if (!confirm('¿Descartar cambios locales pendientes y recargar desde la base de datos compartida?')) return;
    localStorage.removeItem(DB_KEY);
    const ok = await pullCloud(false);
    if (ok) { renderAll(); toast('Datos recargados desde el servidor.'); }
  }

  // ---------- Event Wiring ----------
  function on(id, ev, fn) { const el = byId(id); if (el) el.addEventListener(ev, fn); }
  function wireEvents() {
    qsa('#nav button').forEach(b => b.addEventListener('click', () => showView(b.dataset.view)));
    on('btnSaveSession', 'click', saveSessionFromUI);
    on('sessionWarehouse', 'change', () => {
      db.session.warehouseId = byId('sessionWarehouse').value;
      db.session.user = byId('sessionUser').value.trim() || db.session.user;
      db.session.role = byId('sessionRole').value;
      saveDB(); renderMovementSelectors(); toast('Almacén activo actualizado.');
    });
    on('quickNewIngreso', 'click', () => { showView('movements'); byId('movType').value = 'INGRESO'; clearMovementForm(); });
    on('quickNewSalida', 'click', () => { showView('movements'); byId('movType').value = 'SALIDA'; clearMovementForm(); });

    // Catálogo maestro
    on('btnNewItem', 'click', () => openItemModal());
    on('itemSearch', 'input', () => { itemsPage = 1; renderItems(); });
    on('itemCategoryFilter', 'change', () => { itemsPage = 1; renderItems(); });
    on('btnItemsPrev', 'click', () => { if (itemsPage > 1) { itemsPage--; renderItems(); } });
    on('btnItemsNext', 'click', () => { itemsPage++; renderItems(); });
    on('itemCategory', 'change', () => { if (!byId('itemId').value) byId('itemCode').value = nextItemCode(); });
    on('itemForm', 'submit', saveItem);
    on('manualPriceForm', 'submit', saveManualPrice);

    // Movimientos
    on('movType', 'change', () => { syncMovementTypeUI(); refreshLineItemOptions(); });
    on('movOrigin', 'change', () => { refreshLineItemOptions(); });
    on('movDest', 'change', () => { refreshLineItemOptions(); });
    on('btnAddLine', 'click', () => addLineRow());
    on('btnClearMovement', 'click', () => { clearMovementForm(); toast('Formulario limpiado.'); });
    on('movementForm', 'submit', submitMovement);
    on('btnPrintReceipt', 'click', printReceipt);

    // Comprobantes
    on('receiptWorkFilter', 'change', renderReceiptsTable);
    on('receiptMonthFilter', 'change', renderReceiptsTable);
    on('receiptTypeFilter', 'change', renderReceiptsTable);
    on('receiptSearch', 'input', renderReceiptsTable);
    on('btnExportReceipts', 'click', exportFilteredReceipts);
    on('btnClearReceiptFilters', 'click', () => {
      byId('receiptWorkFilter').value = '';
      byId('receiptMonthFilter').value = '';
      byId('receiptTypeFilter').value = '';
      byId('receiptSearch').value = '';
      renderReceiptsTable();
    });

    // Stock
    on('stockSearch', 'input', renderStock);
    on('stockWarehouseFilter', 'change', renderStock);
    on('stockCategoryFilter', 'change', renderStock);

    // Activos
    on('assetSearch', 'input', renderAssets);
    on('btnNewAsset', 'click', () => { clearAssetForm(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
    on('btnAssetClear', 'click', clearAssetForm);
    on('assetForm', 'submit', saveAsset);
    on('assetCategory', 'change', () => {
      if (!byId('assetId').value) {
        byId('assetCode').value = nextAssetCode(byId('assetCategory').value);
        if (!byId('assetLifeYears').value) byId('assetLifeYears').value = DEFAULT_LIFE_YEARS[byId('assetCategory').value] || '';
      }
    });
    on('assetDestType', 'change', syncAssetDestinationOptions);
    on('assetLocation', 'change', () => {
      const opt = byId('assetLocation').selectedOptions[0];
      if (opt) byId('assetDestType').value = ({ OBRA: 'OBRA', OFICINA: 'OFICINA' })[opt.dataset.type] || 'ALMACEN';
    });
    on('btnPrintAssetFicha', 'click', () => printModal('assetModal', 'printing-asset'));

    // Pedidos · Paso 1
    on('btnAddOrderLine', 'click', () => addOrderLine());
    on('btnNewCatalogItem', 'click', () => openNewOrderItemModal(byId('orderQuickSearch').value));
    on('newOrderItemForm', 'submit', saveNewCatalogItem);
    on('btnOrderClear', 'click', clearOrderForm);
    on('orderForm', 'submit', saveOrder);
    on('orderOrigin', 'change', syncOrderOriginUI);
    on('orderWork', 'change', refreshOrderLineOptions);
    on('orderWorkFilter', 'change', renderOrders);
    on('btnPrintOrder', 'click', () => printModal('orderModal', 'printing-order'));
    on('orderQuickSearch', 'input', renderOrderSuggestions);
    on('orderQuickSearch', 'keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const sug = byId('orderSuggestions').querySelector('[data-sug]');
        const neu = byId('orderSuggestions').querySelector('[data-new-item]');
        if (sug) addQuickSuggestion(Number(sug.dataset.sug));
        else if (neu) openNewOrderItemModal(neu.dataset.newItem);
      } else if (e.key === 'Escape') byId('orderSuggestions').classList.add('hidden');
    });
    on('orderSuggestions', 'click', e => {
      const item = e.target.closest('[data-sug]');
      if (item) return addQuickSuggestion(Number(item.dataset.sug));
      const neu = e.target.closest('[data-new-item]');
      if (neu) openNewOrderItemModal(neu.dataset.newItem);
    });

    // Reportes
    on('kardexItem', 'change', renderKardex);
    on('kardexWarehouse', 'change', renderKardex);
    on('btnPrintKardex', 'click', printKardex);

    // Configuración / sync
    on('companyForm', 'submit', saveCompany);
    on('btnSaveSyncUrl', 'click', () => {
      localStorage.setItem(SYNC_URL_KEY, byId('syncUrl').value.trim());
      toast('URL de la API guardada.');
      pullCloud(false);
    });
    on('btnSyncNow', 'click', async () => {
      if (await pullCloud(false)) await pushCloud();
      renderSettings();
    });

    // Datos
    on('btnExport', 'click', exportData);
    on('importFile', 'change', e => { importData(e.target.files[0]); e.target.value = ''; });
    on('btnReloadServer', 'click', reloadFromServer);

    // Delegated actions (incluye controles creados dinámicamente)
    document.addEventListener('click', async (e) => {
      const t = e.target;
      const close = t.closest('[data-close-modal]'); if (close) return closeModal(close.dataset.closeModal);
      const clearSig = t.closest('[data-clear-sig]'); if (clearSig) return clearSignature(clearSig.dataset.clearSig);
      const sug = t.closest('[data-sug]'); if (sug) return addQuickSuggestion(Number(sug.dataset.sug));
      const open = t.closest('[data-open-receipt]'); if (open) return openReceipt(open.dataset.openReceipt);
      const priceOfItem = t.closest('[data-price-of-item]'); if (priceOfItem) return openPriceModal(priceOfItem.dataset.priceOfItem);
      const editItem = t.closest('[data-edit-item]'); if (editItem) return openItemModal(editItem.dataset.editItem);
      const delItem = t.closest('[data-del-item]'); if (delItem) return deleteItem(delItem.dataset.delItem);
      const ficha = t.closest('[data-ficha-asset]'); if (ficha) return openAssetFicha(ficha.dataset.fichaAsset);
      const editAssetBtn = t.closest('[data-edit-asset]'); if (editAssetBtn) return editAsset(editAssetBtn.dataset.editAsset);
      const delAsset = t.closest('[data-del-asset]'); if (delAsset) return deleteAsset(delAsset.dataset.delAsset);
      const steps = t.closest('[data-order-steps]'); if (steps) return openOrderSteps(steps.dataset.orderSteps);
      const viewOrdBtn = t.closest('[data-view-order]'); if (viewOrdBtn) return viewOrder(viewOrdBtn.dataset.viewOrder);
      const actionBtn = t.closest('[data-order-action]'); if (actionBtn) return orderAction(actionBtn.dataset.orderAction, actionBtn.dataset.orderId, actionBtn);
    });
    qsa('.modal').forEach(m => m.addEventListener('click', e => { if (e.target === m) m.classList.add('hidden'); }));
  }

function setupImpersonation() {
    const box = byId('impersonationBox');
    const sel = byId('impersonateRoleSelect');
    const btn = byId('btnImpersonate');
    const stop = byId('btnStopImpersonate');
    const status = byId('impersonationStatus');
    if (!box || !window.MLAuth) return;
    const isDev = window.MLAuth.isDev && window.MLAuth.isDev();
    box.classList.toggle('hidden', !isDev);
    const devActions = byId('devDataActions');
    if (devActions) devActions.style.display = isDev ? 'flex' : 'none';
    if (!isDev) return;
    const roles = (db.roles || []).filter(r => r.id !== 'ROL_DEV');
    sel.innerHTML = '<option value="">-- Seleccionar rol para ver como --</option>' + roles.map(r => '<option value="' + esc(r.id) + '">' + esc(r.name) + '</option>').join('');
    const imp = window.MLAuth.impersonating();
    if (imp) { sel.value = imp.roleId || ''; status.textContent = 'Modo prueba activo: ' + (imp.label||''); stop.classList.remove('hidden'); }
    btn.onclick = () => {
      const roleId = sel.value; const role = roles.find(r=>r.id===roleId);
      if (!role) return toast('Seleccione un rol.', 'error');
      window.MLAuth.setImpersonation({ roleId: role.id, role: role, label: role.name });
      toast('Viendo como: ' + role.name); location.reload();
    };
    stop.onclick = () => { window.MLAuth.setImpersonation(null); toast('Volviste a tu rol real.'); location.reload(); };
  }  // ---------- Init ----------
  async function init() {
    setupSignature('sigDeliver');
    setupSignature('sigReceive');
    const session = window.MLAuth ? await window.MLAuth.verify() : null;
    if (!session && window.location.pathname !== '/' && !window.location.pathname.endsWith('/login.html')) return;
    const u = byId('authUserName'); if (u) u.textContent = (window.MLAuth?.user()?.fullName || window.MLAuth?.user()?.username || 'Usuario');
    const r = byId('authUserRole'); if (r) r.textContent = (window.MLAuth?.role()?.name || '') + (window.MLAuth?.impersonating?.() ? ' (modo prueba)' : '');
    const lo = byId('btnLogout'); if (lo) lo.onclick = async () => { try { await window.MLApi.post('/api/auth/logout', {}); } catch(e){} window.MLAuth?.clear(); window.MLAuth?.setImpersonation?.(null); location.href = 'login.html'; };
    window.MLPermissions?.applyToNav();
    wireEvents();
    clearAssetForm();
    addLineRow();
    addOrderLine();
    renderAll();
    setupImpersonation();
    setupDemoActions();
    const lastView = db.session.lastView;
    if (lastView && views.includes(lastView) && (!window.MLPermissions || window.MLPermissions.canView(lastView))) showView(lastView); else window.MLApp.__pendingFirstView = 'dashboard';
    setInterval(updateClock, 30000);
    await pullCloud(true);
    renderAll();
    setupImpersonation();
    lastDBSnapshot = snapshotForAudit();
    if (window.MLApp.__pendingFirstView) { showView(window.MLApp.__pendingFirstView); delete window.MLApp.__pendingFirstView; }
    window.MLApi?.startRealtime(notifyRealtime);
  }
  document.addEventListener('DOMContentLoaded', init);
})();

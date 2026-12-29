/* Control de Almacenes - MORALES LARRAZABAL M.L. CONSULTORÍA Y CONSTRUCCIONES S.R.L.
   Persistencia: localStorage + sincronización opcional con API/BD (server.js).
*/
(function () {
  'use strict';

  const DB_KEY = 'almacenes_cicec_db_v1'; // se conserva la clave para no perder datos existentes
  const COMPANY_NAME = 'MORALES LARRAZABAL M.L. CONSULTORÍA Y CONSTRUCCIONES S.R.L.';
  const COMPANY_PREFIX = 'ML';
  const CATEGORIES = [
    'Materiales de construcción',
    'Herramientas y equipos',
    'Maquinaria pesada',
    'Vehículos livianos',
    'EPPs',
    'Material de escritorio'
  ];
  const CATEGORY_PREFIX = {
    'Materiales de construcción': 'MC',
    'Herramientas y equipos': 'HER',
    'Maquinaria pesada': 'MAQ',
    'Vehículos livianos': 'VEH',
    'EPPs': 'EPP',
    'Material de escritorio': 'ESC'
  };
  const DEFAULT_LIFE_YEARS = {
    'Herramientas y equipos': 8,
    'Maquinaria pesada': 15,
    'Vehículos livianos': 10
  };
  const MATERIAL_BASE = window.MATERIAL_BASE || { groups: {}, items: [] };
  const PRICE_REF = window.MATERIALES_ABRIL_2023 || { title: 'MATERIALES ABRIL 2023', period: '2023-04', items: [] };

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
  function nextItemCode(category, excludeId = '') {
    const prefix = CATEGORY_PREFIX[category] || 'ML';
    return nextCode(prefix, db.items.filter(it => it.id !== excludeId).map(it => it.code));
  }
  function nextAssetCode(category, excludeId = '') {
    const prefix = CATEGORY_PREFIX[category] || 'ACT';
    return nextCode(prefix, [...db.assets, ...db.items].filter(a => a.id !== excludeId).map(a => a.code));
  }

  // ---------- Seed data ----------
  function i(code, name, category, unit, minStock, location) {
    return { id: uid(), code, name, category, unit, minStock: num(minStock), location: location || '', notes: '', active: true };
  }
  function seedDB() {
    const whGeneral = { id: uid(), name: 'Almacén General ML', type: 'GENERAL', project: 'Oficina Central' };
    const whObra1 = { id: uid(), name: 'Almacén Obra ML', type: 'OBRA', project: 'Obra ML' };
    const whObra2 = { id: uid(), name: 'Almacén Obra Externa', type: 'OBRA', project: 'Otra obra' };
    const warehouses = [whGeneral, whObra1, whObra2];

    const items = [
      i('A001-MC', 'Abrazadera metálica', 'Materiales de construcción', 'PZA', 10, 'Rack MC-A'),
      i('A018-MC', 'Alambre de amarre', 'Materiales de construcción', 'KG', 50, 'Rack MC-A'),
      i('C015-MC', 'Cemento Portland', 'Materiales de construcción', 'BOLSA', 30, 'Patio'),
      i('L001-MC', 'Ladrillo 6 huecos big', 'Materiales de construcción', 'PZA', 1000, 'Patio'),
      i('E004-MC', 'Estuco', 'Materiales de construcción', 'KG', 10, 'Rack MC-E'),
      i('M002-MC', 'Malla olímpica galvanizada', 'Materiales de construcción', 'ROLLO', 5, 'Patio'),
      i('D001-MC', 'Disco de corte 9"', 'Materiales de construcción', 'PZA', 20, 'Rack MC-D'),
      i('HER-001', 'Carretilla', 'Herramientas y equipos', 'PZA', 2, 'Área herramientas'),
      i('HER-002', 'Mezcladora de concreto', 'Herramientas y equipos', 'PZA', 1, 'Área equipos'),
      i('HER-003', 'Taladro percutor', 'Herramientas y equipos', 'PZA', 2, 'Área herramientas'),
      i('MAQ-001', 'Retroexcavadora', 'Maquinaria pesada', 'UNIDAD', 0, 'Patio maquinaria'),
      i('MAQ-002', 'Volqueta', 'Maquinaria pesada', 'UNIDAD', 0, 'Patio maquinaria'),
      i('VEH-001', 'Camioneta 4x4', 'Vehículos livianos', 'UNIDAD', 0, 'Garaje'),
      i('B002-EPP', 'Botín talla 39', 'EPPs', 'PAR', 5, 'Almacén EPP'),
      i('B005-EPP', 'Botín talla 42', 'EPPs', 'PAR', 5, 'Almacén EPP'),
      i('C001-EPP', 'Casco de seguridad', 'EPPs', 'PZA', 10, 'Almacén EPP'),
      i('G001-EPP', 'Guantes de cuero', 'EPPs', 'PAR', 20, 'Almacén EPP'),
      i('A001-ESC', 'Archivador con palanca', 'Material de escritorio', 'PZA', 5, 'Oficina'),
      i('A002-ESC', 'Archivador amarillo', 'Material de escritorio', 'PZA', 5, 'Oficina'),
      i('B001-ESC', 'Bolígrafos', 'Material de escritorio', 'PZA', 10, 'Oficina'),
      i('P001-ESC', 'Resma papel bond carta', 'Material de escritorio', 'PAQUETE', 5, 'Oficina')
    ];

    const assets = [
      { id: uid(), code: 'MAQ-001', name: 'Retroexcavadora', category: 'Maquinaria pesada', brand: 'Caterpillar', model: '420F', serial: 'CAT420F-001', destType: 'OBRA', location: whObra1.id, custodian: 'Carlos Seborga', status: 'En obra', acquisitionDate: '2024-03-15', lifeYears: 15, meter: 3200, lifeMeter: 18000, nextMaint: '2026-02-15', condition: 'Operativa en obra. Revisar sistema hidráulico y mordentes.', notes: 'Uso continuado en movimiento de tierras.', maintPlan: 'Cambio de aceite cada 250 horas. Revisión general mensual.' },
      { id: uid(), code: 'MAQ-002', name: 'Volqueta', category: 'Maquinaria pesada', brand: 'Hino', model: 'GH', serial: 'PLACA-4814ARK', destType: 'OBRA', location: whObra1.id, custodian: 'Sergio Espejo', status: 'En obra', acquisitionDate: '2023-08-10', lifeYears: 15, meter: 74000, lifeMeter: 350000, nextMaint: '2026-01-30', condition: 'En operación en obra; frenos y neumáticos en revisión periódica.', notes: 'Asignada a transporte de material de obra.', maintPlan: 'Cambio aceite cada 5000 km. Revisión frenos mensual.' },
      { id: uid(), code: 'VEH-001', name: 'Camioneta 4x4', category: 'Vehículos livianos', brand: 'Toyota', model: 'Hilux', serial: 'PLACA-TBD', destType: 'OFICINA', location: whGeneral.id, custodian: 'Logística', status: 'Operativo', acquisitionDate: '2025-01-20', lifeYears: 10, meter: 18500, lifeMeter: 250000, nextMaint: '2026-03-01', condition: 'Buen estado general; uso en supervisión y logística.', notes: 'Uso logística y supervisión.', maintPlan: 'Servicio cada 5000 km.' },
      { id: uid(), code: 'HER-002', name: 'Mezcladora de concreto', category: 'Herramientas y equipos', brand: 'Menegotti', model: '400L', serial: 'MZ-400-02', destType: 'OBRA', location: whObra1.id, custodian: 'Encargado obra', status: 'En obra', acquisitionDate: '2024-06-01', lifeYears: 8, meter: 0, lifeMeter: 0, nextMaint: '2026-02-10', condition: 'Funcional; revisar rodamiento y tambor.', notes: 'Revisar rodamiento.', maintPlan: 'Engrase semanal. Revisión eléctrica mensual.' }
    ];

    const stock = {};
    function setStock(whId, itemId, qty) { stock[`${whId}__${itemId}`] = num(qty); }
    [25,120,45,2500,6,22,330,5,0,3,0,0,0,4,1,5,16,30,8,20,4].forEach((q, idx) => { if (q) setStock(whGeneral.id, items[idx].id, q); });
    setStock(whObra1.id, items[2].id, 12);
    setStock(whObra1.id, items[3].id, 800);
    setStock(whObra1.id, items[15].id, 6);
    setStock(whObra1.id, items[16].id, 10);

    const movements = [{
      id: uid(),
      type: 'INGRESO',
      number: 'ING-000001',
      format: 'FOR-ALM-01',
      date: new Date().toISOString(),
      originWarehouseId: '',
      destWarehouseId: whGeneral.id,
      docRef: 'Saldo inicial migrado',
      supplier: 'Inventario CICEC 2026',
      deliverer: 'Sistema',
      receiver: 'Encargado Almacén',
      reason: 'Carga inicial de inventario',
      notes: 'Saldo inicial de referencia para demostración del sistema.',
      delivererSig: '', receiverSig: '', status: 'Emitido',
      createdBy: 'Administrador', createdAt: new Date().toISOString(),
      lines: [
        { itemId: items[2].id, code: items[2].code, name: items[2].name, unit: items[2].unit, qty: 45, note: 'Saldo inicial' },
        { itemId: items[3].id, code: items[3].code, name: items[3].name, unit: items[3].unit, qty: 2500, note: 'Saldo inicial' }
      ]
    }];

    return {
      version: 2,
      company: { name: COMPANY_NAME, id: '', address: 'Bolivia', prefix: COMPANY_PREFIX },
      session: { user: 'Administrador', role: 'Administrador', warehouseId: whGeneral.id },
      counters: { INGRESO: 1, SALIDA: 0, TRANSFERENCIA: 0, DEVOLUCION: 0, AJUSTE: 0, PEDIDO: 0 },
      warehouses, items, stock, movements, assets, orders: [], priceHistory: [], priceLinks: {},
      revision: 0
    };
  }

  // ---------- Persistence & Cloud Sync ----------
  function migrateDB(data) {
    if (!data || !Array.isArray(data.items) || !Array.isArray(data.warehouses)) return null;
    data.company = data.company || {};
    if (!data.company.name || /CICEC|Empresa Constructora/i.test(data.company.name)) data.company.name = COMPANY_NAME;
    if (!data.company.prefix || /CICEC/i.test(data.company.prefix)) data.company.prefix = COMPANY_PREFIX;
    data.counters = data.counters || { INGRESO: 0, SALIDA: 0, TRANSFERENCIA: 0, DEVOLUCION: 0, AJUSTE: 0, PEDIDO: 0 };
    data.assets = data.assets || [];
    data.orders = data.orders || [];
    data.priceHistory = data.priceHistory || [];
    data.priceLinks = data.priceLinks || {};
    data.stock = data.stock || {};
    data.movements = data.movements || [];
    data.obras = data.obras || [];
    data.workFolders = data.workFolders || [];
    data.attachments = data.attachments || [];
    data.payments = data.payments || [];
    data.session = data.session || { user: 'Administrador', role: 'Administrador' };
    data.version = 3;
    data.movements.forEach(m => {
      m.period = String(m.date || '').slice(0, 7);
      const dest = data.warehouses.find(w => w.id === m.destWarehouseId);
      const orig = data.warehouses.find(w => w.id === m.originWarehouseId);
      const work = (dest && dest.type === 'OBRA') ? dest : (orig && orig.type === 'OBRA') ? orig : (dest || orig);
      m.workId = work ? work.id : '';
      m.workName = work ? work.name : 'Sin obra';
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
    sessionResponsible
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
      const serverEmpty = !incoming.warehouses.length && !incoming.items.length;
      const localHasData = Array.isArray(db.warehouses) && db.warehouses.length > 0;
      syncEnabled = true;
      if (serverEmpty && localHasData) {
        // Primer arranque con API vacía: publicar la BD inicial (seed o importación local)
        localStorage.setItem(DB_KEY, JSON.stringify(db));
        setSyncStatus(`BD compartida conectada · rev. ${payload.revision}`, true);
        await pushCloud();
        return true;
      }
      if (num(payload.revision) > localRev || !localStorage.getItem(DB_KEY)) {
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
  function stockKey(whId, itemId) { return `${whId}__${itemId}`; }
  function getStock(whId, itemId) { return num(db.stock[stockKey(whId, itemId)]); }
  function setStock(whId, itemId, qty) { db.stock[stockKey(whId, itemId)] = Math.round((num(qty) + Number.EPSILON) * 100) / 100; }
  function addStock(whId, itemId, delta) { setStock(whId, itemId, getStock(whId, itemId) + num(delta)); }
  function totalStock(itemId) { return db.warehouses.reduce((sum, w) => sum + getStock(w.id, itemId), 0); }

  function inferWorkId(m) {
    const dest = getWarehouse(m.destWarehouseId);
    const orig = getWarehouse(m.originWarehouseId);
    if (dest && dest.type === 'OBRA') return dest.id;
    if (orig && orig.type === 'OBRA') return orig.id;
    return dest?.id || orig?.id || '';
  }
  function indexMovement(m) {
    m.period = String(m.date || '').slice(0, 7);
    m.workId = inferWorkId(m);
    m.workName = m.workId ? warehouseName(m.workId) : 'Sin obra';
    return m;
  }
  function nextNumber(type) {
    db.counters[type] = num(db.counters[type]) + 1;
    const n = String(db.counters[type]).padStart(6, '0');
    const prefixMap = { INGRESO: 'ING', SALIDA: 'SAL', TRANSFERENCIA: 'TRF', DEVOLUCION: 'DEV', AJUSTE: 'AJU', PEDIDO: 'PED' };
    return `${prefixMap[type] || type}-${n}`;
  }
  function formatFor(type) {
    return ({ INGRESO: 'FOR-ALM-01', SALIDA: 'FOR-ALM-02', TRANSFERENCIA: 'FOR-ALM-02', DEVOLUCION: 'FOR-ALM-05', AJUSTE: 'FOR-ALM-12' })[type] || 'FOR-ALM';
  }

  // Material Base helpers
  function matchWarehouseItem(code, name) {
    const c = String(code || '').trim().toLowerCase();
    let found = db.items.find(it => String(it.code).toLowerCase() === c);
    if (found) return found;
    const n = norm(name);
    if (n && n !== '---') found = db.items.find(it => norm(it.name) === n);
    return found || null;
  }
  function baseGroupsMap() {
    const groups = MATERIAL_BASE.groups || {};
    const byName = {};
    Object.values(groups).forEach(g => { byName[norm(g)] = g; });
    return byName;
  }

  // ---------- Registro de precios (MATERIALES ABRIL 2023 + precios vigentes manuales) ----------
  let PRICE_INDEX = null;
  function priceIndex() {
    if (PRICE_INDEX) return PRICE_INDEX;
    const byName = new Map(), byId = new Map();
    const baseByName = new Map();
    (MATERIAL_BASE.items || []).forEach(b => { const k = norm(b.name); if (k && !baseByName.has(k)) baseByName.set(k, b); });
    (PRICE_REF.items || []).forEach(r => {
      byId.set(String(r.id), r);
      const k = norm(r.name);
      if (!k) return;
      if (!byName.has(k)) byName.set(k, []);
      byName.get(k).push(r);
    });
    PRICE_INDEX = { byName, byId, baseByName };
    return PRICE_INDEX;
  }
  function priceCandidatesFor(nameOrItem) {
    const name = typeof nameOrItem === 'string' ? nameOrItem : (nameOrItem?.name || '');
    const k = norm(name);
    return k ? (priceIndex().byName.get(k) || []) : [];
  }
  function latestManualPrice(itemId) {
    if (!itemId) return null;
    return (db.priceHistory || []).filter(p => p.itemId === itemId).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0] || null;
  }
  function matchedRefForItem(it) {
    if (!it) return null;
    if (it.priceRefId && priceIndex().byId.has(String(it.priceRefId))) return priceIndex().byId.get(String(it.priceRefId));
    return priceCandidatesFor(it)[0] || null;
  }
  function extractRefToItem(refId) {
    const ref = priceIndex().byId.get(String(refId));
    if (!ref) return toast('Registro referencial no encontrado.', 'error');
    let it = db.items.find(x => x.priceRefId === String(refId) || norm(x.name) === norm(ref.name));
    if (it) {
      db.priceLinks[String(refId)] = it.id;
      toast(`El insumo ya está en el maestro con código ${it.code}.`);
      return it;
    }
    const base = priceIndex().baseByName.get(norm(ref.name));
    it = {
      id: uid(),
      code: nextItemCode('Materiales de construcción'),
      name: ref.name,
      category: 'Materiales de construcción',
      unit: ref.unit || base?.unit || 'PZA',
      minStock: 0,
      location: '',
      notes: `Extraído de ${PRICE_REF.title || 'MATERIALES ABRIL 2023'} (ID ${ref.id}). Precio histórico de referencia: Bs. ${moneyFmt(ref.price)}.`,
      baseCode: base?.code || '',
      priceRefId: String(ref.id),
      refPrice: num(ref.price),
      refPeriod: PRICE_REF.period || '2023-04',
      active: true
    };
    db.items.push(it);
    db.priceLinks[String(ref.id)] = it.id;
    saveDB(); renderAll();
    toast(`Insumo incorporado al catálogo maestro con código ${it.code}.`);
    return it;
  }
  function renderPriceRefTable() {
    const tbody = byId('tblPriceRef')?.querySelector('tbody');
    if (!tbody) return;
    const all = PRICE_REF.items || [];
    byId('priceCountBadge').textContent = all.length;
    const q = norm(byId('priceSearch').value);
    const filtered = (q ? all.filter(r => norm(r.name).includes(q) || String(r.id).includes(q)) : all.slice(0, 120));
    const limit = filtered.slice(0, 150);
    tbody.innerHTML = limit.length ? limit.map(r => {
      const linkedId = db.priceLinks[String(r.id)] || (db.items.find(x => norm(x.name) === norm(r.name))?.id || '');
      const current = latestManualPrice(linkedId);
      return `<tr>
        <td>${esc(r.id)}</td>
        <td>${esc(r.name)}</td>
        <td>${esc(r.unit)}</td>
        <td style="text-align:right">Bs. ${moneyFmt(r.price)}</td>
        <td style="text-align:right">${current ? `<strong>Bs. ${moneyFmt(current.price)}</strong>` : '<span class="muted">Sin registrar</span>'}</td>
        <td>${current ? `${dash(current.supplier)} · ${esc(fmtDateShort(current.date))}` : '-'}</td>
        <td class="actions-cell">
          <button class="action-link" data-price-item="${esc(r.id)}">Precios</button>
          <button class="action-link" data-extract-ref="${esc(r.id)}">Extraer a maestro</button>
        </td>
      </tr>`;
    }).join('') : `<tr><td colspan="7" class="empty">No hay coincidencias en el listado de abril 2023.</td></tr>`;
    if (q || all.length > limit.length) {
      tbody.insertAdjacentHTML('beforeend', `<tr><td colspan="7" class="muted small-note">Mostrando ${limit.length} de ${filtered.length} registros${q ? '' : ' (escriba en la búsqueda para filtrar los 6.709)'}</td></tr>`);
    }
  }
  function openPriceModal(itemId = null, refId = null) {
    let ref = refId ? priceIndex().byId.get(String(refId)) : null;
    if (!itemId && ref) itemId = (db.items.find(x => x.priceRefId === String(ref.id)) || db.items.find(x => norm(x.name) === norm(ref.name)) || {}).id || '';
    const it = itemId ? getItem(itemId) : null;
    if (!ref) ref = it ? matchedRefForItem(it) : null;
    const candidates = (it ? priceCandidatesFor(it) : (ref ? [ref] : []));
    byId('priceItemId').value = it?.id || '';
    byId('priceRefId').value = ref?.id || '';
    byId('priceItemHeader').innerHTML = it
      ? `<strong>${esc(it.code)} · ${esc(it.name)}</strong> (${esc(it.unit)})`
      : (ref ? `<strong>Referencia abril 2023 · ID ${esc(ref.id)}</strong>: ${esc(ref.name)} (${esc(ref.unit)}) — Bs. ${moneyFmt(ref.price)}` : 'Registro de precios');
    const current = it ? latestManualPrice(it.id) : null;
    byId('priceValue').value = current?.price ?? '';
    byId('priceSupplier').value = current?.supplier || '';
    byId('priceDate').value = current?.date || todayISO();
    byId('priceDoc').value = current?.doc || '';
    byId('priceNotes').value = current?.notes || '';
    byId('priceCandidates').innerHTML = candidates.length ? `<table class="table"><thead><tr><th>ID</th><th>Descripción (abril 2023)</th><th>U.M.</th><th>Precio 2023</th><th>Acción</th></tr></thead><tbody>` + candidates.slice(0, 12).map(c => `<tr><td>${esc(c.id)}</td><td>${esc(c.name)}</td><td>${esc(c.unit)}</td><td style="text-align:right">Bs. ${moneyFmt(c.price)}</td><td><button class="action-link" data-extract-ref="${esc(c.id)}">Extraer a maestro</button></td></tr>`).join('') + `</tbody></table>` : `<p class="muted small-note">Sin coincidencias por nombre en MATERIALES-ABRIL-2023.</p>`;
    const hist = it ? (db.priceHistory || []).filter(p => p.itemId === it.id).sort((a,b)=>String(b.date||'').localeCompare(String(a.date||''))) : [];
    byId('priceHistoryList').innerHTML = hist.length ? `<table class="table"><thead><tr><th>Fecha</th><th>Precio vigente</th><th>Proveedor</th><th>Documento</th><th>Obs.</th></tr></thead><tbody>` + hist.map(h => `<tr><td>${esc(fmtDateShort(h.date))}</td><td style="text-align:right"><strong>Bs. ${moneyFmt(h.price)}</strong></td><td>${dash(h.supplier)}</td><td>${dash(h.doc)}</td><td>${dash(h.notes)}</td></tr>`).join('') + `</tbody></table>` : `<p class="muted small-note">Aún no se registra un precio vigente manual para este insumo.</p>`;
    byId('priceModal').classList.remove('hidden');
  }
  function saveManualPrice(e) {
    e.preventDefault();
    let itemId = byId('priceItemId').value;
    const refId = byId('priceRefId').value;
    if (!itemId && refId) { const created = extractRefToItem(refId); if (!created) return; itemId = created.id; }
    if (!itemId) return toast('Seleccione un insumo del catálogo o extraiga uno del listado de abril 2023.', 'error');
    db.priceHistory = db.priceHistory || [];
    db.priceHistory.push({
      id: uid(), itemId, refId,
      price: num(byId('priceValue').value),
      supplier: byId('priceSupplier').value.trim(),
      date: byId('priceDate').value || todayISO(),
      doc: byId('priceDoc').value.trim(),
      notes: byId('priceNotes').value.trim(),
      createdBy: sessionResponsible(),
      createdAt: new Date().toISOString()
    });
    saveDB(); renderAll(); openPriceModal(itemId, refId);
    toast('Precio vigente registrado manualmente.');
  }

  // ---------- Navigation / UI ----------
  const views = ['dashboard','items','movements','receipts','stock','assets','orders','rendiciones','archivos','obras','reports','admin','settings'];
  const viewMeta = {
    dashboard: ['Dashboard', 'Resumen general de almacenes y movimientos.'],
    items: ['Base de datos de ítems', 'Catálogo maestro con codificación automática y registro de precios referenciales (abril 2023) / vigentes.'],
    movements: ['Ingresos / Salidas', 'Registro de comprobantes con actualización de stock y kardex en tiempo real.'],
    receipts: ['Comprobantes', 'Consulta rápida por obra y mes, con impresión de comprobantes firmados.'],
    stock: ['Stock por almacén', 'Existencias actuales por almacén general y obras.'],
    assets: ['Activos / Fichas', 'Herramientas, equipos, maquinaria pesada y vehículos con destino obra/oficina y tiempo de vida.'],
    orders: ['Pedidos · Compras · Rendición', 'FOR-ALM-04 por obra u oficina: búsqueda rápida, pegado desde Excel y material NUEVO.'],
    rendiciones: ['Rendiciones y pagos', 'Control de pagos a proveedores y personal con facturas y comprobantes digitales de respaldo.'],
    archivos: ['Carpetas y respaldos', 'Carpetas automáticas por obra y archivo de facturas / comprobantes de pago.'],
    obras: ['Obras en desarrollo', 'Registro de obras con ubicación compartible, mapa y creación automática de almacén y carpetas.'],
    reports: ['Reportes / Kardex', 'Kardex por ítem, alertas y resumen para decisiones.'],
    admin: ['Usuarios, Roles y Auditoría', 'Gestión de usuarios, cargos, roles, permisos y registro de cambios en tiempo real.'],
    settings: ['Configuración', 'Obras, almacenes, datos de empresa y sincronización con base de datos.']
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
    renderPriceRefTable();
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
        <td>${esc(warehouseName(m.originWarehouseId))}</td>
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
    const map = { INGRESO:'ok', SALIDA:'warn', TRANSFERENCIA:'info', DEVOLUCION:'info', AJUSTE:'bad' };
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

  // ---------- Items ----------
  function renderItems() {
    const catSel = byId('itemCategoryFilter');
    const selected = catSel.value || '';
    catSel.innerHTML = `<option value="">Todas las categorías</option>` + CATEGORIES.map(c => `<option ${c===selected?'selected':''}>${esc(c)}</option>`).join('');
    const q = (byId('itemSearch').value || '').toLowerCase().trim();
    const cat = catSel.value;
    const tbody = byId('tblItems').querySelector('tbody');
    const rows = db.items.filter(it => {
      const matchQ = !q || [it.code,it.name,it.category,it.unit,it.location,it.baseCode].join(' ').toLowerCase().includes(q);
      const matchCat = !cat || it.category === cat;
      return matchQ && matchCat;
    }).sort((a,b)=> a.category.localeCompare(b.category) || a.code.localeCompare(b.code));
    tbody.innerHTML = rows.length ? rows.map(it => {
      const total = totalStock(it.id);
      const min = num(it.minStock);
      const st = min > 0 && total <= min ? statusPill(total <= 0 ? 'Agotado' : 'Bajo mínimo', total <= 0 ? 'bad':'warn') : statusPill('OK','ok');
      const manual = latestManualPrice(it.id);
      const ref = matchedRefForItem(it);
      const priceCell = manual
        ? `<strong>Bs. ${moneyFmt(manual.price)}</strong><div class="muted" style="font-size:10px">Vigente · ${esc(fmtDateShort(manual.date))}</div>`
        : (ref ? `<span class="muted">Bs. ${moneyFmt(ref.price)}</span><div class="muted" style="font-size:10px">Ref. abril 2023</div>` : '<span class="muted">Sin precio</span>');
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
  }
  function openItemModal(itemId = null) {
    const it = itemId ? getItem(itemId) : null;
    const cat = it?.category || CATEGORIES[0];
    byId('itemModalTitle').textContent = it ? 'Editar ítem' : 'Nuevo ítem (código automático)';
    byId('itemId').value = it?.id || '';
    byId('itemCategory').value = cat;
    byId('itemCode').value = it?.code || nextItemCode(cat);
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
    const category = byId('itemCategory').value;
    const data = {
      code: byId('itemCode').value.trim() || nextItemCode(category, id),
      category,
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
    else { db.items.push({ id: uid(), ...data }); toast(`Ítem creado con código ${data.code}.`); }
    saveDB(); closeModal('itemModal'); renderAll();
  }
  function deleteItem(id) {
    const it = getItem(id); if (!it) return;
    const used = db.movements.some(m => m.lines.some(l => l.itemId === id));
    if (used) { toast('No se puede eliminar: el ítem tiene movimientos. Puede editarlo.', 'error'); return; }
    if (!confirm(`¿Eliminar ítem ${it.code} - ${it.name}?`)) return;
    db.items = db.items.filter(x => x.id !== id);
    Object.keys(db.stock).forEach(k => { if (k.endsWith('__'+id)) delete db.stock[k]; });
    saveDB(); renderAll(); toast('Ítem eliminado.');
  }

  // ---------- Movements ----------
  function renderMovementSelectors() {
    const origin = byId('movOrigin');
    const dest = byId('movDest');
    const whOptions = db.warehouses.map(w => `<option value="${w.id}">${esc(w.name)} (${esc(w.type)})</option>`).join('');
    origin.innerHTML = `<option value="">-- Seleccionar --</option>` + whOptions + `<option value="EXTERNAL">Proveedor / Externo</option>`;
    dest.innerHTML = `<option value="">-- Seleccionar --</option>` + whOptions + `<option value="EXTERNAL">Externo / Consumo</option>`;
    byId('movDate').value = byId('movDate').value || nowLocalInput();
    syncMovementTypeUI(true);
    refreshLineItemOptions();
  }
  function syncMovementTypeUI(forceDefaults = false) {
    const type = byId('movType').value;
    byId('movementCodePreview').textContent = formatFor(type) + ' / ' + (type === 'INGRESO' ? 'Ingreso' : type === 'SALIDA' ? 'Salida' : type === 'TRANSFERENCIA' ? 'Transferencia' : type === 'DEVOLUCION' ? 'Devolución' : 'Ajuste');
    const origin = byId('movOrigin');
    const dest = byId('movDest');
    const generalWh = db.warehouses.find(w => w.type === 'GENERAL')?.id || db.session.warehouseId || db.warehouses[0]?.id || '';
    const obraWh = db.warehouses.find(w => w.type === 'OBRA')?.id || '';
    if (type === 'INGRESO') {
      origin.value = 'EXTERNAL';
      if (forceDefaults || !dest.value || dest.value === 'EXTERNAL') dest.value = generalWh;
    } else if (type === 'SALIDA' || type === 'TRANSFERENCIA') {
      if (forceDefaults || !origin.value || origin.value === 'EXTERNAL') origin.value = generalWh;
      if (forceDefaults || !dest.value || dest.value === 'EXTERNAL' || dest.value === origin.value) dest.value = obraWh || generalWh;
    } else if (type === 'DEVOLUCION') {
      if (forceDefaults || !origin.value || origin.value === 'EXTERNAL') origin.value = obraWh || generalWh;
      if (forceDefaults || !dest.value || dest.value === 'EXTERNAL' || dest.value === origin.value) dest.value = generalWh;
    } else if (type === 'AJUSTE') {
      const target = (forceDefaults || !dest.value || dest.value === 'EXTERNAL') ? (db.session.warehouseId || generalWh) : dest.value;
      dest.value = target;
      origin.value = target;
    }
  }
  function addLineRow(data = {}) {
    const tbody = byId('tblLines').querySelector('tbody');
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><select class="line-item"><option value="">Seleccionar ítem...</option></select></td>
      <td class="line-code muted"></td>
      <td class="line-unit muted"></td>
      <td class="line-stock muted">0</td>
      <td><input class="line-qty" type="number" step="0.01" value="${esc(data.qty ?? 1)}" /></td>
      <td><input class="line-note" type="text" placeholder="Estado / obs." value="${esc(data.note||'')}" /></td>
      <td><button type="button" class="line-remove" title="Quitar">×</button></td>`;
    tbody.appendChild(tr);
    populateLineItemSelect(tr.querySelector('.line-item'), data.itemId || '');
    bindLineRow(tr);
    refreshLineRow(tr);
  }
  function populateLineItemSelect(select, selectedId) {
    const current = selectedId || select.value;
    select.innerHTML = `<option value="">Seleccionar ítem...</option>` + db.items
      .slice().sort((a,b)=> a.category.localeCompare(b.category) || a.name.localeCompare(b.name))
      .map(it => `<option value="${it.id}" ${it.id===current?'selected':''}>${esc(it.code)} - ${esc(it.name)} (${esc(it.unit)})</option>`).join('');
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
  function refreshLineRow(tr) {
    const itemId = tr.querySelector('.line-item').value;
    const it = getItem(itemId);
    tr.querySelector('.line-code').textContent = it?.code || '';
    tr.querySelector('.line-unit').textContent = it?.unit || '';
    const originId = byId('movOrigin').value;
    const stock = (it && originId && originId !== 'EXTERNAL') ? getStock(originId, it.id) : (it ? totalStock(it.id) : 0);
    const stockCell = tr.querySelector('.line-stock');
    stockCell.textContent = it ? qtyFmt(stock) : '0';
    const qty = num(tr.querySelector('.line-qty').value);
    const type = byId('movType').value;
    const isOut = ['SALIDA','TRANSFERENCIA','DEVOLUCION'].includes(type) || (type==='AJUSTE' && qty < 0);
    stockCell.style.color = (isOut && it && qty > stock && originId !== 'EXTERNAL') ? '#a52727' : '';
  }
  function collectLines() {
    return qsa('#tblLines tbody tr').map(tr => {
      const itemId = tr.querySelector('.line-item').value;
      const it = getItem(itemId);
      const qty = num(tr.querySelector('.line-qty').value);
      return { itemId, code: it?.code || '', name: it?.name || '', unit: it?.unit || '', qty, note: tr.querySelector('.line-note').value.trim() };
    }).filter(l => l.itemId && l.qty !== 0);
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
  function submitMovement(e) {
    e.preventDefault();
    const type = byId('movType').value;
    const date = byId('movDate').value;
    const originWarehouseId = byId('movOrigin').value;
    const destWarehouseId = byId('movDest').value;
    const docRef = byId('movDoc').value.trim();       // opcional
    const supplier = byId('movSupplier').value.trim(); // opcional
    const deliverer = byId('movDeliverer').value.trim();
    const receiver = byId('movReceiver').value.trim();
    const reason = byId('movReason').value.trim();     // opcional
    const notes = byId('movNotes').value.trim();       // opcional
    const lines = collectLines();

    if (!date) return toast('Ingrese la fecha.', 'error');
    if (!deliverer || !receiver) return toast('Ingrese responsable de entrega y recepción.', 'error');
    if (!lines.length) return toast('Agregue al menos un ítem con cantidad.', 'error');

    if (type === 'INGRESO') {
      if (!destWarehouseId || destWarehouseId === 'EXTERNAL') return toast('Seleccione el almacén receptor.', 'error');
      if (lines.some(l => l.qty <= 0)) return toast('En INGRESO las cantidades deben ser mayores a 0.', 'error');
    }
    if (type === 'SALIDA' || type === 'TRANSFERENCIA') {
      if (!originWarehouseId || originWarehouseId === 'EXTERNAL') return toast('Seleccione el almacén origen.', 'error');
      if (!destWarehouseId) return toast('Seleccione el destino.', 'error');
      if (originWarehouseId === destWarehouseId) return toast('Origen y destino no pueden ser iguales.', 'error');
      if (lines.some(l => l.qty <= 0)) return toast('Las cantidades deben ser mayores a 0.', 'error');
      for (const l of lines) {
        const st = getStock(originWarehouseId, l.itemId);
        if (l.qty > st) return toast(`Stock insuficiente para ${l.code}. Disponible: ${qtyFmt(st)}.`, 'error');
      }
    }
    if (type === 'DEVOLUCION') {
      if (!originWarehouseId || originWarehouseId === 'EXTERNAL') return toast('Seleccione el almacén/obra origen de la devolución.', 'error');
      if (!destWarehouseId || destWarehouseId === 'EXTERNAL') return toast('Seleccione el almacén receptor.', 'error');
      if (originWarehouseId === destWarehouseId) return toast('Origen y destino no pueden ser iguales.', 'error');
      if (lines.some(l => l.qty <= 0)) return toast('Las cantidades deben ser mayores a 0.', 'error');
      for (const l of lines) {
        const st = getStock(originWarehouseId, l.itemId);
        if (l.qty > st) return toast(`Stock insuficiente en origen para devolver ${l.code}. Disponible: ${qtyFmt(st)}.`, 'error');
      }
    }
    if (type === 'AJUSTE') {
      if (!destWarehouseId || destWarehouseId === 'EXTERNAL') return toast('Seleccione el almacén a ajustar.', 'error');
      for (const l of lines) {
        const st = getStock(destWarehouseId, l.itemId);
        if (st + l.qty < 0) return toast(`El ajuste dejaría stock negativo para ${l.code}. Stock actual: ${qtyFmt(st)}.`, 'error');
      }
    }

    const m = indexMovement({
      id: uid(),
      type,
      number: nextNumber(type),
      format: formatFor(type),
      date: new Date(date).toISOString(),
      originWarehouseId: type === 'INGRESO' ? (originWarehouseId === 'EXTERNAL' ? '' : originWarehouseId) : (type === 'AJUSTE' ? destWarehouseId : originWarehouseId),
      destWarehouseId: type === 'AJUSTE' ? destWarehouseId : (destWarehouseId === 'EXTERNAL' ? '' : destWarehouseId),
      docRef, supplier, deliverer, receiver, reason, notes,
      delivererSig: getSignatureData('sigDeliver'),
      receiverSig: getSignatureData('sigReceive'),
      status: type === 'TRANSFERENCIA' ? 'En tránsito/Entregado' : 'Emitido',
      createdBy: sessionResponsible(),
      createdAt: new Date().toISOString(),
      lines
    });

    if (type === 'INGRESO') lines.forEach(l => addStock(m.destWarehouseId, l.itemId, l.qty));
    else if (type === 'SALIDA' || type === 'TRANSFERENCIA' || type === 'DEVOLUCION') lines.forEach(l => { addStock(m.originWarehouseId, l.itemId, -l.qty); if (m.destWarehouseId) addStock(m.destWarehouseId, l.itemId, l.qty); });
    else if (type === 'AJUSTE') lines.forEach(l => addStock(m.destWarehouseId, l.itemId, l.qty));

    db.movements.push(m);
    saveDB();
    renderAll();
    clearMovementForm();
    toast(`Comprobante ${m.number} generado y stock actualizado.`);
    openReceipt(m.id);
  }

  // ---------- Signatures ----------
  const sigState = {};
  function setupSignature(canvasId) {
    const c = byId(canvasId);
    if (!c) return;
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
  function renderRecentReceipts() {
    const tbody = byId('tblRecentReceipts').querySelector('tbody');
    const rows = [...db.movements].sort((a,b)=> new Date(b.date)-new Date(a.date)).slice(0,8);
    tbody.innerHTML = rows.length ? rows.map(m => `
      <tr>
        <td><strong>${esc(m.number)}</strong></td>
        <td>${esc(m.type)}</td>
        <td>${esc(fmtDateShort(m.date))}</td>
        <td>${esc(warehouseName(m.originWarehouseId))}</td>
        <td>${esc(warehouseName(m.destWarehouseId))}</td>
        <td><button class="action-link" data-open-receipt="${m.id}">Ver/Imprimir</button></td>
      </tr>`).join('') : `<tr><td colspan="6" class="empty">Aún no hay comprobantes.</td></tr>`;
  }
  function populateReceiptWorkFilter() {
    const sel = byId('receiptWorkFilter');
    const prev = sel.value;
    const obras = db.warehouses.filter(w => w.type === 'OBRA');
    sel.innerHTML = `<option value="">Todas las obras / almacenes</option>` +
      `<optgroup label="Obras">` + obras.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join('') + `</optgroup>` +
      `<optgroup label="Almacén general">` + db.warehouses.filter(w => w.type !== 'OBRA').map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join('') + `</optgroup>` +
      `<option value="NONE">Sin obra asignada</option>`;
    if (prev) sel.value = prev;
  }
  function filterReceipts() {
    const q = (byId('receiptSearch').value || '').toLowerCase().trim();
    const type = byId('receiptTypeFilter').value;
    const work = byId('receiptWorkFilter').value;
    const month = byId('receiptMonthFilter').value;
    return [...db.movements]
      .filter(m => !type || m.type === type)
      .filter(m => !month || (m.period || String(m.date || '').slice(0, 7)) === month)
      .filter(m => !work || (work === 'NONE' ? !m.workId : m.workId === work))
      .filter(m => {
        if (!q) return true;
        return [m.number,m.type,m.docRef,m.supplier,m.reason,m.notes,m.deliverer,m.receiver,m.workName,warehouseName(m.originWarehouseId),warehouseName(m.destWarehouseId)].join(' ').toLowerCase().includes(q);
      })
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
        <td>${esc(m.workName || (m.workId ? warehouseName(m.workId) : 'Sin obra'))}</td>
        <td>${esc(warehouseName(m.originWarehouseId))}</td>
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
        <p><strong>${esc(c.id || 'RUC/NIT: ________________')}</strong></p>
        <p>${esc(c.address || '')}</p>
        <p><strong>Sistema de Control de Almacenes</strong></p>
      </div>
    </div>`;
  }
  function buildReceiptHTML(m) {
    const titleMap = {
      INGRESO: 'COMPROBANTE DE INGRESO A ALMACÉN',
      SALIDA: 'COMPROBANTE DE SALIDA DE MATERIALES',
      TRANSFERENCIA: 'COMPROBANTE DE TRANSFERENCIA / SALIDA A OBRA',
      DEVOLUCION: 'COMPROBANTE DE DEVOLUCIÓN DE MATERIALES',
      AJUSTE: 'COMPROBANTE DE AJUSTE DE INVENTARIO'
    };
    const title = titleMap[m.type] || 'COMPROBANTE DE MOVIMIENTO';
    const isIngreso = m.type === 'INGRESO';
    const originLabel = isIngreso ? 'Proveedor / Origen' : 'Almacén origen';
    const originValue = isIngreso ? (m.supplier || warehouseName(m.originWarehouseId) || '-') : warehouseName(m.originWarehouseId);
    const destLabel = (m.type === 'SALIDA' || m.type === 'TRANSFERENCIA') ? 'Obra / Destino' : 'Almacén receptor';
    const destValue = m.destWarehouseId ? warehouseName(m.destWarehouseId) : (m.type === 'SALIDA' ? 'Externo/Consumo' : '-');
    const docLabel = isIngreso ? 'Factura / Guía / OC' : 'Doc. respaldo / Ref.';
    const rows = m.lines.map((l, idx) => `
      <tr>
        <td style="text-align:center">${idx + 1}</td>
        <td>${esc(l.code)}</td>
        <td>${esc(l.name)}</td>
        <td style="text-align:center">${esc(l.unit)}</td>
        <td style="text-align:right">${esc(qtyFmt(l.qty))}</td>
        <td>${dash(l.note)}</td>
      </tr>`).join('');
    const totalQty = m.lines.reduce((s,l)=>s+num(l.qty),0);
    const deliverSig = m.delivererSig ? `<img src="${m.delivererSig}" alt="Firma entrega" />` : '';
    const receiveSig = m.receiverSig ? `<img src="${m.receiverSig}" alt="Firma recepción" />` : '';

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
          <div class="meta-item"><span class="k">Obra / Proyecto</span><span class="v">${dash(m.workName)}</span></div>
          <div class="meta-item"><span class="k">Estado</span><span class="v">${esc(m.status || 'Emitido')}</span></div>
          <div class="meta-item"><span class="k">${esc(docLabel)} (opcional)</span><span class="v">${dash(m.docRef)}</span></div>
          <div class="meta-item"><span class="k">${esc(originLabel)}</span><span class="v">${dash(originValue)}</span></div>
          <div class="meta-item"><span class="k">${esc(destLabel)}</span><span class="v">${dash(destValue)}</span></div>
          <div class="meta-item"><span class="k">Responsable de entrega</span><span class="v">${dash(m.deliverer)}</span></div>
          <div class="meta-item"><span class="k">Responsable de recepción</span><span class="v">${dash(m.receiver)}</span></div>
          <div class="meta-item" style="grid-column: span 2;"><span class="k">Motivo / Área de trabajo / Referencia (opcional)</span><span class="v">${dash(m.reason)}</span></div>
          <div class="meta-item" style="grid-column: span 2;"><span class="k">Proveedor / Procedencia (opcional)</span><span class="v">${dash(m.supplier)}</span></div>
        </div>
        <table class="receipt-table">
          <thead><tr>
            <th style="width:40px">N°</th><th style="width:120px">Código</th><th>Descripción / Material</th>
            <th style="width:70px">Unidad</th><th style="width:90px">Cantidad</th><th style="width:180px">Observación / Estado</th>
          </tr></thead>
          <tbody>${rows || '<tr><td colspan="6">Sin detalle</td></tr>'}</tbody>
          <tfoot><tr>
            <td colspan="4" style="text-align:right"><strong>TOTAL ÍTEMS / CANTIDAD</strong></td>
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

  // ---------- Stock ----------
  function renderStock() {
    const whSel = byId('stockWarehouseFilter');
    const catSel = byId('stockCategoryFilter');
    const prevWh = whSel.value;
    const prevCat = catSel.value;
    whSel.innerHTML = `<option value="">Todos los almacenes</option>` + db.warehouses.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join('');
    catSel.innerHTML = `<option value="">Todas las categorías</option>` + CATEGORIES.map(c => `<option>${esc(c)}</option>`).join('');
    if (prevWh) whSel.value = prevWh;
    if (prevCat) catSel.value = prevCat;
    const q = (byId('stockSearch').value || '').toLowerCase().trim();
    const whFilter = whSel.value;
    const catFilter = catSel.value;
    const rows = [];
    db.warehouses.forEach(w => {
      if (whFilter && w.id !== whFilter) return;
      db.items.forEach(it => {
        if (catFilter && it.category !== catFilter) return;
        const st = getStock(w.id, it.id);
        if (st === 0 && !q && !whFilter && !catFilter) return;
        const hay = [w.name,it.code,it.name,it.category,it.unit].join(' ').toLowerCase();
        if (q && !hay.includes(q)) return;
        rows.push({ warehouse: w.name, code: it.code, name: it.name, category: it.category, unit: it.unit, stock: st, min: num(it.minStock) });
      });
    });
    rows.sort((a,b)=> a.warehouse.localeCompare(b.warehouse) || a.category.localeCompare(b.category) || a.code.localeCompare(b.code));
    const tbody = byId('tblStock').querySelector('tbody');
    tbody.innerHTML = rows.length ? rows.map(r => {
      const st = r.min > 0 && r.stock <= r.min ? (r.stock <= 0 ? statusPill('Agotado','bad') : statusPill('Bajo mínimo','warn')) : statusPill('OK','ok');
      return `<tr>
        <td>${esc(r.warehouse)}</td><td><strong>${esc(r.code)}</strong></td><td>${esc(r.name)}</td>
        <td>${esc(r.category)}</td><td>${esc(r.unit)}</td><td>${esc(qtyFmt(r.stock))}</td>
        <td>${esc(qtyFmt(r.min))}</td><td>${st}</td>
      </tr>`;
    }).join('') : `<tr><td colspan="8" class="empty">No hay stock para mostrar (o no coincide el filtro).</td></tr>`;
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
    loc.innerHTML = db.warehouses.map(w => `<option value="${w.id}" data-type="${esc(w.type)}">${esc(w.name)} (${esc(w.type)})</option>`).join('');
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
  function syncAssetDestinationOptions() {
    const dt = byId('assetDestType').value;
    const loc = byId('assetLocation');
    const prev = loc.value;
    qsa('option', loc).forEach(opt => {
      let show = true;
      if (dt === 'OFICINA') show = opt.dataset.type === 'GENERAL';
      else if (dt === 'OBRA') show = opt.dataset.type === 'OBRA';
      else if (dt === 'ALMACEN') show = opt.dataset.type === 'GENERAL';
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
    loc.innerHTML = db.warehouses.map(w => `<option value="${w.id}" data-type="${esc(w.type)}">${esc(w.name)} (${esc(w.type)})</option>`).join('');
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
    if (id) { Object.assign(db.assets.find(a=>a.id===id), data); toast('Ficha de activo actualizada.'); }
    else { db.assets.push({ id: uid(), ...data }); toast(`Activo registrado con código ${data.code}.`); }
    saveDB(); renderAll(); clearAssetForm();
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

  // ---------- Pedido · Compra · Recepción · Rendición (FOR-ALM-04) ----------
  function baseOptionsGroupedHTML(selected = '') {
    const groups = MATERIAL_BASE.groups || {};
    const items = MATERIAL_BASE.items || [];
    const byGroup = new Map();
    items.forEach(it => {
      const gname = it.group || groups[it.groupId] || 'Sin grupo';
      if (!byGroup.has(gname)) byGroup.set(gname, []);
      byGroup.get(gname).push(it);
    });
    let html = `<option value="">-- Seleccionar de Material Base --</option>`;
    for (const [g, list] of byGroup.entries()) {
      html += `<optgroup label="${esc(g)}">` + list.map(it => `<option value="${esc(it.code)}" ${it.code === selected ? 'selected' : ''}>${esc(it.code)} - ${esc(it.name)} (${esc(it.unit)})</option>`).join('') + `</optgroup>`;
    }
    return html;
  }
  function addOrderLine(data = {}) {
    const tbody = byId('tblOrderLines').querySelector('tbody');
    const tr = document.createElement('tr');
    const source = data.source || 'BASE';
    tr.innerHTML = `
      <td><select class="ol-source" title="Origen del material">
        <option value="BASE">Material Base</option>
        <option value="ALMACEN">BD Almacén</option>
        <option value="NUEVO">NUEVO</option>
      </select></td>
      <td>
        <select class="ol-base" style="display:none"></select>
        <select class="ol-item" style="display:none"><option value="">Seleccionar ítem...</option></select>
        <input class="ol-new-name" style="display:none" placeholder="Nombre del material NUEVO" />
      </td>
      <td><input class="ol-char" placeholder="Características" value="${esc(data.characteristics || '')}" /></td>
      <td><input class="ol-unit" placeholder="Und." value="${esc(data.unit || '')}" /></td>
      <td class="ol-stock muted">0</td>
      <td><input class="ol-qty" type="number" min="0" step="0.01" value="${esc(data.qty ?? 1)}" /></td>
      <td><input class="ol-buy" type="number" min="0" step="0.01" value="${esc(data.buy ?? 0)}" /></td>
      <td><input class="ol-auth" type="number" min="0" step="0.01" value="${esc(data.authorized ?? 0)}" /></td>
      <td><input class="ol-recv" type="number" min="0" step="0.01" value="${esc(data.received ?? 0)}" /></td>
      <td><input class="ol-price" type="number" min="0" step="0.01" value="${esc(data.unitPrice ?? '')}" placeholder="0.00" /></td>
      <td><input class="ol-paid" type="number" min="0" step="0.01" value="${esc(data.paid ?? '')}" placeholder="0.00" /></td>
      <td><input class="ol-note" placeholder="Obs." value="${esc(data.note || '')}" /></td>
      <td><button type="button" class="ol-mini-btn ol-dup" title="Duplicar línea">⧉</button><button type="button" class="line-remove ol-remove" title="Quitar">×</button></td>`;
    tbody.appendChild(tr);
    tr.querySelector('.ol-source').value = source;
    tr.querySelector('.ol-base').innerHTML = baseOptionsGroupedHTML(data.baseCode || '');
    populateLineItemSelect(tr.querySelector('.ol-item'), data.itemId || '');
    if (data.baseCode) tr.querySelector('.ol-base').value = data.baseCode;
    if (data.name && source === 'NUEVO') tr.querySelector('.ol-new-name').value = data.name;
    ['ol-qty','ol-buy'].forEach(c => { if (data[c]) tr.querySelector('.' + c).dataset.touched = '1'; });
    tr.querySelector('.ol-source').addEventListener('change', () => {
      tr.querySelector('.ol-unit').value = '';
      tr.querySelector('.ol-buy').dataset.touched = '';
      refreshOrderLine(tr);
    });
    tr.querySelector('.ol-base').addEventListener('change', () => {
      const it = MATERIAL_BASE.items.find(x => x.code === tr.querySelector('.ol-base').value);
      if (it) { tr.querySelector('.ol-unit').value = it.unit || 'PZA'; if (!tr.querySelector('.ol-char').value) tr.querySelector('.ol-char').value = it.group || ''; }
      tr.querySelector('.ol-buy').dataset.touched = '';
      refreshOrderLine(tr);
    });
    tr.querySelector('.ol-item').addEventListener('change', () => {
      const it = getItem(tr.querySelector('.ol-item').value);
      if (it) tr.querySelector('.ol-unit').value = it.unit || 'PZA';
      tr.querySelector('.ol-buy').dataset.touched = '';
      refreshOrderLine(tr);
    });
    ['ol-qty','ol-recv','ol-price'].forEach(c => tr.querySelector('.' + c).addEventListener('input', () => {
      if (c === 'ol-qty') tr.querySelector('.ol-buy').dataset.touched = '';
      refreshOrderLine(tr);
    }));
    tr.querySelector('.ol-buy').addEventListener('input', () => { tr.querySelector('.ol-buy').dataset.touched = '1'; refreshOrderLine(tr); });
    tr.querySelector('.ol-remove').addEventListener('click', () => { tr.remove(); if (!tbody.children.length) addOrderLine(); updateOrderTotals(); });
    tr.querySelector('.ol-dup').addEventListener('click', () => {
      const cur = collectOrderLines();
      const rowIdx = qsa('#tblOrderLines tbody tr').indexOf(tr);
      const src = rowIdx >= 0 ? cur[rowIdx] : null;
      addOrderLine(src ? { ...src, characteristics: tr.querySelector('.ol-char').value, note: tr.querySelector('.ol-note').value, unit: tr.querySelector('.ol-unit').value, qty: 1, buy: 0, authorized: 0, received: 0, paid: 0 } : {});
    });
    refreshOrderLine(tr);
    updateOrderTotals();
  }
  function refreshOrderLineOptions() {
    qsa('#tblOrderLines .ol-base').forEach(s => { const v = s.value; s.innerHTML = baseOptionsGroupedHTML(v); s.value = v; });
    qsa('#tblOrderLines .ol-item').forEach(s => populateLineItemSelect(s));
    qsa('#tblOrderLines tbody tr').forEach(refreshOrderLine);
    updateOrderTotals();
  }
  function currentOrderLineInfo(tr) {
    const source = tr.querySelector('.ol-source').value;
    let name = '', code = '', unit = tr.querySelector('.ol-unit').value.trim(), baseCode = '', itemId = '', stock = 0, characteristics = tr.querySelector('.ol-char').value.trim();
    if (source === 'BASE') {
      baseCode = tr.querySelector('.ol-base').value;
      const b = MATERIAL_BASE.items.find(x => x.code === baseCode);
      name = b?.name || '';
      unit = b?.unit || unit || 'PZA';
      if (!characteristics) characteristics = b?.group || '';
      const linked = b ? matchWarehouseItem(b.code, b.name) : null;
      if (linked) { itemId = linked.id; code = linked.code; stock = totalStock(linked.id); }
      else code = '(por codificar)';
    } else if (source === 'ALMACEN') {
      itemId = tr.querySelector('.ol-item').value;
      const it = getItem(itemId);
      name = it?.name || ''; code = it?.code || ''; unit = it?.unit || unit;
      if (!characteristics) characteristics = it?.category || '';
      stock = it ? totalStock(it.id) : 0;
    } else {
      name = tr.querySelector('.ol-new-name').value.trim();
      code = '(se genera al guardar)';
      unit = unit || 'PZA';
      stock = 0;
      characteristics = characteristics || 'NUEVO';
    }
    return { source, baseCode, itemId, code, name, unit, characteristics, stock };
  }
  function refreshOrderLine(tr) {
    const source = tr.querySelector('.ol-source').value;
    tr.querySelector('.ol-base').style.display = source === 'BASE' ? '' : 'none';
    tr.querySelector('.ol-item').style.display = source === 'ALMACEN' ? '' : 'none';
    tr.querySelector('.ol-new-name').style.display = source === 'NUEVO' ? '' : 'none';
    const info = currentOrderLineInfo(tr);
    tr.querySelector('.ol-stock').textContent = info.stock ? qtyFmt(info.stock) : '0';
    const qty = num(tr.querySelector('.ol-qty').value);
    const buy = tr.querySelector('.ol-buy');
    if (!buy.dataset.touched) buy.value = info.source === 'NUEVO' ? (qty > 0 ? qtyFmt(qty) : 0) : Math.max(0, qty - info.stock);
    updateOrderTotals();
  }
  function collectOrderLines() {
    return qsa('#tblOrderLines tbody tr').map(tr => {
      const info = currentOrderLineInfo(tr);
      const qty = num(tr.querySelector('.ol-qty').value);
      const buy = num(tr.querySelector('.ol-buy').value);
      const authorized = num(tr.querySelector('.ol-auth').value);
      const received = num(tr.querySelector('.ol-recv').value);
      const unitPrice = num(tr.querySelector('.ol-price').value);
      const paid = num(tr.querySelector('.ol-paid').value);
      const note = tr.querySelector('.ol-note').value.trim();
      return { ...info, qty, buy, authorized, received, unitPrice, paid, note };
    }).filter(l => (l.name || l.itemId) && (l.qty > 0 || l.buy > 0 || l.received > 0));
  }
  function updateOrderTotals() {
    const box = byId('orderTotals');
    if (!box) return;
    const lines = collectOrderLines();
    const totalBuy = lines.reduce((s,l)=>s+l.buy,0);
    const totalRecv = lines.reduce((s,l)=>s+l.received,0);
    const totalPaid = lines.reduce((s,l)=>s+l.paid,0);
    const amount = num(byId('orderAmount').value);
    const saldo = amount - totalPaid;
    box.innerHTML = `
      <div class="kpill"><strong>Líneas:</strong> ${lines.length}</div>
      <div class="kpill"><strong>Total a comprar:</strong> ${qtyFmt(totalBuy)}</div>
      <div class="kpill"><strong>Total recibido:</strong> ${qtyFmt(totalRecv)}</div>
      <div class="kpill"><strong>Monto entregado:</strong> Bs. ${moneyFmt(amount)}</div>
      <div class="kpill"><strong>Total pagado:</strong> Bs. ${moneyFmt(totalPaid)}</div>
      <div class="kpill"><strong>${saldo >= 0 ? 'Saldo a rendir' : 'Reintegro / exceso'}:</strong> Bs. ${moneyFmt(Math.abs(saldo))}</div>`;
  }
  function ensureItemForOrderLine(l) {
    let it = l.itemId ? getItem(l.itemId) : matchWarehouseItem(l.baseCode || l.code, l.name);
    if (!it) {
      it = {
        id: uid(),
        code: nextItemCode('Materiales de construcción'),
        name: l.name,
        category: 'Materiales de construcción',
        unit: l.unit || 'PZA',
        minStock: 0,
        location: '',
        notes: l.source === 'NUEVO' ? 'Material NUEVO incorporado desde pedido (FOR-ALM-04)' : `Insumo de Material Base (${l.baseCode})`,
        baseCode: l.baseCode || '',
        active: true
      };
      db.items.push(it);
    }
    l.itemId = it.id;
    l.code = it.code;
    return it;
  }
  function clearOrderForm() {
    byId('orderForm').reset();
    byId('orderDate').value = todayISO();
    syncOrderOriginUI();
    byId('tblOrderLines').querySelector('tbody').innerHTML = '';
    addOrderLine();
    updateOrderTotals();
  }

  // Búsqueda rápida, pegado masivo desde Excel y repetición de pedidos
  function orderSearchMatches(q) {
    const k = norm(q);
    if (!k) return [];
    const out = [];
    const base = MATERIAL_BASE.items || [];
    for (const b of base) {
      if (norm(b.code).includes(k) || norm(b.name).includes(k)) {
        out.push({ source: 'BASE', baseCode: b.code, name: b.name, unit: b.unit, label: b.code + ' - ' + b.name, tag: 'Material Base', price: latestManualPrice(matchWarehouseItem(b.code, b.name)?.id)?.price || null });
        if (out.length >= 8) break;
      }
    }
    for (const it of db.items) {
      if (norm(it.code).includes(k) || norm(it.name).includes(k)) {
        out.push({ source: 'ALMACEN', itemId: it.id, name: it.name, unit: it.unit, label: it.code + ' - ' + it.name, tag: 'BD Almacén', price: latestManualPrice(it.id)?.price || null });
        if (out.length >= 16) break;
      }
    }
    if (out.length < 20) {
      const seen = new Set(out.map(x => norm(x.name)));
      for (const r of (PRICE_REF.items || [])) {
        if (norm(r.name).includes(k) || String(r.id) === q.trim()) {
          if (seen.has(norm(r.name))) continue;
          seen.add(norm(r.name));
          out.push({ source: 'NUEVO', name: r.name, unit: r.unit, qty: 1, unitPrice: '', note: `Ref. abril 2023: Bs. ${moneyFmt(r.price)}`, priceRefId: String(r.id), refPrice: num(r.price), label: `${r.name} (${r.unit})`, tag: `Abr 2023 · Bs. ${moneyFmt(r.price)}` });
          if (out.length >= 20) break;
        }
      }
    }
    return out;
  }
  function renderOrderSuggestions() {
    const box = byId('orderSuggestions');
    const q = byId('orderQuickSearch').value.trim();
    if (!q) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    const matches = orderSearchMatches(q);
    box.innerHTML = matches.length
      ? matches.map((m, idx) => `<div class="sug-item" data-sug="${idx}"><span><strong>${esc(m.label)}</strong> <small>${esc(m.tag)}</small></span><small>+ Pedido</small></div>`).join('')
      : `<div class="sug-empty">Sin coincidencias: puede agregarlo como material <strong>NUEVO</strong> escribiendo el nombre y pulsando Enter.</div>`;
    box.classList.remove('hidden');
  }
  function addQuickSuggestion(idx) {
    const q = byId('orderQuickSearch').value.trim();
    const m = orderSearchMatches(q)[idx];
    if (!m) return addNewQuickOrderLine(q);
    addOrderLine({
      source: m.source, baseCode: m.baseCode || '', itemId: m.itemId || '', name: m.name,
      unit: m.unit || 'PZA', qty: 1, note: m.note || '', unitPrice: m.price || ''
    });
    byId('orderQuickSearch').value = '';
    renderOrderSuggestions();
    byId('orderQuickSearch').focus();
  }
  function addNewQuickOrderLine(name) {
    addOrderLine({ source: 'NUEVO', name: name.trim(), qty: 1, unit: 'PZA' });
    byId('orderQuickSearch').value = '';
    renderOrderSuggestions();
  }
  function splitPasteRow(line) {
    const sep = line.includes('\t') ? '\t' : (line.includes(';') ? ';' : ',');
    let out = [], cur = '', inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"' && (inQuotes || cur === '')) {
        if (inQuotes && (i + 1 === line.length || line[i + 1] === sep)) { inQuotes = false; continue; }
        if (!inQuotes) { inQuotes = true; continue; }
      }
      if (ch === sep && !inQuotes) { out.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    out.push(cur.trim());
    return out;
  }
  function parseOrderPaste(text) {
    const lines = String(text || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (!lines.length) return [];
    // Detectar encabezado para mapear columnas por nombre
    let map = { name: 0, qty: 1, unit: 2, char: 3, price: 4 };
    let start = 0;
    const first = splitPasteRow(lines[0]).map(norm);
    const findCol = (...keys) => first.findIndex(h => keys.some(k => h.includes(k)));
    const nameCol = findCol('MATERIAL', 'DESCRIP', 'INSUMO', 'NOMBRE', 'ITEM');
    const qtyCol = findCol('CANT', 'SOLIC', 'QTY');
    if (nameCol >= 0) {
      map = {
        name: nameCol,
        qty: qtyCol >= 0 ? qtyCol : 1,
        unit: findCol('UND', 'U.M', 'UNIDAD'),
        char: findCol('CARACTER', 'ESPECIF'),
        price: findCol('PRECIO', 'P. UNIT', 'COSTO')
      };
      start = 1;
    }
    const parsed = [];
    for (let i = start; i < lines.length; i++) {
      const c = splitPasteRow(lines[i]);
      if (c.length < 2) continue;
      const rawName = (c[map.name] || '').trim();
      if (!rawName) continue;
      const qty = num((c[map.qty] || '1').replace(/,/g, '.'));
      const unit = map.unit >= 0 ? (c[map.unit] || '').trim() : '';
      const char = map.char >= 0 ? (c[map.char] || '').trim() : '';
      const priceRaw = map.price >= 0 ? (c[map.price] || '').replace(/[^\d.,]/g, '').replace(',', '.') : '';
      const unitPrice = priceRaw ? num(priceRaw) : '';
      const k = norm(rawName);
      // 1) código o nombre de Material Base
      const base = (MATERIAL_BASE.items || []).find(b => norm(b.code) === k || norm(b.name) === k);
      if (base) { parsed.push({ source: 'BASE', baseCode: base.code, name: base.name, unit: unit || base.unit || 'PZA', characteristics: char, qty, unitPrice }); continue; }
      // 2) código o nombre en BD de Almacenes
      const it = db.items.find(x => norm(x.code) === k || norm(x.name) === k);
      if (it) { parsed.push({ source: 'ALMACEN', itemId: it.id, name: it.name, unit: unit || it.unit, characteristics: char, qty, unitPrice }); continue; }
      // 3) coincidencia en precios abril 2023 -> NUEVO con precio referencial
      const ref = (PRICE_REF.items || []).find(r => norm(String(r.id)) === k || norm(r.name) === k);
      parsed.push({ source: 'NUEVO', name: ref ? ref.name : rawName, unit: unit || ref?.unit || 'PZA', characteristics: char, qty, unitPrice, note: ref ? `Ref. abril 2023: Bs. ${moneyFmt(ref.price)}` : '' });
    }
    return parsed;
  }
  function applyOrderPaste() {
    const rows = parseOrderPaste(byId('pasteText').value);
    if (!rows.length) return toast('No se reconocieron líneas válidas.', 'error');
    if (byId('tblOrderLines').querySelector('tbody').children.length === 1 && !collectOrderLines().length) {
      byId('tblOrderLines').querySelector('tbody').innerHTML = '';
    }
    rows.forEach(r => addOrderLine(r));
    closeModal('pasteModal');
    toast(`${rows.length} líneas agregadas al pedido.`);
  }
  function repeatLastOrder() {
    const last = [...db.orders].sort((a,b)=> new Date(b.createdAt || b.date) - new Date(a.createdAt || a.date))[0];
    if (!last) return toast('Aún no hay pedidos registrados para repetir.', 'warn');
    byId('orderOrigin').value = last.origin || 'OBRA';
    syncOrderOriginUI();
    if (last.workId) byId('orderWork').value = last.workId;
    byId('orderArea').value = last.area || '';
    byId('tblOrderLines').querySelector('tbody').innerHTML = '';
    last.lines.forEach(l => addOrderLine({
      source: l.source || (l.baseCode ? 'BASE' : 'ALMACEN'),
      baseCode: l.baseCode || '', itemId: l.itemId || '', name: l.name,
      characteristics: l.characteristics || '', unit: l.unit || 'PZA',
      qty: l.qty, unitPrice: l.unitPrice || '', note: l.note || ''
    }));
    if (!byId('tblOrderLines').querySelector('tbody').children.length) addOrderLine();
    toast(`Se cargaron las ${last.lines.length} líneas del pedido ${last.number}.`);
  }
  function syncOrderOriginUI() {
    const origin = byId('orderOrigin').value || 'OBRA';
    const workLabel = byId('orderWork').closest('label');
    if (workLabel) workLabel.style.display = origin === 'OFICINA' ? 'none' : '';
    byId('orderWork').required = origin === 'OBRA';
  }
  function saveOrder(e) {
    e.preventDefault();
    const lines = collectOrderLines();
    if (!lines.length) return toast('Agregue al menos un material al pedido.', 'error');
    if (!byId('orderRequester').value.trim()) return toast('Ingrese el responsable del pedido.', 'error');
    const purchase = {
      buyer: byId('orderBuyer').value.trim(),
      buyerCi: byId('orderBuyerCi').value.trim(),
      rep: byId('orderRep').value.trim(),
      repCi: byId('orderRepCi').value.trim(),
      moneyDate: byId('orderMoneyDate').value,
      amount: num(byId('orderAmount').value),
      payMethod: byId('orderPayMethod').value,
      supplier: byId('orderSupplier').value.trim()
    };
    const origin = byId('orderOrigin').value || 'OBRA';
    const order = {
      id: uid(),
      number: nextNumber('PEDIDO'),
      date: byId('orderDate').value || todayISO(),
      period: (byId('orderDate').value || todayISO()).slice(0, 7),
      origin,
      workId: origin === 'OFICINA' ? '' : byId('orderWork').value,
      requester: byId('orderRequester').value.trim(),
      area: byId('orderArea').value.trim(),
      purchase,
      notes: byId('orderNotes').value.trim(),
      status: 'Solicitado',
      createdBy: sessionResponsible(),
      createdAt: new Date().toISOString(),
      lines
    };
    // Enlace con la BD de almacenes: todo material (incluido NUEVO) recibe código automático
    lines.forEach(l => {
      const it = ensureItemForOrderLine(l);
      if (l.priceRefId) { it.priceRefId = l.priceRefId; it.refPrice = l.refPrice; it.refPeriod = PRICE_REF.period || '2023-04'; }
    });

    // Recepción: si se registran cantidades recibidas, generar comprobante de INGRESO y actualizar stock
    const receivedLines = lines.filter(l => l.received > 0);
    if (receivedLines.length) {
      const destWh = db.warehouses.find(w => w.type === 'GENERAL')?.id || db.session.warehouseId;
      const receipt = indexMovement({
        id: uid(),
        type: 'INGRESO',
        number: nextNumber('INGRESO'),
        format: 'FOR-ALM-01',
        date: new Date(order.date + 'T12:00:00').toISOString(),
        originWarehouseId: '',
        destWarehouseId: destWh,
        docRef: `Pedido ${order.number}` + (purchase.supplier ? ` / ${purchase.supplier}` : ''),
        supplier: purchase.supplier,
        deliverer: purchase.buyer || order.requester,
        receiver: order.requester,
        reason: `Recepción de compra ${order.number}` + (order.area ? ` · ${order.area}` : ''),
        notes: order.notes,
        delivererSig: '', receiverSig: '',
        status: 'Emitido',
        createdBy: sessionResponsible(),
        createdAt: new Date().toISOString(),
        lines: receivedLines.map(l => ({ itemId: l.itemId, code: l.code, name: l.name, unit: l.unit, qty: l.received, note: l.note || 'Recepción de compra' }))
      });
      receivedLines.forEach(l => addStock(destWh, l.itemId, l.received));
      db.movements.push(receipt);
      order.receiptId = receipt.id;
      order.receiptNumber = receipt.number;
    }
    order.status = receivedLines.length ? 'Recibido' : (lines.some(l => l.buy > 0) || purchase.amount > 0 ? 'En compra' : 'Solicitado');
    db.orders.push(order);
    saveDB(); renderAll(); clearOrderForm();
    toast(`Pedido ${order.number} registrado${order.receiptNumber ? ` y recepción ${order.receiptNumber} generada` : ''}.`);
    viewOrder(order.id);
  }
  function buildOrderHTML(o) {
    const p = o.purchase || {};
    const totalPaid = o.lines.reduce((s,l)=>s+num(l.paid),0);
    const totalBuy = o.lines.reduce((s,l)=>s+num(l.buy),0);
    const saldo = num(p.amount) - totalPaid;
    const rows = o.lines.map((l, idx) => `
      <tr>
        <td style="text-align:center">${idx+1}</td>
        <td>${esc(l.code)}${l.baseCode ? `<div style="font-size:9px;color:#666">Base ${esc(l.baseCode)}</div>` : ''}</td>
        <td><strong>${esc(l.name)}</strong>${l.characteristics ? `<div style="font-size:10px;color:#555">${esc(l.characteristics)}</div>` : ''}</td>
        <td>${esc(l.unit)}</td>
        <td style="text-align:center">${esc(qtyFmt(l.stock))}</td>
        <td style="text-align:right">${esc(qtyFmt(l.qty))}</td>
        <td style="text-align:right">${esc(qtyFmt(l.buy))}</td>
        <td style="text-align:right">${esc(qtyFmt(l.authorized))}</td>
        <td style="text-align:right">${esc(qtyFmt(l.received))}</td>
        <td style="text-align:right">${l.unitPrice ? moneyFmt(l.unitPrice) : '-'}</td>
        <td style="text-align:right">${l.paid ? moneyFmt(l.paid) : '-'}</td>
        <td>${dash(l.note)}</td>
      </tr>`).join('');
    return `
      <div class="receipt-doc">
        <div class="receipt-top">
          ${companyHeaderHTML()}
          <div class="receipt-box">
            <div class="box-title">PEDIDO · COMPRA · RECEPCIÓN · RENDICIÓN</div>
            <div class="box-num">${esc(o.number)}</div>
            <div class="box-code">FOR-ALM-04 · Material Base + Almacenes</div>
          </div>
        </div>
        <div class="sub-section-title">1. PEDIDO DE MATERIAL</div>
        <div class="receipt-meta">
          <div class="meta-item"><span class="k">Fecha pedido</span><span class="v">${esc(fmtDateShort(o.date))}</span></div>
          <div class="meta-item"><span class="k">Origen del pedido</span><span class="v">${o.origin === 'OFICINA' ? 'OFICINA CENTRAL (General)' : 'OBRA'}</span></div>
          <div class="meta-item"><span class="k">${o.origin === 'OFICINA' ? 'Aplicación' : 'Obra solicitante'}</span><span class="v">${o.origin === 'OFICINA' ? 'Pedido general / almacén central' : esc(warehouseName(o.workId))}</span></div>
          <div class="meta-item"><span class="k">Responsable pedido</span><span class="v">${esc(o.requester)}</span></div>
          <div class="meta-item"><span class="k">Área / Prioridad</span><span class="v">${dash(o.area)}</span></div>
        </div>
        <div class="sub-section-title">2. COMPRAS Y RENDICIÓN DE CUENTAS</div>
        <div class="receipt-meta">
          <div class="meta-item"><span class="k">Responsable de compra</span><span class="v">${dash(p.buyer)}</span></div>
          <div class="meta-item"><span class="k">C.I. responsable compra</span><span class="v">${dash(p.buyerCi)}</span></div>
          <div class="meta-item"><span class="k">Representante empresa</span><span class="v">${dash(p.rep)}</span></div>
          <div class="meta-item"><span class="k">C.I. representante</span><span class="v">${dash(p.repCi)}</span></div>
          <div class="meta-item"><span class="k">Fecha entrega dinero</span><span class="v">${dash(fmtDateShort(p.moneyDate))}</span></div>
          <div class="meta-item"><span class="k">Monto para compra (Bs.)</span><span class="v">${moneyFmt(p.amount)}</span></div>
          <div class="meta-item"><span class="k">Forma de pago</span><span class="v">${esc(p.payMethod || 'Efectivo')}</span></div>
          <div class="meta-item"><span class="k">Proveedor</span><span class="v">${dash(p.supplier)}</span></div>
        </div>
        <table class="receipt-table">
          <thead><tr>
            <th style="width:26px">N°</th><th style="width:80px">Código</th><th>Material / Características</th><th style="width:40px">Und.</th>
            <th style="width:50px">Stock</th><th style="width:50px">Solic.</th><th style="width:50px">Comprar</th><th style="width:50px">Autoriz.</th>
            <th style="width:50px">Recib.</th><th style="width:60px">P. Unit.</th><th style="width:65px">Pagado</th><th style="width:90px">Obs.</th>
          </tr></thead>
          <tbody>${rows || '<tr><td colspan="12">Sin detalle</td></tr>'}</tbody>
          <tfoot><tr>
            <td colspan="6" style="text-align:right"><strong>TOTALES</strong></td>
            <td style="text-align:right"><strong>${qtyFmt(totalBuy)}</strong></td>
            <td></td><td></td><td></td>
            <td style="text-align:right"><strong>${moneyFmt(totalPaid)}</strong></td>
            <td></td>
          </tr></tfoot>
        </table>
        <div class="receipt-notes"><span class="k">RESUMEN DE RENDICIÓN</span>
          Monto entregado: <strong>Bs. ${moneyFmt(p.amount)}</strong> &nbsp; | &nbsp;
          Total pagado: <strong>Bs. ${moneyFmt(totalPaid)}</strong> &nbsp; | &nbsp;
          ${saldo >= 0 ? 'Saldo a devolver' : 'Exceso / reintegro'}: <strong>Bs. ${moneyFmt(Math.abs(saldo))}</strong>
          ${o.receiptNumber ? `<br>Comprobante de recepción generado: <strong>${esc(o.receiptNumber)}</strong> (stock actualizado)` : ''}
        </div>
        <div class="receipt-notes"><span class="k">OBSERVACIONES GENERALES</span>${dash(o.notes)}</div>
        <div class="sig-grid four">
          <div class="sig-col"><div class="sig-sp" style="height:55px"></div><div class="sig-line">RESPONSABLE DE PEDIDO</div><div class="sig-name">${esc(o.requester)}</div></div>
          <div class="sig-col"><div class="sig-sp" style="height:55px"></div><div class="sig-line">APROBACIÓN / AUTORIZACIÓN</div></div>
          <div class="sig-col"><div class="sig-sp" style="height:55px"></div><div class="sig-line">RESPONSABLE DE COMPRA / RENDICIÓN</div><div class="sig-name">${esc(p.buyer)}</div></div>
          <div class="sig-col"><div class="sig-sp" style="height:55px"></div><div class="sig-line">RECEPCIÓN ALMACÉN / OBRA</div></div>
        </div>
        <div class="receipt-footer"><span>Generado por: ${esc(o.createdBy || 'Sistema')} | ${esc(fmtDate(o.createdAt))}</span><span>FOR-ALM-04 · ${esc((db.company && db.company.name) || COMPANY_NAME)}</span></div>
      </div>`;
  }
  function viewOrder(id) {
    const o = db.orders.find(x=>x.id===id); if(!o) return;
    byId('orderPrintArea').innerHTML = buildOrderHTML(o);
    byId('orderModal').classList.remove('hidden');
  }
  function deleteOrder(id) {
    const o = db.orders.find(x=>x.id===id); if(!o) return;
    if (!confirm(`¿Eliminar pedido ${o.number}? (No se reversarán movimientos de stock ya generados)`)) return;
    db.orders = db.orders.filter(x=>x.id!==id); saveDB(); renderOrders(); toast('Pedido eliminado.');
  }
  function renderOrders() {
    byId('baseCatalogBadge').textContent = `Material Base: ${MATERIAL_BASE.items.length} · Abr 2023: ${(PRICE_REF.items || []).length}`;
    const originSel = byId('orderOrigin');
    if (!originSel.options.length) originSel.innerHTML = `<option value="OBRA">Obra específica</option><option value="OFICINA">Oficina Central (pedido general)</option>`;
    const workSel = byId('orderWork');
    const prev = workSel.value;
    const obras = db.warehouses.filter(w => w.type === 'OBRA');
    workSel.innerHTML = obras.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join('') || '<option value="">(Sin obras registradas)</option>';
    if (prev && obras.some(w => w.id === prev)) workSel.value = prev;
    const filterSel = byId('orderWorkFilter');
    const prevFilter = filterSel.value;
    filterSel.innerHTML = `<option value="">Todos (oficina ve todos)</option><option value="OFICINA">Pedidos generales de oficina</option>` + obras.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join('');
    if (prevFilter) filterSel.value = prevFilter;
    syncOrderOriginUI();
    byId('orderDate').value = byId('orderDate').value || todayISO();
    const tbody = byId('tblOrders').querySelector('tbody');
    const all = [...db.orders].sort((a,b)=> new Date(b.date) - new Date(a.date));
    const f = filterSel.value;
    const rows = !f ? all : all.filter(o => f === 'OFICINA' ? (o.origin === 'OFICINA' || !o.workId) : o.workId === f);
    byId('ordersCountBadge').textContent = `${rows.length} / ${all.length}`;
    tbody.innerHTML = rows.length ? rows.map(o => `
      <tr>
        <td><strong>${esc(o.number)}</strong>${o.receiptNumber ? `<div class="muted" style="font-size:10px">${esc(o.receiptNumber)}</div>` : ''}</td>
        <td>${esc(fmtDateShort(o.date))}</td>
        <td>${o.origin === 'OFICINA' ? statusPill('OFICINA · General', 'info') : statusPill('OBRA', 'ok')}<div class="muted" style="font-size:10px">${o.origin === 'OFICINA' ? 'Oficina Central' : esc(warehouseName(o.workId))}</div></td>
        <td>${esc(o.requester)}</td>
        <td>${o.lines.length}</td>
        <td>${statusPill(o.status || 'Solicitado', o.status === 'Recibido' ? 'ok' : o.status === 'En compra' ? 'warn' : 'info')}</td>
        <td class="actions-cell">
          <button class="action-link" data-view-order="${o.id}">Ver / Imprimir</button>
          ${o.receiptId ? `<button class="action-link" data-open-receipt="${o.receiptId}">Ingreso</button>` : ''}
          <button class="action-link danger" data-del-order="${o.id}">Eliminar</button>
        </td>
      </tr>`).join('') : `<tr><td colspan="7" class="empty">No hay pedidos para este filtro.</td></tr>`;
    if (!byId('tblOrderLines').querySelector('tbody').children.length) addOrderLine();
    refreshOrderLineOptions();
  }

  // ---------- Reports / Kardex ----------
  function renderReports() {
    const itemSel = byId('kardexItem');
    const whSel = byId('kardexWarehouse');
    const prevItem = itemSel.value;
    const prevWh = whSel.value;
    itemSel.innerHTML = db.items.slice().sort((a,b)=>a.code.localeCompare(b.code)).map(it => `<option value="${it.id}">${esc(it.code)} - ${esc(it.name)}</option>`).join('');
    whSel.innerHTML = `<option value="">Todos los almacenes</option>` + db.warehouses.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join('');
    if (prevItem && db.items.some(i=>i.id===prevItem)) itemSel.value = prevItem;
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
          else if ((m.type === 'SALIDA' || m.type === 'TRANSFERENCIA' || m.type === 'DEVOLUCION')) {
            if (m.originWarehouseId === whId) exit = num(l.qty);
            if (m.destWarehouseId === whId) entry = num(l.qty);
          }
          if (entry === 0 && exit === 0) return;
          relevant.push({ date: m.date, number: m.number, type: m.type, origin: warehouseName(m.originWarehouseId), dest: warehouseName(m.destWarehouseId), entry, exit, responsible: m.receiver || m.deliverer || '' });
        } else {
          let entry=0, exit=0;
          if (m.type === 'INGRESO') entry = num(l.qty);
          else if (m.type === 'AJUSTE') { if (num(l.qty) >= 0) entry = num(l.qty); else exit = Math.abs(num(l.qty)); }
          else { exit = num(l.qty); entry = (m.destWarehouseId ? num(l.qty) : 0); }
          relevant.push({ date: m.date, number: m.number, type: m.type, origin: warehouseName(m.originWarehouseId), dest: warehouseName(m.destWarehouseId), entry, exit, responsible: m.receiver || m.deliverer || '', global:true });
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

  // ---------- Settings ----------
  function renderSettings() {
    const tbody = byId('tblWarehouses').querySelector('tbody');
    tbody.innerHTML = db.warehouses.map(w => `
      <tr>
        <td>${esc(w.name)}</td>
        <td>${esc(w.type)}</td>
        <td>${esc(w.project || '')}</td>
        <td class="actions-cell"><button class="action-link danger" data-del-wh="${w.id}">Eliminar</button></td>
      </tr>`).join('') || `<tr><td colspan="4" class="empty">Sin almacenes.</td></tr>`;
    byId('companyName').value = db.company.name || COMPANY_NAME;
    byId('companyId').value = db.company.id || '';
    byId('companyAddress').value = db.company.address || '';
    byId('companyPrefix').value = db.company.prefix || COMPANY_PREFIX;
    byId('syncUrl').value = localStorage.getItem(SYNC_URL_KEY) || '';
  }
  function addWarehouse(e) {
    e.preventDefault();
    const name = byId('whName').value.trim();
    if (!name) return;
    db.warehouses.push({ id: uid(), name, type: byId('whType').value, project: byId('whProject').value.trim() });
    saveDB(); byId('warehouseForm').reset(); renderAll(); toast('Almacén/obra agregado.');
  }
  function deleteWarehouse(id) {
    const w = getWarehouse(id); if (!w) return;
    const used = db.movements.some(m => m.originWarehouseId === id || m.destWarehouseId === id) || Object.keys(db.stock).some(k=>k.startsWith(id+'__'));
    if (used) return toast('No se puede eliminar: el almacén tiene movimientos/stock.', 'error');
    if (db.warehouses.length <= 1) return toast('Debe existir al menos un almacén.', 'error');
    if (!confirm(`¿Eliminar ${w.name}?`)) return;
    db.warehouses = db.warehouses.filter(x=>x.id!==id);
    if (db.session.warehouseId === id) db.session.warehouseId = db.warehouses[0].id;
    saveDB(); renderAll(); toast('Almacén eliminado.');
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
  function resetDemo() {
    if (!confirm('Esto borrará los datos actuales de este navegador y cargará la demo. ¿Continuar?')) return;
    db = seedDB(); saveTrackedDB([{ action: 'RESET_DEMO', entity: 'database', label: 'Demo restablecida' }]); renderAll(); showView('dashboard'); toast('Demo restablecida.');
  }

  // ---------- Event Wiring ----------
  function wireEvents() {
    qsa('#nav button').forEach(b => b.addEventListener('click', () => showView(b.dataset.view)));
    byId('btnSaveSession').addEventListener('click', saveSessionFromUI);
    byId('sessionWarehouse').addEventListener('change', () => {
      db.session.warehouseId = byId('sessionWarehouse').value;
      db.session.user = byId('sessionUser').value.trim() || db.session.user;
      db.session.role = byId('sessionRole').value;
      saveDB(); renderMovementSelectors(); toast('Almacén activo actualizado.');
    });
    byId('quickNewIngreso').addEventListener('click', () => { showView('movements'); byId('movType').value='INGRESO'; clearMovementForm(); });
    byId('quickNewSalida').addEventListener('click', () => { showView('movements'); byId('movType').value='SALIDA'; clearMovementForm(); });

    // Items + Registro de precios
    byId('btnNewItem').addEventListener('click', () => openItemModal());
    byId('itemSearch').addEventListener('input', renderItems);
    byId('itemCategoryFilter').addEventListener('change', renderItems);
    byId('priceSearch').addEventListener('input', renderPriceRefTable);
    byId('manualPriceForm').addEventListener('submit', saveManualPrice);
    byId('itemCategory').addEventListener('change', () => { if (!byId('itemId').value) byId('itemCode').value = nextItemCode(byId('itemCategory').value); });
    byId('itemForm').addEventListener('submit', saveItem);
    qsa('[data-close-modal]').forEach(b => b.addEventListener('click', () => closeModal(b.dataset.closeModal)));

    // Movements
    byId('movType').addEventListener('change', () => { syncMovementTypeUI(); refreshLineItemOptions(); });
    byId('movOrigin').addEventListener('change', () => { refreshLineItemOptions(); });
    byId('btnAddLine').addEventListener('click', () => addLineRow());
    byId('btnClearMovement').addEventListener('click', () => { clearMovementForm(); toast('Formulario limpiado.'); });
    byId('movementForm').addEventListener('submit', submitMovement);
    qsa('[data-clear-sig]').forEach(b => b.addEventListener('click', () => clearSignature(b.dataset.clearSig)));
    byId('btnPrintReceipt').addEventListener('click', printReceipt);

    // Receipts
    byId('receiptWorkFilter').addEventListener('change', renderReceiptsTable);
    byId('receiptMonthFilter').addEventListener('change', renderReceiptsTable);
    byId('receiptTypeFilter').addEventListener('change', renderReceiptsTable);
    byId('receiptSearch').addEventListener('input', renderReceiptsTable);
    byId('btnExportReceipts').addEventListener('click', exportFilteredReceipts);
    byId('btnClearReceiptFilters').addEventListener('click', () => {
      byId('receiptWorkFilter').value = '';
      byId('receiptMonthFilter').value = '';
      byId('receiptTypeFilter').value = '';
      byId('receiptSearch').value = '';
      renderReceiptsTable();
    });

    // Stock
    byId('stockSearch').addEventListener('input', renderStock);
    byId('stockWarehouseFilter').addEventListener('change', renderStock);
    byId('stockCategoryFilter').addEventListener('change', renderStock);

    // Assets
    byId('assetSearch').addEventListener('input', renderAssets);
    byId('btnNewAsset').addEventListener('click', () => { clearAssetForm(); window.scrollTo({top:0,behavior:'smooth'}); });
    byId('btnAssetClear').addEventListener('click', clearAssetForm);
    byId('assetForm').addEventListener('submit', saveAsset);
    byId('assetCategory').addEventListener('change', () => {
      if (!byId('assetId').value) {
        byId('assetCode').value = nextAssetCode(byId('assetCategory').value);
        if (!byId('assetLifeYears').value) byId('assetLifeYears').value = DEFAULT_LIFE_YEARS[byId('assetCategory').value] || '';
      }
    });
    byId('assetDestType').addEventListener('change', syncAssetDestinationOptions);
    byId('assetLocation').addEventListener('change', () => {
      const opt = byId('assetLocation').selectedOptions[0];
      if (opt) byId('assetDestType').value = ({ OBRA: 'OBRA', GENERAL: 'OFICINA' })[opt.dataset.type] || 'ALMACEN';
    });
    byId('btnPrintAssetFicha').addEventListener('click', () => printModal('assetModal', 'printing-asset'));

    // Orders
    byId('btnAddOrderLine').addEventListener('click', () => addOrderLine());
    byId('btnOrderClear').addEventListener('click', clearOrderForm);
    byId('orderForm').addEventListener('submit', saveOrder);
    byId('orderOrigin').addEventListener('change', syncOrderOriginUI);
    byId('orderWorkFilter').addEventListener('change', renderOrders);
    byId('orderAmount').addEventListener('input', updateOrderTotals);
    byId('btnPrintOrder').addEventListener('click', () => printModal('orderModal', 'printing-order'));
    byId('orderQuickSearch').addEventListener('input', renderOrderSuggestions);
    byId('orderQuickSearch').addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); const first = byId('orderSuggestions').querySelector('[data-sug]'); if (first) addQuickSuggestion(Number(first.dataset.sug)); else if (byId('orderQuickSearch').value.trim()) addNewQuickOrderLine(byId('orderQuickSearch').value); }
      else if (e.key === 'Escape') byId('orderSuggestions').classList.add('hidden');
    });
    byId('orderSuggestions').addEventListener('click', e => {
      const item = e.target.closest('[data-sug]'); if (item) addQuickSuggestion(Number(item.dataset.sug));
    });
    byId('btnPasteOrderLines').addEventListener('click', () => { byId('pasteText').value = ''; byId('pastePreview').textContent = ''; byId('pasteModal').classList.remove('hidden'); });
    byId('pasteText').addEventListener('input', () => {
      const n = parseOrderPaste(byId('pasteText').value).length;
      byId('pastePreview').textContent = n ? `Se reconocen ${n} líneas listas para agregar.` : '';
    });
    byId('btnApplyPaste').addEventListener('click', applyOrderPaste);
    byId('btnRepeatOrder').addEventListener('click', repeatLastOrder);

    // Reports
    byId('kardexItem').addEventListener('change', renderKardex);
    byId('kardexWarehouse').addEventListener('change', renderKardex);
    byId('btnPrintKardex').addEventListener('click', printKardex);

    // Settings / Sync
    byId('warehouseForm').addEventListener('submit', addWarehouse);
    byId('companyForm').addEventListener('submit', saveCompany);
    byId('btnSaveSyncUrl').addEventListener('click', () => {
      localStorage.setItem(SYNC_URL_KEY, byId('syncUrl').value.trim());
      toast('URL de la API guardada.');
      pullCloud(false);
    });
    byId('btnSyncNow').addEventListener('click', async () => {
      if (await pullCloud(false)) await pushCloud();
      renderSettings();
    });

    // Data
    byId('btnExport').addEventListener('click', exportData);
    byId('importFile').addEventListener('change', e => { importData(e.target.files[0]); e.target.value=''; });
    byId('btnReset').addEventListener('click', resetDemo);

    // Delegated actions
    document.addEventListener('click', (e) => {
      const t = e.target;
      const open = t.closest('[data-open-receipt]'); if (open) return openReceipt(open.dataset.openReceipt);
      const priceOfItem = t.closest('[data-price-of-item]'); if (priceOfItem) return openPriceModal(priceOfItem.dataset.priceOfItem);
      const priceItemBtn = t.closest('[data-price-item]'); if (priceItemBtn) return openPriceModal(null, priceItemBtn.dataset.priceItem);
      const extractRef = t.closest('[data-extract-ref]'); if (extractRef) { const created = extractRefToItem(extractRef.dataset.extractRef); if (created) openPriceModal(created.id, extractRef.dataset.extractRef); return; }
      const editItem = t.closest('[data-edit-item]'); if (editItem) return openItemModal(editItem.dataset.editItem);
      const delItem = t.closest('[data-del-item]'); if (delItem) return deleteItem(delItem.dataset.delItem);
      const ficha = t.closest('[data-ficha-asset]'); if (ficha) return openAssetFicha(ficha.dataset.fichaAsset);
      const editAssetBtn = t.closest('[data-edit-asset]'); if (editAssetBtn) return editAsset(editAssetBtn.dataset.editAsset);
      const delAsset = t.closest('[data-del-asset]'); if (delAsset) return deleteAsset(delAsset.dataset.delAsset);
      const viewOrdBtn = t.closest('[data-view-order]'); if (viewOrdBtn) return viewOrder(viewOrdBtn.dataset.viewOrder);
      const delOrder = t.closest('[data-del-order]'); if (delOrder) return deleteOrder(delOrder.dataset.delOrder);
      const delWh = t.closest('[data-del-wh]'); if (delWh) return deleteWarehouse(delWh.dataset.delWh);
    });
    qsa('.modal').forEach(m => m.addEventListener('click', e => { if (e.target === m) m.classList.add('hidden'); }));
  }

  // ---------- Init ----------
  async function init() {
    setupSignature('sigDeliver');
    setupSignature('sigReceive');
    // Autenticación obligatoria contra el servidor; si hay sesión válida continúa
    const session = window.MLAuth ? await window.MLAuth.verify() : null;
    if (!session && window.location.pathname !== '/' && !window.location.pathname.endsWith('/login.html')) return;
    window.MLPermissions?.applyToNav();
    wireEvents();
    clearAssetForm();
    addLineRow();
    addOrderLine();
    renderAll();
    const lastView = db.session.lastView;
    if (lastView && views.includes(lastView) && window.MLPermissions.canView(lastView)) showView(lastView); else window.MLApp.__pendingFirstView = 'dashboard';
    setInterval(updateClock, 30000);
    await pullCloud(true);
    lastDBSnapshot = snapshotForAudit();
    if (window.MLApp.__pendingFirstView) { showView(window.MLApp.__pendingFirstView); delete window.MLApp.__pendingFirstView; }
    window.MLApi?.startRealtime(notifyRealtime);
  }
  document.addEventListener('DOMContentLoaded', init);
})();

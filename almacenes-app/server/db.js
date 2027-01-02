'use strict';
const fs = require('fs');
const crypto = require('crypto');
const { DATA_DIR, DB_FILE, COMPANY_NAME } = require('./config');
const { hashPassword } = require('./auth');
const { buildMasterItems } = require('./master-items');

const uid = (p = 'id') => p + '_' + crypto.randomBytes(6).toString('hex');

function emptyDB() {
  return {
    version: 5,
    company: { name: COMPANY_NAME, id: '', address: 'Bolivia', prefix: 'ML' },
    session: {}, counters: {}, warehouses: [], items: [], stock: {},
    movements: [], assets: [], orders: [], rendiciones: [], reservations: {},
    priceHistory: [], priceLinks: {},
    users: [], roles: [], obras: [], workFolders: [], auditLog: [], sessions: [],
    attachments: [], payments: [],
    revision: 0
  };
}

function loadDB() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    const db = migrateSchema(emptyDB());
    return { db, revision: 0 };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    const db = parsed.db || parsed;
    return { db: migrateSchema(db), revision: Number(parsed.revision ?? db.revision) || 0 };
  } catch (e) {
    console.error('Error leyendo BD, se inicia vacía:', e.message);
    return { db: migrateSchema(emptyDB()), revision: 0 };
  }
}

function ensureBaseWarehouses(db) {
  db.warehouses = db.warehouses || [];
  const base = [
    { code: 'GENERAL', name: 'ALMACÉN GENERAL', type: 'GENERAL', folderScope: 'GENERAL', system: true, project: 'Almacén General' },
    { code: 'OFICINA', name: 'ALMACÉN OFICINA', type: 'OFICINA', folderScope: 'OFICINA', system: true, project: 'Oficina Central' }
  ];
  base.forEach(b => {
    let w = db.warehouses.find(x => x.code === b.code || x.folderScope === b.code);
    if (!w) { w = { id: uid('wh'), ...b }; db.warehouses.push(w); }
    else Object.assign(w, { code: b.code, name: b.name, type: b.type, folderScope: b.folderScope, system: true });
  });
}

function migrateSchema(db) {
  if (!db || typeof db !== 'object') return emptyDB();
  const base = emptyDB();
  Object.keys(base).forEach(k => { if (db[k] === undefined) db[k] = base[k]; });
  db.version = 5;
  if (!db.company || !db.company.name || /CICEC|Empresa Constructora/i.test(db.company.name)) db.company.name = COMPANY_NAME;
  if (!db.company.prefix) db.company.prefix = 'ML';
  if (db.company.id) db.company.id = '';

  // Roles oficiales (matriz RBAC). Se sincronizan por id para actualizar permisos.
  const defaults = defaultRoles();
  const byId = new Map((db.roles || []).map(r => [r.id, r]));
  defaults.forEach(r => {
    const ex = byId.get(r.id);
    if (!ex) { db.roles.push(r); byId.set(r.id, r); }
    else { ex.name = r.name; ex.permissions = r.permissions.slice(); ex.description = r.description; ex.assignedBy = r.assignedBy; ex.system = true; }
  });
  // mantener solo roles oficiales + personalizados no-sistema
  const allowed = new Set(defaults.map(r=>r.id));
  db.roles = (db.roles || []).filter(r => allowed.has(r.id) || r.system === false);

  // Compatibilidad de roles antiguos -> nuevos ids
  const roleMap = {
    ROL_ADMIN: 'ROL_DEV', ROL_JEFE_LOG: 'ROL_LOGISTICA', ROL_ALM_GENERAL: 'ROL_ALM_GENERAL',
    ROL_ALM_OBRA: 'ROL_ALM_OBRA', ROL_ALM_OFICINA: 'ROL_ALM_OFICINA', ROL_COMPRAS: 'ROL_COMPRAS',
    ROL_AUDITOR: 'ROL_GERENCIA', ROL_RESIDENTE: 'ROL_RESIDENTE', ROL_ADMIN_OBRA: 'ROL_ADMIN_OBRA',
    ROL_GERENTE_GENERAL: 'ROL_GERENTE_GENERAL', ROL_GERENTE_TECNICO: 'ROL_GERENTE_TECNICO'
  };
  (db.users || []).forEach(u => { if (roleMap[u.roleId]) u.roleId = roleMap[u.roleId]; });

  // Usuario desarrollador (cuenta técnica)
  if (!Array.isArray(db.users) || !db.users.length) {
    db.users = [defaultDevUser()];
  } else {
    const dev = db.users.find(u => u.username === 'developer' || u.roleId === 'ROL_DEV');
    if (!dev) db.users.unshift(defaultDevUser());
    else { dev.roleId = 'ROL_DEV'; dev.active = true; if (!dev.fullName) dev.fullName = 'Desarrollador (Cuenta técnica)'; }
    // admin legacy como dev técnico
    const admin = db.users.find(u => u.username === 'admin');
    if (admin && !dev) { admin.roleId = 'ROL_DEV'; }
  }

  ensureBaseWarehouses(db);
  if (!Array.isArray(db.items) || !db.items.length) db.items = buildMasterItems();

  // Obras derivadas de almacenes de obra existentes
  if (!Array.isArray(db.obras)) db.obras = [];
  const obraByName = new Map(db.obras.map(o => [String(o.name || '').trim().toLowerCase(), o]));
  (db.warehouses || []).forEach(w => {
    if (w.system || (w.type !== 'OBRA' && !w.obraId)) return;
    const key = String(w.project || w.name || '').trim().toLowerCase();
    let obra = (w.obraId && db.obras.find(o => o.id === w.obraId)) || obraByName.get(key);
    if (!obra) {
      obra = {
        id: uid('obra'), code: 'OBRA-' + String(db.obras.length + 1).padStart(3, '0'),
        name: w.project || w.name, status: 'En desarrollo',
        locationText: '', mapsUrl: '', mapsEmbedUrl: '',
        warehouseId: w.id, notes: '', folderPath: '',
        createdBy: 'Sistema (migración)', createdAt: new Date().toISOString()
      };
      db.obras.push(obra);
      obraByName.set(key, obra);
    }
    w.obraId = obra.id; w.type = 'OBRA'; w.code = obra.code; w.folderScope = obra.id;
    w.name = `ALMACÉN ${String(obra.name || '').toUpperCase()}`; w.project = obra.name;
    if (!obra.warehouseId) obra.warehouseId = w.id;
  });

  const usedWhIds = new Set();
  (db.movements || []).forEach(m => { if (m.originWarehouseId) usedWhIds.add(m.originWarehouseId); if (m.destWarehouseId) usedWhIds.add(m.destWarehouseId); });
  (db.orders || []).forEach(o => { if (o.workId) usedWhIds.add(o.workId); });
  (db.assets || []).forEach(a => { if (a.location) usedWhIds.add(a.location); });
  Object.keys(db.stock || {}).forEach(k => { const wh = String(k).split('__')[0]; if (wh) usedWhIds.add(wh); });
  db.warehouses = db.warehouses.filter(w => w.system || w.obraId || usedWhIds.has(w.id) || (db.obras || []).some(o => o.warehouseId === w.id));

  ['workFolders', 'auditLog', 'attachments', 'payments', 'rendiciones', 'priceHistory', 'movements', 'orders', 'users', 'roles', 'sessions'].forEach(k => {
    if (!Array.isArray(db[k])) db[k] = [];
  });
  (db.orders || []).forEach(o => {
    if (!Array.isArray(o.buyerUserIds)) o.buyerUserIds = o.approval?.buyerUserId ? [o.approval.buyerUserId] : [];
    if (o.approval && !o.approval.buyerUserIds) o.approval.buyerUserIds = o.buyerUserIds.slice();
  });
  (db.rendiciones || []).forEach(r => { if (r.pendingFinal === undefined) r.pendingFinal = false; });
  if (!db.priceLinks || typeof db.priceLinks !== 'object') db.priceLinks = {};
  if (!db.reservations || typeof db.reservations !== 'object') db.reservations = {};
  if (!db.counters || typeof db.counters !== 'object') db.counters = {};
  return db;
}

function defaultDevUser() {
  return {
    id: uid('usr'), username: 'developer', fullName: 'Desarrollador (Cuenta técnica)',
    roleId: 'ROL_DEV', cargo: 'Desarrollador / Testing', obraIds: [],
    passwordHash: hashPassword(process.env.ADMIN_INITIAL_PASSWORD || 'MLDev2026!'),
    mustChangePassword: true, active: true,
    createdBy: 'Sistema', createdAt: new Date().toISOString()
  };
}

function defaultRoles() {
  const readAll = ['dashboard','obras','items','movements','receipts','stock','assets','orders','rendiciones','archivos','reportes','audit.view','readonly'];
  return [
    { id: 'ROL_GERENTE_GENERAL', name: 'Gerente General', assignedBy: 'Sistema', system: true, permissions: readAll.slice(), description: 'Solo lectura total. Puede ver e imprimir todo y ver/descargar cualquier carpeta o documento. Sin modificaciones.' },
    { id: 'ROL_GERENTE_TECNICO', name: 'Gerente Técnico', assignedBy: 'Sistema', system: true, permissions: readAll.slice(), description: 'Solo lectura total. Puede ver e imprimir todo y ver/descargar cualquier carpeta o documento. Sin modificaciones.' },
    { id: 'ROL_LOGISTICA', name: 'Gerente / Responsable de Logística', assignedBy: 'Sistema', system: true, permissions: ['dashboard','obras','obras.create','items','movements','receipts','stock','assets','orders','orders.approve','rendiciones','archivos','reportes','settings','admin.users','admin.roles','audit.view'], description: 'Ve todo el software. Autoriza cantidades del Paso 2 y designa comprador(es). Administra usuarios. Sin modificar catálogo/stock/movimientos/rendiciones fuera del Paso 2.' },
    { id: 'ROL_ALM_GENERAL', name: 'Responsable de Almacén General', assignedBy: 'Sistema', system: true, permissions: ['dashboard','items','movements','receipts','stock','assets','orders','rendiciones','archivos','reportes','movements.create','orders.receive','only.assigned.warehouses'], description: 'Controla almacenes asignados (General/obras/oficina). Modifica ítems, ingresos/salidas, comprobantes, stock y activos. Pedidos solo ver; rendición solo ver (pendiente hasta finalizar Paso 3). Carpetas: solo Pedidos.' },
    { id: 'ROL_ALM_OBRA', name: 'Responsable de Almacén de Obra', assignedBy: 'Sistema', system: true, permissions: ['dashboard','obras','items','movements','receipts','stock','assets','orders','rendiciones','archivos','reportes','movements.create','orders.receive','only.own.obra','only.assigned.warehouses'], description: 'Controla almacenes de obra asignados. Modifica ítems, ingresos/salidas, comprobantes, stock y activos. Pedidos solo ver; rendición solo ver (pendiente hasta finalizar Paso 3). Carpetas: solo Pedidos.' },
    { id: 'ROL_ALM_OFICINA', name: 'Responsable de Almacén Oficina', assignedBy: 'Sistema', system: true, permissions: ['dashboard','items','movements','receipts','stock','assets','orders','rendiciones','archivos','reportes','movements.create','orders.receive','only.assigned.warehouses'], description: 'Controla almacén de oficina asignado. Modifica ítems, ingresos/salidas, comprobantes, stock y activos. Pedidos solo ver; rendición solo ver (pendiente hasta finalizar Paso 3). Carpetas: solo Pedidos.' },
    { id: 'ROL_RESIDENTE', name: 'Residente de Obra', assignedBy: 'Sistema', system: true, permissions: ['dashboard','obras','items','stock','assets','orders','orders.create','rendiciones','archivos','reportes','only.own.obra'], description: 'Elabora pedidos de material (control total de pedidos). Ve stock y activos. Rendición solo ver (pendiente hasta finalizar Paso 3). Carpetas: solo Pedidos de su obra.' },
    { id: 'ROL_ADMIN_OBRA', name: 'Administrador de Obra', assignedBy: 'Sistema', system: true, permissions: ['dashboard','obras','items','stock','assets','orders','orders.create','rendiciones','archivos','reportes','only.own.obra'], description: 'Mismas atribuciones que Residente de Obra (usuario distinto). Elabora pedidos; ve stock/activos; rendición pendiente; carpetas solo Pedidos.' },
    { id: 'ROL_COMPRAS', name: 'Responsable de Compras', assignedBy: 'Sistema', system: true, permissions: ['dashboard','items','orders','rendiciones','payments.create','archivos','reportes'], description: 'Ve pedidos. Cuando es designado en Paso 2, registra rendiciones, respaldos e imprime. Carpetas: solo Rendición de cuentas.' },
    { id: 'ROL_DEV', name: 'Desarrollador (Cuenta técnica)', assignedBy: 'Sistema', system: true, permissions: ['*','dev.impersonate'], description: 'Cuenta técnica para pruebas. Acceso total y puede usar "Ver como" para testear permisos.' }
  ];
}

function writeAtomic(file, text) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

function saveDB(db, revision) {
  db.revision = revision;
  writeAtomic(DB_FILE, JSON.stringify(db));
}

module.exports = { uid, emptyDB, loadDB, migrateSchema, ensureBaseWarehouses, defaultRoles, defaultDevUser, writeAtomic, saveDB };

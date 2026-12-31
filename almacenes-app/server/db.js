'use strict';
const fs = require('fs');
const crypto = require('crypto');
const { DATA_DIR, DB_FILE, COMPANY_NAME } = require('./config');
const { hashPassword } = require('./auth');
const { buildMasterItems } = require('./master-items');

const uid = (p = 'id') => p + '_' + crypto.randomBytes(6).toString('hex');

function emptyDB() {
  return {
    version: 4,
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
  if (!fs.existsSync(DB_FILE)) return { db: emptyDB(), revision: 0 };
  try {
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    const db = parsed.db || parsed;
    return { db: migrateSchema(db), revision: Number(parsed.revision ?? db.revision) || 0 };
  } catch (e) {
    console.error('Error leyendo BD, se inicia vacía:', e.message);
    return { db: emptyDB(), revision: 0 };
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
  db.version = 4;
  if (!db.company || !db.company.name || /CICEC|Empresa Constructora/i.test(db.company.name)) db.company.name = COMPANY_NAME;
  if (!db.company.prefix) db.company.prefix = 'ML';
  if (db.company.id) db.company.id = ''; // RUC/NIT no se imprime en ningún documento

  // Roles por defecto (matriz RBAC editable por Administrador / Jefe de Logística)
  if (!Array.isArray(db.roles) || !db.roles.length) db.roles = defaultRoles();
  else {
    const existing = new Set(db.roles.map(r => r.id));
    defaultRoles().forEach(r => { if (!existing.has(r.id)) db.roles.push(r); });
    const jefe = db.roles.find(r => r.id === 'ROL_JEFE_LOG');
    if (jefe && !jefe.permissions.includes('rendiciones.approve')) jefe.permissions.push('rendiciones.approve');
  }

  // Usuario administrador inicial (cambio obligatorio de contraseña en primer acceso)
  if (!Array.isArray(db.users) || !db.users.length) {
    db.users = [{
      id: uid('usr'), username: 'admin', fullName: 'Administrador del Sistema',
      roleId: 'ROL_ADMIN', cargo: 'Administrador', obraIds: [],
      passwordHash: hashPassword(process.env.ADMIN_INITIAL_PASSWORD || 'MLAdmin2026!'),
      mustChangePassword: true, active: true,
      createdBy: 'Sistema', createdAt: new Date().toISOString()
    }];
  }

  ensureBaseWarehouses(db);

  // Catálogo maestro único: siempre disponible en la BD compartida (6.812 ítems)
  if (!Array.isArray(db.items) || !db.items.length) db.items = buildMasterItems();

  // Obras derivadas de almacenes de obra existentes (compatibilidad con versiones anteriores)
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
    w.obraId = obra.id;
    w.type = 'OBRA';
    w.code = obra.code;
    w.folderScope = obra.id;
    w.name = `ALMACÉN ${String(obra.name || '').toUpperCase()}`;
    w.project = obra.name;
    if (!obra.warehouseId) obra.warehouseId = w.id;
  });

  // Eliminar almacenes de demostración huérfanos (sin obra ni movimientos)
  const usedWhIds = new Set();
  (db.movements || []).forEach(m => { if (m.originWarehouseId) usedWhIds.add(m.originWarehouseId); if (m.destWarehouseId) usedWhIds.add(m.destWarehouseId); });
  (db.orders || []).forEach(o => { if (o.workId) usedWhIds.add(o.workId); });
  (db.assets || []).forEach(a => { if (a.location) usedWhIds.add(a.location); });
  Object.keys(db.stock || {}).forEach(k => { const wh = String(k).split('__')[0]; if (wh) usedWhIds.add(wh); });
  db.warehouses = db.warehouses.filter(w => w.system || w.obraId || usedWhIds.has(w.id) || (db.obras || []).some(o => o.warehouseId === w.id));

  ['workFolders', 'auditLog', 'attachments', 'payments', 'rendiciones', 'priceHistory', 'movements', 'orders'].forEach(k => {
    if (!Array.isArray(db[k])) db[k] = [];
  });
  if (!db.priceLinks || typeof db.priceLinks !== 'object') db.priceLinks = {};
  if (!db.reservations || typeof db.reservations !== 'object') db.reservations = {};
  if (!db.counters || typeof db.counters !== 'object') db.counters = {};
  return db;
}

function defaultRoles() {
  return [
    { id: 'ROL_ADMIN', name: 'Administrador', assignedBy: 'Sistema', permissions: ['*'], description: 'Acceso total al sistema, obras, usuarios, roles y auditoría.' },
    { id: 'ROL_JEFE_LOG', name: 'Jefe de Logística', assignedBy: 'Sistema', permissions: ['dashboard', 'obras', 'items', 'movements', 'receipts', 'stock', 'assets', 'orders', 'rendiciones', 'rendiciones.approve', 'archivos', 'reportes', 'settings', 'admin.users', 'admin.roles', 'audit.view', 'orders.approve', 'obras.create'], description: 'Aprueba pedidos y rendiciones sin respaldo, reevalúa roles y cargos, ve el consolidado de todas las obras.' },
    { id: 'ROL_ALM_GENERAL', name: 'Almacén General', assignedBy: 'Sistema', permissions: ['dashboard', 'items', 'movements', 'receipts', 'stock', 'assets', 'orders', 'rendiciones', 'archivos', 'reportes', 'movements.create', 'orders.receive', 'orders.review'], description: 'Ingresos, salidas, transferencias, revisión de almacenes, stock general y recepción de compras.' },
    { id: 'ROL_ALM_OBRA', name: 'Almacén de Obra', assignedBy: 'Sistema', permissions: ['dashboard', 'obras', 'items', 'movements', 'receipts', 'stock', 'assets', 'orders', 'rendiciones', 'archivos', 'reportes', 'movements.create', 'orders.create', 'orders.receive', 'only.own.obra'], description: 'Operaciones y pedidos exclusivamente de su obra.' },
    { id: 'ROL_COMPRAS', name: 'Compras', assignedBy: 'Sistema', permissions: ['dashboard', 'items', 'orders', 'rendiciones', 'archivos', 'reportes', 'prices.manage', 'orders.create', 'payments.create'], description: 'Cotizaciones, precios vigentes, compras, rendiciones y pagos.' },
    { id: 'ROL_MANT', name: 'Mantenimiento', assignedBy: 'Sistema', permissions: ['dashboard', 'assets', 'stock', 'archivos', 'reportes', 'assets.manage'], description: 'Fichas de activos, vida útil, horómetro/km y mantenimiento.' },
    { id: 'ROL_AUDITOR', name: 'Auditor', assignedBy: 'Sistema', permissions: ['dashboard', 'obras', 'items', 'movements', 'receipts', 'stock', 'assets', 'orders', 'rendiciones', 'archivos', 'reportes', 'audit.view', 'readonly'], description: 'Solo lectura de comprobantes, rendiciones, adjuntos y auditoría.' },
    { id: 'ROL_RESIDENTE', name: 'Residente de Obra', assignedBy: 'Sistema', permissions: ['dashboard', 'obras', 'items', 'orders', 'rendiciones', 'archivos', 'reportes', 'orders.create', 'only.own.obra'], description: 'Solicita materiales y consulta su obra.' }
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

module.exports = { uid, emptyDB, loadDB, migrateSchema, ensureBaseWarehouses, defaultRoles, writeAtomic, saveDB };

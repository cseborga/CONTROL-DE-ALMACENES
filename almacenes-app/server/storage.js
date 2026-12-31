'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA_DIR, OBRA_FOLDERS, ALLOWED_MIME, MAX_UPLOAD_BYTES } = require('./config');
const { uid } = require('./db');
const audit = require('./audit');

function normPath(s) { return String(s || '').replace(/\\/g, '/'); }
function slugify(s) {
  return String(s || 'OBRA').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase().slice(0, 60) || 'OBRA';
}

// scopeId: id de obra, o 'GENERAL' / 'OFICINA'
function scopeOf(db, scopeId) {
  const id = String(scopeId || '');
  if (id === 'GENERAL' || id === 'OFICINA') {
    const wh = (db.warehouses || []).find(w => w.system && w.code === id);
    return {
      id, type: id, code: id, name: wh?.name || (id === 'GENERAL' ? 'ALMACÉN GENERAL' : 'ALMACÉN OFICINA'),
      folderPath: `almacenes/${id === 'GENERAL' ? 'ALMACEN_GENERAL' : 'ALMACEN_OFICINA'}`
    };
  }
  const obra = (db.obras || []).find(o => o.id === id || o.code === id);
  if (obra) return { id: obra.id, type: 'OBRA', code: obra.code || 'OBRA', name: obra.name, folderPath: obra.folderPath || '' };
  const wh = (db.warehouses || []).find(w => w.id === id);
  if (wh) {
    if (wh.folderScope === 'GENERAL' || wh.folderScope === 'OFICINA') return scopeOf(db, wh.folderScope);
    if (wh.obraId) return scopeOf(db, wh.obraId);
  }
  return null;
}

function scopeRoot(db, scope) {
  if (scope.type === 'OBRA') return normPath(path.join('obras', slugify(`${scope.code}_${scope.name}`)));
  return `almacenes/${scope.type === 'OFICINA' ? 'ALMACEN_OFICINA' : 'ALMACEN_GENERAL'}`;
}

function ensureScopeFolders(db, scope, auth, ip = '') {
  const rel = scopeRoot(db, scope);
  const abs = path.join(DATA_DIR, rel);
  const period = new Date().toISOString().slice(0, 7);
  const created = [];
  db.workFolders = db.workFolders || [];
  const scopeId = scope.id;

  const addLogical = (folderKey, rawPath, parent = '') => {
    const relPath = normPath(rawPath);
    let f = db.workFolders.find(x => x.obraId === scopeId && x.path === relPath);
    if (!f) {
      f = { id: uid('fld'), obraId: scopeId, scopeType: scope.type, key: folderKey, path: relPath, parentPath: parent, createdAt: new Date().toISOString() };
      db.workFolders.push(f);
      created.push(relPath);
    }
    return f;
  };

  addLogical('ROOT', rel, '');
  for (const f of OBRA_FOLDERS) {
    const p = normPath(path.join(rel, f.name));
    fs.mkdirSync(path.join(abs, f.name), { recursive: true });
    addLogical(f.key, p, rel);
    for (const sub of f.sub) {
      const sp = normPath(path.join(p, sub));
      fs.mkdirSync(path.join(abs, f.name, sub), { recursive: true });
      addLogical(`${f.key}/${sub}`, sp, p);
    }
    if (['PEDIDOS', 'RENDICIONES', 'PAGOS', 'COMPROBANTES', 'RESPALDOS'].includes(f.key)) {
      const mp = normPath(path.join(p, period));
      fs.mkdirSync(path.join(abs, f.name, period), { recursive: true });
      addLogical(`${f.key}/${period}`, mp, p);
    }
  }
  if (scope.type === 'OBRA') {
    const obra = (db.obras || []).find(o => o.id === scopeId);
    if (obra) obra.folderPath = rel;
  }
  if (auth) audit.append(db, auth, { action: 'CREATE_FOLDERS', entity: 'obra_folders', entityId: scopeId, obraId: scopeId, label: `Carpetas de ${scope.name}`, after: created });
  return rel;
}

function ensureObraFolders(db, obra, auth, ip = '') {
  return ensureScopeFolders(db, { id: obra.id, type: 'OBRA', code: obra.code || 'OBRA', name: obra.name }, auth, ip);
}

function ensureBaseScopes(db) {
  ['GENERAL', 'OFICINA'].forEach(id => {
    ensureScopeFolders(db, scopeOf(db, id));
  });
}

function ensurePeriodFolder(db, scope, folderKey, periodArg = '') {
  const rootKey = String(folderKey || 'RESPALDOS').split('/')[0];
  const def = OBRA_FOLDERS.find(f => f.key === rootKey) || OBRA_FOLDERS[4];
  const period = periodArg || new Date().toISOString().slice(0, 7);
  const root = scope.folderPath || scopeRoot(db, scope);
  const rel = normPath(path.join(root, def.name, period));
  fs.mkdirSync(path.join(DATA_DIR, rel), { recursive: true });
  if (!db.workFolders.some(x => x.obraId === scope.id && x.path === rel)) {
    db.workFolders.push({ id: uid('fld'), obraId: scope.id, scopeType: scope.type, key: `${def.key}/${period}`, path: rel, parentPath: rel.split('/').slice(0, -1).join('/'), createdAt: new Date().toISOString() });
  }
  return rel;
}

function saveAttachment(db, auth, payload, ip = '') {
  const mime = String(payload.mime || '').toLowerCase();
  const ext = ALLOWED_MIME[mime];
  if (!ext) throw Object.assign(new Error('Formato no permitido. Use JPG, PNG, WEBP, GIF o PDF.'), { status: 400 });
  const data = String(payload.base64 || '').replace(/^data:[^;]+;base64,/, '');
  const buf = Buffer.from(data, 'base64');
  if (!buf.length) throw Object.assign(new Error('Archivo vacío.'), { status: 400 });
  if (buf.length > MAX_UPLOAD_BYTES) throw Object.assign(new Error('El archivo supera el límite de 10 MB.'), { status: 413 });
  const scope = scopeOf(db, payload.obraId);
  if (!scope) throw Object.assign(new Error('Obra o almacén no encontrado.'), { status: 404 });
  const folderKey = payload.folderKey || 'RESPALDOS';
  const periodDir = ensurePeriodFolder(db, scope, folderKey, payload.period || '');
  const id = uid('att');
  const safeName = String(payload.fileName || `respaldo.${ext}`).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '').slice(0, 90) || `respaldo.${ext}`;
  const diskName = `${id}_${safeName}`;
  const abs = path.join(DATA_DIR, periodDir, diskName);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, buf);
  const rec = {
    id, obraId: scope.id, scopeType: scope.type, entityType: payload.entityType || 'rendicion', entityId: payload.entityId || '',
    folderKey, folderPath: periodDir, fileName: safeName, storageKey: `${periodDir}/${diskName}`,
    mime, size: buf.length, hash: crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16),
    notes: String(payload.notes || '').slice(0, 300), autoGenerated: !!payload.autoGenerated,
    uploadedBy: auth.user.id, uploadedByName: auth.user.fullName || auth.user.username,
    uploadedAt: new Date().toISOString()
  };
  db.attachments = db.attachments || [];
  db.attachments.push(rec);
  audit.append(db, auth, { action: payload.autoGenerated ? 'GENERATE_PDF' : 'UPLOAD', entity: 'attachment', entityId: id, obraId: scope.id, label: safeName, after: { fileName: safeName, size: buf.length, entityType: rec.entityType, entityId: rec.entityId } }, ip);
  return rec;
}

function saveDocumentPdf(db, auth, payload, ip = '') {
  return saveAttachment(db, auth, { ...payload, mime: 'application/pdf', autoGenerated: true }, ip);
}

function resolveAttachment(db, id) {
  const rec = (db.attachments || []).find(a => a.id === id);
  if (!rec) return null;
  const abs = path.resolve(DATA_DIR, rec.storageKey);
  if (!abs.startsWith(path.resolve(DATA_DIR) + path.sep)) return null;
  if (!fs.existsSync(abs)) return null;
  return { rec, abs };
}

function listObraFiles(db, scopeId) {
  return (db.attachments || []).filter(a => a.obraId === scopeId)
    .map(a => ({ ...a, url: `/api/attachments/${a.id}` }))
    .sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt)));
}

module.exports = { slugify, scopeOf, ensureScopeFolders, ensureObraFolders, ensureBaseScopes, ensurePeriodFolder, saveAttachment, saveDocumentPdf, resolveAttachment, listObraFiles };

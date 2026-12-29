'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA_DIR, OBRAS_DIR, OBRA_FOLDERS, ALLOWED_MIME, MAX_UPLOAD_BYTES } = require('./config');
const { uid } = require('./db');
const audit = require('./audit');

function normPath(s) { return String(s || '').replace(/\\/g, '/'); }
function slugify(s) {
  return String(s || 'OBRA').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase().slice(0, 60) || 'OBRA';
}
function ensureObraFolders(db, obra, auth, ip = '') {
  const slug = slugify(`${obra.code || 'OBRA'}_${obra.name || ''}`);
  const rel = normPath(path.join('obras', slug));
  const abs = path.join(DATA_DIR, rel);
  const period = new Date().toISOString().slice(0, 7);
  const created = [];
  db.workFolders = db.workFolders || [];

  const addLogical = (folderKey, rawPath, parent = '') => {
    const relPath = normPath(rawPath);
    let f = db.workFolders.find(x => x.obraId === obra.id && x.path === relPath);
    if (!f) {
      f = { id: uid('fld'), obraId: obra.id, key: folderKey, path: relPath, parentPath: parent, createdAt: new Date().toISOString() };
      db.workFolders.push(f);
      created.push(relPath);
    }
    return f;
  };

  addLogical('ROOT', rel, '');
  for (const f of OBRA_FOLDERS) {
    const p = path.join(rel, f.name).replace(/\\/g, '/');
    fs.mkdirSync(path.join(abs, f.name), { recursive: true });
    addLogical(f.key, p, rel);
    for (const sub of f.sub) {
      const sp = path.join(p, sub);
      fs.mkdirSync(path.join(abs, f.name, sub), { recursive: true });
      addLogical(`${f.key}/${sub}`, sp, p);
    }
    // Subcarpeta del mes en curso para organización por fecha
    if (['PEDIDOS', 'RENDICIONES', 'PAGOS', 'COMPROBANTES', 'RESPALDOS'].includes(f.key)) {
      const mp = path.join(p, period);
      fs.mkdirSync(path.join(abs, f.name, period), { recursive: true });
      addLogical(`${f.key}/${period}`, mp, p);
    }
  }
  obra.folderPath = rel.replace(/\\/g, '/');
  if (auth) audit.append(db, auth, { action: 'CREATE_FOLDERS', entity: 'obra_folders', entityId: obra.id, obraId: obra.id, label: `Carpetas de ${obra.name}`, after: created });
  return obra.folderPath;
}

function ensurePeriodFolder(db, obra, folderKey) {
  const def = OBRA_FOLDERS.find(f => f.key === folderKey) || OBRA_FOLDERS[4];
  const period = new Date().toISOString().slice(0, 7);
  const rel = path.join(obra.folderPath || path.join('obras', slugify(`${obra.code}_${obra.name}`)), def.name, period);
  fs.mkdirSync(path.join(DATA_DIR, rel), { recursive: true });
  const p = normPath(rel);
  if (!db.workFolders.some(x => x.obraId === obra.id && x.path === p)) {
    db.workFolders.push({ id: uid('fld'), obraId: obra.id, key: `${def.key}/${period}`, path: p, parentPath: p.split('/').slice(0, -1).join('/'), createdAt: new Date().toISOString() });
  }
  return p;
}

function saveAttachment(db, auth, payload, ip = '') {
  const mime = String(payload.mime || '').toLowerCase();
  const ext = ALLOWED_MIME[mime];
  if (!ext) throw Object.assign(new Error('Formato no permitido. Use JPG, PNG, WEBP, GIF o PDF.'), { status: 400 });
  const data = String(payload.base64 || '').replace(/^data:[^;]+;base64,/, '');
  const buf = Buffer.from(data, 'base64');
  if (!buf.length) throw Object.assign(new Error('Archivo vacío.'), { status: 400 });
  if (buf.length > MAX_UPLOAD_BYTES) throw Object.assign(new Error('El archivo supera el límite de 10 MB.'), { status: 413 });
  const obra = (db.obras || []).find(o => o.id === payload.obraId);
  if (!obra) throw Object.assign(new Error('Obra no encontrada.'), { status: 404 });
  const folderKey = payload.folderKey || 'RESPALDOS';
  const periodDir = ensurePeriodFolder(db, obra, folderKey);
  const id = uid('att');
  const safeName = String(payload.fileName || `respaldo.${ext}`).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '').slice(0, 90) || `respaldo.${ext}`;
  const diskName = `${id}_${safeName}`;
  const abs = path.join(DATA_DIR, periodDir, diskName);
  fs.writeFileSync(abs, buf);
  const rec = {
    id, obraId: obra.id, entityType: payload.entityType || 'rendicion', entityId: payload.entityId || '',
    folderKey, folderPath: periodDir, fileName: safeName, storageKey: `${periodDir}/${diskName}`,
    mime, size: buf.length, hash: crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16),
    notes: String(payload.notes || '').slice(0, 300),
    uploadedBy: auth.user.id, uploadedByName: auth.user.fullName || auth.user.username,
    uploadedAt: new Date().toISOString()
  };
  db.attachments = db.attachments || [];
  db.attachments.push(rec);
  audit.append(db, auth, { action: 'UPLOAD', entity: 'attachment', entityId: id, obraId: obra.id, label: safeName, after: { fileName: safeName, size: buf.length, entityType: rec.entityType, entityId: rec.entityId } }, ip);
  return rec;
}

function resolveAttachment(db, id) {
  const rec = (db.attachments || []).find(a => a.id === id);
  if (!rec) return null;
  const abs = path.resolve(DATA_DIR, rec.storageKey);
  if (!abs.startsWith(path.resolve(DATA_DIR) + path.sep)) return null;
  if (!fs.existsSync(abs)) return null;
  return { rec, abs };
}

function listObraFiles(db, obraId) {
  return (db.attachments || []).filter(a => a.obraId === obraId)
    .map(a => ({ ...a, url: `/api/attachments/${a.id}` }))
    .sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt)));
}

module.exports = { slugify, ensureObraFolders, ensurePeriodFolder, saveAttachment, resolveAttachment, listObraFiles };

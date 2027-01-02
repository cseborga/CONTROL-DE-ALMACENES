'use strict';
const crypto = require('crypto');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function verifyPassword(password, stored) {
  if (!stored || !String(stored).includes(':')) return false;
  const [salt, hash] = String(stored).split(':');
  const candidate = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(hash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}
function validatePassword(p) {
  const s = String(p || '');
  if (s.length < 8) return 'La contraseña debe tener al menos 8 caracteres.';
  if (!/[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(s) || !/\d/.test(s)) return 'La contraseña debe incluir letras y números.';
  return '';
}
function issueToken(db, user, ip = '') {
  db.sessions = db.sessions || [];
  const token = crypto.randomBytes(32).toString('hex');
  db.sessions.push({ token, userId: user.id, ip, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString() });
  db.sessions = db.sessions.filter(s => new Date(s.expiresAt) > new Date());
  return token;
}
function revokeToken(db, token) { db.sessions = (db.sessions || []).filter(s => s.token !== token); }

function authFromRequest(db, req, url) {
  const auth = req.headers.authorization || '';
  let token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token && url) token = String(url.searchParams.get('t') || '').trim();
  if (!token) return null;
  const session = (db.sessions || []).find(s => s.token === token && new Date(s.expiresAt) > new Date());
  if (!session) return null;
  const user = (db.users || []).find(u => u.id === session.userId && u.active !== false);
  if (!user) return null;
  const role = (db.roles || []).find(r => r.id === user.roleId) || { id: user.roleId, name: user.roleId, permissions: [] };
  return { token, session, user, role };
}
function permsOf(auth) { return (auth?.role?.permissions) || []; }
function can(auth, permission) {
  if (!auth) return false;
  const perms = permsOf(auth);
  if (perms.includes('*')) return true;
  if (perms.includes(permission)) return true;
  return false;
}
function canWrite(auth) {
  if (!auth) return false;
  const perms = permsOf(auth);
  return !perms.includes('readonly');
}
function userScope(auth, obraId) {
  if (!auth) return false;
  const perms = permsOf(auth);
  if (perms.includes('*') || (!perms.includes('only.own.obra') && !perms.includes('only.assigned.warehouses'))) return true;
  if (!obraId) return true;
  const own = (auth.user.obraIds || []).filter(Boolean);
  if (own.includes(obraId)) return true;
  // GENERAL/OFICINA treated as scope ids
  return false;
}
function canAccessWarehouse(auth, warehouseId, db) {
  if (!auth) return false;
  const perms = permsOf(auth);
  if (perms.includes('*')) return true;
  if (!perms.includes('only.assigned.warehouses') && !perms.includes('only.own.obra')) return true;
  const w = (db.warehouses || []).find(x => x.id === warehouseId);
  if (!w) return false;
  const own = (auth.user.obraIds || []).filter(Boolean);
  if (own.includes(w.id) || own.includes(w.folderScope) || (w.obraId && own.includes(w.obraId))) return true;
  // allow by scope code GENERAL/OFICINA
  if (own.includes(w.code) || own.includes(w.folderScope)) return true;
  return false;
}
function canModifyWarehouse(auth, warehouseId, db) {
  if (!canWrite(auth)) return false;
  if (!canAccessWarehouse(auth, warehouseId, db)) return false;
  const perms = permsOf(auth);
  if (perms.includes('*')) return true;
  if (perms.includes('only.assigned.warehouses') || perms.includes('only.own.obra')) {
    // must be explicitly assigned
    const w = (db.warehouses || []).find(x => x.id === warehouseId);
    const own = (auth.user.obraIds || []).filter(Boolean);
    if (!w) return false;
    return own.includes(w.id) || own.includes(w.folderScope) || (w.obraId && own.includes(w.obraId)) || own.includes(w.code);
  }
  return can(auth, 'movements.create');
}

module.exports = { hashPassword, verifyPassword, validatePassword, issueToken, revokeToken, authFromRequest, can, canWrite, userScope, canAccessWarehouse, canModifyWarehouse };

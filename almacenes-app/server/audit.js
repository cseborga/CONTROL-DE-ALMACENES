'use strict';
const crypto = require('crypto');

const MAX_LOG = 20000;
const trim = (obj, max = 4000) => {
  try {
    const s = JSON.stringify(obj ?? null);
    return s.length <= max ? (obj ?? null) : { truncated: s.slice(0, max) };
  } catch (e) { return { error: 'No serializable' }; }
};

function append(db, auth, entry) {
  db.auditLog = db.auditLog || [];
  const actor = auth?.user || { id: 'sistema', username: 'Sistema', fullName: 'Sistema', roleId: 'SISTEMA' };
  const roleName = auth?.role?.name || 'Sistema';
  const rec = {
    id: 'aud_' + crypto.randomBytes(6).toString('hex'),
    timestamp: new Date().toISOString(),
    userId: actor.id,
    userName: actor.fullName || actor.username || 'Sistema',
    username: actor.username || '',
    roleId: actor.roleId || '',
    roleName,
    action: String(entry.action || 'UPDATE').slice(0, 30),
    entity: String(entry.entity || 'unknown').slice(0, 50),
    entityId: String(entry.entityId || ''),
    obraId: String(entry.obraId || ''),
    label: String(entry.label || '').slice(0, 200),
    before: trim(entry.before),
    after: trim(entry.after),
    ip: String(entry.ip || '')
  };
  db.auditLog.push(rec);
  if (db.auditLog.length > MAX_LOG) db.auditLog = db.auditLog.slice(-MAX_LOG);
  return rec;
}

function appendChanges(db, auth, changes, ip = '') {
  if (!Array.isArray(changes) || !changes.length) return 0;
  let n = 0;
  for (const c of changes.slice(0, 500)) {
    if (!c || !c.entity) continue;
    append(db, auth, { ...c, ip });
    n++;
  }
  return n;
}

module.exports = { append, appendChanges };

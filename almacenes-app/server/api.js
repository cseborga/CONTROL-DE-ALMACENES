'use strict';
const crypto = require('crypto');
const { DB_FILE, INDEX_FILE, COMPANY_NAME, DEFAULT_ADMIN } = require('./config');
const { uid } = require('./db');
const authSvc = require('./auth');
const audit = require('./audit');
const storage = require('./storage');
const realtime = require('./realtime');

const readBody = (req, maxBytes = 25 * 1024 * 1024) => new Promise((resolve, reject) => {
  let size = 0; const chunks = [];
  req.on('data', c => { size += c.length; if (size > maxBytes) { reject(Object.assign(new Error('Cuerpo demasiado grande'), { status: 413 })); req.destroy(); } else chunks.push(c); });
  req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(Object.assign(new Error('JSON inválido'), { status: 400 })); } });
  req.on('error', reject);
});
const sendJSON = (res, status, obj) => {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
};
const publicUser = u => ({ id: u.id, username: u.username, fullName: u.fullName, roleId: u.roleId, cargo: u.cargo, obraIds: u.obraIds || [], mustChangePassword: !!u.mustChangePassword, active: u.active !== false, createdAt: u.createdAt });

function sanitizeForClient(db) {
  const copy = { ...db };
  delete copy.sessions;
  copy.users = (db.users || []).map(u => { const c = { ...u }; delete c.passwordHash; return c; });
  return copy;
}
function normalizeMapsUrl(url) {
  const s = String(url || '').trim();
  if (!s) return { mapsUrl: '', mapsEmbedUrl: '' };
  const q = (() => { try { return new URL(s).searchParams; } catch (e) { return null; } })();
  let ll = q && (q.get('q') || q.get('ll') || '');
  if (ll) {
    const m = String(ll).match(/-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?/);
    if (m) { const [lat, lng] = m[0].split(',').map(x => x.trim()); return { mapsUrl: s, mapsEmbedUrl: `https://www.google.com/maps?q=${lat},${lng}&output=embed` }; }
  }
  const m = s.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (m) return { mapsUrl: s, mapsEmbedUrl: `https://www.google.com/maps?q=${m[1]},${m[2]}&output=embed` };
  return { mapsUrl: s, mapsEmbedUrl: /google\.com\/maps/i.test(s) && /output=embed/i.test(s) ? s : '' };
}

function createApi(state, callbacks) {
  const commit = (eventType = 'db-changed', extra = {}, actor = null) => {
    state.revision += 1;
    state.db.revision = state.revision;
    if (callbacks.saveIndices) callbacks.saveIndices();
    if (callbacks.saveDB) callbacks.saveDB();
    realtime.broadcast(eventType, { revision: state.revision, actor: actor ? publicUser(actor) : null, ...extra });
  };
  const ipOf = req => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

  return async function handleApi(req, res, url) {
    const p = url.pathname;
    const method = req.method.toUpperCase();
    try {
      // ---------- Públicos ----------
      if (p === '/api/health' && method === 'GET') {
        return sendJSON(res, 200, {
          ok: true, company: COMPANY_NAME, revision: state.revision,
          totalComprobantes: (state.db.movements || []).length,
          totalObras: (state.db.obras || []).length,
          totalUsuarios: (state.db.users || []).length,
          realtimeClients: realtime.count()
        });
      }
      if (p === '/api/auth/login' && method === 'POST') {
        const body = await readBody(req);
        const user = (state.db.users || []).find(u => u.username === String(body.username || '').trim() && u.active !== false);
        if (!user || !authSvc.verifyPassword(body.password, user.passwordHash)) {
          return sendJSON(res, 401, { error: 'Usuario o contraseña incorrectos.' });
        }
        const token = authSvc.issueToken(state.db, user, ipOf(req));
        audit.append(state.db, { user, role: { name: user.roleId } }, { action: 'LOGIN', entity: 'session', entityId: user.id, label: user.username, ip: ipOf(req) });
        commit('auth', { action: 'login' }, user);
        const role = (state.db.roles || []).find(r => r.id === user.roleId);
        return sendJSON(res, 200, { token, user: publicUser(user), role });
      }
      if (p === '/api/auth/verify' && method === 'GET') {
        const a = authSvc.authFromRequest(state.db, req, url);
        if (!a) return sendJSON(res, 401, { error: 'Sesión inválida o expirada.' });
        return sendJSON(res, 200, { user: publicUser(a.user), role: a.role, mustChangePassword: !!a.user.mustChangePassword });
      }

      // ---------- Autenticación obligatoria ----------
      const auth = authSvc.authFromRequest(state.db, req, url);
      if (!auth) return sendJSON(res, 401, { error: 'No autorizado. Inicie sesión.' });
      const canWrite = authSvc.canWrite(auth);
      const ip = ipOf(req);

      if (p === '/api/auth/me' && method === 'GET') return sendJSON(res, 200, { user: publicUser(auth.user), role: auth.role, mustChangePassword: !!auth.user.mustChangePassword });
      if (p === '/api/auth/logout' && method === 'POST') {
        authSvc.revokeToken(state.db, auth.token);
        audit.append(state.db, auth, { action: 'LOGOUT', entity: 'session', entityId: auth.user.id, label: auth.user.username, ip });
        commit('auth', { action: 'logout' }, auth.user);
        return sendJSON(res, 200, { ok: true });
      }
      if (p === '/api/auth/change-password' && method === 'POST') {
        const body = await readBody(req);
        if (!authSvc.verifyPassword(body.currentPassword, auth.user.passwordHash)) return sendJSON(res, 400, { error: 'La contraseña actual no es correcta.' });
        const err = authSvc.validatePassword(body.newPassword);
        if (err) return sendJSON(res, 400, { error: err });
        auth.user.passwordHash = authSvc.hashPassword(body.newPassword);
        auth.user.mustChangePassword = false;
        audit.append(state.db, auth, { action: 'PASSWORD_CHANGE', entity: 'user', entityId: auth.user.id, label: auth.user.username, ip });
        commit('auth', { action: 'password-change' }, auth.user);
        return sendJSON(res, 200, { ok: true, user: publicUser(auth.user) });
      }

      // ---------- Usuarios y roles ----------
      if (p === '/api/users' && method === 'GET') {
        if (!authSvc.can(auth, 'admin.users')) return sendJSON(res, 403, { error: 'Sin permiso para gestionar usuarios.' });
        return sendJSON(res, 200, { users: state.db.users.map(publicUser), roles: state.db.roles });
      }
      if (p === '/api/users' && method === 'POST') {
        if (!authSvc.can(auth, 'admin.users') || !canWrite) return sendJSON(res, 403, { error: 'Sin permiso para crear usuarios.' });
        const b = await readBody(req);
        const username = String(b.username || '').trim().toLowerCase();
        if (!/^[a-z0-9._-]{3,30}$/.test(username)) return sendJSON(res, 400, { error: 'Usuario inválido (3-30 caracteres: letras, números, punto, guion).' });
        if (state.db.users.some(u => u.username === username)) return sendJSON(res, 409, { error: 'El usuario ya existe.' });
        if (!state.db.roles.some(r => r.id === b.roleId)) return sendJSON(res, 400, { error: 'Rol inválido.' });
        const temp = String(b.tempPassword || ('ML' + crypto.randomBytes(4).toString('hex').toUpperCase() + '!'));
        const pErr = authSvc.validatePassword(temp);
        if (pErr) return sendJSON(res, 400, { error: pErr });
        const user = {
          id: uid('usr'), username, fullName: String(b.fullName || username).trim(),
          roleId: b.roleId, cargo: String(b.cargo || '').trim(),
          obraIds: Array.isArray(b.obraIds) ? b.obraIds : [],
          passwordHash: authSvc.hashPassword(temp),
          mustChangePassword: true, active: true,
          createdBy: auth.user.username, createdAt: new Date().toISOString()
        };
        state.db.users.push(user);
        audit.append(state.db, auth, { action: 'CREATE_USER', entity: 'user', entityId: user.id, label: `${user.username} (${user.cargo})`, obraId: (user.obraIds || [])[0] || '', after: { username, roleId: user.roleId, cargo: user.cargo, obraIds: user.obraIds }, ip });
        commit('admin', { action: 'create-user' }, auth.user);
        return sendJSON(res, 201, { user: publicUser(user), tempPassword: temp });
      }
      const userMatch = p.match(/^\/api\/users\/([^/]+)$/);
      if (userMatch && (method === 'PUT' || method === 'DELETE')) {
        if (!authSvc.can(auth, 'admin.users') || !canWrite) return sendJSON(res, 403, { error: 'Sin permiso para modificar usuarios.' });
        const target = state.db.users.find(u => u.id === userMatch[1]);
        if (!target) return sendJSON(res, 404, { error: 'Usuario no encontrado.' });
        if (method === 'DELETE') {
          if (target.id === auth.user.id) return sendJSON(res, 400, { error: 'No puede eliminar su propio usuario.' });
          if (target.roleId === 'ROL_ADMIN' && state.db.users.filter(u => u.roleId === 'ROL_ADMIN' && u.active !== false).length <= 1) return sendJSON(res, 400, { error: 'Debe quedar al menos un administrador activo.' });
          target.active = false;
          state.db.sessions = (state.db.sessions || []).filter(s => s.userId !== target.id);
          audit.append(state.db, auth, { action: 'DEACTIVATE_USER', entity: 'user', entityId: target.id, label: target.username, before: { active: true }, after: { active: false }, ip });
          commit('admin', { action: 'deactivate-user' }, auth.user);
          return sendJSON(res, 200, { ok: true });
        }
        const b = await readBody(req);
        const before = publicUser(target);
        if (b.fullName !== undefined) target.fullName = String(b.fullName).trim();
        if (b.cargo !== undefined) target.cargo = String(b.cargo).trim();
        if (b.roleId !== undefined && state.db.roles.some(r => r.id === b.roleId)) target.roleId = b.roleId;
        if (b.obraIds !== undefined) target.obraIds = Array.isArray(b.obraIds) ? b.obraIds : [];
        if (b.active !== undefined) target.active = !!b.active;
        if (b.resetPassword) {
          const temp = String(b.tempPassword || ('ML' + crypto.randomBytes(4).toString('hex').toUpperCase() + '!'));
          const pErr = authSvc.validatePassword(temp);
          if (pErr) return sendJSON(res, 400, { error: pErr });
          target.passwordHash = authSvc.hashPassword(temp);
          target.mustChangePassword = true;
          state.db.sessions = (state.db.sessions || []).filter(s => s.userId !== target.id);
          audit.append(state.db, auth, { action: 'RESET_PASSWORD', entity: 'user', entityId: target.id, label: target.username, ip });
          commit('admin', { action: 'reset-password' }, auth.user);
          return sendJSON(res, 200, { user: publicUser(target), tempPassword: temp });
        }
        audit.append(state.db, auth, { action: 'UPDATE_USER', entity: 'user', entityId: target.id, label: target.username, before, after: publicUser(target), ip });
        commit('admin', { action: 'update-user' }, auth.user);
        return sendJSON(res, 200, { user: publicUser(target) });
      }
      if (p === '/api/roles' && method === 'GET') return sendJSON(res, 200, { roles: state.db.roles });
      if (p === '/api/roles' && method === 'PUT') {
        if (!authSvc.can(auth, 'admin.roles') || !canWrite) return sendJSON(res, 403, { error: 'Solo Administrador o Jefe de Logística pueden reevaluar roles.' });
        const b = await readBody(req);
        const role = state.db.roles.find(r => r.id === b.id);
        if (!role) return sendJSON(res, 404, { error: 'Rol no encontrado.' });
        const before = { permissions: role.permissions, description: role.description };
        if (Array.isArray(b.permissions)) role.permissions = b.permissions;
        if (b.description !== undefined) role.description = String(b.description);
        if (role.id !== 'ROL_ADMIN') role.assignedBy = auth.user.fullName || auth.user.username;
        audit.append(state.db, auth, { action: 'UPDATE_ROLE', entity: 'role', entityId: role.id, label: role.name, before, after: { permissions: role.permissions }, ip });
        commit('admin', { action: 'update-role' }, auth.user);
        return sendJSON(res, 200, { role });
      }

      // ---------- Obras + carpetas ----------
      if (p === '/api/obras' && method === 'GET') return sendJSON(res, 200, { obras: state.db.obras, folders: state.db.workFolders });
      if (p === '/api/obras' && method === 'POST') {
        if (!authSvc.can(auth, 'obras.create') || !canWrite) return sendJSON(res, 403, { error: 'Sin permiso para crear obras.' });
        const b = await readBody(req);
        const name = String(b.name || '').trim();
        if (!name) return sendJSON(res, 400, { error: 'Ingrese el nombre de la obra.' });
        const maps = normalizeMapsUrl(b.mapsUrl);
        const code = String(b.code || ('OBRA-' + String(state.db.obras.length + 1).padStart(3, '0'))).trim().toUpperCase();
        const obra = {
          id: uid('obra'), code, name, status: b.status || 'En desarrollo',
          locationText: String(b.locationText || '').trim(),
          mapsUrl: maps.mapsUrl, mapsEmbedUrl: maps.mapsEmbedUrl || String(b.mapsEmbedUrl || '').trim(),
          notes: String(b.notes || '').trim(), warehouseId: '', folderPath: '',
          createdBy: auth.user.username, createdAt: new Date().toISOString()
        };
        state.db.obras.push(obra);
        const wh = { id: uid('wh'), name: `Almacén · ${name}`, type: 'OBRA', project: name, obraId: obra.id };
        state.db.warehouses.push(wh);
        obra.warehouseId = wh.id;
        storage.ensureObraFolders(state.db, obra, null, ip);
        audit.append(state.db, auth, { action: 'CREATE_OBRA', entity: 'obra', entityId: obra.id, obraId: obra.id, label: `${code} · ${name}`, after: { name, code, status: obra.status, mapsUrl: obra.mapsUrl, folderPath: obra.folderPath, warehouseId: wh.id }, ip });
        commit('obras', { action: 'create-obra', obraId: obra.id }, auth.user);
        return sendJSON(res, 201, { obra, warehouse: wh, folders: state.db.workFolders.filter(f => f.obraId === obra.id) });
      }
      const obraMatch = p.match(/^\/api\/obras\/([^/]+)$/);
      if (obraMatch && method === 'PUT') {
        if (!canWrite) return sendJSON(res, 403, { error: 'Sin permiso para modificar obras.' });
        const obra = state.db.obras.find(o => o.id === obraMatch[1]);
        if (!obra) return sendJSON(res, 404, { error: 'Obra no encontrada.' });
        const b = await readBody(req);
        const before = { ...obra };
        ['name', 'code', 'status', 'locationText', 'notes'].forEach(k => { if (b[k] !== undefined) obra[k] = String(b[k]).trim(); });
        if (b.mapsUrl !== undefined) { const m = normalizeMapsUrl(b.mapsUrl); obra.mapsUrl = m.mapsUrl; if (m.mapsEmbedUrl) obra.mapsEmbedUrl = m.mapsEmbedUrl; }
        if (b.mapsEmbedUrl !== undefined && b.mapsUrl === undefined) obra.mapsEmbedUrl = String(b.mapsEmbedUrl).trim();
        const wh = state.db.warehouses.find(w => w.id === obra.warehouseId);
        if (wh) { wh.name = `Almacén · ${obra.name}`; wh.project = obra.name; }
        audit.append(state.db, auth, { action: 'UPDATE_OBRA', entity: 'obra', entityId: obra.id, obraId: obra.id, label: obra.name, before, after: { ...obra }, ip });
        commit('obras', { action: 'update-obra', obraId: obra.id }, auth.user);
        return sendJSON(res, 200, { obra });
      }
      const foldersMatch = p.match(/^\/api\/obras\/([^/]+)\/folders$/);
      if (foldersMatch && method === 'GET') {
        const obraId = foldersMatch[1];
        if (!authSvc.userScope(auth, obraId)) return sendJSON(res, 403, { error: 'Sin acceso a esta obra.' });
        return sendJSON(res, 200, {
          obra: state.db.obras.find(o => o.id === obraId) || null,
          folders: state.db.workFolders.filter(f => f.obraId === obraId),
          files: storage.listObraFiles(state.db, obraId)
        });
      }

      // ---------- Adjuntos (facturas, comprobantes de pago) ----------
      if (p === '/api/attachments' && method === 'POST') {
        if (!canWrite) return sendJSON(res, 403, { error: 'Sin permiso para subir archivos.' });
        const b = await readBody(req);
        if (!authSvc.userScope(auth, b.obraId)) return sendJSON(res, 403, { error: 'Sin acceso a esta obra.' });
        const rec = storage.saveAttachment(state.db, auth, b, ip);
        commit('attachments', { action: 'upload', obraId: rec.obraId }, auth.user);
        return sendJSON(res, 201, { attachment: { ...rec, url: `/api/attachments/${rec.id}` } });
      }
      const attMatch = p.match(/^\/api\/attachments\/([^/]+)$/);
      if (attMatch && method === 'GET') {
        const found = storage.resolveAttachment(state.db, attMatch[1]);
        if (!found) return sendJSON(res, 404, { error: 'Archivo no encontrado.' });
        if (!authSvc.userScope(auth, found.rec.obraId)) return sendJSON(res, 403, { error: 'Sin acceso a esta obra.' });
        const disp = url.searchParams.get('download') === '1' ? 'attachment' : 'inline';
        res.writeHead(200, { 'Content-Type': found.rec.mime, 'Content-Disposition': `${disp}; filename="${encodeURIComponent(found.rec.fileName)}"`, 'Content-Length': found.abs ? require('fs').statSync(found.abs).size : 0, 'Cache-Control': 'private, max-age=300' });
        return require('fs').createReadStream(found.abs).pipe(res);
      }

      // ---------- Pagos y rendiciones ----------
      if (p === '/api/payments' && method === 'GET') {
        const obra = url.searchParams.get('obra') || '';
        return sendJSON(res, 200, { payments: (state.db.payments || []).filter(x => (!obra || x.obraId === obra) && authSvc.userScope(auth, x.obraId)) });
      }
      if (p === '/api/payments' && method === 'POST') {
        if (!canWrite || !authSvc.can(auth, 'payments.create')) return sendJSON(res, 403, { error: 'Sin permiso para registrar pagos.' });
        const b = await readBody(req);
        if (!b.obraId || !state.db.obras.some(o => o.id === b.obraId)) return sendJSON(res, 400, { error: 'Obra inválida.' });
        if (!authSvc.userScope(auth, b.obraId)) return sendJSON(res, 403, { error: 'Sin acceso a esta obra.' });
        const amount = Number(b.amount);
        if (!Number.isFinite(amount) || amount <= 0) return sendJSON(res, 400, { error: 'Monto inválido.' });
        if (!String(b.beneficiary || '').trim()) return sendJSON(res, 400, { error: 'Ingrese el beneficiario.' });
        const payment = {
          id: uid('pay'), obraId: b.obraId, orderId: String(b.orderId || ''), rendicionId: String(b.rendicionId || ''),
          type: b.type === 'Personal' ? 'Personal' : 'Proveedor',
          beneficiary: String(b.beneficiary).trim(), amount,
          date: String(b.date || new Date().toISOString().slice(0, 10)),
          method: String(b.method || 'Efectivo'), reference: String(b.reference || '').trim(),
          notes: String(b.notes || '').trim(),
          createdBy: auth.user.id, createdByName: auth.user.fullName || auth.user.username,
          createdAt: new Date().toISOString()
        };
        state.db.payments.push(payment);
        audit.append(state.db, auth, { action: 'CREATE_PAYMENT', entity: 'payment', entityId: payment.id, obraId: payment.obraId, label: `${payment.type} · ${payment.beneficiary} · Bs. ${payment.amount}`, after: payment, ip });
        commit('payments', { action: 'create-payment', obraId: payment.obraId }, auth.user);
        return sendJSON(res, 201, { payment });
      }
      const payMatch = p.match(/^\/api\/payments\/([^/]+)$/);
      if (payMatch && (method === 'PUT' || method === 'DELETE')) {
        if (!canWrite || !authSvc.can(auth, 'payments.create')) return sendJSON(res, 403, { error: 'Sin permiso para modificar pagos.' });
        const payment = (state.db.payments || []).find(x => x.id === payMatch[1]);
        if (!payment) return sendJSON(res, 404, { error: 'Pago no encontrado.' });
        if (!authSvc.userScope(auth, payment.obraId)) return sendJSON(res, 403, { error: 'Sin acceso a esta obra.' });
        if (method === 'DELETE') {
          state.db.payments = state.db.payments.filter(x => x.id !== payment.id);
          audit.append(state.db, auth, { action: 'DELETE_PAYMENT', entity: 'payment', entityId: payment.id, obraId: payment.obraId, label: `${payment.beneficiary} · Bs. ${payment.amount}`, before: payment, ip });
          commit('payments', { action: 'delete-payment', obraId: payment.obraId }, auth.user);
          return sendJSON(res, 200, { ok: true });
        }
        const b = await readBody(req);
        const before = { ...payment };
        ['obraId', 'orderId', 'type', 'beneficiary', 'amount', 'date', 'method', 'reference', 'notes'].forEach(k => { if (b[k] !== undefined) payment[k] = b[k]; });
        payment.amount = Number(payment.amount);
        audit.append(state.db, auth, { action: 'UPDATE_PAYMENT', entity: 'payment', entityId: payment.id, obraId: payment.obraId, label: `${payment.beneficiary} · Bs. ${payment.amount}`, before, after: { ...payment }, ip });
        commit('payments', { action: 'update-payment', obraId: payment.obraId }, auth.user);
        return sendJSON(res, 200, { payment });
      }

      // ---------- Auditoría y tiempo real ----------
      if (p === '/api/audit' && method === 'GET') {
        if (!authSvc.can(auth, 'audit.view')) return sendJSON(res, 403, { error: 'Sin permiso para ver auditoría.' });
        const since = url.searchParams.get('since') || '';
        const obraId = url.searchParams.get('obra') || '';
        const userName = (url.searchParams.get('user') || '').toLowerCase();
        const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 150));
        const list = (state.db.auditLog || []).filter(a =>
          (!since || String(a.timestamp) > since) &&
          (!obraId || a.obraId === obraId) &&
          (!userName || String(a.userName + ' ' + a.username).toLowerCase().includes(userName))
        ).slice(-limit).reverse();
        return sendJSON(res, 200, { total: (state.db.auditLog || []).length, entries: list });
      }
      if (p === '/api/changes' && method === 'GET') {
        const since = url.searchParams.get('since') || '';
        return sendJSON(res, 200, { revision: state.revision, audit: (state.db.auditLog || []).filter(a => !since || String(a.timestamp) > since).slice(-100) });
      }
      if (p === '/api/events' && method === 'GET') {
        realtime.subscribe(res);
        return;
      }

      // ---------- BD compartida (sincronización colaborativa) ----------
      if (p === '/api/db' && method === 'GET') {
        return sendJSON(res, 200, { revision: state.revision, db: sanitizeForClient(state.db), indices: buildIndicesMeta(state.db) });
      }
      if (p === '/api/db' && method === 'PUT') {
        if (!canWrite) return sendJSON(res, 403, { error: 'Su rol es de solo lectura.' });
        const body = await readBody(req);
        const baseRevision = Number(body.baseRevision);
        if (Number.isFinite(baseRevision) && baseRevision !== state.revision) {
          return sendJSON(res, 409, { error: 'Otra persona modificó la BD. Sincronice antes de guardar.', revision: state.revision, db: sanitizeForClient(state.db) });
        }
        const incoming = body.db;
        if (!incoming || !Array.isArray(incoming.items) || !Array.isArray(incoming.warehouses)) return sendJSON(res, 400, { error: 'BD inválida.' });
        // Proteger entidades gestionadas por rutas autenticadas del servidor
        const next = { ...incoming };
        next.sessions = state.db.sessions;
        next.roles = state.db.roles;
        next.auditLog = state.db.auditLog;
        next.attachments = state.db.attachments;
        next.payments = state.db.payments;
        next.workFolders = state.db.workFolders;
        next.users = (state.db.users || []).map(u => ({ ...u }));
        // Asegurar carpetas de cualquier obra creada sin conexión
        (next.obras || []).forEach(o => { if (!o.folderPath) storage.ensureObraFolders(next, o, null, ip); });
        const logged = audit.appendChanges(next, auth, body.changes || [], ip);
        state.db = next;
        commit('db-changed', { logged }, auth.user);
        return sendJSON(res, 200, { revision: state.revision, logged });
      }

      // ---------- Índices y comprobantes (compatibilidad) ----------
      if (p === '/api/index' && method === 'GET') return sendJSON(res, 200, { revision: state.revision, indices: buildIndicesMeta(state.db) });
      if (p === '/api/comprobantes' && method === 'GET') {
        const obra = url.searchParams.get('obra') || '';
        const mes = url.searchParams.get('mes') || '';
        const tipo = url.searchParams.get('tipo') || '';
        const moves = (state.db.movements || []).filter(m =>
          (!obra || m.workId === obra || m.originWarehouseId === obra || m.destWarehouseId === obra) &&
          (!mes || String(m.date || '').slice(0, 7) === mes) &&
          (!tipo || m.type === tipo)
        ).sort((a, b) => new Date(b.date) - new Date(a.date));
        return sendJSON(res, 200, { total: moves.length, comprobantes: moves });
      }
      return sendJSON(res, 404, { error: 'Ruta no encontrada.' });
    } catch (e) {
      console.error('API error:', e);
      return sendJSON(res, e.status || 500, { error: e.message || 'Error interno' });
    }
  };
}

function buildIndicesMeta(db) {
  const byObra = {}, byPeriod = {}, byObraPeriod = {};
  (db.movements || []).forEach((m, idx) => {
    const period = String(m.date || '').slice(0, 7);
    const workId = m.workId || m.destWarehouseId || m.originWarehouseId || 'SIN_OBRA';
    (byObra[workId] = byObra[workId] || []).push(idx);
    (byPeriod[period] = byPeriod[period] || []).push(idx);
    (byObraPeriod[`${workId}|${period}`] = byObraPeriod[`${workId}|${period}`] || []).push(idx);
  });
  return { byObra, byPeriod, byObraPeriod, total: (db.movements || []).length };
}

module.exports = { createApi, publicUser, sanitizeForClient, buildIndicesMeta, normalizeMapsUrl };

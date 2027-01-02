'use strict';
const crypto = require('crypto');
const { DB_FILE, INDEX_FILE, COMPANY_NAME, DEFAULT_ADMIN } = require('./config');
const { uid } = require('./db');
const { norm } = require('./master-items');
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
const r2 = n => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
const stockKey = (whId, itemId) => `${whId}__${itemId}`;
const getStock = (db, whId, itemId) => { const v = db.stock[stockKey(whId, itemId)]; return Number((v && typeof v === 'object') ? v.qty : v) || 0; };
const setStock = (db, whId, itemId, qty) => { if (!whId || !itemId) return; db.stock[stockKey(whId, itemId)] = r2(qty); };
const addStock = (db, whId, itemId, delta) => { if (!whId || !itemId) return; setStock(db, whId, itemId, getStock(db, whId, itemId) + Number(delta || 0)); };
const getReserved = (db, whId, itemId) => { const v = db.reservations[stockKey(whId, itemId)]; return Number((v && typeof v === 'object') ? v.qty : v) || 0; };
const addReserved = (db, whId, itemId, delta) => { if (!whId || !itemId) return; db.reservations[stockKey(whId, itemId)] = Math.max(0, r2(getReserved(db, whId, itemId) + Number(delta || 0))); };
const periodOf = (date) => String(date || new Date().toISOString().slice(0, 10)).slice(0, 7);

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

  // Numeración correlativa por almacén/obra y periodo
  function nextSeq(db, kind, scopeCode, period = '') {
    db.counters = db.counters || {};
    if (kind === 'PEDIDO') {
      const key = `PEDIDO:${scopeCode}`;
      const n = (Number(db.counters[key]) || 0) + 1;
      db.counters[key] = n;
      return `${scopeCode}-PED-${String(n).padStart(4, '0')}`;
    }
    const p = String(period || periodOf(new Date().toISOString())).replace(/[^0-9]/g, '').slice(0, 6);
    const key = `${kind}:${scopeCode}:${p}`;
    const n = (Number(db.counters[key]) || 0) + 1;
    db.counters[key] = n;
    const prefix = ({ INGRESO: 'ING', SALIDA: 'SAL', TRANSFERENCIA: 'TRANS', DEVOLUCION: 'DEV', AJUSTE: 'AJU', BAJA: 'BAJA', RENDICION: 'REN' })[kind] || kind;
    return `${prefix}-${scopeCode}-${p}-${String(n).padStart(4, '0')}`;
  }
  function scopeOfWarehouse(db, whId) {
    const wh = (db.warehouses || []).find(w => w.id === whId);
    if (!wh) return null;
    if (wh.folderScope === 'GENERAL' || wh.folderScope === 'OFICINA') return storage.scopeOf(db, wh.folderScope);
    if (wh.obraId) return storage.scopeOf(db, wh.obraId);
    return { id: wh.id, type: wh.type || 'GENERAL', code: wh.code || 'GENERAL', name: wh.name, folderPath: '' };
  }
  function baseWarehouse(db, code) {
    let wh = (db.warehouses || []).find(w => w.system && w.code === code);
    if (!wh) {
      const s = storage.scopeOf(db, code);
      wh = { id: uid('wh'), name: s.name, type: code, code, folderScope: code, system: true, project: s.name };
      db.warehouses.push(wh);
    }
    return wh;
  }

  // Registro atómico de comprobante de movimiento (usado por /api/movements y recepción de pedidos)
  function recordMovement(db, auth, body, ip, options = {}) {
    const type = String(body.type || '').toUpperCase();
    const allowed = ['INGRESO', 'SALIDA', 'TRANSFERENCIA', 'DEVOLUCION', 'AJUSTE', 'BAJA'];
    if (!allowed.includes(type)) throw Object.assign(new Error('Tipo de movimiento inválido.'), { status: 400 });
    const formatByType = { INGRESO: 'FOR-ALM-01', SALIDA: 'FOR-ALM-02', TRANSFERENCIA: 'FOR-ALM-02', DEVOLUCION: 'FOR-ALM-05', AJUSTE: 'FOR-ALM-12', BAJA: 'FOR-ALM-08' };
    const linesIn = Array.isArray(body.lines) ? body.lines : [];
    const lines = linesIn.map(l => {
      const it = (db.items || []).find(x => x.id === l.itemId);
      const qty = r2(l.qty);
      if (!it) throw Object.assign(new Error('Ítem no encontrado en el catálogo maestro.'), { status: 400 });
      if (!Number.isFinite(qty) || (type !== 'AJUSTE' && qty <= 0)) throw Object.assign(new Error(`Cantidad inválida para ${it.code}.`), { status: 400 });
      return { itemId: it.id, code: it.code, name: it.name, unit: it.unit, qty, note: String(l.note || '').slice(0, 200) };
    });
    if (!lines.length) throw Object.assign(new Error('Agregue al menos un ítem.'), { status: 400 });

    const originWarehouseId = String(body.originWarehouseId || '');
    const destWarehouseId = String(body.destWarehouseId || '');
    const hasRealOrigin = ['SALIDA', 'TRANSFERENCIA', 'DEVOLUCION', 'BAJA'].includes(type);
    if (hasRealOrigin && (!originWarehouseId || originWarehouseId === 'EXTERNAL')) throw Object.assign(new Error('Seleccione el almacén de origen.'), { status: 400 });
    if (type === 'INGRESO' && (!destWarehouseId || destWarehouseId === 'EXTERNAL')) throw Object.assign(new Error('Seleccione el almacén receptor.'), { status: 400 });
    if ((type === 'TRANSFERENCIA' || type === 'DEVOLUCION') && (!destWarehouseId || destWarehouseId === 'EXTERNAL' || destWarehouseId === originWarehouseId)) throw Object.assign(new Error('Seleccione un destino distinto del origen.'), { status: 400 });
    if (type === 'AJUSTE' && !destWarehouseId) throw Object.assign(new Error('Seleccione el almacén a ajustar.'), { status: 400 });

    // Stock origen: se captura y valida solo para movimientos con origen real
    lines.forEach(l => { l.stockOrigin = hasRealOrigin ? getStock(db, originWarehouseId, l.itemId) : ''; });
    if (hasRealOrigin) {
      lines.forEach(l => {
        if (l.qty > Number(l.stockOrigin)) throw Object.assign(new Error(`Stock insuficiente en almacén origen para ${l.code}. Disponible: ${l.stockOrigin}.`), { status: 400 });
      });
    }
    if (type === 'AJUSTE') {
      lines.forEach(l => { if (getStock(db, destWarehouseId, l.itemId) + l.qty < 0) throw Object.assign(new Error(`El ajuste dejaría stock negativo para ${l.code}.`), { status: 400 }); });
    }

    // INGRESO por compra exige rendición de cuentas codificada con fecha de compra
    let rendicion = null;
    if (type === 'INGRESO') {
      const renId = String(body.rendicionId || '').trim();
      if (!renId && !options.allowDispatch) throw Object.assign(new Error('Todo ingreso por compra debe estar ligado a una Rendición de cuentas (código y fecha de compra).'), { status: 400 });
      if (renId) {
        rendicion = (db.rendiciones || []).find(r => r.id === renId || r.code === renId);
        if (!rendicion) throw Object.assign(new Error('Rendición de cuentas no encontrada.'), { status: 404 });
        if (!authSvc.userScope(auth, rendicion.obraId)) throw Object.assign(new Error('Sin acceso a la rendición indicada.'), { status: 403 });
      }
    }

    const scope = scopeOfWarehouse(db, hasRealOrigin ? originWarehouseId : (type === 'AJUSTE' ? destWarehouseId : destWarehouseId));
    if (!scope) throw Object.assign(new Error('Almacén no encontrado.'), { status: 400 });
    const date = body.date ? new Date(body.date).toISOString() : new Date().toISOString();
    const period = periodOf(date);
    const number = nextSeq(db, type, scope.code, period);

    const m = {
      id: uid('mov'), type, number, format: formatByType[type], date, period,
      scopeId: scope.id, scopeCode: scope.code, scopeType: scope.type,
      workId: scope.type === 'OBRA' ? scope.id : '', workName: scope.name,
      originKind: type === 'INGRESO' ? 'EXTERNAL_PURCHASE' : (hasRealOrigin ? 'WAREHOUSE' : 'NONE'),
      originWarehouseId: type === 'INGRESO' ? '' : (type === 'AJUSTE' ? destWarehouseId : originWarehouseId),
      destWarehouseId: (type === 'BAJA' || type === 'SALIDA' && destWarehouseId === 'EXTERNAL') ? '' : (type === 'AJUSTE' ? destWarehouseId : destWarehouseId),
      docRef: String(body.docRef || '').slice(0, 150),
      supplier: String(body.supplier || '').slice(0, 150),
      deliverer: String(body.deliverer || '').slice(0, 120),
      receiver: String(body.receiver || '').slice(0, 120),
      reason: String(body.reason || '').slice(0, 250),
      notes: String(body.notes || '').slice(0, 500),
      rendicionId: rendicion?.id || '', rendicionCode: rendicion?.code || '',
      purchaseDate: rendicion?.purchaseDate || '',
      orderId: String(body.orderId || ''),
      delivererSig: String(body.delivererSig || ''), receiverSig: String(body.receiverSig || ''),
      status: type === 'TRANSFERENCIA' ? 'En tránsito/Entregado' : 'Emitido',
      createdBy: auth.user.fullName || auth.user.username, createdByUser: auth.user.username,
      createdAt: new Date().toISOString(), lines
    };
    if (type === 'INGRESO') lines.forEach(l => addStock(db, m.destWarehouseId, l.itemId, l.qty));
    else if (type === 'SALIDA' || type === 'TRANSFERENCIA' || type === 'DEVOLUCION' || type === 'BAJA') {
      lines.forEach(l => {
        addStock(db, m.originWarehouseId, l.itemId, -l.qty);
        if (m.destWarehouseId) addStock(db, m.destWarehouseId, l.itemId, l.qty);
      });
    } else if (type === 'AJUSTE') lines.forEach(l => addStock(db, m.destWarehouseId, l.itemId, l.qty));

    db.movements.push(m);
    audit.append(db, auth, { action: 'CREATE_MOVEMENT', entity: 'movement', entityId: m.id, obraId: scope.id, label: `${m.number} · ${m.type} · ${lines.length} ítem(s)`, after: { number: m.number, type: m.type, rendicionCode: m.rendicionCode }, ip });
    if (body.pdfBase64) {
      const att = storage.saveDocumentPdf(db, auth, {
        obraId: scope.id, folderKey: 'COMPROBANTES', fileName: `${m.number}.pdf`,
        base64: body.pdfBase64, entityType: 'movimiento', entityId: m.id, period,
        notes: `${m.type} · ${scope.name}${m.rendicionCode ? ' · Rendición ' + m.rendicionCode : ''}`
      }, ip);
      m.pdfAttachmentId = att.id;
    }
    return m;
  }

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
      const db = state.db;

      if (p === '/api/auth/me' && method === 'GET') return sendJSON(res, 200, { user: publicUser(auth.user), role: auth.role, mustChangePassword: !!auth.user.mustChangePassword });
      if (p === '/api/auth/logout' && method === 'POST') {
        authSvc.revokeToken(db, auth.token);
        audit.append(db, auth, { action: 'LOGOUT', entity: 'session', entityId: auth.user.id, label: auth.user.username, ip });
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
        audit.append(db, auth, { action: 'PASSWORD_CHANGE', entity: 'user', entityId: auth.user.id, label: auth.user.username, ip });
        commit('auth', { action: 'password-change' }, auth.user);
        return sendJSON(res, 200, { ok: true, user: publicUser(auth.user) });
      }

      // ---------- Usuarios y roles ----------
      if (p === '/api/users' && method === 'GET') {
        if (!authSvc.can(auth, 'admin.users') && !authSvc.can(auth, 'orders.approve') && !authSvc.can(auth, '*')) return sendJSON(res, 403, { error: 'Sin permiso para listar usuarios.' });
        const includePrivate = authSvc.can(auth, 'admin.users');
        const users = (db.users||[]).filter(u => u.active !== false).map(u => includePrivate ? publicUser(u) : ({ id: u.id, username: u.username, fullName: u.fullName, roleId: u.roleId, cargo: u.cargo }));
        return sendJSON(res, 200, { users, roles: db.roles });
      }
      if (p === '/api/users' && method === 'POST') {
        if (!authSvc.can(auth, 'admin.users') || !canWrite) return sendJSON(res, 403, { error: 'Sin permiso para crear usuarios.' });
        const b = await readBody(req);
        const username = String(b.username || '').trim().toLowerCase();
        if (!/^[a-z0-9._-]{3,30}$/.test(username)) return sendJSON(res, 400, { error: 'Usuario inválido (3-30 caracteres: letras, números, punto, guion).' });
        if (db.users.some(u => u.username === username)) return sendJSON(res, 409, { error: 'El usuario ya existe.' });
        if (!db.roles.some(r => r.id === b.roleId)) return sendJSON(res, 400, { error: 'Rol inválido.' });
        const tempPassword = String(b.tempPassword || crypto.randomBytes(4).toString('hex') + 'A1');
        const perr = authSvc.validatePassword(tempPassword);
        if (perr) return sendJSON(res, 400, { error: perr });
        const user = {
          id: uid('usr'), username, fullName: String(b.fullName || '').trim() || username,
          roleId: b.roleId, cargo: String(b.cargo || '').trim(),
          obraIds: Array.isArray(b.obraIds) ? b.obraIds.filter(x => db.obras.some(o => o.id === x)) : [],
          passwordHash: authSvc.hashPassword(tempPassword), mustChangePassword: true, active: true,
          assignedBy: auth.user.fullName || auth.user.username, createdAt: new Date().toISOString()
        };
        if (!user.fullName) return sendJSON(res, 400, { error: 'Ingrese el nombre completo.' });
        db.users.push(user);
        audit.append(db, auth, { action: 'CREATE_USER', entity: 'user', entityId: user.id, label: `${username} · ${user.roleId}`, after: publicUser(user), ip });
        commit('admin', { action: 'create-user' }, auth.user);
        return sendJSON(res, 201, { user: publicUser(user), tempPassword });
      }
      const userMatch = p.match(/^\/api\/users\/([^/]+)$/);
      if (userMatch && method === 'PUT') {
        if (!authSvc.can(auth, 'admin.users') || !canWrite) return sendJSON(res, 403, { error: 'Sin permiso para modificar usuarios.' });
        const user = db.users.find(u => u.id === userMatch[1]);
        if (!user) return sendJSON(res, 404, { error: 'Usuario no encontrado.' });
        const b = await readBody(req); const before = { ...user };
        ['fullName', 'cargo', 'roleId'].forEach(k => { if (b[k] !== undefined) user[k] = String(b[k]).trim(); });
        if (Array.isArray(b.obraIds)) user.obraIds = b.obraIds.filter(x => db.obras.some(o => o.id === x));
        if (b.active !== undefined) user.active = !!b.active;
        if (b.tempPassword) {
          const perr = authSvc.validatePassword(b.tempPassword);
          if (perr) return sendJSON(res, 400, { error: perr });
          user.passwordHash = authSvc.hashPassword(b.tempPassword);
          user.mustChangePassword = true;
          db.sessions = (db.sessions || []).filter(s => s.userId !== user.id);
        }
        audit.append(db, auth, { action: 'UPDATE_USER', entity: 'user', entityId: user.id, label: user.username, before: publicUser(before), after: publicUser(user), ip });
        commit('admin', { action: 'update-user' }, auth.user);
        return sendJSON(res, 200, { user: publicUser(user), tempPassword: b.tempPassword || '' });
      }
      if (userMatch && method === 'DELETE') {
        if (!authSvc.can(auth, 'admin.users') || !canWrite) return sendJSON(res, 403, { error: 'Sin permiso para eliminar usuarios.' });
        const user = db.users.find(u => u.id === userMatch[1]);
        if (!user) return sendJSON(res, 404, { error: 'Usuario no encontrado.' });
        if (user.username === 'admin') return sendJSON(res, 400, { error: 'No se puede eliminar el administrador principal.' });
        db.users = db.users.filter(u => u.id !== user.id);
        db.sessions = (db.sessions || []).filter(s => s.userId !== user.id);
        audit.append(db, auth, { action: 'DELETE_USER', entity: 'user', entityId: user.id, label: user.username, before: publicUser(user), ip });
        commit('admin', { action: 'delete-user' }, auth.user);
        return sendJSON(res, 200, { ok: true });
      }
      if (p === '/api/roles' && method === 'GET') return sendJSON(res, 200, { roles: db.roles });
      if (p === '/api/roles' && method === 'PUT') {
        if (!authSvc.can(auth, 'admin.roles') || !canWrite) return sendJSON(res, 403, { error: 'Sin permiso para modificar roles.' });
        const b = await readBody(req);
        const role = db.roles.find(r => r.id === b.id);
        if (!role) return sendJSON(res, 404, { error: 'Rol no encontrado.' });
        const before = { ...role };
        if (Array.isArray(b.permissions)) role.permissions = b.permissions;
        if (b.description !== undefined) role.description = String(b.description).trim();
        audit.append(db, auth, { action: 'UPDATE_ROLE', entity: 'role', entityId: role.id, label: role.name, before, after: { ...role }, ip });
        commit('admin', { action: 'update-role' }, auth.user);
        return sendJSON(res, 200, { role });
      }

      // ---------- Obras y almacenes ligados ----------
      if (p === '/api/obras' && method === 'GET') return sendJSON(res, 200, { obras: db.obras, folders: db.workFolders, warehouses: db.warehouses });
      if (p === '/api/obras' && method === 'POST') {
        if (!authSvc.can(auth, 'obras.create') || !canWrite) return sendJSON(res, 403, { error: 'Sin permiso para crear obras.' });
        const b = await readBody(req);
        const name = String(b.name || '').trim();
        if (!name) return sendJSON(res, 400, { error: 'Ingrese el nombre de la obra.' });
        const maps = normalizeMapsUrl(b.mapsUrl);
        const code = String(b.code || ('OBRA-' + String(db.obras.length + 1).padStart(3, '0'))).trim().toUpperCase();
        if (db.obras.some(o => o.code === code)) return sendJSON(res, 409, { error: 'Ya existe una obra con ese código.' });
        const obra = {
          id: uid('obra'), code, name, status: b.status || 'En desarrollo',
          locationText: String(b.locationText || '').trim(),
          mapsUrl: maps.mapsUrl, mapsEmbedUrl: maps.mapsEmbedUrl || String(b.mapsEmbedUrl || '').trim(),
          notes: String(b.notes || '').trim(), warehouseId: '', folderPath: '',
          createdBy: auth.user.username, createdAt: new Date().toISOString()
        };
        db.obras.push(obra);
        const wh = { id: uid('wh'), name: `ALMACÉN ${name.toUpperCase()}`, type: 'OBRA', code, project: name, obraId: obra.id, folderScope: obra.id };
        db.warehouses.push(wh);
        obra.warehouseId = wh.id;
        storage.ensureObraFolders(db, obra, null, ip);
        audit.append(db, auth, { action: 'CREATE_OBRA', entity: 'obra', entityId: obra.id, obraId: obra.id, label: `${code} · ${name}`, after: { name, code, status: obra.status, mapsUrl: obra.mapsUrl, folderPath: obra.folderPath, warehouseId: wh.id }, ip });
        commit('obras', { action: 'create-obra', obraId: obra.id }, auth.user);
        return sendJSON(res, 201, { obra, warehouse: wh, folders: db.workFolders.filter(f => f.obraId === obra.id) });
      }
      const obraMatch = p.match(/^\/api\/obras\/([^/]+)$/);
      if (obraMatch && method === 'PUT') {
        if (!canWrite) return sendJSON(res, 403, { error: 'Sin permiso para modificar obras.' });
        const obra = db.obras.find(o => o.id === obraMatch[1]);
        if (!obra) return sendJSON(res, 404, { error: 'Obra no encontrada.' });
        const b = await readBody(req);
        const before = { ...obra };
        ['name', 'code', 'status', 'locationText', 'notes'].forEach(k => { if (b[k] !== undefined) obra[k] = String(b[k]).trim(); });
        if (b.mapsUrl !== undefined) { const m = normalizeMapsUrl(b.mapsUrl); obra.mapsUrl = m.mapsUrl; if (m.mapsEmbedUrl) obra.mapsEmbedUrl = m.mapsEmbedUrl; }
        if (b.mapsEmbedUrl !== undefined && b.mapsUrl === undefined) obra.mapsEmbedUrl = String(b.mapsEmbedUrl).trim();
        const wh = db.warehouses.find(w => w.id === obra.warehouseId);
        if (wh) { wh.name = `ALMACÉN ${String(obra.name || '').toUpperCase()}`; wh.code = obra.code; wh.project = obra.name; }
        audit.append(db, auth, { action: 'UPDATE_OBRA', entity: 'obra', entityId: obra.id, obraId: obra.id, label: obra.name, before, after: { ...obra }, ip });
        commit('obras', { action: 'update-obra', obraId: obra.id }, auth.user);
        return sendJSON(res, 200, { obra });
      }
      const foldersMatch = p.match(/^\/api\/obras\/([^/]+)\/folders$/);
      if (foldersMatch && method === 'GET') {
        const scopeId = foldersMatch[1];
        const scope = storage.scopeOf(db, scopeId);
        if (!scope) return sendJSON(res, 404, { error: 'Obra o almacén no encontrado.' });
        if (!authSvc.userScope(auth, scope.id)) return sendJSON(res, 403, { error: 'Sin acceso a esta obra.' });
        return sendJSON(res, 200, {
          obra: scope,
          folders: db.workFolders.filter(f => f.obraId === scope.id),
          files: storage.listObraFiles(db, scope.id)
        });
      }

      // ---------- Pedidos por pasos (Paso 1 / revisión / aprobación / llegada) ----------
      if (p === '/api/orders' && method === 'GET') {
        const obra = url.searchParams.get('obra') || '';
        const perms = (auth.role.permissions||[]);
        const isAdmin = perms.includes('*');
        const isLogistica = authSvc.can(auth, 'orders.approve');
        const isWarehouse = authSvc.can(auth, 'orders.receive') && !isLogistica && !isAdmin;
        const isBuyerOnly = authSvc.can(auth, 'payments.create') && !isLogistica && !authSvc.can(auth, 'orders.create') && !isAdmin && !isWarehouse;
        const orders = (db.orders || []).filter(o => {
          if (obra && o.obraId !== obra && o.scopeId !== obra) return false;
          if (isAdmin || isLogistica) return true;
          if (isBuyerOnly) return (o.buyerUserIds||[]).includes(auth.user.id) || (o.approval?.buyerUserIds||[]).includes(auth.user.id);
          if (isWarehouse) {
            const own = (auth.user.obraIds||[]);
            if (!own.length) return true;
            return own.includes(o.scopeId) || own.includes(o.obraId) || own.includes(o.warehouseId) || own.includes(o.reserveWarehouseId) || (o.origin==='OFICINA' && own.includes('OFICINA')) || own.some(id => { const w=(db.warehouses||[]).find(x=>x.id===id); return w && (w.id===o.warehouseId || w.id===o.reserveWarehouseId || w.code==='OFICINA' && o.origin==='OFICINA'); });
          }
          return authSvc.userScope(auth, o.origin === 'OFICINA' ? '' : o.obraId);
        });
        return sendJSON(res, 200, { orders });
      }
      if (p === '/api/orders' && method === 'POST') {
        if (!canWrite || !authSvc.can(auth, 'orders.create')) return sendJSON(res, 403, { error: 'Sin permiso para crear pedidos.' });
        const b = await readBody(req);
        const origin = b.origin === 'OFICINA' ? 'OFICINA' : 'OBRA';
        const scope = origin === 'OFICINA' ? storage.scopeOf(db, 'OFICINA') : storage.scopeOf(db, b.obraId);
        if (!scope) return sendJSON(res, 400, { error: 'Seleccione una obra válida.' });
        if (!authSvc.userScope(auth, origin === 'OFICINA' ? '' : scope.id)) return sendJSON(res, 403, { error: 'Sin acceso a esta obra.' });
        if (!String(b.requester || '').trim()) return sendJSON(res, 400, { error: 'Ingrese el responsable del pedido.' });
        const linesIn = Array.isArray(b.lines) ? b.lines : [];
        if (!linesIn.length) return sendJSON(res, 400, { error: 'Agregue al menos un material del catálogo maestro.' });
        const destWh = origin === 'OFICINA' ? baseWarehouse(db, 'OFICINA') : (db.warehouses.find(w => w.obraId === scope.id) || null);
        if (!destWh) return sendJSON(res, 400, { error: 'La obra no tiene almacén asignado.' });
        const reserveWh = origin === 'OFICINA' ? baseWarehouse(db, 'OFICINA') : baseWarehouse(db, 'GENERAL');
        const date = String(b.date || new Date().toISOString().slice(0, 10));
        const lines = linesIn.map(l => {
          const it = (db.items || []).find(x => x.id === l.itemId);
          const qty = r2(l.qty);
          if (!it) throw Object.assign(new Error('El material debe pertenecer al catálogo maestro.'), { status: 400 });
          if (!Number.isFinite(qty) || qty <= 0) throw Object.assign(new Error(`Cantidad inválida para ${it.code}.`), { status: 400 });
          // La reserva se define en Paso 2 (Logística). Al crear pedido no se reserva automáticamente.
          return {
            itemId: it.id, code: it.code, name: it.name, unit: it.unit,
            qty, reservedQty: 0, buyQty: qty, authorizedQty: 0, purchasedQty: 0, receivedQty: 0,
            characteristics: String(l.characteristics || '').slice(0, 150),
            unitPrice: r2(l.unitPrice || 0), note: String(l.note || '').slice(0, 200)
          };
        });
        const order = {
          id: uid('ord'), number: nextSeq(db, 'PEDIDO', scope.code), code: scope.code,
          date, period: periodOf(date), origin, obraId: origin === 'OFICINA' ? '' : scope.id,
          scopeId: scope.id, scopeCode: scope.code, scopeType: scope.type,
          warehouseId: destWh.id, reserveWarehouseId: reserveWh.id,
          requester: String(b.requester).trim(), area: String(b.area || '').trim(),
          notes: String(b.notes || '').slice(0, 500),
          status: 'Solicitado', review: null, approval: null, purchase: null, delivery: null,
          buyerUserIds: [],
          createdBy: auth.user.fullName || auth.user.username, createdByUser: auth.user.username, createdByUserId: auth.user.id,
          createdAt: new Date().toISOString(), lines
        };
        db.orders.push(order);
        audit.append(db, auth, { action: 'CREATE_ORDER', entity: 'order', entityId: order.id, obraId: order.scopeId, label: `${order.number} · ${order.requester} · ${lines.length} línea(s)`, after: { number: order.number, scope: order.scopeCode }, ip });
        if (b.pdfBase64) {
          const att = storage.saveDocumentPdf(db, auth, { obraId: order.scopeId, folderKey: 'PEDIDOS', fileName: `${order.number}.pdf`, base64: b.pdfBase64, entityType: 'pedido', entityId: order.id, period: order.period, notes: `Pedido de material · ${order.requester}` }, ip);
          order.pdfAttachmentId = att.id;
        }
        commit('orders', { action: 'create-order', obraId: order.scopeId }, auth.user);
        return sendJSON(res, 201, { order });
      }
      const orderMatch = p.match(/^\/api\/orders\/([^/]+)$/);
      if (orderMatch && (method === 'PUT' || method === 'POST')) {
        const order = (db.orders || []).find(o => o.id === orderMatch[1]);
        if (!order) return sendJSON(res, 404, { error: 'Pedido no encontrado.' });
        if (!authSvc.userScope(auth, order.origin === 'OFICINA' ? '' : order.obraId)) return sendJSON(res, 403, { error: 'Sin acceso a esta obra.' });
        const b = await readBody(req);
        const action = String(b.action || '');
        const sig = String(b.signature || '');

        if (action === 'review') {
          if (!canWrite || (!authSvc.can(auth, 'orders.review') && !authSvc.can(auth, 'orders.approve'))) return sendJSON(res, 403, { error: 'Sin permiso para revisar en almacén.' });
          order.review = { by: auth.user.fullName || auth.user.username, byUser: auth.user.username, role: auth.role.name, at: new Date().toISOString(), notes: String(b.notes || '').slice(0, 300), sig };
          order.status = 'Revisado en almacén';
          audit.append(db, auth, { action: 'REVIEW_ORDER', entity: 'order', entityId: order.id, obraId: order.scopeId, label: order.number, ip });
          commit('orders', { action: 'review-order', obraId: order.scopeId }, auth.user);
          return sendJSON(res, 200, { order });
        }
        if (action === 'approve') {
          if (!canWrite || !authSvc.can(auth, 'orders.approve')) return sendJSON(res, 403, { error: 'Solo Logística/Administrador autorizado puede aprobar pedidos (Paso 2).' });
          const buyerUserIds = Array.isArray(b.buyerUserIds) ? b.buyerUserIds.filter(id => (db.users||[]).some(u => u.id === id && u.active !== false)) : [];
          const buyerNames = buyerUserIds.map(id => { const u=db.users.find(x=>x.id===id); return u ? (u.fullName||u.username) : ''; }).filter(Boolean);
          const buyer = String(b.buyer || buyerNames.join(', ')).trim();
          if (!buyerUserIds.length && !buyer) return sendJSON(res, 400, { error: 'Designe al menos un responsable de compras (usuario).' });
          const dispatchWarehouseId = String(b.dispatchWarehouseId || order.reserveWarehouseId || '');
          const dispatchWh = (db.warehouses||[]).find(w => w.id === dispatchWarehouseId);
          if (!dispatchWh) return sendJSON(res, 400, { error: 'Seleccione un almacén de despacho válido.' });
          // liberar reservas previas (si existían) antes de aplicar nueva decisión
          const prevDispatch = order.approval?.dispatchWarehouseId || order.reserveWarehouseId;
          (order.lines||[]).forEach(l => { if (l.reservedQty > 0) { addReserved(db, prevDispatch, l.itemId, -l.reservedQty); l.reservedQty = 0; } });

          const authLines = Array.isArray(b.lines) ? b.lines : [];
          order.lines.forEach(l => {
            const src = authLines.find(x => x.itemId === l.itemId) || {};
            let authorizedQty = r2(src.authorizedQty ?? l.qty);
            if (!Number.isFinite(authorizedQty) || authorizedQty < 0 || authorizedQty > r2(l.qty)) throw Object.assign(new Error(`Cantidad autorizada inválida para ${l.code}.`), { status: 400 });
            const available = Math.max(0, r2(getStock(db, dispatchWh.id, l.itemId) - getReserved(db, dispatchWh.id, l.itemId)));
            // fromStockQty: cuánto se tomará del almacén de despacho (reserva). Si no viene, por defecto usa disponible (sin obligar compra).
            let fromStockQty = src.fromStockQty !== undefined ? r2(src.fromStockQty) : Math.min(authorizedQty, available);
            if (!Number.isFinite(fromStockQty) || fromStockQty < 0) fromStockQty = 0;
            if (fromStockQty > authorizedQty) throw Object.assign(new Error(`"Desde stock" no puede ser mayor a lo autorizado para ${l.code}.`), { status: 400 });
            if (fromStockQty > available) throw Object.assign(new Error(`Stock insuficiente en ${dispatchWh.name} para ${l.code}. Disponible: ${available}.`), { status: 400 });
            l.authorizedQty = authorizedQty;
            l.reservedQty = fromStockQty;
            l.buyQty = r2(Math.max(0, authorizedQty - fromStockQty));
            l.purchasedQty = l.purchasedQty || 0;
            addReserved(db, dispatchWh.id, l.itemId, fromStockQty);
          });
          order.approval = {
            by: auth.user.fullName || auth.user.username, byUser: auth.user.username, at: new Date().toISOString(),
            sig, buyer, buyerUserIds, buyerCi: String(b.buyerCi || '').trim(), dispatchWarehouseId,
            notes: String(b.notes || '').slice(0, 300)
          };
          order.reserveWarehouseId = dispatchWarehouseId;
          order.buyerUserIds = buyerUserIds;
          order.status = 'Autorizado';
          audit.append(db, auth, { action: 'APPROVE_ORDER', entity: 'order', entityId: order.id, obraId: order.scopeId, label: `${order.number} · Comprador(es): ${buyer || '-'}`, ip });
          commit('orders', { action: 'approve-order', obraId: order.scopeId }, auth.user);
          return sendJSON(res, 200, { order });
        }
        if (action === 'receive') {
          if (!canWrite || !authSvc.can(auth, 'orders.receive')) return sendJSON(res, 403, { error: 'Sin permiso para confirmar llegada a almacén (Paso 3B).' });
          if (!order.approval) return sendJSON(res, 400, { error: 'El pedido debe estar autorizado por Logística (Paso 2).' });
          if (!order.purchase) return sendJSON(res, 400, { error: 'El pedido debe tener compra/rendición registrada (Paso 3A) antes de confirmar llegada.' });
          if (!authSvc.canModifyWarehouse(auth, order.warehouseId, db)) return sendJSON(res, 403, { error: 'Solo el responsable del almacén destinatario asignado puede confirmar la llegada.' });
          const recvDate = String(b.date || new Date().toISOString().slice(0, 10));
          const period = periodOf(recvDate);
          const dispatchWh = (db.warehouses || []).find(w => w.id === (order.approval.dispatchWarehouseId || order.reserveWarehouseId));
          const destWh = (db.warehouses || []).find(w => w.id === order.warehouseId);
          if (!dispatchWh || !destWh) return sendJSON(res, 400, { error: 'No se encontró almacén de despacho o destino.' });
          const lines = [];
          order.lines.forEach(l => {
            const max = r2(l.authorizedQty || l.qty);
            if (l.reservedQty > 0) { addReserved(db, dispatchWh.id, l.itemId, -l.reservedQty); l.reservedQty = 0; }
            const receivedQty = max;
            l.receivedQty = receivedQty;
            if (receivedQty <= 0) return;
            const price = r2(l.unitPrice || 0);
            lines.push({ itemId: l.itemId, code: l.code, name: l.name, unit: l.unit, qty: receivedQty, unitPrice: price, lineValue: r2(receivedQty * price) });
          });
          if (!lines.length) return sendJSON(res, 400, { error: 'No hay cantidades autorizadas para recibir.' });
          const income = {
            id: uid('mov'), code: nextSeq(db, 'INGRESO', order.scopeCode, period),
            type: 'INGRESO', date: recvDate, period, time: new Date().toLocaleTimeString('es-BO', { hour12: false }),
            scopeId: order.scopeId, scopeCode: order.scopeCode, scopeType: order.scopeType,
            originWarehouseId: '', destWarehouseId: destWh.id, originKind: 'EXTERNAL_PURCHASE',
            project: order.scopeCode, requester: order.requester, responsible: auth.user.fullName || auth.user.username,
            docRef: order.number, notes: `Llegada de pedido ${order.number} al almacén de obra. Compra/rendición: ${order.purchase?.rendicionCode || '-'}.`,
            status: 'Activo', orderId: order.id, totalValue: r2(lines.reduce((s, l) => s + l.lineValue, 0)),
            createdBy: auth.user.fullName || auth.user.username, createdByUser: auth.user.username, createdAt: new Date().toISOString(), lines
          };
          db.movements.push(income);
          lines.forEach(l => setStock(db, destWh.id, l.itemId, getStock(db, destWh.id, l.itemId) + l.qty));
          audit.append(db, auth, { action: 'CREATE_MOVEMENT', entity: 'movement', entityId: income.id, obraId: order.scopeId, label: `${income.code} · Llegada pedido ${order.number}`, after: { type: income.type, code: income.code }, ip });
          order.delivery = { by: auth.user.fullName || auth.user.username, byUser: auth.user.username, at: new Date().toISOString(), sig, incomeMovementId: income.id, notes: String(b.notes || '').slice(0, 300) };
          order.status = 'Recibido';
          // marcar rendiciones del pedido como finalizadas
          (db.rendiciones||[]).forEach(r => { if (r.orderId === order.id) { r.pendingFinal = false; r.finalizedAt = new Date().toISOString(); r.finalizedBy = auth.user.fullName || auth.user.username; } });
          if (b.pdfBase64) {
            const att = storage.saveDocumentPdf(db, auth, { obraId: order.scopeId, folderKey: 'COMPROBANTES', fileName: `${income.code}.pdf`, base64: b.pdfBase64, entityType: 'movimiento', entityId: income.id, period, notes: `Ingreso por llegada de pedido ${order.number}` }, ip);
            income.pdfAttachmentId = att.id;
          }
          audit.append(db, auth, { action: 'RECEIVE_ORDER', entity: 'order', entityId: order.id, obraId: order.scopeId, label: `${order.number} · Ingreso ${income.code}`, ip });
          commit('orders', { action: 'receive-order', obraId: order.scopeId }, auth.user);
          return sendJSON(res, 200, { order, movement: income });
        }
        if (action === 'purchase') {
          // Paso 3A: comprador designado registra compra/rendición (sin cambiar cantidades autorizadas)
          if (!canWrite || (!authSvc.can(auth, 'payments.create') && !authSvc.can(auth, 'orders.create'))) return sendJSON(res, 403, { error: 'Sin permiso para registrar compra (Paso 3A).' });
          if (order.status !== 'Autorizado' && order.status !== 'Comprado') return sendJSON(res, 400, { error: 'El pedido debe estar autorizado por Logística.' });
          const buyerIds = order.buyerUserIds || order.approval?.buyerUserIds || [];
          const isAssigned = buyerIds.includes(auth.user.id);
          const isAdmin = (auth.role.permissions||[]).includes('*') || authSvc.can(auth, 'orders.approve');
          if (!isAssigned && !isAdmin) return sendJSON(res, 403, { error: 'Solo el comprador designado en Paso 2 puede registrar esta compra/rendición.' });
          const purchaseDate = String(b.purchaseDate || new Date().toISOString().slice(0,10));
          const delivered = r2(b.deliveredAmount);
          if (!Number.isFinite(delivered) || delivered < 0) return sendJSON(res, 400, { error: 'Monto entregado inválido.' });
          const scope = storage.scopeOf(db, order.scopeId);
          // Paso 3A simplificado: acepta gastos con o sin respaldo. Si no hay respaldo, queda justificado y pendiente de validación por logística.
          const expenses = (Array.isArray(b.expenses)?b.expenses:[]).map(e => {
            const amount = r2(e.amount);
            if (!Number.isFinite(amount) || amount <= 0) throw Object.assign(new Error('Monto de gasto inválido.'), { status: 400 });
            const attId = String(e.attachmentId || '');
            const noSupport = !!e.noSupport || !attId;
            const exp = {
              id: uid('exp'), date: String(e.date || purchaseDate),
              type: e.type === 'Personal' ? 'Personal' : 'Proveedor',
              beneficiary: String(e.beneficiary || '').trim() || 'Sin beneficiario',
              amount, method: String(e.method || b.method || 'Efectivo'), reference: String(e.reference || '').trim(),
              attachmentId: attId, noSupport,
              justification: String(e.justification || (noSupport ? 'Sin respaldo adjunto en Paso 3A.' : '')).trim(),
              approvedBy: noSupport ? '' : (auth.user.fullName || auth.user.username),
              approvedAt: noSupport ? '' : new Date().toISOString(),
              approvalSig: noSupport ? '' : String(e.approvalSig || '')
            };
            if (noSupport && !exp.justification) throw Object.assign(new Error('Todo gasto sin respaldo requiere justificación.'), { status: 400 });
            return exp;
          });
          if (!expenses.length) return sendJSON(res, 400, { error: 'Agregue al menos un gasto.' });
          const ren = {
            id: uid('ren'), code: nextSeq(db, 'RENDICION', order.scopeCode, periodOf(purchaseDate)),
            obraId: scope.id, scopeCode: order.scopeCode, scopeType: order.scopeType,
            orderId: order.id, orderNumber: order.number, purchaseDate,
            buyer: auth.user.fullName || auth.user.username,
            buyerCi: String(b.buyerCi || '').trim(),
            deliveredAmount: delivered, method: String(b.method || 'Efectivo'),
            notes: String(b.notes || '').slice(0, 500),
            expenses, status: 'Registrada', pendingFinal: true,
            createdBy: auth.user.fullName || auth.user.username, createdByUser: auth.user.username, createdByUserId: auth.user.id,
            createdAt: new Date().toISOString()
          };
          totalsOf(ren);
          db.rendiciones.push(ren);
          syncRendicionPayments(ren);
          order.purchase = { by: auth.user.fullName || auth.user.username, byUser: auth.user.username, at: new Date().toISOString(), rendicionId: ren.id, rendicionCode: ren.code, notes: String(b.notes||'').slice(0,300) };
          order.status = 'Comprado';
          audit.append(db, auth, { action: 'PURCHASE_ORDER', entity: 'order', entityId: order.id, obraId: order.scopeId, label: `${order.number} · Rendición ${ren.code}`, ip });
          if (b.pdfBase64) {
            const att = storage.saveDocumentPdf(db, auth, { obraId: scope.id, folderKey: 'RENDICIONES', fileName: `${ren.code}.pdf`, base64: b.pdfBase64, entityType: 'rendicion', entityId: ren.id, period: periodOf(purchaseDate), notes: `Rendición ${ren.code} · Pedido ${order.number}` }, ip);
            ren.pdfAttachmentId = att.id;
          }
          commit('orders', { action: 'purchase-order', obraId: order.scopeId }, auth.user);
          return sendJSON(res, 200, { order, rendicion: ren });
        }
if (action === 'cancel') {
          if (!canWrite || (!authSvc.can(auth, 'orders.approve') && order.createdByUser !== auth.user.username)) return sendJSON(res, 403, { error: 'Sin permiso para anular este pedido.' });
          const dispatchWhId = order.approval?.dispatchWarehouseId || order.reserveWarehouseId;
          order.lines.forEach(l => { if (l.reservedQty) { addReserved(db, dispatchWhId, l.itemId, -l.reservedQty); l.reservedQty = 0; } });
          order.status = 'Anulado';
          audit.append(db, auth, { action: 'CANCEL_ORDER', entity: 'order', entityId: order.id, obraId: order.scopeId, label: order.number, ip });
          commit('orders', { action: 'cancel-order', obraId: order.scopeId }, auth.user);
          return sendJSON(res, 200, { order });
        }
        return sendJSON(res, 400, { error: 'Acción de pedido no reconocida.' });
      }
      if (orderMatch && method === 'DELETE') {
        if (!canWrite || !authSvc.can(auth, 'orders.approve')) return sendJSON(res, 403, { error: 'Sin permiso para eliminar pedidos.' });
        const order = (db.orders || []).find(o => o.id === orderMatch[1]);
        if (!order) return sendJSON(res, 404, { error: 'Pedido no encontrado.' });
        const dispatchWhId = order.approval?.dispatchWarehouseId || order.reserveWarehouseId;
        order.lines.forEach(l => { if (l.reservedQty) addReserved(db, dispatchWhId, l.itemId, -l.reservedQty); });
        db.orders = db.orders.filter(o => o.id !== order.id);
        audit.append(db, auth, { action: 'DELETE_ORDER', entity: 'order', entityId: order.id, obraId: order.scopeId, label: order.number, ip });
        commit('orders', { action: 'delete-order', obraId: order.scopeId }, auth.user);
        return sendJSON(res, 200, { ok: true });
      }

      // ---------- Rendiciones de cuentas (parciales por pedido, con respaldos y aprobación sin respaldo) ----------
      if (p === '/api/rendiciones' && method === 'GET') {
        const obra = url.searchParams.get('obra') || '';
        const orderId = url.searchParams.get('order') || '';
        const perms = (auth.role.permissions||[]);
        const isAdmin = perms.includes('*') || authSvc.can(auth,'orders.approve');
        const isWarehouse = authSvc.can(auth,'orders.receive') && !isAdmin;
        const isBuyerOnly = authSvc.can(auth,'payments.create') && !isAdmin && !authSvc.can(auth,'orders.create') && !isWarehouse;
        const isRequester = authSvc.can(auth,'orders.create') && !isAdmin;
        const rendiciones = (db.rendiciones || []).filter(r => {
          if (obra && r.obraId !== obra) return false;
          if (orderId && r.orderId !== orderId) return false;
          if (isAdmin) return true;
          if (isBuyerOnly) return r.createdByUserId === auth.user.id || (r.buyer||'').toLowerCase() === (auth.user.fullName||'').toLowerCase();
          if (isWarehouse || isRequester) {
            // ven solo de su alcance y cuando finalizó paso 3 (o marcado como pendiente)
            if (!authSvc.userScope(auth, r.obraId)) return false;
            return true; // se mostrará como pendiente en UI; API no oculta para no romper trazabilidad
          }
          return authSvc.userScope(auth, r.obraId);
        });
        return sendJSON(res, 200, { rendiciones });
      }
      function validateExpenses(auth, scope, expenses) {
        if (!Array.isArray(expenses)) return [];
        return expenses.map(e => {
          const amount = r2(e.amount);
          if (!Number.isFinite(amount) || amount <= 0) throw Object.assign(new Error('Monto de gasto inválido.'), { status: 400 });
          const attId = String(e.attachmentId || '');
          const noSupport = !!e.noSupport;
          const exp = {
            id: uid('exp'), date: String(e.date || new Date().toISOString().slice(0, 10)),
            type: e.type === 'Personal' ? 'Personal' : 'Proveedor',
            beneficiary: String(e.beneficiary || '').trim() || 'Sin beneficiario',
            amount, method: String(e.method || 'Efectivo'), reference: String(e.reference || '').trim(),
            attachmentId: attId, noSupport,
            justification: String(e.justification || '').trim(),
            approvedBy: '', approvedAt: '', approvalSig: ''
          };
          if (noSupport) {
            if (!exp.justification) throw Object.assign(new Error('Todo gasto sin respaldo requiere justificación.'), { status: 400 });
            if (auth.role.id !== 'ROL_JEFE_LOG' && !(auth.role.permissions || []).includes('*')) {
              throw Object.assign(new Error('Solo el Jefe de Logística puede aprobar gastos sin respaldo.'), { status: 403 });
            }
            if (!String(e.approvalSig || '').trim()) throw Object.assign(new Error('El Jefe de Logística debe firmar digitalmente la aprobación del gasto sin respaldo.'), { status: 400 });
            exp.approvedBy = auth.user.fullName || auth.user.username;
            exp.approvedAt = new Date().toISOString();
            exp.approvalSig = String(e.approvalSig);
          } else {
            const att = (db.attachments || []).find(a => a.id === attId);
            if (!att || att.obraId !== scope.id) throw Object.assign(new Error('Cada gasto requiere un respaldo (factura, depósito o comprobante) cargado para esta obra/almacén.'), { status: 400 });
          }
          return exp;
        });
      }
      function syncRendicionPayments(ren) {
        db.payments = (db.payments || []).filter(x => x.rendicionId !== ren.id);
        (ren.expenses || []).forEach(e => {
          db.payments.push({
            id: uid('pay'), obraId: ren.obraId, orderId: ren.orderId, rendicionId: ren.id,
            expenseId: e.id, type: e.type, beneficiary: e.beneficiary, amount: e.amount,
            date: e.date, method: e.method, reference: e.reference, notes: e.justification || '',
            attachmentId: e.attachmentId, noSupport: e.noSupport, approvedBy: e.approvedBy, approvalSig: e.approvalSig,
            createdBy: ren.createdByUser, createdByName: ren.buyer, createdAt: ren.createdAt
          });
        });
      }
      function totalsOf(ren) {
        const totalSpent = r2((ren.expenses || []).reduce((s, e) => s + Number(e.amount || 0), 0));
        const balance = r2(Number(ren.deliveredAmount || 0) - totalSpent);
        ren.totalSpent = totalSpent;
        ren.balance = balance;
        ren.balanceText = balance > 0 ? 'Saldo a devolver' : balance < 0 ? 'Saldo a reembolsar' : 'Rendido';
      }
      if (p === '/api/rendiciones' && method === 'POST') {
        if (!canWrite || (!authSvc.can(auth, 'payments.create') && !authSvc.can(auth, 'orders.create') && !authSvc.can(auth, 'orders.approve'))) return sendJSON(res, 403, { error: 'Sin permiso para registrar rendiciones.' });
        const b = await readBody(req);
        const scope = storage.scopeOf(db, b.obraId);
        if (!scope) return sendJSON(res, 400, { error: 'Seleccione una obra o almacén válido.' });
        if (!authSvc.userScope(auth, scope.id)) return sendJSON(res, 403, { error: 'Sin acceso a esta obra.' });
        const order = b.orderId ? (db.orders || []).find(o => o.id === b.orderId) : null;
        if (!order) return sendJSON(res, 400, { error: 'Seleccione el pedido autorizado a rendir.' });
        if (order.status === 'Solicitado') return sendJSON(res, 400, { error: 'El pedido debe estar autorizado antes de rendir.' });
        const buyerIds = order.buyerUserIds || order.approval?.buyerUserIds || [];
        const isAssigned = buyerIds.includes(auth.user.id);
        const isAdmin = (auth.role.permissions||[]).includes('*') || authSvc.can(auth, 'orders.approve');
        if (buyerIds.length && !isAssigned && !isAdmin) return sendJSON(res, 403, { error: 'Solo el comprador designado en Paso 2 puede registrar la rendición de este pedido.' });
        if (!buyerIds.length && authSvc.can(auth, 'payments.create') && !isAdmin && !authSvc.can(auth, 'orders.create')) {
          return sendJSON(res, 403, { error: 'Este pedido no tiene comprador designado para usted.' });
        }
        const delivered = r2(b.deliveredAmount);
        if (!Number.isFinite(delivered) || delivered < 0) return sendJSON(res, 400, { error: 'Ingrese el monto entregado para la compra.' });
        const expenses = validateExpenses(auth, scope, b.expenses || []);
        const purchaseDate = String(b.purchaseDate || new Date().toISOString().slice(0, 10));
        const ren = {
          id: uid('ren'), code: nextSeq(db, 'RENDICION', scope.code, periodOf(purchaseDate)),
          obraId: scope.id, scopeCode: scope.code, scopeType: scope.type,
          orderId: order.id, orderNumber: order.number, purchaseDate,
          buyer: String(b.buyer || auth.user.fullName || order.approval?.buyer || '').trim(),
          buyerCi: String(b.buyerCi || order.approval?.buyerCi || '').trim(),
          deliveredAmount: delivered, method: String(b.method || 'Efectivo'),
          notes: String(b.notes || '').slice(0, 500),
          expenses, status: 'Registrada',
          pendingFinal: order.status !== 'Recibido',
          createdBy: auth.user.fullName || auth.user.username, createdByUser: auth.user.username, createdByUserId: auth.user.id,
          createdAt: new Date().toISOString()
        };
        totalsOf(ren);
        db.rendiciones.push(ren);
        syncRendicionPayments(ren);
        if (order.status === 'Autorizado') { order.status = 'Comprado'; order.purchase = order.purchase || { by: auth.user.fullName || auth.user.username, byUser: auth.user.username, at: new Date().toISOString(), rendicionId: ren.id, rendicionCode: ren.code, notes: String(b.notes||'').slice(0,300) }; }
        audit.append(db, auth, { action: 'CREATE_RENDICION', entity: 'rendicion', entityId: ren.id, obraId: scope.id, label: `${ren.code} · ${order.number} · Entregado Bs. ${delivered} · ${ren.balanceText} Bs. ${Math.abs(ren.balance)}`, after: { code: ren.code, purchaseDate, deliveredAmount: delivered, totalSpent: ren.totalSpent, balance: ren.balance }, ip });
        if (b.pdfBase64) {
          const att = storage.saveDocumentPdf(db, auth, { obraId: scope.id, folderKey: 'RENDICIONES', fileName: `${ren.code}.pdf`, base64: b.pdfBase64, entityType: 'rendicion', entityId: ren.id, period: periodOf(purchaseDate), notes: `Rendición ${ren.code} · Pedido ${order.number}` }, ip);
          ren.pdfAttachmentId = att.id;
        }
        commit('rendiciones', { action: 'create-rendicion', obraId: scope.id }, auth.user);
        return sendJSON(res, 201, { rendicion: ren });
      }
      const renMatch = p.match(/^\/api\/rendiciones\/([^/]+)$/);
      if (renMatch && method === 'PUT') {
        const ren = (db.rendiciones || []).find(r => r.id === renMatch[1]);
        if (!ren) return sendJSON(res, 404, { error: 'Rendición no encontrada.' });
        if (!authSvc.userScope(auth, ren.obraId)) return sendJSON(res, 403, { error: 'Sin acceso a esta obra.' });
        const b = await readBody(req);
        const scope = storage.scopeOf(db, ren.obraId);
        const before = { ...ren };
        if (b.deliveredAmount !== undefined) ren.deliveredAmount = r2(b.deliveredAmount);
        if (b.purchaseDate !== undefined) ren.purchaseDate = String(b.purchaseDate);
        if (b.buyer !== undefined) ren.buyer = String(b.buyer).trim();
        if (b.buyerCi !== undefined) ren.buyerCi = String(b.buyerCi).trim();
        if (b.method !== undefined) ren.method = String(b.method);
        if (b.notes !== undefined) ren.notes = String(b.notes);
        if (Array.isArray(b.expenses)) ren.expenses = validateExpenses(auth, scope, b.expenses);
        totalsOf(ren);
        syncRendicionPayments(ren);
        audit.append(db, auth, { action: 'UPDATE_RENDICION', entity: 'rendicion', entityId: ren.id, obraId: ren.obraId, label: `${ren.code} · ${ren.balanceText} Bs. ${Math.abs(ren.balance)}`, before, after: { ...ren }, ip });
        commit('rendiciones', { action: 'update-rendicion', obraId: ren.obraId }, auth.user);
        return sendJSON(res, 200, { rendicion: ren });
      }

      // ---------- Datos de prueba / reset (solo dev/logística) ----------
      if (p === '/api/admin/seed-demo' && method === 'POST') {
        if (!authSvc.can(auth,'*') && !authSvc.can(auth,'admin.users')) return sendJSON(res,403,{error:'Sin permiso.'});
        const { seedDemoData } = require('./seed-demo');
        seedDemoData(db);
        commit('admin', { action:'seed-demo' }, auth.user);
        return sendJSON(res,200,{ok:true, users:(db.users||[]).map(u=>({username:u.username, roleId:u.roleId}))});
      }
      if (p === '/api/admin/reset' && method === 'POST') {
        if (!authSvc.can(auth,'*') && !authSvc.can(auth,'admin.users')) return sendJSON(res,403,{error:'Sin permiso.'});
        const { resetToZero } = require('./seed-demo');
        resetToZero(db);
        commit('admin', { action:'reset-zero' }, auth.user);
        return sendJSON(res,200,{ok:true});
      }

      // ---------- Comprobantes de movimiento ----------
      if (p === '/api/movements' && method === 'POST') {
        if (!canWrite || !authSvc.can(auth, 'movements.create')) return sendJSON(res, 403, { error: 'Sin permiso para registrar movimientos.' });
        const b = await readBody(req);
        const destId = b.type === 'INGRESO' || b.type === 'AJUSTE' ? b.destWarehouseId : b.originWarehouseId;
        if (!authSvc.canModifyWarehouse(auth, destId, db)) return sendJSON(res, 403, { error: 'Sin permiso para modificar este almacén.' });
        if (b.type === 'TRANSFERENCIA' && b.originWarehouseId && !authSvc.canModifyWarehouse(auth, b.originWarehouseId, db)) return sendJSON(res, 403, { error: 'Sin permiso para transferir desde este almacén.' });
        const m = recordMovement(db, auth, b, ip);
        commit('movements', { action: 'create-movement', obraId: m.scopeId }, auth.user);
        return sendJSON(res, 201, { movement: m });
      }

      // ---------- Adjuntos (facturas, comprobantes de pago, PDFs automáticos) ----------
      if (p === '/api/attachments' && method === 'POST') {
        if (!canWrite) return sendJSON(res, 403, { error: 'Sin permiso para subir archivos.' });
        const b = await readBody(req);
        const scope = storage.scopeOf(db, b.obraId);
        if (!scope) return sendJSON(res, 404, { error: 'Obra o almacén no encontrado.' });
        if (!authSvc.userScope(auth, scope.id)) return sendJSON(res, 403, { error: 'Sin acceso a esta obra.' });
        const rec = storage.saveAttachment(db, auth, b, ip);
        commit('attachments', { action: 'upload', obraId: rec.obraId }, auth.user);
        return sendJSON(res, 201, { attachment: { ...rec, url: `/api/attachments/${rec.id}` } });
      }
      const attMatch = p.match(/^\/api\/attachments\/([^/]+)$/);
      if (attMatch && method === 'GET') {
        const found = storage.resolveAttachment(db, attMatch[1]);
        if (!found) return sendJSON(res, 404, { error: 'Archivo no encontrado.' });
        if (!authSvc.userScope(auth, found.rec.obraId)) return sendJSON(res, 403, { error: 'Sin acceso a esta obra.' });
        const disp = url.searchParams.get('download') === '1' ? 'attachment' : 'inline';
        res.writeHead(200, { 'Content-Type': found.rec.mime, 'Content-Disposition': `${disp}; filename="${encodeURIComponent(found.rec.fileName)}"`, 'Content-Length': require('fs').statSync(found.abs).size, 'Cache-Control': 'private, max-age=300' });
        return require('fs').createReadStream(found.abs).pipe(res);
      }

      // ---------- Pagos (compatibilidad; los nuevos se generan desde rendiciones) ----------
      if (p === '/api/payments' && method === 'GET') {
        const obra = url.searchParams.get('obra') || '';
        return sendJSON(res, 200, { payments: (db.payments || []).filter(x => (!obra || x.obraId === obra) && authSvc.userScope(auth, x.obraId)) });
      }
      if (p === '/api/payments' && method === 'POST') {
        if (!canWrite || !authSvc.can(auth, 'payments.create')) return sendJSON(res, 403, { error: 'Sin permiso para registrar pagos.' });
        const b = await readBody(req);
        const scope = storage.scopeOf(db, b.obraId);
        if (!scope) return sendJSON(res, 400, { error: 'Obra o almacén inválido.' });
        if (!authSvc.userScope(auth, scope.id)) return sendJSON(res, 403, { error: 'Sin acceso a esta obra.' });
        const amount = Number(b.amount);
        if (!Number.isFinite(amount) || amount <= 0) return sendJSON(res, 400, { error: 'Monto inválido.' });
        if (!String(b.beneficiary || '').trim()) return sendJSON(res, 400, { error: 'Ingrese el beneficiario.' });
        const payment = {
          id: uid('pay'), obraId: scope.id, orderId: String(b.orderId || ''), rendicionId: String(b.rendicionId || ''),
          type: b.type === 'Personal' ? 'Personal' : 'Proveedor',
          beneficiary: String(b.beneficiary).trim(), amount,
          date: String(b.date || new Date().toISOString().slice(0, 10)),
          method: String(b.method || 'Efectivo'), reference: String(b.reference || '').trim(),
          notes: String(b.notes || '').trim(),
          createdBy: auth.user.id, createdByName: auth.user.fullName || auth.user.username,
          createdAt: new Date().toISOString()
        };
        db.payments.push(payment);
        audit.append(db, auth, { action: 'CREATE_PAYMENT', entity: 'payment', entityId: payment.id, obraId: payment.obraId, label: `${payment.type} · ${payment.beneficiary} · Bs. ${payment.amount}`, after: payment, ip });
        commit('payments', { action: 'create-payment', obraId: payment.obraId }, auth.user);
        return sendJSON(res, 201, { payment });
      }
      const payMatch = p.match(/^\/api\/payments\/([^/]+)$/);
      if (payMatch && (method === 'PUT' || method === 'DELETE')) {
        if (!canWrite || !authSvc.can(auth, 'payments.create')) return sendJSON(res, 403, { error: 'Sin permiso para modificar pagos.' });
        const payment = (db.payments || []).find(x => x.id === payMatch[1]);
        if (!payment) return sendJSON(res, 404, { error: 'Pago no encontrado.' });
        if (payment.rendicionId) return sendJSON(res, 400, { error: 'Los pagos de una rendición se editan desde la rendición.' });
        if (!authSvc.userScope(auth, payment.obraId)) return sendJSON(res, 403, { error: 'Sin acceso a esta obra.' });
        if (method === 'DELETE') {
          db.payments = db.payments.filter(x => x.id !== payment.id);
          audit.append(db, auth, { action: 'DELETE_PAYMENT', entity: 'payment', entityId: payment.id, obraId: payment.obraId, label: `${payment.beneficiary} · Bs. ${payment.amount}`, before: payment, ip });
          commit('payments', { action: 'delete-payment', obraId: payment.obraId }, auth.user);
          return sendJSON(res, 200, { ok: true });
        }
        const b = await readBody(req);
        const before = { ...payment };
        ['obraId', 'orderId', 'type', 'beneficiary', 'amount', 'date', 'method', 'reference', 'notes'].forEach(k => { if (b[k] !== undefined) payment[k] = b[k]; });
        payment.amount = Number(payment.amount);
        audit.append(db, auth, { action: 'UPDATE_PAYMENT', entity: 'payment', entityId: payment.id, obraId: payment.obraId, label: `${payment.beneficiary} · Bs. ${payment.amount}`, before, after: { ...payment }, ip });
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
        const list = (db.auditLog || []).filter(a =>
          (!since || String(a.timestamp) > since) &&
          (!obraId || a.obraId === obraId) &&
          (!userName || String(a.userName + ' ' + a.username).toLowerCase().includes(userName))
        ).slice(-limit).reverse();
        return sendJSON(res, 200, { total: (db.auditLog || []).length, entries: list });
      }
      if (p === '/api/changes' && method === 'GET') {
        const since = url.searchParams.get('since') || '';
        return sendJSON(res, 200, { revision: state.revision, audit: (db.auditLog || []).filter(a => !since || String(a.timestamp) > since).slice(-100) });
      }
      if (p === '/api/events' && method === 'GET') {
        realtime.subscribe(res);
        return;
      }

      // ---------- Catálogo maestro: alta atómica de insumos nuevos (desde pedido o catálogo) ----------
      if (p === '/api/items' && method === 'POST') {
        if (!canWrite || (!authSvc.can(auth,'items') && !authSvc.can(auth,'orders.create') && !authSvc.can(auth,'*'))) return sendJSON(res, 403, { error: 'Sin permiso para registrar ítems en catálogo.' });
        const b = await readBody(req);
        const name = String(b.name || '').replace(/\s+/g, ' ').trim();
        const unit = String(b.unit || '').trim();
        const category = String(b.category || 'Sin grupo').trim() || 'Sin grupo';
        if (!name) return sendJSON(res, 400, { error: 'Ingrese el nombre del material.' });
        if (!unit) return sendJSON(res, 400, { error: 'Ingrese la unidad del material.' });
        const key = norm(name);
        const dup = (db.items || []).find(x => norm(x.name) === key);
        if (dup) return sendJSON(res, 409, { error: `El material ya existe en el Catálogo maestro como ${dup.code} · ${dup.name}.`, item: dup });
        const usedCodes = new Set((db.items || []).map(x => String(x.code || '').match(/^MC-(\d+)$/)?.[1]).filter(Boolean).map(Number));
        const usedIds = new Set((db.items || []).map(x => x.id));
        let n = 1;
        while (usedCodes.has(n) || usedIds.has('id_mc_' + String(n).padStart(4, '0'))) n++;
        const seq = String(n).padStart(4, '0');
        const item = {
          id: 'id_mc_' + seq, code: 'MC-' + seq, name, category, unit,
          baseCode: '', priceRefId: '', refPrice: 0, refPeriod: '',
          minStock: r2(b.minStock || 0), location: String(b.location || '').slice(0, 100),
          notes: String(b.notes || '').slice(0, 300), active: true,
          createdBy: auth.user.fullName || auth.user.username, createdAt: new Date().toISOString()
        };
        db.items.push(item);
        audit.append(db, auth, {
          action: 'CREATE_ITEM', entity: 'item', entityId: item.id,
          label: `${item.code} · ${item.name}`,
          after: { code: item.code, name: item.name, unit: item.unit, category: item.category }, ip
        });
        commit('db-changed', { action: 'create-item', itemId: item.id }, auth.user);
        return sendJSON(res, 201, { item });
      }

      // ---------- BD compartida (sincronización de catálogo, activos, ajustes) ----------
      if (p === '/api/db' && method === 'GET') {
        return sendJSON(res, 200, { revision: state.revision, db: sanitizeForClient(db), indices: buildIndicesMeta(db) });
      }
      if (p === '/api/db' && method === 'PUT') {
        if (!canWrite) return sendJSON(res, 403, { error: 'Su rol es de solo lectura.' });
        const body = await readBody(req);
        const baseRevision = Number(body.baseRevision);
        if (Number.isFinite(baseRevision) && baseRevision !== state.revision) {
          return sendJSON(res, 409, { error: 'Otra persona modificó la BD. Sincronice antes de guardar.', revision: state.revision, db: sanitizeForClient(db) });
        }
        const incoming = body.db;
        if (!incoming || !Array.isArray(incoming.items) || !Array.isArray(incoming.warehouses)) return sendJSON(res, 400, { error: 'BD inválida.' });
        // Proteger entidades gestionadas de forma atómica por rutas autenticadas del servidor
        const next = { ...incoming };
        ['sessions', 'roles', 'auditLog', 'attachments', 'payments', 'workFolders', 'users',
          'rendiciones', 'reservations', 'orders', 'movements', 'stock', 'counters'].forEach(k => { next[k] = db[k]; });
        storage.ensureBaseScopes(next);
        (next.obras || []).forEach(o => { if (!o.folderPath) storage.ensureObraFolders(next, o, null, ip); });
        const logged = audit.appendChanges(next, auth, body.changes || [], ip);
        state.db = next;
        commit('db-changed', { logged }, auth.user);
        return sendJSON(res, 200, { revision: state.revision, logged });
      }

      // ---------- Índices y comprobantes (compatibilidad) ----------
      if (p === '/api/index' && method === 'GET') return sendJSON(res, 200, { revision: state.revision, indices: buildIndicesMeta(db) });
      if (p === '/api/comprobantes' && method === 'GET') {
        const obra = url.searchParams.get('obra') || '';
        const mes = url.searchParams.get('mes') || '';
        const tipo = url.searchParams.get('tipo') || '';
        const moves = (db.movements || []).filter(m =>
          (!obra || m.workId === obra || m.scopeId === obra || m.originWarehouseId === obra || m.destWarehouseId === obra) &&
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
    const workId = m.scopeId || m.workId || m.destWarehouseId || m.originWarehouseId || 'SIN_OBRA';
    (byObra[workId] = byObra[workId] || []).push(idx);
    (byPeriod[period] = byPeriod[period] || []).push(idx);
    (byObraPeriod[`${workId}|${period}`] = byObraPeriod[`${workId}|${period}`] || []).push(idx);
  });
  return { byObra, byPeriod, byObraPeriod, total: (db.movements || []).length };
}

module.exports = { createApi, publicUser, sanitizeForClient, buildIndicesMeta, normalizeMapsUrl };

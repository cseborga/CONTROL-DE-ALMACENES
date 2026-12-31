/* Módulo: Gestión de usuarios, cargos, roles y auditoría de cambios */
(function () {
  'use strict';
  const A = () => window.MLApp, API = () => window.MLApi, Auth = () => window.MLAuth;
  const $ = id => document.getElementById(id);
  const esc = s => A().esc(s);
  const PERMISSIONS = [
    'dashboard', 'obras', 'obras.create', 'items', 'movements', 'movements.create',
    'receipts', 'stock', 'assets', 'assets.manage', 'orders', 'orders.create', 'orders.receive',
    'orders.approve', 'orders.review', 'rendiciones', 'rendiciones.approve', 'payments.create', 'archivos', 'reportes',
    'prices.manage', 'settings', 'admin.users', 'admin.roles', 'audit.view', 'only.own.obra', 'readonly'
  ];
  let usersCache = [], rolesCache = [];

  const canUsers = () => Auth().can('admin.users');
  const canRoles = () => Auth().can('admin.roles');
  const canAudit = () => Auth().can('audit.view');
  const roleName = id => rolesCache.find(r => r.id === id)?.name || id || '-';

  function fillSelects() {
    const obraIds = Array.from($('newObraIds')?.options || []).map(o => o.value);
    const sel = $('newObraIds');
    if (sel) sel.innerHTML = (A().getDB().obras || []).map(o => `<option value="${esc(o.id)}">${esc(o.code)} · ${esc(o.name)}</option>`).join('');
    if (sel) Array.from(sel.options).forEach(o => { o.selected = obraIds.includes(o.value); });
    const rsel = $('newRole');
    if (rsel) rsel.innerHTML = rolesCache.map(r => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('');
    const rsel2 = $('roleSelect');
    if (rsel2) rsel2.innerHTML = rolesCache.map(r => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('');
    ['auditObraFilter'].forEach(id => {
      const el = $(id); if (!el) return; const prev = el.value;
      el.innerHTML = '<option value="">Todas las obras</option>' + (A().getDB().obras || []).map(o => `<option value="${esc(o.id)}">${esc(o.code)} · ${esc(o.name)}</option>`).join('');
      if (prev && Array.from(el.options).some(o => o.value === prev)) el.value = prev;
    });
  }

  function renderUsers() {
    const tbody = $('tblUsers')?.querySelector('tbody'); if (!tbody) return;
    tbody.innerHTML = usersCache.map(u => {
      const obras = (u.obraIds || []).map(id => A().getDB().obras.find(o => o.id === id)?.code || id).join(', ') || 'Todas';
      return `<tr><td><strong>${esc(u.username)}</strong><br><span class="muted">${esc(u.createdAt?.slice(0, 10) || '')}</span></td>
        <td>${esc(u.fullName)}<br><span class="muted">${esc(u.cargo || '-')}</span></td>
        <td><span class="pill">${esc(roleName(u.roleId))}</span></td><td>${esc(obras)}</td>
        <td>${u.active === false ? '<span class="pill">Inactivo</span>' : '<span class="pill ok">Activo</span>'}${u.mustChangePassword ? '<br><span class="muted">Clave pendiente</span>' : ''}</td>
        <td>${canUsers() ? `<button class="btn small secondary" data-edit-user="${esc(u.id)}">Editar</button> <button class="btn small" data-reset-user="${esc(u.id)}">Restablecer</button> ${u.id !== Auth().user()?.id ? `<button class="btn small" data-del-user="${esc(u.id)}">Dar de baja</button>` : ''}` : ''}</td></tr>`;
    }).join('') || '<tr><td colspan="6" class="muted">Sin usuarios.</td></tr>';
    if ($('usersCountBadge')) $('usersCountBadge').textContent = String(usersCache.length);
  }

  function renderRoles() {
    const tbody = $('tblRoles')?.querySelector('tbody'); if (!tbody) return;
    tbody.innerHTML = rolesCache.map(r => `<tr><td><strong>${esc(r.name)}</strong><br><span class="muted">${esc(r.id)}</span></td>
      <td><span class="muted">${(r.permissions || []).slice(0, 8).join(', ')}${(r.permissions || []).length > 8 ? '…' : ''}</span></td>
      <td>${esc(r.description || '')}</td></tr>`).join('');
    const sel = $('roleSelect');
    if (sel) { const id = sel.value; showRolePerms(id || rolesCache[0]?.id); }
  }

  function showRolePerms(id) {
    const r = rolesCache.find(x => x.id === id); if (!r) return;
    $('roleDesc').value = r.description || '';
    $('rolePerms').innerHTML = PERMISSIONS.map(p => {
      const checked = (r.permissions || []).includes(p) || (r.id === 'ROL_ADMIN' && p === '*') ? 'checked' : '';
      return `<label class="perm-item"><input type="checkbox" value="${esc(p)}" ${checked} ${!canRoles() || r.id === 'ROL_ADMIN' ? 'disabled' : ''}> ${esc(p)}</label>`;
    }).join('');
    $('btnSaveRole').disabled = !canRoles() || r.id === 'ROL_ADMIN';
  }

  async function loadAdmin() {
    try {
      if (canUsers() || canRoles()) {
        const d = await API().get('/api/users');
        usersCache = d.users || []; rolesCache = d.roles || [];
      } else if (canAudit()) {
        rolesCache = (await API().get('/api/roles')).roles || [];
      }
    } catch (e) { console.warn('Admin load', e); return; }
    fillSelects(); renderUsers(); renderRoles();
  }

  async function renderAudit() {
    if (!canAudit()) return;
    try {
      const q = new URLSearchParams();
      if ($('auditUserFilter')?.value.trim()) q.set('user', $('auditUserFilter').value.trim());
      if ($('auditObraFilter')?.value) q.set('obra', $('auditObraFilter').value);
      q.set('limit', $('auditLimit')?.value || '100');
      const d = await API().get('/api/audit?' + q.toString());
      const db = A().getDB();
      const obraLabel = id => db.obras.find(o => o.id === id)?.code || id || '-';
      const tbody = $('tblAudit')?.querySelector('tbody'); if (!tbody) return;
      tbody.innerHTML = (d.entries || []).map(a => `<tr>
        <td>${esc(String(a.timestamp).slice(0, 19).replace('T', ' '))}</td>
        <td><strong>${esc(a.userName)}</strong><br><span class="muted">${esc(a.roleName)} · ${esc(a.username)}</span></td>
        <td><span class="pill">${esc(a.action)}</span></td>
        <td>${esc(a.entity)} <span class="muted">${esc(a.entityId.slice(0, 10))}</span></td>
        <td>${esc(obraLabel(a.obraId))}</td>
        <td>${esc(a.label || '')}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Sin movimientos registrados.</td></tr>';
    } catch (e) { console.warn('Audit load', e); }
  }

  function render() { loadAdmin(); renderAudit(); }

  function clearUser() {
    ['userId', 'newUsername', 'newFullName', 'newCargo', 'newTempPassword'].forEach(id => { if ($(id)) $(id).value = ''; });
    if ($('newObraIds')) Array.from($('newObraIds').options).forEach(o => o.selected = false);
    $('newRole').value = rolesCache[1]?.id || rolesCache[0]?.id || '';
    $('tempPwdLabel').classList.remove('hidden');
    $('btnResetUserPwd').classList.add('hidden');
    $('btnSaveUser').textContent = 'Guardar usuario';
    $('newUsername').disabled = false;
  }

  function editUser(id) {
    const u = usersCache.find(x => x.id === id); if (!u) return;
    $('userId').value = u.id; $('newUsername').value = u.username; $('newUsername').disabled = true;
    $('newFullName').value = u.fullName || ''; $('newCargo').value = u.cargo || '';
    $('newRole').value = u.roleId;
    Array.from($('newObraIds').options).forEach(o => { o.selected = (u.obraIds || []).includes(o.value); });
    $('tempPwdLabel').classList.add('hidden');
    $('btnResetUserPwd').classList.remove('hidden');
    $('btnSaveUser').textContent = 'Actualizar rol / cargo';
    document.querySelector('#nav button[data-view="admin"]')?.click();
  }

  async function submitUser(e) {
    e.preventDefault();
    if (!canUsers()) return A().toast('Sin permiso para gestionar usuarios.', 'error');
    const id = $('userId').value;
    const body = {
      fullName: $('newFullName').value.trim(), cargo: $('newCargo').value.trim(),
      roleId: $('newRole').value,
      obraIds: Array.from($('newObraIds').selectedOptions).map(o => o.value)
    };
    try {
      let msg;
      if (id) { await API().put('/api/users/' + id, body); msg = 'Usuario actualizado (rol, cargo y obras).'; }
      else {
        body.username = $('newUsername').value.trim();
        const temp = $('newTempPassword').value.trim();
        if (temp) body.tempPassword = temp;
        const res = await API().post('/api/users', body);
        msg = `Usuario creado. Contraseña temporal: ${res.tempPassword} (debe cambiarla al ingresar).`;
      }
      clearUser(); await loadAdmin();
      A().toast(msg);
    } catch (err) { A().toast(err.message, 'error'); }
  }

  async function resetPassword(id) {
    if (!canUsers() || !confirm('¿Restablecer la contraseña de este usuario? Se cerrarán sus sesiones.')) return;
    try {
      const r = await API().put('/api/users/' + id, { resetPassword: true });
      alert(`Contraseña temporal para ${r.user.username}: ${r.tempPassword}\nDebe cambiarla en su primer acceso.`);
      await loadAdmin();
    } catch (err) { A().toast(err.message, 'error'); }
  }

  async function deactivateUser(id) {
    if (!canUsers() || !confirm('¿Dar de baja este usuario?')) return;
    try { await API().del('/api/users/' + id); await loadAdmin(); A().toast('Usuario dado de baja.'); }
    catch (err) { A().toast(err.message, 'error'); }
  }

  async function saveRole() {
    if (!canRoles()) return;
    const id = $('roleSelect').value;
    const perms = Array.from($('rolePerms').querySelectorAll('input:checked')).map(i => i.value);
    try { await API().put('/api/roles', { id, permissions: perms, description: $('roleDesc').value.trim() }); await loadAdmin(); A().toast('Permisos del rol actualizados.'); }
    catch (err) { A().toast(err.message, 'error'); }
  }

  function init() {
    $('userForm')?.addEventListener('submit', submitUser);
    $('btnClearUser')?.addEventListener('click', clearUser);
    $('btnResetUserPwd')?.addEventListener('click', () => $('userId').value && resetPassword($('userId').value));
    $('btnSaveRole')?.addEventListener('click', saveRole);
    $('roleSelect')?.addEventListener('change', () => showRolePerms($('roleSelect').value));
    $('btnRefreshAudit')?.addEventListener('click', renderAudit);
    ['auditUserFilter', 'auditObraFilter', 'auditLimit'].forEach(id => $(id)?.addEventListener('change', renderAudit));
    $('auditUserFilter')?.addEventListener('input', () => clearTimeout(renderAudit._t = setTimeout(renderAudit, 400)));
    document.querySelectorAll('[data-admin-tab]').forEach(b => b.addEventListener('click', () => {
      document.querySelectorAll('[data-admin-tab]').forEach(x => x.classList.toggle('active', x === b));
      ['users', 'roles', 'audit'].forEach(t => $('adminTab' + t[0].toUpperCase() + t.slice(1))?.classList.toggle('hidden', b.dataset.adminTab !== t));
      if (b.dataset.adminTab === 'audit') renderAudit();
    }));
    document.addEventListener('click', e => {
      const ed = e.target.closest('[data-edit-user]'); if (ed) return editUser(ed.dataset.editUser);
      const rs = e.target.closest('[data-reset-user]'); if (rs) return resetPassword(rs.dataset.resetUser);
      const dl = e.target.closest('[data-del-user]'); if (dl) return deactivateUser(dl.dataset.delUser);
    });
    clearUser();
    document.addEventListener('DOMContentLoaded', () => setTimeout(render, 200));
  }
  window.MLModules = window.MLModules || {};
  window.MLModules.admin = { init, render, renderAudit, loadAdmin };
  document.addEventListener('DOMContentLoaded', init);
})();

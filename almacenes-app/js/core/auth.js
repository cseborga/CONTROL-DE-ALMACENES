/* Autenticación y sesión del cliente */
(function () {
  'use strict';
  const TOKEN_KEY = 'ml_auth_token';
  const USER_KEY = 'ml_auth_user';
  const ROLE_KEY = 'ml_auth_role';

  const token = () => localStorage.getItem(TOKEN_KEY) || '';
  const user = () => { try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch (e) { return null; } };
  const role = () => { try { return JSON.parse(localStorage.getItem(ROLE_KEY) || 'null'); } catch (e) { return null; } };
  const saveSession = (data) => {
    localStorage.setItem(TOKEN_KEY, data.token || '');
    localStorage.setItem(USER_KEY, JSON.stringify(data.user || null));
    localStorage.setItem(ROLE_KEY, JSON.stringify(data.role || null));
  };
  const clear = () => { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); localStorage.removeItem(ROLE_KEY); localStorage.removeItem(IMP_KEY); };
  const headers = () => token() ? { Authorization: 'Bearer ' + token() } : {};
  const attachmentUrl = (id, download = false) => {
    const q = new URLSearchParams();
    if (token()) q.set('t', token());
    if (download) q.set('download', '1');
    const s = q.toString();
    return '/api/attachments/' + encodeURIComponent(id) + (s ? '?' + s : '');
  };
  const IMP_KEY = 'ml_auth_impersonation';
  const impersonating = () => { try { return JSON.parse(localStorage.getItem(IMP_KEY) || 'null'); } catch (e) { return null; } };
  const setImpersonation = (imp) => { if (!imp) localStorage.removeItem(IMP_KEY); else localStorage.setItem(IMP_KEY, JSON.stringify(imp)); };
  const effectiveRole = () => impersonating()?.role || role();
  const perms = () => (effectiveRole()?.permissions) || [];
  const realPerms = () => (role()?.permissions) || [];
  const canReal = (perm) => { const p = realPerms(); return p.includes('*') || p.includes(perm); };
  const can = (perm) => { const p = perms(); return p.includes('*') || p.includes(perm); };
  const canWrite = () => !perms().includes('readonly');
  const isDev = () => canReal('dev.impersonate') || canReal('*');
  const scopeObra = (obraId) => {
    if (!perms().includes('only.own.obra')) return true;
    const own = (user()?.obraIds || []).filter(Boolean);
    return !obraId || own.includes(obraId);
  };
  const gotoLogin = (change = false) => {
    const dest = 'login.html' + (change ? '?change=1' : '');
    if (location.pathname !== '/' && !location.pathname.endsWith('/login.html')) location.replace(dest);
  };
  async function verify() {
    if (!token()) { gotoLogin(); return null; }
    try {
      const r = await fetch('/api/auth/verify', { headers: headers() });
      if (r.status === 401) { clear(); gotoLogin(); return null; }
      if (!r.ok) return user();
      const data = await r.json();
      saveSession({ token: token(), user: data.user, role: data.role });
      if (data.mustChangePassword && !location.search.includes('change=1')) gotoLogin(true);
      return data;
    } catch (e) {
      // Servidor no disponible: modo local (solo para desarrollo/pruebas)
      return user() || { user: { fullName: 'Local', cargo: 'Administrador' }, role: { permissions: ['*'] } };
    }
  }
  async function logout() {
    try { await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers() }, body: '{}' }); } catch (e) {}
    clear();
    location.replace('login.html');
  }
  window.MLAuth = { token, user, role: effectiveRole, realRole: role, saveSession, clear, headers, attachmentUrl, perms, realPerms, can, canReal, canWrite, isDev, scopeObra, verify, logout, gotoLogin, impersonating, setImpersonation };
})();

/* Permisos por rol y filtrado de la navegación */
(function () {
  'use strict';
  const VIEW_PERMISSION = {
    dashboard: 'dashboard', items: 'items', movements: 'movements', receipts: 'receipts',
    stock: 'stock', assets: 'assets', orders: 'orders', rendiciones: 'rendiciones',
    archivos: 'archivos', reports: 'reportes', obras: 'obras', admin: 'admin.users',
    settings: 'settings'
  };
    const canView = (view) => {
    const perm = VIEW_PERMISSION[view];
    if (!perm) return true;
    if (!window.MLAuth) return true;
    if (perm === 'admin.users') return window.MLAuth.can('admin.users') || window.MLAuth.can('dev.impersonate') || window.MLAuth.can('*');
    if (perm === 'settings') return window.MLAuth.can('settings') || window.MLAuth.can('admin.users') || window.MLAuth.can('*');
    return window.MLAuth.can(perm) || window.MLAuth.can('*');
  };
  const applyToNav = () => {
    document.querySelectorAll('#nav button[data-view]').forEach(b => {
      b.classList.toggle('hidden', !canView(b.dataset.view));
    });
  };
    const userLabel = () => {
    const u = window.MLAuth?.user();
    const r = window.MLAuth?.role();
    const imp = window.MLAuth?.impersonating?.();
    const base = u ? `${u.fullName || u.username} · ${u.cargo || r?.name || ''}` : 'Usuario';
    return imp ? `${base} (viendo como: ${imp.label || imp.roleName || 'rol'})` : base;
  };
  window.MLPermissions = { VIEW_PERMISSION, canView, applyToNav, userLabel };
})();

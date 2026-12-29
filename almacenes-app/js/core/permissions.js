/* Permisos por rol y filtrado de la navegación */
(function () {
  'use strict';
  const VIEW_PERMISSION = {
    dashboard: 'dashboard', items: 'items', movements: 'movements', receipts: 'receipts',
    stock: 'stock', assets: 'assets', orders: 'orders', rendiciones: 'rendiciones',
    archivos: 'archivos', reportes: 'reportes', obras: 'obras', admin: 'admin.users',
    settings: 'settings'
  };
  const canView = (view) => {
    const perm = VIEW_PERMISSION[view];
    return !perm || !window.MLAuth || window.MLAuth.can(perm) || window.MLAuth.can('admin.users');
  };
  const applyToNav = () => {
    document.querySelectorAll('#nav button[data-view]').forEach(b => {
      b.classList.toggle('hidden', !canView(b.dataset.view));
    });
  };
  const userLabel = () => {
    const u = window.MLAuth?.user();
    const r = window.MLAuth?.role();
    return u ? `${u.fullName || u.username} · ${u.cargo || r?.name || ''}` : 'Administrador local';
  };
  window.MLPermissions = { VIEW_PERMISSION, canView, applyToNav, userLabel };
})();

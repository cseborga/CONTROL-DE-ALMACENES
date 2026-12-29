/* Módulo: Carpetas automáticas por obra y respaldos digitales (facturas / comprobantes de pago) */
(function () {
  'use strict';
  const A = () => window.MLApp, API = () => window.MLApi, Auth = () => window.MLAuth;
  const $ = id => document.getElementById(id);
  const esc = s => A().esc(s);
  const canEdit = () => Auth().canWrite() && Auth().can('archivos');
  let lastFetchKey = '';

  const FOLDER_NAMES = {
    PEDIDOS: '01_PEDIDOS', RENDICIONES: '02_RENDICIONES', PAGOS: '03_PAGOS',
    COMPROBANTES: '04_COMPROBANTES', RESPALDOS: '05_RESPALDOS',
    ACTIVOS: '06_ACTIVOS', INVENTARIOS: '07_INVENTARIOS', REPORTES: '08_REPORTES'
  };

  function updateFolderOptions() {
    const sel = $('fileFolder'); if (!sel) return;
    const prev = sel.value;
    const base = ['PEDIDOS', 'RENDICIONES', 'PAGOS', 'PAGOS/PROVEEDORES', 'PAGOS/PERSONAL',
      'COMPROBANTES', 'RESPALDOS', 'RESPALDOS/FACTURAS', 'RESPALDOS/COMPROBANTES_DE_PAGO',
      'ACTIVOS', 'INVENTARIOS', 'REPORTES'];
    sel.innerHTML = base.map(k => `<option value="${esc(k)}">${esc(k.split('/').map(x => FOLDER_NAMES[x] || x).join(' / '))}</option>`).join('');
    if (prev && Array.from(sel.options).some(o => o.value === prev)) sel.value = prev;
  }

  async function loadFolderTree() {
    const sel = $('fileObraFilter');
    if (sel && !sel.value && sel.options.length > 1) sel.value = sel.options[1].value;
    const obraId = sel?.value;
    if (!obraId) { const t = $('folderTree'); if (t) t.innerHTML = '<p class="muted">Seleccione una obra.</p>'; return; }
    const key = obraId + '|' + Number(A().getDB().revision || 0);
    if (key === lastFetchKey) return;
    lastFetchKey = key;
    try {
      const data = await API().get(`/api/obras/${encodeURIComponent(obraId)}/folders`);
      const folders = data.folders || [];
      const filesByName = new Map();
      (data.files || []).forEach(f => filesByName.set(f.folderPath, (filesByName.get(f.folderPath) || 0) + 1));
      const root = folders.find(f => f.key === 'ROOT')?.path || data.obra?.folderPath || '';
      let html = `<div class="folder-root">📁 <strong>${esc(root || 'obras/')}</strong></div>`;
      folders.filter(f => f.key !== 'ROOT').forEach(f => {
        const short = f.path.replace(root + '/', '');
        const level = short.split('/').length - 1;
        const count = filesByName.get(f.path) || 0;
        html += `<div class="folder-item" style="padding-left:${10 + level * 16}px">📂 ${esc(short)}${count ? ` <span class="badge">${count}</span>` : ''}</div>`;
      });
      const t = $('folderTree'); if (t) t.innerHTML = html;
    } catch (e) { const t = $('folderTree'); if (t) t.innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
  }

  async function render() {
    const db = A().getDB();
    const files = (db.attachments || []).filter(a => Auth().scopeObra(a.obraId));
    const obraName = id => db.obras.find(o => o.id === id)?.name || id;
    const tbody = $('tblFiles')?.querySelector('tbody');
    if (tbody) {
      tbody.innerHTML = files.slice(0, 150).map(a => `<tr>
        <td><a href="/api/attachments/${esc(a.id)}" target="_blank" rel="noopener">📎 ${esc(a.fileName)}</a><br><span class="muted">${(a.size / 1024).toFixed(0)} KB · ${esc(a.notes || '')}</span></td>
        <td>${esc(a.folderKey)}</td>
        <td>${esc(a.entityType)} ${esc(a.entityId ? '· ' + a.entityId.slice(0, 10) : '')}</td>
        <td>${esc(a.uploadedByName || '-')}</td>
        <td>${esc(String(a.uploadedAt || '').slice(0, 16).replace('T', ' '))}</td>
        <td><a class="btn small secondary" href="/api/attachments/${esc(a.id)}?download=1">Descargar</a></td>
      </tr>`).join('') || '<tr><td colspan="6" class="muted">Sin respaldos cargados todavía.</td></tr>';
    }
    updateFolderOptions();
    await loadFolderTree();
    ['btnUploadFile', 'fileInput', 'fileNotes'].forEach(id => { if ($(id)) $(id).disabled = !canEdit(); });
  }

  async function submitUpload(e) {
    e.preventDefault();
    if (!canEdit()) return A().toast('Su rol no permite subir respaldos.', 'error');
    const file = $('fileInput')?.files[0];
    if (!file) return A().toast('Seleccione un archivo.', 'error');
    const meta = {
      obraId: $('fileObra').value, folderKey: $('fileFolder').value,
      entityType: $('fileEntityType').value, entityId: '',
      notes: $('fileNotes').value.trim()
    };
    if (!meta.obraId) return A().toast('Seleccione la obra.', 'error');
    try {
      await window.MLModules.rendiciones.uploadFile(file, meta);
      const fresh = await API().get('/api/db');
      A().setDB(fresh.db); A().saveRaw(false);
      $('fileInput').value = ''; $('fileNotes').value = '';
      lastFetchKey = '';
      A().toast('Respaldo guardado en la carpeta de la obra.');
      await render();
    } catch (err) { A().toast(err.message, 'error'); }
  }

  function init() {
    $('fileUploadForm')?.addEventListener('submit', submitUpload);
    $('fileObraFilter')?.addEventListener('change', () => { lastFetchKey = ''; loadFolderTree(); });
    document.addEventListener('DOMContentLoaded', () => setTimeout(loadFolderTree, 300));
  }
  window.MLModules = window.MLModules || {};
  window.MLModules.archivos = { init, render, loadFolderTree };
  document.addEventListener('DOMContentLoaded', init);
})();

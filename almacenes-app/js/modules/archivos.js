/* Módulo: Carpetas automáticas por obra/oficina/almacén general e historial de PDF autoguardados
   Solo consulta: no se carga nada manualmente desde esta vista. */
(function () {
  'use strict';
  const A = () => window.MLApp, API = () => window.MLApi, Auth = () => window.MLAuth;
  const $ = id => document.getElementById(id);
  const esc = s => A().esc(s);
  let lastFetchKey = '';
  let selectedFolder = '';
  let folderRoot = '';

  const FOLDER_LABELS = {
    ROOT: 'Carpeta principal', PEDIDOS: '01 · Pedidos', RENDICIONES: '02 · Rendiciones',
    PAGOS: '03 · Pagos', 'PAGOS/PROVEEDORES': '03 · Pagos / Proveedores',
    'PAGOS/PERSONAL': '03 · Pagos / Personal', COMPROBANTES: '04 · Comprobantes',
    RESPALDOS: '05 · Respaldos', 'RESPALDOS/FACTURAS': '05 · Respaldos / Facturas',
    'RESPALDOS/COMPROBANTES_DE_PAGO': '05 · Respaldos / Comprobantes de pago',
    ACTIVOS: '06 · Activos', INVENTARIOS: '07 · Inventarios', REPORTES: '08 · Reportes'
  };
  const TYPE_LABELS = {
    pedido: 'Pedido', rendicion: 'Rendición', movimiento: 'Comprobante',
    activo: 'Ficha de activo', respaldo: 'Factura / Respaldo'
  };

  function scopeOptions() {
    const db = A().getDB();
    const base = [
      { id: 'GENERAL', label: 'ALMACÉN GENERAL · Historial' },
      { id: 'OFICINA', label: 'ALMACÉN OFICINA · Historial' }
    ].filter(s => Auth().scopeObra(s.id));
    const obras = (db.obras || []).filter(o => Auth().scopeObra(o.id))
      .map(o => ({ id: o.id, label: `${o.code} · ${o.name}` }));
    return [...base, ...obras];
  }
  function scopeLabel(id) {
    return scopeOptions().find(s => s.id === id)?.label || id || '-';
  }
  function fillScopes() {
    const sel = $('fileObraFilter'); if (!sel) return;
    const prev = sel.value;
    sel.innerHTML = scopeOptions().map(s => `<option value="${esc(s.id)}">${esc(s.label)}</option>`).join('');
    if (prev && Array.from(sel.options).some(o => o.value === prev)) sel.value = prev;
    else if (sel.options.length) sel.value = sel.options[0].value;
  }

  async function loadFolderTree() {
    const sel = $('fileObraFilter');
    const scopeId = sel?.value;
    const tree = $('folderTree');
    if (!scopeId) { if (tree) tree.innerHTML = '<p class="muted">Sin acceso a carpetas.</p>'; return; }
    const key = scopeId + '|' + selectedFolder + '|' + Number(A().getDB().revision || 0);
    if (key === lastFetchKey) return;
    lastFetchKey = key;
    try {
      const data = await API().get(`/api/obras/${encodeURIComponent(scopeId)}/folders`);
      const folders = data.folders || [];
      const files = data.files || [];
      const counts = new Map();
      files.forEach(f => counts.set(f.folderPath, (counts.get(f.folderPath) || 0) + 1));
      const root = folders.find(f => f.key === 'ROOT')?.path || '';
      folderRoot = root;
      let html = `<div class="folder-root">📁 <strong>${esc(root || scopeLabel(scopeId))}</strong></div>`;
      html += `<div class="folder-item ${selectedFolder === '' ? 'active' : ''}" data-folder-path=""><span class="linky">🗂️ Ver todos los archivos</span> <span class="badge">${files.length}</span></div>`;
      folders.filter(f => f.key !== 'ROOT').forEach(f => {
        const short = f.path.replace(root + '/', '');
        const level = Math.max(0, short.split('/').length - 1);
        const count = counts.get(f.path) || 0;
        const inFolder = files.filter(x => x.folderPath === f.path);
        const pdfLinks = inFolder.slice(0, 3).map(x => `<button type="button" class="action-link" data-view-file="${esc(x.id)}">📄 ${esc(x.fileName)}</button>`).join('');
        html += `<div class="folder-item ${selectedFolder === f.path ? 'active' : ''}" data-folder-path="${esc(f.path)}" style="padding-left:${10 + level * 16}px">📂 ${esc(short)}${count ? ` <span class="badge">${count}</span>` : ''}${pdfLinks ? `<div>${pdfLinks}</div>` : ''}</div>`;
      });
      if (tree) tree.innerHTML = html;
    } catch (err) {
      if (tree) tree.innerHTML = `<p class="muted">${esc(err.message)}</p>`;
    }
  }

  function currentFiles() {
    const db = A().getDB();
    const scopeId = $('fileObraFilter')?.value || '';
    const type = $('fileTypeFilter')?.value || '';
    return (db.attachments || [])
      .filter(a => a.obraId === scopeId && Auth().scopeObra(a.obraId))
      .filter(a => !selectedFolder || a.folderPath === selectedFolder)
      .filter(a => !type || a.entityType === type)
      .sort((a, b) => String(b.uploadedAt || '').localeCompare(String(a.uploadedAt || '')));
  }

  function renderTable() {
    const tbody = $('tblFiles')?.querySelector('tbody');
    if (!tbody) return;
    const files = currentFiles();
    const folderName = p => {
      const short = String(p || '').replace(folderRoot + '/', '');
      return FOLDER_LABELS[p] || short || 'Carpeta principal';
    };
    tbody.innerHTML = files.length ? files.map(a => {
      const isPdf = /pdf/i.test(a.mime || a.fileName || '');
      const url = Auth().attachmentUrl(a.id);
      return `<tr>
        <td><strong>${esc(a.fileName)}</strong><div class="muted" style="font-size:10px">${esc(TYPE_LABELS[a.entityType] || a.entityType || 'Documento')} · ${(Number(a.size || 0) / 1024).toFixed(0)} KB${a.autoGenerated ? ' · autoguardado' : ''}</div></td>
        <td>${esc(folderName(a.folderPath || a.folderKey))}</td>
        <td>${esc(a.uploadedByName || a.createdByName || 'Sistema')}</td>
        <td>${esc(String(a.uploadedAt || a.createdAt || '').slice(0, 16).replace('T', ' '))}</td>
        <td class="actions-cell">
          ${isPdf ? `<button type="button" class="action-link" data-view-file="${esc(a.id)}">Ver PDF</button>` : `<a class="action-link" href="${url}" target="_blank" rel="noopener">Abrir</a>`}
          <a class="action-link" href="${Auth().attachmentUrl(a.id, true)}" title="Descargar">Descargar</a>
        </td>
      </tr>`;
    }).join('') : `<tr><td colspan="5" class="empty">No hay documentos PDF en esta carpeta todavía. Los PDF se archivan al emitir cada documento.</td></tr>`;
  }

  function ensureViewer() {
    if ($('fileViewerModal')) return;
    const div = document.createElement('div');
    div.className = 'modal hidden';
    div.id = 'fileViewerModal';
    div.innerHTML = `<div class="modal-card modal-wide">
      <div class="modal-header no-print"><h3 id="fileViewerTitle">Visor de documento PDF</h3><div class="row gap"><a class="btn small" id="fileViewerDownload" href="#" download>Descargar</a><button type="button" class="icon-btn" data-close-modal="fileViewerModal">✕</button></div></div>
      <iframe id="fileViewerFrame" title="Visor PDF" style="width:100%;height:75vh;border:0;background:#fff"></iframe>
    </div>`;
    document.body.appendChild(div);
  }
  function viewFile(id) {
    const a = (A().getDB().attachments || []).find(x => x.id === id);
    if (!a) return;
    ensureViewer();
    const url = Auth().attachmentUrl(a.id);
    $('fileViewerTitle').textContent = `${a.fileName} · ${scopeLabel(a.obraId)}`;
    $('fileViewerFrame').src = url;
    $('fileViewerDownload').href = Auth().attachmentUrl(a.id, true);
    $('fileViewerModal').classList.remove('hidden');
  }

  async function render() {
    fillScopes();
    renderTable();
    lastFetchKey = '';
    await loadFolderTree();
  }

  function init() {
    $('fileObraFilter')?.addEventListener('change', () => { selectedFolder = ''; lastFetchKey = ''; render(); });
    $('fileTypeFilter')?.addEventListener('change', renderTable);
    $('folderTree')?.addEventListener('click', e => {
      const file = e.target.closest('[data-view-file]');
      if (file) return viewFile(file.dataset.viewFile);
      const folder = e.target.closest('[data-folder-path]');
      if (folder) { selectedFolder = folder.dataset.folderPath; loadFolderTree(); renderTable(); }
    });
    $('tblFiles')?.addEventListener('click', e => {
      const file = e.target.closest('[data-view-file]');
      if (file) viewFile(file.dataset.viewFile);
    });
    document.addEventListener('click', e => {
      const c = e.target.closest('[data-close-modal="fileViewerModal"]');
      if (c) { $('fileViewerModal')?.classList.add('hidden'); if ($('fileViewerFrame')) $('fileViewerFrame').src = 'about:blank'; }
    });
    ensureViewer();
  }
  window.MLModules = window.MLModules || {};
  window.MLModules.archivos = { init, render, fillScopes, loadFolderTree, viewFile };
  document.addEventListener('DOMContentLoaded', init);
})();

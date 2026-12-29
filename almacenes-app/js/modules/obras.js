/* Módulo: Obras en desarrollo + ubicación compartible (Google Maps) + carpetas automáticas */
(function () {
  'use strict';
  const A = () => window.MLApp, API = () => window.MLApi, Auth = () => window.MLAuth;
  const $ = id => document.getElementById(id);
  const esc = s => A().esc(s);
  const canEdit = () => Auth().canWrite() && Auth().can('obras.create');
  let lastMapKey = '';

  function fillWorkSelect(selectId, addAll = false) {
    const el = $(selectId); if (!el) return;
    const db = A().getDB();
    const obras = (db.obras || []).filter(o => Auth().scopeObra(o.id));
    const html = (addAll ? '<option value="">Todas las obras</option>' : '') +
      obras.map(o => `<option value="${esc(o.id)}">${esc(o.code)} · ${esc(o.name)}</option>`).join('');
    el.innerHTML = html || '<option value="">Sin obras registradas</option>';
  }

  function updateMapPreview() {
    const url = $('obraMapsUrl')?.value.trim() || '';
    const host = $('obraMapPreview'); if (!host) return;
    if (!url) { host.innerHTML = '<p class="muted">Pegue un enlace de Google Maps en el formulario para ver el mapa y poder compartirlo.</p>'; lastMapKey = ''; return; }
    try { new URL(url); } catch (e) { host.innerHTML = '<p class="muted">El enlace no parece una URL válida.</p>'; return; }
    const embed = /output=embed/i.test(url) ? url : (() => {
      const u = new URL(url);
      const q = u.searchParams.get('q') || u.searchParams.get('ll') || '';
      const m = String(q).match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/) || url.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
      return m ? `https://www.google.com/maps?q=${encodeURIComponent(m[1] + ',' + m[2])}&output=embed` : '';
    })();
    const key = url + '|' + embed;
    if (key === lastMapKey) return;
    lastMapKey = key;
    host.innerHTML = `${embed ? `<iframe src="${esc(embed)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe>` : '<p class="muted">Enlace compartible registrado (sin coordenadas para mapa embebido).</p>'}
      <div class="row gap" style="margin-top:8px;align-items:center">
        <a class="btn secondary small" href="${esc(url)}" target="_blank" rel="noopener">Abrir ubicación</a>
        <button type="button" class="btn ghost small" id="btnCopyMaps">Copiar enlace</button>
      </div>`;
    const copy = $('btnCopyMaps');
    if (copy) copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(url); A().toast('Enlace de ubicación copiado.'); }
      catch (e) { A().toast('Copie el enlace desde el campo de ubicación.', 'error'); }
    });
  }

  function render() {
    const db = A().getDB();
    const obras = (db.obras || []).filter(o => Auth().scopeObra(o.id));
    const badge = $('obrasCountBadge'); if (badge) badge.textContent = String(obras.length);
    const tbody = $('tblObras')?.querySelector('tbody');
    if (tbody) {
      tbody.innerHTML = obras.map(o => {
        const wh = (db.warehouses || []).find(w => w.id === o.warehouseId);
        const folders = (db.workFolders || []).filter(f => f.obraId === o.id).length;
        const loc = [o.locationText, o.mapsUrl ? `<a href="${esc(o.mapsUrl)}" target="_blank" rel="noopener">Ver Maps ↗</a>` : ''].filter(Boolean).join('<br>');
        return `<tr>
          <td><strong>${esc(o.code)}</strong></td>
          <td><strong>${esc(o.name)}</strong><br><span class="pill">${esc(o.status || 'En desarrollo')}</span></td>
          <td>${loc || '-'}</td>
          <td>${esc(wh?.name || 'Almacén automático')}<br><span class="muted">${folders} carpetas · ${esc(o.folderPath || '-')}</span></td>
          <td><div class="row gap"><button class="btn small" data-open-obra-map="${esc(o.id)}">Mapa</button>${canEdit() ? `<button class="btn secondary small" data-edit-obra="${esc(o.id)}">Editar</button>` : ''}</div></td>
        </tr>`;
      }).join('') || '<tr><td colspan="5" class="muted">No hay obras registradas todavía.</td></tr>';
    }
    ['payObra', 'fileObraFilter', 'fileObra', 'auditObraFilter'].forEach(id => {
      const el = $(id); if (!el) return;
      const prev = el.value;
      fillWorkSelect(id, id === 'fileObraFilter' || id === 'auditObraFilter');
      if (prev && Array.from(el.options).some(o => o.value === prev)) el.value = prev;
    });
    $('btnSaveObra') && ($('btnSaveObra').disabled = !canEdit());
    ['obraName', 'obraCode', 'obraLocation', 'obraMapsUrl', 'obraNotes'].forEach(id => { if ($(id)) $(id).disabled = !canEdit(); });
    if (!$('obraId')?.value) updateMapPreview();
  }

  function clearForm() {
    ['obraId', 'obraCode', 'obraName', 'obraLocation', 'obraMapsUrl', 'obraNotes'].forEach(id => { if ($(id)) $(id).value = ''; });
    $('obraStatus').value = 'En desarrollo';
    $('btnSaveObra').textContent = 'Crear obra y carpetas';
    lastMapKey = '';
    updateMapPreview();
  }

  function openMap(obraId) {
    const o = A().getDB().obras.find(x => x.id === obraId); if (!o) return;
    $('obraId').value = o.id;
    $('obraCode').value = o.code || ''; $('obraName').value = o.name || '';
    $('obraLocation').value = o.locationText || ''; $('obraMapsUrl').value = o.mapsUrl || '';
    $('obraNotes').value = o.notes || ''; $('obraStatus').value = o.status || 'En desarrollo';
    $('btnSaveObra').textContent = 'Actualizar obra';
    updateMapPreview();
    if (typeof showView === 'function') showView('obras'); else document.querySelector('#nav button[data-view="obras"]')?.click();
  }

  async function submitObra(e) {
    e.preventDefault();
    if (!canEdit()) return A().toast('Su rol no permite crear o editar obras.', 'error');
    const payload = {
      code: $('obraCode').value.trim(), name: $('obraName').value.trim(),
      status: $('obraStatus').value, locationText: $('obraLocation').value.trim(),
      mapsUrl: $('obraMapsUrl').value.trim(), notes: $('obraNotes').value.trim()
    };
    if (!payload.name) return A().toast('Ingrese el nombre de la obra.', 'error');
    try {
      const id = $('obraId').value;
      const res = id ? await API().put(`/api/obras/${id}`, payload) : await API().post('/api/obras', payload);
      await API().get('/api/db').then(d => { A().setDB(d.db); A().saveRaw(false); });
      clearForm();
      A().toast(id ? 'Obra actualizada.' : 'Obra creada con almacén y carpetas automáticas.');
      render();
      delete window.MLApp.__pendingFirstView;
      document.querySelector('#nav button[data-view="obras"]')?.click();
    } catch (err) { A().toast(err.message, 'error'); }
  }

  function init() {
    $('obraForm')?.addEventListener('submit', submitObra);
    $('btnClearObra')?.addEventListener('click', clearForm);
    $('obraMapsUrl')?.addEventListener('input', updateMapPreview);
    document.addEventListener('click', e => {
      const edit = e.target.closest('[data-edit-obra]'); if (edit) return openMap(edit.dataset.editObra);
      const map = e.target.closest('[data-open-obra-map]'); if (map) return openMap(map.dataset.openObraMap);
    });
    render();
  }
  window.MLModules = window.MLModules || {};
  window.MLModules.obras = { init, render };
  document.addEventListener('DOMContentLoaded', init);
})();

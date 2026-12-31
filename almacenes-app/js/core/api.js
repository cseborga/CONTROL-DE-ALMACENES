/* Cliente API y suscripción a cambios en tiempo real (SSE) */
(function () {
  'use strict';
  async function request(path, opts = {}) {
    const r = await fetch(path, {
      ...opts,
      headers: { 'Content-Type': 'application/json', ...(window.MLAuth?.headers() || {}), ...(opts.headers || {}) }
    });
    if (r.status === 401) { window.MLAuth?.clear(); window.MLAuth?.gotoLogin(); throw new Error('Sesión expirada'); }
    let data = null;
    try { data = await r.json(); } catch (e) {}
    if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
    return data;
  }
  const get = (p) => request(p);
  const post = (p, body) => request(p, { method: 'POST', body: JSON.stringify(body || {}) });
  const put = (p, body) => request(p, { method: 'PUT', body: JSON.stringify(body || {}) });
  const del = (p) => request(p, { method: 'DELETE' });

  let es = null;
  function startRealtime(onChange) {
    if (!window.MLAuth?.token() || es) return;
    try {
      es = new EventSource('/api/events?t=' + encodeURIComponent(window.MLAuth.token()));
      ['db-changed', 'obras', 'admin', 'attachments', 'payments', 'orders', 'rendiciones', 'movements', 'auth'].forEach(ev => {
        es.addEventListener(ev, (e) => {
          try { onChange?.(ev, JSON.parse(e.data)); } catch (err) { onChange?.(ev, {}); }
        });
      });
      es.onerror = () => { /* EventSource reconecta automáticamente */ };
    } catch (e) { console.warn('Tiempo real no disponible', e); }
  }
  window.MLApi = { request, get, post, put, del, startRealtime };
})();

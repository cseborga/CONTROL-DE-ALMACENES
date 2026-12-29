/* Servidor de almacenes — sin dependencias externas (Node.js >= 18)
   Módulos: server/config.js, db.js, auth.js, audit.js, storage.js, realtime.js, api.js
   Proporciona sitio estático, API autenticada, BD persistente compartida,
   índices por obra/periodo, carpetas por obra, adjuntos, auditoría y SSE en tiempo real.
*/
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { ROOT, DATA_DIR, DB_FILE, INDEX_FILE, PORT, HOST, COMPANY_NAME, DEFAULT_ADMIN } = require('./server/config');
const { loadDB, migrateSchema, writeAtomic, saveDB } = require('./server/db');
const { createApi, buildIndicesMeta } = require('./server/api');
const storage = require('./server/storage');

fs.mkdirSync(DATA_DIR, { recursive: true });
const firstRun = !fs.existsSync(DB_FILE);
const state = loadDB();
state.db = migrateSchema(state.db);
(state.db.obras || []).forEach(o => { if (!o.folderPath) storage.ensureObraFolders(state.db, o, null, ''); });
saveDB(state.db, state.revision);

function saveIndices() {
  writeAtomic(INDEX_FILE, JSON.stringify({
    revision: state.revision,
    updatedAt: new Date().toISOString(),
    indices: buildIndicesMeta(state.db)
  }, null, 2));
}
saveIndices();

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.pdf': 'application/pdf',
  '.ico': 'image/x-icon', '.md': 'text/markdown; charset=utf-8'
};
function serveStatic(res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/login.html';
  const full = path.resolve(ROOT, '.' + rel);
  if (!full.startsWith(ROOT + path.sep) && full !== ROOT) { res.writeHead(403); return res.end('Forbidden'); }
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) { res.writeHead(404); return res.end('Not found'); }
  const ext = path.extname(full).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(full).pipe(res);
}

const api = createApi(state, { saveIndices, saveDB: () => saveDB(state.db, state.revision) });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) return api(req, res, url);
  // Evitar exponer archivos internos del servidor ni la BD cruda por HTTP estático
  if (url.pathname.startsWith('/server/') || url.pathname.startsWith('/data/') || url.pathname === '/.git') {
    res.writeHead(403); return res.end('Forbidden');
  }
  return serveStatic(res, url.pathname);
});

server.listen(PORT, HOST, () => {
  const os = require('os');
  const nets = os.networkInterfaces();
  const lan = Object.values(nets).flat().filter(n => n && n.family === 'IPv4' && !n.internal).map(n => n.address);
  console.log(`Sistema de Almacenes - ${COMPANY_NAME}`);
  console.log(`Acceso:   http://localhost:${PORT}`);
  lan.forEach(ip => console.log(`Red:      http://${ip}:${PORT}`));
  console.log(`BD:       ${DB_FILE}`);
  console.log(`Obras:    ${path.join(DATA_DIR, 'obras')}`);
  console.log(`Índices:  ${INDEX_FILE}`);
  if (firstRun) console.log(`Primer acceso: usuario "${DEFAULT_ADMIN.username}" / contraseña temporal "${DEFAULT_ADMIN.password}" (cambio obligatorio)`);
});

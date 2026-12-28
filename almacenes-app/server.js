/* Servidor de almacenes — sin dependencias externas (Node.js >= 18)
   Proporciona:
   - Sitio web estático (index.html, app.js, styles.css, assets/, formatos/)
   - Base de datos persistente compartida en data/almacenes-db.json
   - Índices de comprobantes por OBRA y PERIODO (YYYY-MM) para filtrado rápido
   - API REST de sincronización multiusuario

   Uso: node server.js  (opcional: PORT=8080 node server.js)
   Para exponer en internet: desplegar esta carpeta en Render, Railway, Fly.io o VPS
   con HTTPS y persistencia en disco / volumen.
*/
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'almacenes-db.json');
const INDEX_FILE = path.join(DATA_DIR, 'indices-comprobantes.json');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const COMPANY_NAME = 'MORALES LARRAZABAL M.L. CONSULTORÍA Y CONSTRUCCIONES S.R.L.';

fs.mkdirSync(DATA_DIR, { recursive: true });

// ---------- Base de datos e índices ----------
let revision = 0;
let db = loadDB();
let indices = buildIndices(db);
saveIndices();

function loadDB() {
  try {
    if (!fs.existsSync(DB_FILE)) return { version: 2, company: { name: COMPANY_NAME, id: '', address: 'Bolivia', prefix: 'ML' }, session: {}, counters: {}, warehouses: [], items: [], stock: {}, movements: [], assets: [], orders: [], revision: 0 };
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    revision = Number(parsed.revision) || 0;
    return parsed.db || parsed;
  } catch (e) {
    console.error('Error leyendo BD, se inicia vacía:', e.message);
    return { version: 2, company: { name: COMPANY_NAME }, counters: {}, warehouses: [], items: [], stock: {}, movements: [], assets: [], orders: [] };
  }
}
function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}
function saveDB() {
  db.revision = revision;
  writeAtomic(DB_FILE, JSON.stringify(db));
}
function indexMovement(m) {
  const period = String(m.date || '').slice(0, 7);
  const workId = m.workId || m.destWarehouseId || m.originWarehouseId || 'SIN_OBRA';
  return { period, workId, type: m.type, number: m.number, date: m.date };
}
function buildIndices(data) {
  const byObra = {};
  const byPeriod = {};
  const byObraPeriod = {};
  const moves = Array.isArray(data.movements) ? data.movements : [];
  moves.forEach((m, idx) => {
    const meta = indexMovement(m);
    (byObra[meta.workId] = byObra[meta.workId] || []).push(idx);
    (byPeriod[meta.period] = byPeriod[meta.period] || []).push(idx);
    const key = `${meta.workId}|${meta.period}`;
    (byObraPeriod[key] = byObraPeriod[key] || []).push(idx);
  });
  return { byObra, byPeriod, byObraPeriod, total: moves.length };
}
function saveIndices() {
  writeAtomic(INDEX_FILE, JSON.stringify({ revision, updatedAt: new Date().toISOString(), indices }, null, 2));
}
function queryComprobantes(obra, mes, tipo) {
  const moves = db.movements || [];
  let idxs = null;
  if (obra && mes) idxs = indices.byObraPeriod[`${obra}|${mes}`] || [];
  else if (obra) idxs = indices.byObra[obra] || [];
  else if (mes) idxs = indices.byPeriod[mes] || [];
  const list = idxs ? idxs.map(i => moves[i]).filter(Boolean) : moves;
  return (tipo ? list.filter(m => m.type === tipo) : list).sort((a,b) => new Date(b.date) - new Date(a.date));
}

// ---------- HTTP helpers ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.pdf': 'application/pdf', '.md': 'text/markdown; charset=utf-8'
};
function sendJSON(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}
function readBody(req, maxBytes = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > maxBytes) { reject(new Error('Cuerpo demasiado grande')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(new Error('JSON inválido')); } });
    req.on('error', reject);
  });
}
function serveStatic(res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const full = path.resolve(ROOT, '.' + rel);
  if (!full.startsWith(ROOT + path.sep) && full !== ROOT) { res.writeHead(403); return res.end('Forbidden'); }
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) { res.writeHead(404); return res.end('Not found'); }
  const ext = path.extname(full).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(full).pipe(res);
}

// ---------- Server ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;
  try {
    if (p === '/api/health') return sendJSON(res, 200, { ok: true, company: COMPANY_NAME, revision, comprobantes: (db.movements || []).length });
    if (p === '/api/index') return sendJSON(res, 200, { revision, indices });
    if (p === '/api/db' && req.method === 'GET') {
      const body = JSON.stringify({ revision, db, indices: { byObra: Object.keys(indices.byObra), byPeriod: Object.keys(indices.byPeriod) } });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
      return res.end(body);
    }
    if (p === '/api/db' && req.method === 'PUT') {
      const payload = await readBody(req);
      if (!payload.db || !Array.isArray(payload.db.items) || !Array.isArray(payload.db.warehouses)) return sendJSON(res, 400, { error: 'Estructura de BD inválida' });
      const baseRev = Number(payload.baseRevision) || 0;
      if (revision > 0 && baseRev < revision) return sendJSON(res, 409, { error: 'Conflicto: otra versión más reciente en el servidor', revision });
      db = payload.db;
      revision += 1;
      db.revision = revision;
      indices = buildIndices(db);
      saveDB(); saveIndices();
      return sendJSON(res, 200, { ok: true, revision, comprobantes: (db.movements || []).length });
    }
    if (p === '/api/comprobantes' && req.method === 'GET') {
      const obra = url.searchParams.get('obra') || '';
      const mes = url.searchParams.get('mes') || '';
      const tipo = url.searchParams.get('tipo') || '';
      const rows = queryComprobantes(obra, mes, tipo);
      return sendJSON(res, 200, { total: rows.length, revision, obra, mes, tipo, comprobantes: rows });
    }
    if (p.startsWith('/api/')) return sendJSON(res, 404, { error: 'Endpoint no encontrado' });
    return serveStatic(res, p);
  } catch (e) {
    console.error('Error API:', e.message);
    return sendJSON(res, 500, { error: e.message });
  }
});

server.listen(PORT, HOST, () => {
  const nets = os.networkInterfaces();
  const ips = Object.values(nets).flat().filter(n => n && n.family === 'IPv4' && !n.internal).map(n => n.address);
  console.log(`Sistema de Almacenes - ${COMPANY_NAME}`);
  console.log(`Local:   http://localhost:${PORT}`);
  ips.forEach(ip => console.log(`Red:     http://${ip}:${PORT}`));
  console.log(`BD:      ${DB_FILE}`);
  console.log(`Índices: ${INDEX_FILE} (${indices.total} comprobantes indexados por obra y mes)`);
});

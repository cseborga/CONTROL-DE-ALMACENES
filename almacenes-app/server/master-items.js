'use strict';
// Catálogo maestro único: unifica MATERIAL_BASE y MATERIALES-ABRIL-2023 por nombre.
// Debe mantenerse idéntico a buildMasterItems() en app.js (mismo orden, códigos y campos).
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT } = require('./config');

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };

function readWindowData(file) {
  const abs = path.join(ROOT, file);
  if (!fs.existsSync(abs)) return {};
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(abs, 'utf8'), sandbox, { filename: file, timeout: 10000 });
  return sandbox.window || {};
}

let cached = null;
function buildMasterItems() {
  if (cached) return cached.map(x => ({ ...x }));
  const MATERIAL_BASE = readWindowData('material-base-data.js').MATERIAL_BASE || { groups: {}, items: [] };
  const PRICE_REF = readWindowData('materiales-abril-2023-data.js').MATERIALES_ABRIL_2023 || { items: [], period: '2023-04' };
  const baseByNorm = new Map();
  (MATERIAL_BASE.items || []).forEach(b => { const k = norm(b.name); if (k && !baseByNorm.has(k)) baseByNorm.set(k, b); });
  const groups = MATERIAL_BASE.groups || {};
  const groupOf = b => (b?.group || groups[b?.groupId] || 'Sin grupo');
  const seen = new Set();
  const out = [];
  const push = (item) => {
    const seq = String(out.length + 1).padStart(4, '0');
    out.push({ id: 'id_mc_' + seq, code: 'MC-' + seq, ...item, minStock: 0, location: '', notes: '', active: true });
  };
  (PRICE_REF.items || []).forEach(r => {
    const k = norm(r.name);
    if (!k || seen.has(k)) return;
    seen.add(k);
    const b = baseByNorm.get(k) || null;
    push({
      name: r.name, category: groupOf(b), unit: r.unit || b?.unit || 'PZA',
      baseCode: b?.code || '', priceRefId: String(r.id), refPrice: num(r.price),
      refPeriod: PRICE_REF.period || '2023-04'
    });
  });
  (MATERIAL_BASE.items || []).forEach(b => {
    const k = norm(b.name);
    if (!k || seen.has(k)) return;
    seen.add(k);
    push({
      name: b.name, category: groupOf(b), unit: b.unit || 'PZA',
      baseCode: b.code, priceRefId: '', refPrice: 0, refPeriod: ''
    });
  });
  cached = out;
  return out.map(x => ({ ...x }));
}

module.exports = { buildMasterItems, norm };

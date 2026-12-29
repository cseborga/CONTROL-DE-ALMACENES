'use strict';
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const OBRAS_DIR = path.join(DATA_DIR, 'obras');
const DB_FILE = path.join(DATA_DIR, 'almacenes-db.json');
const INDEX_FILE = path.join(DATA_DIR, 'indices-comprobantes.json');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const COMPANY_NAME = 'MORALES LARRAZABAL M.L. CONSULTORÍA Y CONSTRUCCIONES S.R.L.';
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB por archivo
const ALLOWED_MIME = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'application/pdf': 'pdf', 'image/gif': 'gif'
};
const DEFAULT_ADMIN = {
  username: 'admin',
  fullName: 'Administrador del Sistema',
  cargo: 'Administrador',
  password: process.env.ADMIN_INITIAL_PASSWORD || 'MLAdmin2026!'
};

const OBRA_FOLDERS = [
  { key: 'PEDIDOS', name: '01_PEDIDOS', sub: [] },
  { key: 'RENDICIONES', name: '02_RENDICIONES', sub: [] },
  { key: 'PAGOS', name: '03_PAGOS', sub: ['PROVEEDORES', 'PERSONAL'] },
  { key: 'COMPROBANTES', name: '04_COMPROBANTES', sub: [] },
  { key: 'RESPALDOS', name: '05_RESPALDOS', sub: ['FACTURAS', 'COMPROBANTES_DE_PAGO'] },
  { key: 'ACTIVOS', name: '06_ACTIVOS', sub: [] },
  { key: 'INVENTARIOS', name: '07_INVENTARIOS', sub: [] },
  { key: 'REPORTES', name: '08_REPORTES', sub: [] }
];

module.exports = { ROOT, DATA_DIR, OBRAS_DIR, DB_FILE, INDEX_FILE, PORT, HOST, COMPANY_NAME, MAX_UPLOAD_BYTES, ALLOWED_MIME, DEFAULT_ADMIN, OBRA_FOLDERS };

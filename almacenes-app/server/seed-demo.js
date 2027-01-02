'use strict';
const { uid, ensureBaseWarehouses } = require('./db');
const { hashPassword } = require('./auth');

function pickItems(db, n=12) {
  // pick some common items from master catalog
  const names = ['CEMENTO PORTLAND IP-30','ARENA FINA','ARENA GRUESA','GRAVA','LADRILLO 6 HUECOS','FIERRO 1/4"','FIERRO 3/8"','FIERRO 1/2"','ALAMBRE NEGRO #16','CLAVOS 2"','CALAMINA GALVANIZADA #28','PINTURA LATEX'];
  const out = [];
  for (const nm of names) {
    const it = (db.items||[]).find(x => (x.name||'').toUpperCase().includes(nm.toUpperCase()));
    if (it) out.push(it);
  }
  for (const it of (db.items||[])) { if (out.length>=n) break; if (!out.find(x=>x.id===it.id)) out.push(it); }
  return out.slice(0,n);
}

function seedDemoData(db) {
  const { buildMasterItems } = require('./master-items');
  if (!db.items || !db.items.length) db.items = buildMasterItems();
  ensureBaseWarehouses(db);
  // clear operational data but keep catalog/roles
  db.movements = []; db.orders = []; db.rendiciones = []; db.payments = []; db.attachments = []; db.auditLog = [];
  db.reservations = {}; db.stock = {}; db.counters = {}; db.workFolders = [];
  // demo obras
  db.obras = [
    { id:'obra_demo_1', code:'OBRA-001', name:'CONSTRUCCIÓN EDIFICIO MUNICIPAL', status:'En desarrollo', locationText:'Av. Principal, Zona Central', mapsUrl:'', mapsEmbedUrl:'', warehouseId:'', notes:'Obra de ejemplo para pruebas', folderPath:'', createdBy:'Sistema', createdAt:new Date().toISOString() },
    { id:'obra_demo_2', code:'OBRA-002', name:'MEJORAMIENTO COLEGIO SAN MARTÍN', status:'En desarrollo', locationText:'Barrio San Martín', mapsUrl:'', mapsEmbedUrl:'', warehouseId:'', notes:'Obra de ejemplo para pruebas', folderPath:'', createdBy:'Sistema', createdAt:new Date().toISOString() }
  ];
  // warehouses for obras
  db.warehouses = (db.warehouses||[]).filter(w => w.system);
  db.obras.forEach(o => {
    const w = { id: uid('wh'), code: o.code, name: `ALMACÉN ${o.name.toUpperCase()}`, type:'OBRA', folderScope:o.id, system:false, project:o.name, obraId:o.id };
    db.warehouses.push(w); o.warehouseId = w.id;
  });
  ensureBaseWarehouses(db);
  // demo users (keep developer)
  const dev = (db.users||[]).find(u => u.roleId==='ROL_DEV' || u.username==='developer');
  const demoUsers = [
    { username:'ggeneral', fullName:'Carlos Mendoza', roleId:'ROL_GERENTE_GENERAL', cargo:'Gerente General', obraIds:[] },
    { username:'gtecnico', fullName:'Roberto Salazar', roleId:'ROL_GERENTE_TECNICO', cargo:'Gerente Técnico', obraIds:[] },
    { username:'logistica', fullName:'Ana Rojas', roleId:'ROL_LOGISTICA', cargo:'Responsable de Logística', obraIds:[] },
    { username:'almacen.general', fullName:'Luis Flores', roleId:'ROL_ALM_GENERAL', cargo:'Responsable Almacén General', obraIds:['GENERAL'] },
    { username:'almacen.obra1', fullName:'Mario Quispe', roleId:'ROL_ALM_OBRA', cargo:'Responsable Almacén Obra 001', obraIds:['obra_demo_1'] },
    { username:'almacen.oficina', fullName:'Patricia Vega', roleId:'ROL_ALM_OFICINA', cargo:'Responsable Almacén Oficina', obraIds:['OFICINA'] },
    { username:'residente.obra1', fullName:'Jorge Mamani', roleId:'ROL_RESIDENTE', cargo:'Residente de Obra 001', obraIds:['obra_demo_1'] },
    { username:'admin.obra2', fullName:'Elena Cruz', roleId:'ROL_ADMIN_OBRA', cargo:'Administradora de Obra 002', obraIds:['obra_demo_2'] },
    { username:'compras1', fullName:'Sofía Limachi', roleId:'ROL_COMPRAS', cargo:'Responsable de Compras', obraIds:[] },
    { username:'compras2', fullName:'Diego Pinto', roleId:'ROL_COMPRAS', cargo:'Responsable de Compras', obraIds:[] },
  ];
  const keep = dev ? [dev] : [];
  db.users = keep.concat(demoUsers.map(u => ({ id: uid('usr'), ...u, passwordHash: hashPassword('Demo2026!'), mustChangePassword: false, active:true, createdBy:'Sistema (demo)', createdAt:new Date().toISOString() })));
  // stock demo in GENERAL
  const general = (db.warehouses||[]).find(w=>w.code==='GENERAL');
  const oficina = (db.warehouses||[]).find(w=>w.code==='OFICINA');
  const items = pickItems(db, 12);
  const qtys = [100,50,40,30,500,200,150,100,20,10,60,25];
  items.forEach((it,i) => {
    const k = `${general.id}__${it.id}`; db.stock[k] = { warehouseId: general.id, itemId: it.id, qty: qtys[i] || 10 };
  });
  if (oficina && items[0]) { const k=`${oficina.id}__${items[0].id}`; db.stock[k]={warehouseId:oficina.id,itemId:items[0].id,qty:15}; }
  // stock demo también en almacenes de obra (para pruebas)
  const obraWhs = (db.warehouses||[]).filter(w => w.type==='OBRA');
  obraWhs.forEach((w, wi) => {
    items.slice(0,5).forEach((it, i) => {
      const k = `${w.id}__${it.id}`;
      db.stock[k] = { warehouseId: w.id, itemId: it.id, qty: [20,10,8,5,30][i] || 5 };
    });
  });
  // sample orders in different states
  const obra1 = db.obras[0]; const wh1 = db.warehouses.find(w=>w.obraId===obra1.id);
  const comprador = db.users.find(u=>u.username==='compras1');
  const lines = (n,offset=0) => items.slice(offset,offset+n).map((it,idx)=>({ itemId:it.id, code:it.code, name:it.name, unit:it.unit, qty: idx+2, reservedQty:0, buyQty:idx+2, authorizedQty:idx+2, purchasedQty:0, receivedQty:0, characteristics:'', unitPrice:0, note:'' }));
  const baseOrder = (num,status,extra={}) => ({ id:uid('ord'), number:`${obra1.code}-PED-${String(num).padStart(4,'0')}`, code:obra1.code, date:new Date().toISOString().slice(0,10), period:new Date().toISOString().slice(0,7).replace('-',''), origin:'OBRA', obraId:obra1.id, scopeId:obra1.id, scopeCode:obra1.code, scopeType:'OBRA', warehouseId:wh1.id, reserveWarehouseId:general.id, requester: extra.requester||'Jorge Mamani', area:'Obra', notes:'Pedido de prueba', status, review:null, approval:null, purchase:null, delivery:null, buyerUserIds: extra.buyerUserIds||[], createdBy:extra.requester||'Jorge Mamani', createdByUser:extra.createdByUser||'residente.obra1', createdByUserId:'', createdAt:new Date().toISOString(), lines: extra.lines || lines(3,0) });
  const o1 = baseOrder(1,'Solicitado');
  const o2 = baseOrder(2,'Autorizado',{ buyerUserIds: comprador?[comprador.id]:[], lines: lines(2,3) });
  o2.approval = { by:'Ana Rojas', byUser:'logistica', at:new Date().toISOString(), buyer: comprador?comprador.fullName:'', buyerUserIds: comprador?[comprador.id]:[], buyerCi:'', dispatchWarehouseId: general.id, notes:'Aprobado para compra', sig:'' };
  const o3 = baseOrder(3,'Comprado',{ buyerUserIds: comprador?[comprador.id]:[], lines: lines(2,5) });
  o3.approval = { by:'Ana Rojas', byUser:'logistica', at:new Date().toISOString(), buyer: comprador?comprador.fullName:'', buyerUserIds: comprador?[comprador.id]:[], buyerCi:'', dispatchWarehouseId: general.id, notes:'Aprobado', sig:'' };
  o3.purchase = { by: comprador?comprador.fullName:'Compras', byUser:'compras1', at:new Date().toISOString(), rendicionId:'ren_demo_1', rendicionCode:`${obra1.code}-REN-${new Date().toISOString().slice(0,7).replace('-','')}-0001`, notes:'Compra realizada' };
  db.orders = [o1,o2,o3];
  db.counters[`PEDIDO:${obra1.code}`] = 3;
  // rendicion for o3 (pending final)
  const ren = { id:'ren_demo_1', code:o3.purchase.rendicionCode, obraId:obra1.id, scopeCode:obra1.code, scopeType:'OBRA', orderId:o3.id, orderNumber:o3.number, purchaseDate:new Date().toISOString().slice(0,10), buyer:comprador?comprador.fullName:'Sofía Limachi', buyerCi:'', deliveredAmount:500, method:'Efectivo', notes:'Rendición de prueba (pendiente de llegada)', expenses:[{id:uid('exp'),date:new Date().toISOString().slice(0,10),type:'Proveedor',beneficiary:'Ferretería Demo',amount:450,method:'Efectivo',reference:'FAC-001',attachmentId:'',noSupport:true,justification:'Compra menor de prueba sin factura',approvedBy:'Ana Rojas',approvedAt:new Date().toISOString(),approvalSig:''}], status:'Registrada', pendingFinal:true, createdBy:comprador?comprador.fullName:'Compras', createdByUser:'compras1', createdByUserId:comprador?comprador.id:'', createdAt:new Date().toISOString() };
  ren.totalSpent = 450; ren.balance = 50; ren.balanceText='Saldo a devolver';
  db.rendiciones = [ren];
  db.counters[`RENDICION:${obra1.code}:${new Date().toISOString().slice(0,7).replace('-','')}`] = 1;
  return db;
}

function resetToZero(db) {
  const { buildMasterItems } = require('./master-items');
  const { defaultRoles, defaultDevUser, ensureBaseWarehouses } = require('./db');
  db.obras = []; db.warehouses = []; ensureBaseWarehouses(db);
  db.items = buildMasterItems();
  db.movements = []; db.orders = []; db.rendiciones = []; db.payments = []; db.attachments = []; db.auditLog = [];
  db.reservations = {}; db.stock = {}; db.counters = {}; db.workFolders = []; db.priceHistory = []; db.priceLinks = {};
  const dev = (db.users||[]).find(u=>u.roleId==='ROL_DEV' || u.username==='developer');
  db.users = [dev || defaultDevUser()];
  db.sessions = [];
  db.revision = (db.revision||0) + 1;
  return db;
}

module.exports = { seedDemoData, resetToZero };

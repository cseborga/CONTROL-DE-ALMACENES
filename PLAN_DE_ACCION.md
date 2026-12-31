# Plan de acción y esquema de arquitectura
**Proyecto:** Control de Almacenes — MORALES LARRAZABAL M.L. CONSULTORÍA Y CONSTRUCCIONES S.R.L.
**Repositorio:** https://github.com/cseborga/CONTROL-DE-ALMACENES.git

## Objetivo de la evolución
Pasar de una aplicación local con BD compartida en un archivo JSON a un **sistema multiusuario en la nube**, con obras en otras localidades, acceso por Roles, trazabilidad de cambios en tiempo real, carpetas automáticas por obra y respaldos digitales (facturas y comprobantes de pago).

---

## Esquema de programa (modular por dominio / rol)

La idea es que cada cambio se haga **en un solo módulo** sin tener que reanalizar todo el programa. Cada módulo expone una API interna mínima (`init`, `render`, `events`) y comparte únicamente `core/state.js`, `core/api.js` y `core/permissions.js`.

```
CONTROL-DE-ALMACENES/
├── PLAN_DE_ACCION.md              ← este documento
└── almacenes-app/
    ├── server.js                  ← punto de entrada (arranque, puerto, HTTPS proxy)
    ├── server/
    │   ├── config.js              ← PORT, BD, storage, límites de archivo
    │   ├── db.js                  ← capa de datos (adaptador JSON → PostgreSQL)
    │   ├── schema.js              ← entidades, migraciones, índices
    │   ├── auth.js                ← hash scrypt, sesiones/tokens, login
    │   ├── permissions.js         ← matriz RBAC por rol y por obra
    │   ├── audit.js               ← registro inmutable de cambios (quién, qué, cuándo, antes/después)
    │   ├── realtime.js            ← SSE / WebSocket de cambios en vivo
    │   ├── storage.js             ← carpetas por obra y adjuntos (disco / S3)
    │   └── routes/
    │       ├── auth.routes.js
    │       ├── obras.routes.js        ← obras, ubicación Maps, carpetas
    │       ├── usuarios.routes.js     ← usuarios, cargos, roles (Jefe de Logística)
    │       ├── items.routes.js        ← catálogo, precios, Material Base, Abril 2023
    │       ├── movimientos.routes.js  ← ingresos, salidas, transferencias, comprobantes
    │       ├── pedidos.routes.js      ← pedidos, compras, rendiciones, pagos
    │       ├── activos.routes.js      ← fichas, vida útil, mantenimiento
    │       ├── archivos.routes.js     ← subida/descarga de facturas y comprobantes
    │       └── auditoria.routes.js    ← consulta de cambios e historial
    ├── public/
    │   ├── login.html             ← página principal de acceso
    │   ├── index.html             ← shell de la aplicación (carga módulos según rol)
    │   ├── css/                   ← styles.css + módulos de estilos
    │   └── js/
    │       ├── core/              ← api.js, state.js, permissions.js, audit-ui.js, toast.js
    │       └── modules/
    │           ├── obras.js           ← alta de obra + Maps + árbol de carpetas
    │           ├── items.js           ← ítems + precios referenciales/vigentes
    │           ├── movimientos.js     ← comprobantes firmados y stock
    │           ├── pedidos.js         ← FOR-ALM-04 por obra/oficina
    │           ├── rendiciones.js     ← rendición, pagos y adjuntos
    │           ├── activos.js         ← fichas FOR-ALM-06
    │           ├── reportes.js        ← kardex y reportes
    │           ├── archivos.js        ← consulta de carpetas, visor y descarga de PDFs
    │           └── admin.js           ← usuarios, roles, permisos, auditoría
    ├── formatos/formatos.html     ← 12 formatos imprimibles
    ├── data/                      ← BD compartida + data/obras/<codigo>/... (o PostgreSQL + S3)
    └── assets/Logo ML.jpg
```

*Esquema objetivo de organización del código; la implementación local vigente usa módulos planos en `server/` y `js/core` + `js/modules`, detallados en `almacenes-app/README.md`.*

### Entidades principales del modelo de datos
| Entidad | Campos clave | Propósito |
|---|---|---|
| `users` | id, username, passwordHash, fullName, roleId, cargo, obraIds[], active, mustChangePassword | Acceso por persona y cargo |
| `roles` | id, name, permissions[], assignedBy | RBAC; Administrador y Jefe de Logística pueden reevaluar roles |
| `obras` | id, code, name, status, locationText, mapsUrl, mapsEmbedUrl, folderPath, createdBy, createdAt | Obras en desarrollo + ubicación compartible |
| `workFolders` | id, obraId, type, path, parentId | Árbol lógico de carpetas por obra |
| `auditLog` | id, timestamp, userId, userName, role, action, entity, entityId, obraId, before, after, ip | Trazabilidad tipo «documento colaborativo» |
| `attachments` | id, obraId, entityType, entityId, fileName, mime, size, storageKey, uploadedBy, uploadedAt | Facturas digitales/escaneadas y comprobantes de pago |
| `payments` | id, obraId, rendicionId, beneficiary, type (Proveedor/Personal), amount, date, method, reference, attachmentIds[] | Pagos vinculados a rendiciones |
| `orders` / `movements` / `items` / `assets` | existentes + `obraId`, `createdBy`, `updatedBy`, `revision` | Operación actual, ahora con autoría |

### Matriz de roles (RBAC, configurable)
| Rol | Alcance y permisos principales |
|---|---|
| **Administrador** | Acceso total: obras, usuarios, roles, precios, auditoría, respaldos y configuración |
| **Jefe de Logística** | Aprueba pedidos, **reevalúa/asigna roles y cargos**, ve todas las obras y el consolidado |
| **Almacén General** | Ingresos, salidas, transferencias, stock general, recepción de compras |
| **Almacén de Obra** | Operaciones y pedidos **únicamente de su obra**; adjuntos de su obra |
| **Compras** | Cotizaciones, precios vigentes, compras, rendiciones, pagos y facturas |
| **Mantenimiento** | Fichas de activos, horómetro/km, vida útil, planes y órdenes de mantenimiento |
| **Auditor** | Solo lectura de comprobantes, rendiciones, pagos, adjuntos y auditoría; sin edición |
| **Otros** (Residente de Obra, Contabilidad, etc.) | Roles adicionales creados sobre la matriz de permisos |

---

## Estructura automática de carpetas y PDFs autoguardados

Al crear una obra se generan **físicamente en el servidor/nube** y **lógicamente en la BD** sus 8 carpetas, y al arrancar el servidor se crean también las de `ALMACÉN GENERAL` y `ALMACÉN OFICINA`. Cada documento emitido (pedido, rendición, movimiento, ficha de activo, kardex) **autoguarda su PDF** en la carpeta física de su ámbito, organizado por mes `YYYY-MM`; «Carpetas y respaldos» permite navegar el árbol, visualizar y descargar sin carga manual.

```
data/almacenes/ALMACEN_GENERAL/…   ← PDFs del almacén general
data/almacenes/ALMACEN_OFICINA/…   ← PDFs de oficina
data/obras/<CODIGO>_<OBRA>/
├── 01_PEDIDOS/                 ← PDF de pedido <OBRA>-PED-####, por YYYY-MM
├── 02_RENDICIONES/             ← PDF FOR-ALM-10 REN-<OBRA>-YYYYMM-####
├── 03_PAGOS/                   ← Proveedores / Personal, por YYYY-MM
├── 04_COMPROBANTES/            ← PDFs ING / SAL / TRANS / DEV / AJU / BAJA firmados
├── 05_RESPALDOS/               ← facturas digitales o escaneadas y comprobantes de pago
├── 06_ACTIVOS/                 ← fichas de activos y mantenimientos
├── 07_INVENTARIOS/             ← actas de inventario físico y ajustes
└── 08_REPORTES/                ← kardex y reportes exportados
```

*Subcarpetas incluidas:* `05_RESPALDOS/FACTURAS`, `05_RESPALDOS/COMPROBANTES_DE_PAGO`, `03_PAGOS/PROVEEDORES`, `03_PAGOS/PERSONAL`, para separar pagos a proveedores de pagos a personal y facilitar auditorías y cierres contables.

---

## Estado de ejecución
- **Fase 0 (archivo en GitHub):** completada — `main` publicado en `https://github.com/cseborga/CONTROL-DE-ALMACENES.git` (commits `9f44e67`, `1f430d4` y evolución local pendiente de publicar).
- **Fases 1 a 5 (local):** completadas con el esquema modular implementado (`server/` y `js/core` + `js/modules`), incluye login/roles/cargos, obras con Google Maps, almacén automático por obra, carpetas físicas/lógicas, auditoría en vivo vía SSE, pedidos por 3 pasos, rendiciones parciales, pagos, respaldos y visor/descarga de PDFs autoguardados.
- **9 solicitudes funcionales confirmadas:** completadas e integradas — identidad sin RUC/NIT en impresos, almacenes base + por obra, catálogo maestro único de 6.812 ítems (`MC-0001…`, `baseCode A1…`), stock > 0 con `Disponible` y `En pedido`, INGRESO ligado a rendición codificada y `BAJA`, correlativos `<OBRA>-PED-####` / `<PREFIJO>-<OBRA>-YYYYMM-####`, pedidos de 3 pasos con reserva de stock, rendiciones parciales con respaldo y firma del Jefe de Logística para gastos sin respaldo, y PDF autoguardado con visor en «Carpetas y respaldos».
- **Validación E2E:** prueba integral automatizada de API + PDFs (login, obra, pedido, pasos 2 y 3, rendiciones con respaldo y gasto firmado, ingreso ligado a rendición, stock/reservas, transferencia, baja, rechazo de ingreso sin rendición, PDFs en General/Oficina/Obra, visor/descarga y auditoría) **aprobada**; datos de prueba retirados y servidor dejado limpio para uso real.
- **Fases 6 y 7 (nube y producción):** pendientes a criterio del usuario, una vez concluidas y probadas las modificaciones locales. **My Cloud Home Duo** se usa solo como archivo/respaldo, no como servidor de aplicación.

## Plan de acción paso a paso

| Fase | Entregable | Cambios principales | Validación |
|---|---|---|---|
| **0. Archivo del desarrollo** | Repositorio GitHub inicial | `git init` + commit + push del MVP actual (incluye `MATERIAL BASE`, `MATERIALES-ABRIL-2023`, 12 formatos y `server.js`) | `git log` y `git ls-remote` con rama principal publicada |
| **1. Base modular y esquema** | Estructura `server/` + `public/js/core` + `public/js/modules` | Refactorizar sin cambiar funcionalidad; definir `schema.js`, migraciones e índices `(obraId, periodo)`, `revision` por registro | App actual sigue funcionando sin regresiones |
| **2. Obras y carpetas** | Alta de obras en desarrollo + ubicación Maps + carpetas automáticas | Formulario de obra con enlace de Google Maps (y vista previa embebida si se permite), generación automática de las 8 carpetas, vista «Carpetas de obra» con navegación por pedido/fecha | Crear obra de prueba y verificar carpetas y enlace |
| **3. Acceso y roles** | Página de login + usuarios/cargos/roles | Contraseñas cifradas (scrypt + salt), sesión con token, primer acceso/cambio de contraseña, asignación y reevaluación de roles por Jefe de Logística, permisos por obra | Ingreso con cada rol y bloqueo de acciones no permitidas |
| **4. Trazabilidad en tiempo real** | Registro de cambios + sincronización en vivo | `auditLog` en cada CREATE/UPDATE/DELETE con usuario, rol, obra, fecha y antes/después; `GET /api/changes?since=` + SSE/WebSocket; indicador «En vivo» y panel de auditoría | Dos sesiones abiertas ven cambios al instante y el historial identifica al responsable |
| **5. Rendiciones, pagos y respaldos** | Pagos a proveedores/personal + adjuntos | Subida de imágenes/PDF (facturas, comprobantes de pago), previsualización, vinculación a pedido/rendición/pago, validación `monto entregado = total pagado + saldo/reintegro` | Rendición con factura adjunta y pago cuadrado |
| **6. Nube y acceso remoto** | Despliegue con HTTPS y BD persistente | Migrar `data/almacenes-db.json` a PostgreSQL; adjuntos en almacenamiento de objetos; hosting con volumen/backups; URLs públicas para oficina y obras | Acceso desde otra red/ubicación, sin depender de la PC de oficina |
| **7. Producción** | Datos reales y endurecimiento | Importar `importacion_cicec.json`, registrar obras reales, usuarios y roles; respaldos automáticos, auditoría de sesiones, 2FA opcional y cola offline para obras con conexión intermitente | Prueba multiusuario por obra y cierre de mes |

---

## Consideraciones técnicas para la nube
- **My Cloud Home Duo:** útil para respaldar la carpeta `data/` y los documentos, pero no aloja ni ejecuta la aplicación (sin Node.js/PostgreSQL ni HTTPS público con dominio); la migración se hará después de validar todas las modificaciones locales.
- **Obras con Internet propio:** `localhost` no sirve; la BD y los archivos deben vivir en un servidor público con HTTPS. El navegador de cada obra se conecta a la URL pública (ej. `https://almacenes.tuservidor.com`).
- **Tiempo real y concurrencia:** una BD relacional con `revision` por fila + SSE/WebSocket evita que dos obras se sobrescriban; el control actual de `revision` en `PUT /api/db` se mantiene como base de la concurrencia optimista.
- **Trazabilidad:** cada mutación pasa por un único `audit.log()` del servidor; el cliente nunca decide quién hizo el cambio (evita suplantación).
- **Adjuntos:** guardar fuera de la BD (disco persistente u object storage), conservando `storageKey`, `hash`, `uploadedBy`, `uploadedAt` y enlace a la entidad; nunca guardar PDFs/imágenes grandes dentro del JSON de la BD.
- **Seguridad:** contraseñas con hash + salt (nunca en texto plano), tokens de sesión con expiración, permisos verificados **en el servidor** en cada petición, HTTPS obligatorio y respaldos periódicos de BD + archivos.

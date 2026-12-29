# Sistema de Control de Almacenes

**MORALES LARRAZABAL M.L. CONSULTORÍA Y CONSTRUCCIONES S.R.L.**

Software web para control de almacén general y almacenes de obra: comprobantes firmados, stock en tiempo real, catálogo maestro con codificación automática, fichas de activos con tiempo de vida y mantenimiento, y pedidos/compras/recepción/rendición enlazados a `MATERIAL BASE`.

## Qué incluye esta entrega

- **Identidad institucional:** logotipo `assets/Logo ML.jpg`, razón social exacta y paleta roja institucional en pantalla y en todos los formatos imprimibles.
- **Base maestra de ítems** (6 categorías: Materiales de construcción, Herramientas y equipos, Maquinaria pesada, Vehículos livianos, EPPs, Material de escritorio) con **código automático único** por categoría (`MC-0001`, `HER-0001`, `MAQ-0001`, `VEH-0001`, `EPP-0001`, `ESC-0001`), compatible con los códigos heredados del Excel.
- **Almacén general y almacenes por obra**, con sesión por usuario/rol/almacén activo.
- **Comprobantes correlativos** (`ING`, `SAL`, `TRF`, `DEV`, `AJU`) con firma digital en pantalla (entrega y recepción), campos opcionales señalados (`Documento de respaldo (factura/guía/OC)`, `Proveedor / Origen`, `Motivo / Área de trabajo / Referencia`, `Observaciones / comentarios`) impresos como `-` cuando se omiten.
- **Stock y kardex en tiempo real** con validación de stock insuficiente en salidas/transferencias/devoluciones.
- **Consulta rápida de comprobantes** filtrable por **obra** y **mes (`YYYY-MM`)**, tipo y texto; exportación de resultados filtrados a JSON. Los comprobantes se indexan por obra y periodo en la base de datos compartida (`/api/comprobantes?obra=...&mes=...`).
- **Fichas de activos expandibles e imprimibles (FOR-ALM-06):** identifica equipos, herramientas, maquinaria pesada y automóviles livianos con **destino obra / oficina**, explicación del estado físico/funcional, **tiempo de vida** (transcurrida, estimada y restante por años y por horómetro/km) y **tiempo para el próximo mantenimiento**, con alertas de vencimiento y vida ≥80%.
- **Registro de precios (`MATERIALES-ABRIL-2023`):** **6.709 insumos** con precios referenciales históricos de abril 2023 (columnas *Estado* y *Clasificación* no se utilizan). Permite buscar por ID o nombre, **extraer cualquier insumo al catálogo maestro** con código automático y **registrar manualmente el precio vigente** (precio, proveedor, fecha, documento y observaciones), con historial por ítem. El precio vigente se muestra en la tabla de ítems; si aún no existe, se muestra el precio referencial de abril 2023.
- **Pedidos · Compras · Recepción · Rendición (FOR-ALM-04):** con **origen OBRA / OFICINA CENTRAL (pedido general)** y filtro exclusivo por obra (oficina ve el consolidado). Enlazado a `MATERIAL BASE` (688 insumos / 21 grupos), al registro `MATERIALES-ABRIL-2023` y al stock de la BD de almacenes. Incluye **búsqueda rápida con autocompletado**, **pegado masivo desde Excel/CSV**, **duplicar línea** y **repetir pedido anterior** para pedidos extensos; permite solicitar un material **`NUEVO`** no existente, genera automáticamente su código al guardar y, al registrar cantidades recibidas, emite el comprobante de **INGRESO** y actualiza el stock.
- **Obras en desarrollo + ubicación compartible:** alta de obra con dirección y enlace de Google Maps (vista previa embebida + botón «Copiar enlace»); al crearla se generan automáticamente su **Almacén de Obra** y **8 carpetas físicas** (`01_PEDIDOS`, `02_RENDICIONES`, `03_PAGOS/{PROVEEDORES,PERSONAL}`, `04_COMPROBANTES`, `05_RESPALDOS/{FACTURAS,COMPROBANTES_DE_PAGO}`, `06_ACTIVOS`, `07_INVENTARIOS`, `08_REPORTES`) más subcarpetas por mes `YYYY-MM`.
- **Página principal de acceso y roles:** `login.html` con usuario personal, cargo y contraseña cifrada (`scrypt` + salt); primer ingreso con clave temporal y **cambio obligatorio**; 8 roles predefinidos (Administrador, Jefe de Logística, Almacén General, Almacén de Obra, Compras, Mantenimiento, Auditor, Residente de Obra), permisos y cargos **reevaluables por Jefe de Logística / Administrador**, y alcance por obra para roles de obra.
- **Rendiciones, pagos y respaldos:** registro de pagos a **proveedores** y **personal** vinculados a obra/pedido, cuadre `entregado vs. pagado + saldo`, y carga de **facturas digitales/escaneadas y comprobantes de pago** (JPG/PNG/WEBP/PDF hasta 10 MB) archivados en la carpeta física correspondiente y visibles desde «Carpetas y respaldos».
- **Auditoría y tiempo real:** cada cambio (incluidos los hechos desde el cliente) queda registrado con **usuario, rol, obra, fecha, acción y detalle**; sincronización en vivo mediante SSE (`/api/events`) e indicador «● En vivo».
- **Arquitectura modular** (`js/core/` + `js/modules/` y `server/` por dominio) documentada en `PLAN_DE_ACCION.md` para incorporar cambios sin reanalizar todo el programa.
- **Sincronización con base de datos compartida** (`server.js`, sin dependencias externas) con respaldo automático en `localStorage` si el servidor no está disponible.
- **12 formatos imprimibles** (PDF desde el navegador) y plantillas en blanco en `formatos/formatos.html`.

## Cómo ejecutar

### Opción A — Con base de datos compartida (recomendado para oficina + obras)

Requiere Node.js >= 18 (probado con Node v24):

```powershell
cd almacenes-app
node server.js
```

Abra `http://localhost:3000` y **inicie sesión en `login.html`**. En el primer arranque:

- Usuario: `admin`
- Contraseña temporal: `MLAdmin2026!` (configurable con `ADMIN_INITIAL_PASSWORD`)
- El sistema exige **crear una contraseña personal** antes de entrar (mínimo 8 caracteres, letras y números).

Desde **Usuarios, Roles y Auditoría** el Administrador o el Jefe de Logística crea cada usuario con su cargo, rol, obra(s) asignada(s) y contraseña temporal, y puede reevaluar rol/cargo u otorgar permisos por rol.

**Sobre la dirección:** `localhost:3000` apunta siempre a la máquina donde se abre el navegador; para acceder desde obras en la misma red use la IP que muestra la consola (ej. `http://192.168.1.25:3000`), y para acceder por Internet con dominio propio debe desplegar `server.js` en un hosting/VPS con HTTPS (ver «Despliegue para uso por Internet»). El puerto se puede cambiar con `PORT=8080 node server.js`. El servidor crea:

- `data/almacenes-db.json`: base de datos persistente compartida (usuarios con hash, roles, obras, pagos, adjuntos, auditoría, sesiones).
- `data/indices-comprobantes.json`: índices de comprobantes por obra y periodo `YYYY-MM`.
- `data/obras/<CODIGO>_<OBRA>/...`: carpetas físicas por obra, con los respaldos adjuntos organizados por carpeta y mes.

**API autenticada** (enviar `Authorization: Bearer <token>` obtenido en `POST /api/auth/login`; también se acepta `?t=<token>` para SSE y descargas):

| Ruta | Uso |
|---|---|
| `POST /api/auth/login`, `POST /api/auth/change-password`, `POST /api/auth/logout`, `GET /api/auth/verify` | Acceso, cambio obligatorio de clave y sesión |
| `GET /api/health` | Estado del servidor, empresa, revisión y totales |
| `GET/PUT /api/db` | Sincronización de la BD (concurrencia optimista por `revision`; `409` si otra persona modificó antes) |
| `GET /api/obras`, `POST /api/obras`, `PUT /api/obras/:id`, `GET /api/obras/:id/folders` | Obras, ubicación Maps y árbol de carpetas |
| `GET/POST /api/users`, `PUT/DELETE /api/users/:id`, `GET /api/roles`, `PUT /api/roles` | Usuarios, cargos, roles y permisos |
| `GET/POST /api/payments`, `PUT/DELETE /api/payments/:id` | Pagos a proveedores / personal |
| `POST /api/attachments`, `GET /api/attachments/:id` | Subida y descarga de facturas y comprobantes de pago |
| `GET /api/audit`, `GET /api/changes`, `GET /api/events` | Historial de cambios y canal SSE en tiempo real |
| `GET /api/comprobantes?obra=<id>&mes=YYYY-MM&tipo=INGRESO`, `GET /api/index` | Consulta indexada por obra / mes / tipo |

En **Configuración → Almacenamiento en nube / base de datos** puede indicar una URL de API externa (ej. `https://almacenes.tuservidor.com`) y forzar la sincronización.

### Opción B — Uso local sin servidor

Abra `index.html` directamente en Chrome/Edge. Los datos se guardan en `localStorage` (`almacenes_cicec_db_v1`).

### Carga de datos reales del Excel

1. Migración del inventario histórico:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .\importador_excel.ps1
   ```
   Genera `importacion_cicec.json`: **430 ítems**, **123 saldos iniciales**, razón social exacta y códigos preservados.
2. En la app use **Importar JSON** → `importacion_cicec.json`. Si el servidor está activo, importe antes del primer arranque o sincronice inmediatamente con **Sincronizar ahora**.
3. En **Configuración → Obras y almacenes** registre los almacenes de cada obra.
4. Catálogo `MATERIAL BASE` (ya integrado en la app):
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .\importador_material_base.ps1
   ```
   Genera `material-base-data.js` (`window.MATERIAL_BASE`: **688 insumos**, **21 grupos**) y `material_base.json`.
5. Catálogo de precios históricos `MATERIALES-ABRIL-2023` (ya integrado en la app):
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .\importador_materiales_abril2023.ps1
   ```
   Genera `materiales-abril-2023-data.js` (`window.MATERIALES_ABRIL_2023`: **6.709 registros**) y `materiales_abril_2023.json`. Las columnas *Estado (E)* y *Clasificación (F)* se ignoran. Los precios son **referenciales de abril 2023**; el precio real se carga manualmente en **Base de datos de ítems → Registro de precios**.

## Reglas de control implementadas

- Todo movimiento afecta el stock **únicamente mediante comprobante** (nunca se edita stock a mano).
- Tipos: `INGRESO`, `SALIDA`, `TRANSFERENCIA`, `DEVOLUCIÓN`, `AJUSTE`.
- Correlativos automáticos por tipo; firmas de entrega y recepción capturadas e impresas.
- Validación de stock insuficiente antes de confirmar salidas, transferencias y devoluciones.
- Kardex automático por ítem y almacén con saldo inicial calculado.
- Codificación automática única para ítems y activos; prevención de duplicados.
- En pedidos: un ítem de `Material Base` o del registro de abril 2023 se vincula por código/nombre al catálogo de almacenes; si no existe, o si se marca `NUEVO` (incluido el pegado desde Excel), se crea automáticamente en la BD con código propio al guardar.
- Origen de pedidos: `OBRA` exige obra solicitante y se lista bajo esa obra; `OFICINA` registra pedidos generales de Oficina Central. El filtro «Todos» muestra el consolidado para oficina/administración.

## Formatos implementados (FOR-ALM-01 … FOR-ALM-12)

| Código | Formato | Estado en la app |
|---|---|---|
| FOR-ALM-01 | Comprobante de ingreso a almacén | Generado e imprimible (con campos opcionales y firmas) |
| FOR-ALM-02 | Comprobante de salida / transferencia | Generado e imprimible |
| FOR-ALM-03 | Acta de recepción en obra/destino | Plantilla imprimible |
| FOR-ALM-04 | **Pedido · Compra · Recepción · Rendición** | Generado e imprimible, enlazado a `MATERIAL BASE` |
| FOR-ALM-05 | Nota de devolución de materiales | Generado e imprimible |
| FOR-ALM-06 | **Ficha de activo / hoja de vida** | Ficha expandible e imprimible con tiempo de vida y mantenimiento |
| FOR-ALM-07 | Orden / registro de mantenimiento | Plantilla imprimible |
| FOR-ALM-08 | Acta de baja de activo | Plantilla imprimible |
| FOR-ALM-09 | Orden / solicitud de compra | Plantilla imprimible |
| FOR-ALM-10 | Rendición de cuentas | Integrada en FOR-ALM-04 + plantilla imprimible |
| FOR-ALM-11 | Kardex por ítem | Generado e imprimible |
| FOR-ALM-12 | Acta de inventario físico y ajuste | Comprobante de ajuste + plantilla imprimible |

Las **12 plantillas en blanco** están en `formatos/formatos.html` (incluyen logotipo, razón social exacta, campos opcionales y la nueva estructura de FOR-ALM-04 y FOR-ALM-06).

### Detalle de los formatos rediseñados

**FOR-ALM-04 — Pedido · Compra · Recepción · Rendición de cuentas**
1. *Pedido de material:* fecha, origen (`Obra` / `Oficina Central`), obra solicitante cuando aplica, responsable, área/prioridad; detalle con origen (`Material Base`, `BD Almacén` o `NUEVO`), código, características, unidad, stock disponible, cantidad solicitada, cantidad a comprar (calculada como `solicitada − stock`), autorizada y recibida.
2. *Compras y rendición:* responsable de compra y C.I., representante de la empresa y C.I., fecha de entrega del dinero, monto, forma de pago, proveedor, precio unitario, pagado por línea, total pagado y saldo/reintegro.
3. *Cierre:* recepción generada como comprobante `ING` con actualización de stock, y 4 firmas (pedido, aprobación, compra/rendición, recepción almacén/obra).

**FOR-ALM-06 — Ficha de activo / hoja de vida**
Identificación (código automático, categoría, marca/modelo, serie/placa), **destino asignado (OBRA / OFICINA / ALMACÉN)** y ubicación, custodio, estado físico/funcional explicado, **tiempo de vida** (años transcurridos, estimados y restantes; horómetro/km actuales y vida estimada; barra de desgaste), **tiempo para el próximo mantenimiento** con alertas, plan de mantenimiento y firma de custodio/conformidad.

## Consideraciones sobre `MATERIAL BASE`

Ver el apartado "Consideraciones sobre MATERIAL BASE" en la respuesta técnica entregada junto con este software; en síntesis:

- `MATERIAL BASE.xlsx` contiene **688 insumos con códigos propios `A1`, `A2`, …** en **21 grupos** (no solapa con los códigos heredados `MC-`, `HER-`, `EPP-`, `AF-`, `ESC-` del inventario CICEC), por lo que se usa como **catálogo de referencia de compras**, no como reemplazo directo del catálogo de almacenes.
- La hoja ya tiene el diseño de **"PEDIDO DE MATERIAL Y RENDICIÓN DE CUENTAS" / "COMPRAS Y RENDICIÓN DE CUENTAS"**; FOR-ALM-04 replica ese formato y agrega validación de stock, codificación automática y generación del comprobante de ingreso.
- 145 insumos no tienen grupo asignado y varias descripciones presentan errores de digitación (`PRODUCROS QUIMICOS`, `MATRIAL DE LIMPIEZA`, `MATRIAL DE BIOSEGURIDAD`, `característics`); conviene depurar el catálogo antes de usarlo como maestro definitivo.
- Se recomienda **un catálogo maestro único** con tabla de equivalencias `código MATERIAL BASE ↔ código almacén`, más control de duplicados por nombre normalizado, y mantener el flujo `pedido → autorización → compra → recepción (ING) → rendición` con fondos y saldo cuadrados.

## Arquitectura modular (fases 1–5 implementadas)

```
server.js                 ← arranque, puerto, estáticos y composición de módulos
server/config.js          ← rutas, puerto, carpeta de obras, límites de adjuntos
server/db.js              ← carga/migración/escritura atómica de la BD
server/auth.js            ← hash scrypt, sesiones y matriz RBAC
server/audit.js           ← registro inmutable de cambios
server/storage.js         ← carpetas físicas por obra y archivos de respaldo
server/realtime.js        ← SSE de cambios en vivo
server/api.js             ← rutas autenticadas
login.html                ← acceso por usuario/rol y cambio de contraseña
index.html                ← shell de la aplicación (módulos por vista)
js/core/                  ← auth.js, api.js, permissions.js
js/modules/               ← obras.js, rendiciones.js, archivos.js, admin.js
```

Ver `../PLAN_DE_ACCION.md` para el esquema completo, la matriz de roles, el árbol de carpetas y las fases 6–7 (migración a PostgreSQL y producción).

## Archivos incluidos

- `login.html`, `index.html`, `styles.css`, `app.js`: acceso y aplicación web.
- `server.js` + `server/`: API autenticada, servidor estático, BD persistente, índices, auditoría, tiempo real y almacenamiento por obra (sin dependencias npm).
- `js/core/`, `js/modules/`: cliente de autenticación/API y módulos de obras, rendiciones, archivos y administración.
- `data/`: BD compartida e índices (creados al ejecutar `server.js`).
- `material-base-data.js`, `material_base.json`, `importador_material_base.ps1`: catálogo MATERIAL BASE.
- `materiales-abril-2023-data.js`, `materiales_abril_2023.json`, `importador_materiales_abril2023.ps1`: catálogo referencial de precios de abril 2023.
- `importador_excel.ps1`, `importacion_cicec.json`: migración del inventario 14° CICEC 2026.
- `assets/Logo ML.jpg`: logotipo institucional.
- `formatos/formatos.html`: 12 formatos en blanco imprimibles.
- `README.md`: esta documentación.

## Despliegue para uso por Internet (oficina + obras)

1. **My Cloud Home Duo:** sirve como **respaldo de documentos** (copias de `data/`, facturas y comprobantes), pero **no ejecuta Node.js ni PostgreSQL ni ofrece HTTPS con dominio propio**, por lo que no puede ser el servidor de la aplicación en tiempo real. Dejar la migración para después de finalizar y probar todas las modificaciones locales (según indicación).
2. Desplegar esta carpeta completa en un servidor con Node.js (Render, Railway, Fly.io o VPS con Nginx + PM2) o en un contenedor Docker, con **volumen persistente** para `data/` y **HTTPS** obligatorio (necesario para que las obras con Internet propio accedan con su usuario y contraseña).
3. Para producción con alto volumen: migrar `data/almacenes-db.json` a **PostgreSQL** conservando las mismas entidades (`users`, `roles`, `obras`, `work_folders`, `audit_log`, `payments`, `attachments`, `items`, `warehouses`, `movements`, `assets`, `orders`, `price_history`) e índices `(obra_id, periodo)`; mover los adjuntos a almacenamiento de objetos y programar respaldos automáticos de BD + archivos.
4. Para obras con conexión intermitente: agregar cola offline (PWA/IndexedDB) que reintente `PUT /api/db` al reconectar; el control de `revision` evita sobrescribir cambios de otra obra.

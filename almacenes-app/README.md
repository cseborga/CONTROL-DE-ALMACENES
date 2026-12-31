# Sistema de Control de Almacenes

**MORALES LARRAZABAL M.L. CONSULTORÍA Y CONSTRUCCIONES S.R.L.**

Plataforma web multiusuario para control de almacén general, oficina y almacenes de obra: catálogo maestro único, pedidos por pasos, rendiciones parciales con respaldos, comprobantes firmados, stock con reservas, auditoría en vivo, carpetas físicas por obra y PDFs autoguardados.

> **Nota sobre RUC/NIT:** la razón social y el logotipo (`assets/Logo ML.jpg`) se mantienen en pantalla, comprobantes, PDFs y formatos en blanco. **No se imprime RUC/NIT** en ningún documento; el campo opcional permanece solo en Configuración.

## Qué incluye esta entrega

### Almacenes y catálogo maestro
- **Dos almacenes base del sistema:** `ALMACÉN GENERAL` y `ALMACÉN OFICINA`, con sus propias carpetas físicas (`data/almacenes/ALMACEN_GENERAL` y `data/almacenes/ALMACEN_OFICINA`). No hay almacenes de demostración ni se crean almacenes manualmente en Configuración.
- **Un almacén por obra:** al registrar una obra (ej. `KOIKA`) se crea automáticamente `ALMACÉN KOIKA` y su árbol de carpetas.
- **Catálogo maestro único (`MC-0001…`):** 6.812 ítems únicos resultantes de unificar por nombre los 6.709 de `MATERIALES-ABRIL-2023` y los 688 de `MATERIAL BASE`. Conserva `A1…` como `baseCode`, los grupos y el precio referencial de abril 2023; el precio vigente se registra manualmente por ítem. Incluye búsqueda y paginación. La antigua vista «Registro de precios · MATERIALES ABRIL 2023» fue eliminada. **El servidor siembra este catálogo en la BD compartida al arrancar** (`server/master-items.js`, idéntico al generador del cliente), de modo que la pestaña «Base de datos de ítems» nunca aparece vacía incluso tras borrar `data/`.
- **«Stock por almacén»:** muestra **únicamente filas con stock > 0** (con o sin filtros), sin interruptor de agotados. Columnas: Almacén, Código, Ítem, Categoría, Unidad, Stock, Reservado, **Disponible (`Stock − Reservado`)**, **En pedido** (compras pendientes por recibir), Mín. y Estado.

### Correlativos por obra y periodo
- Pedidos: `<OBRA>-PED-0001` (secuencia por obra).
- Rendiciones y movimientos: `<PREFIJO>-<OBRA>-YYYYMM-0001`, con prefijos `REN`, `ING`, `SAL`, `TRANS`, `DEV`, `AJU`, `BAJA`.
- Ejemplos: `KOIKA-PED-0001`, `REN-KOIKA-202612-0001`, `ING-KOIKA-202612-0001`.

### Pedidos en 3 pasos (FOR-ALM-04)
1. **Paso 1 · Documento simple por obra:** una o más líneas **exclusivamente del catálogo maestro**, sin importar Excel. Si el material buscado no existe (p. ej. «HOJAS TAMAÑO TABLOIDE»), el propio pedido ofrece **«+ Registrar … en el Catálogo maestro»** / **«+ Nuevo material del catálogo»**: el formulario solicita **nombre, unidad, cantidad, categoría y observaciones (si corresponde)**; `POST /api/items` le asigna el siguiente código `MC-####`, lo guarda atómicamente en la BD compartida (evitando duplicados por nombre) y lo agrega a la línea del pedido, quedando disponible para futuros pedidos de todos los usuarios. El precio vigente se define manualmente en «Precios». Al guardar se reserva stock y se autoguarda el PDF en la carpeta `01_PEDIDOS`.
2. **Paso 2 · Revisión y aprobación:** revisión en Almacén + aprobación de Logística, con designación de comprador/despachador.
3. **Paso 3 · Compra, registro y llegada:** la compra se documenta mediante rendición y el ingreso al almacén de la obra descuenta la reserva y actualiza el stock.

### Ingresos, salidas y bajas
- **INGRESO = compra externa / proveedor:** el desplegable se denomina **«Origen»** y predetermina **«Compra externa / Proveedor»** (`EXTERNAL_PURCHASE`); no es un movimiento entre almacenes. El campo «Proveedor / Procedencia» permite detallar el proveedor y se refleja en el comprobante y PDF como `Origen: Compra externa / Proveedor · <proveedor>`.
- **INGRESO por compra** exige estar ligado a una **Rendición de cuentas** con **código y fecha de compra** (el servidor rechaza cualquier INGRESO sin `rendicionId`, salvo el despacho interno desde el Paso 3).
- En **transferencias** (formulario y comprobante) se muestra **solo el stock del almacén origen**.
- **BAJA de insumo / equipo / maquinaria (FOR-ALM-08)** con almacén origen obligatorio.
- Firmas digitales de entrega y recepción; validación de stock insuficiente; correlativos automáticos.

### Rendiciones parciales y pagos (FOR-ALM-10)
- **Varias rendiciones parciales por pedido autorizado**, con monto entregado, gastos con respaldo (depósitos, facturas, comprobantes), saldo a favor o en contra.
- Los **gastos sin respaldo** requieren justificación y **firma digital de aprobación del Jefe de Logística** (`rendiciones.approve`).
- Cada rendición genera su **PDF FOR-ALM-10** con código y fecha de compra, y crea los pagos asociados vinculados a obra/pedido/rendición.

### Carpetas, PDFs autoguardados y respaldos
- **Sin carga manual en «Carpetas y respaldos»:** al emitir cada documento (pedido, rendición, movimiento, ficha de activo, kardex) el **PDF se autoguarda en la carpeta física correspondiente** del ámbito (obra, Oficina o Almacén General), organizado por mes `YYYY-MM`.
- La vista ofrece **árbol de carpetas, historial por obra/oficina/almacén general, visor PDF en línea y descarga** con enlaces autenticados (`?t=<token>`).
- Los respaldos de gastos se adjuntan desde la rendición (JPG/PNG/WEBP/PDF hasta 10 MB) y quedan archivados en `05_RESPALDOS`.

### Acceso, roles y auditoría en vivo
- `login.html`: usuario personal, cargo y contraseña cifrada (`scrypt` + salt); primer acceso `admin` / `MLAdmin2026!` con **cambio obligatorio**.
- 8 roles predefinidos (Administrador, Jefe de Logística, Almacén General, Almacén de Obra, Compras, Mantenimiento, Auditor, Residente de Obra), permisos y cargos reevaluables, alcance por obra.
- **Auditoría en vivo:** cada cambio registra usuario, rol, obra, fecha, acción y detalle; sincronización inmediata entre sesiones por SSE (`/api/events`) e indicador «● En vivo».
- **«Recargar desde servidor»** (`#btnReloadServer`) en la barra superior; no hay botón de restablecimiento de demo.
- **12 formatos imprimibles** (`FOR-ALM-01` … `FOR-ALM-12`) y plantillas en blanco en `formatos/formatos.html`, todos sin RUC/NIT.

## Cómo ejecutar

### Con base de datos compartida (recomendado: oficina + obras)

Requiere Node.js >= 18 (probado con Node v24):

```powershell
cd almacenes-app
node server.js
```

Abra `http://localhost:3000` e **inicie sesión en `login.html`**. En el primer arranque:

- Usuario: `admin`
- Contraseña temporal: `MLAdmin2026!` (configurable con `ADMIN_INITIAL_PASSWORD`)
- El sistema exige **crear una contraseña personal** antes de entrar (mínimo 8 caracteres, letras y números).

Desde **Usuarios, Roles y Auditoría** el Administrador o el Jefe de Logística crea cada usuario con su cargo, rol, obra(s) asignada(s) y contraseña temporal.

**Dirección de acceso:** `localhost:3000` funciona solo en la máquina del servidor; para obras en la misma red use la IP que muestra la consola (ej. `http://192.168.1.25:3000`). Para acceso por Internet se requiere desplegar `server.js` con HTTPS (ver «Despliegue»). El puerto se cambia con `PORT=8080 node server.js`.

El servidor crea automáticamente:
- `data/almacenes-db.json`: BD persistente compartida (esquema v4: usuarios, roles, obras, almacenes, ítems, pedidos, rendiciones, reservas, movimientos, stock, activos, pagos, adjuntos, auditoría, sesiones y contadores).
- `data/indices-comprobantes.json`: índices de comprobantes por obra y periodo `YYYY-MM`.
- `data/almacenes/ALMACEN_GENERAL/…` y `data/almacenes/ALMACEN_OFICINA/…`: carpetas físicas de los almacenes base.
- `data/obras/<CODIGO>_<OBRA>/…`: carpetas físicas por obra (8 carpetas + subcarpetas y mes `YYYY-MM`), con PDFs y respaldos.

**API autenticada** (enviar `Authorization: Bearer <token>` de `POST /api/auth/login`; también se acepta `?t=<token>` para SSE y visor/descarga de adjuntos):

| Ruta | Uso |
|---|---|
| `POST /api/auth/login`, `POST /api/auth/change-password`, `POST /api/auth/logout`, `GET /api/auth/verify`, `GET /api/auth/me` | Acceso, cambio obligatorio de clave y sesión |
| `GET /api/health` | Estado del servidor, empresa, revisión y totales |
| `GET/PUT /api/db` | Sincronización de la BD (concurrencia optimista por `revision`; entidades atómicas protegidas en el servidor) |
| `GET/POST /api/obras` | Obras, ubicación Maps, creación automática de almacén y carpetas |
| `GET/POST /api/orders` | Pedidos Paso 1, revisión/aprobación Paso 2 y recepción Paso 3 |
| `GET/POST /api/rendiciones` | Rendiciones parciales, respaldos, gastos sin respaldo firmados y PDF FOR-ALM-10 |
| `POST /api/movements` | Movimientos atómicos (`INGRESO`, `SALIDA`, `TRANSFERENCIA`, `DEVOLUCION`, `AJUSTE`, `BAJA`) con numeración por obra/periodo y PDF autoguardado |
| `GET/POST /api/attachments`, `GET /api/attachments/:id` | Subida, visor (`inline`) y descarga (`?download=1`) de respaldos y PDFs autoguardados |
| `GET/POST /api/payments` | Pagos (compatibilidad; los nuevos se generan desde rendiciones) |
| `GET/POST /api/users`, `GET/PUT /api/roles`, `PUT/DELETE /api/users/:id` | Usuarios, cargos, roles y permisos |
| `GET /api/audit`, `GET /api/changes`, `GET /api/events` | Historial de cambios y canal SSE en tiempo real |
| `GET /api/comprobantes?obra=<id>&mes=YYYY-MM&tipo=INGRESO`, `GET /api/index` | Consulta indexada por obra / mes / tipo |

En **Configuración → Almacenamiento en nube / base de datos** puede indicar una URL de API externa y forzar la sincronización.

### Uso local sin servidor

Abra `index.html` directamente en Chrome/Edge. Los datos se guardan en `localStorage` (`almacenes_cicec_db_v1`); para trabajo compartido entre oficina y obras use siempre `server.js`.

### Fuentes de datos integradas
- `material-base-data.js` / `material_base.json`: 688 insumos, 21 grupos, códigos `A1…` conservados como `baseCode`.
- `materiales-abril-2023-data.js` / `materiales_abril_2023.json`: 6.709 registros con precios referenciales de abril 2023 (columnas *Estado* y *Clasificación* ignoradas).
- `importacion_cicec.json` / `importador_excel.ps1`: migración del inventario histórico 14° CICEC 2026.
- Los generadores PowerShell correspondientes (`importador_material_base.ps1`, `importador_materiales_abril2023.ps1`) permiten regenerar los archivos desde los Excel originales.

## Reglas de control implementadas

- Todo movimiento afecta el stock **únicamente mediante comprobante**; nunca se edita stock a mano.
- Tipos: `INGRESO`, `SALIDA`, `TRANSFERENCIA`, `DEVOLUCION`, `AJUSTE`, `BAJA`.
- `Disponible = Stock − Reservado`; «En pedido» muestra compras pendientes de recepción.
- Todo INGRESO por compra requiere rendición codificada con fecha de compra; las transferencias validan y muestran solo stock del origen.
- Numeración correlativa por obra y mes `YYYYMM` para rendiciones y comprobantes; por obra para pedidos.
- Kardex automático por ítem y almacén; codificación automática única para ítems y activos.

## Formatos implementados (FOR-ALM-01 … FOR-ALM-12)

| Código | Formato | Estado en la app |
|---|---|---|
| FOR-ALM-01 | Comprobante de ingreso a almacén | Generado e imprimible (ligado a rendición) |
| FOR-ALM-02 | Comprobante de salida / transferencia | Generado e imprimible (stock en origen) |
| FOR-ALM-03 | Acta de recepción en obra/destino | Plantilla imprimible |
| FOR-ALM-04 | Pedido · Compra · Recepción · Rendición | Pedido en 3 pasos, PDF autoguardado e imprimible |
| FOR-ALM-05 | Nota de devolución de materiales | Generado e imprimible |
| FOR-ALM-06 | Ficha de activo / hoja de vida | Ficha expandible e imprimible con vida útil y mantenimiento |
| FOR-ALM-07 | Orden / registro de mantenimiento | Plantilla imprimible |
| FOR-ALM-08 | Acta de baja de activo | Movimiento `BAJA` con origen obligatorio + plantilla |
| FOR-ALM-09 | Orden / solicitud de compra | Plantilla imprimible |
| FOR-ALM-10 | Rendición de cuentas | Rendiciones parciales con PDF autoguardado, respaldos y firma para gastos sin respaldo |
| FOR-ALM-11 | Kardex por ítem | Generado e imprimible |
| FOR-ALM-12 | Acta de inventario físico y ajuste | Comprobante de ajuste + plantilla imprimible |

Las **12 plantillas en blanco** están en `formatos/formatos.html` (logotipo, razón social exacta, sin RUC/NIT).

## Arquitectura modular

```
server.js                 ← arranque, puerto, estáticos y composición de módulos
server/config.js          ← rutas, puerto, carpeta de datos, límites de adjuntos
server/db.js              ← esquema v4, migración y escritura atómica de la BD
server/master-items.js    ← catálogo maestro unificado (6.812 ítems) sembrado en la BD compartida
server/auth.js            ← hash scrypt, sesiones y matriz RBAC
server/audit.js           ← registro inmutable de cambios
server/storage.js         ← ámbitos, carpetas físicas, PDFs autoguardados y adjuntos
server/realtime.js        ← SSE de cambios en vivo
server/api.js             ← rutas autenticadas, correlativos y movimientos atómicos
login.html                ← acceso por usuario/rol y cambio de contraseña
index.html                ← shell de la aplicación (vistas por módulo)
app.js                    ← estado del cliente y vistas operativas
js/core/pdf.js            ← generador PDF 1.4 (sin dependencias, sin RUC/NIT)
js/core/documents.js      ← generación de PDFs para autoguardado
js/core/{auth,api,permissions}.js
js/modules/{rendiciones,archivos,obras,admin}.js
formatos/formatos.html    ← 12 formatos en blanco
assets/Logo ML.jpg        ← logotipo institucional
```

Ver `../PLAN_DE_ACCION.md` para la matriz de roles, el árbol de carpetas y las fases de nube/producción.

## Despliegue para uso por Internet (oficina + obras)

1. **My Cloud Home Duo:** se usa únicamente como **archivo/respaldo** de `data/`, facturas y comprobantes; **no ejecuta Node.js ni PostgreSQL ni ofrece HTTPS con dominio propio**, por lo que no puede servir la aplicación en tiempo real. La migración a nube queda diferida hasta concluir y probar las modificaciones locales.
2. Desplegar esta carpeta en un servidor con Node.js (Render, Railway, Fly.io o VPS con Nginx + PM2), con **volumen persistente** para `data/` y **HTTPS** obligatorio para el acceso desde obras.
3. Para alto volumen: migrar `data/almacenes-db.json` a **PostgreSQL** conservando las entidades e índices `(obra_id, periodo)`, mover adjuntos a almacenamiento de objetos y programar respaldos automáticos de BD + archivos.
4. Para obras con conexión intermitente: agregar cola offline (PWA/IndexedDB) que reintente `PUT /api/db` al reconectar; `revision` evita sobrescribir cambios de otra obra.

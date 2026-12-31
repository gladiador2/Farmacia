# Conexión a la base de datos PostgreSQL

Farmacia POS usa **PostgreSQL** (base `farmacia`). Hay tres esquemas:

| Esquema | Qué guarda | Cómo se crea |
|---|---|---|
| `pos` | El POS: seguridad, catálogo, lotes e inventario, libro de controlados, comprobantes y ventas | Migraciones `db/pos/` (`corepack pnpm pos:migrar`) |
| `sifen` | Facturación electrónica (motor `lib/sifen`) y los usuarios (`sifen.usuarios`) | Migraciones `db/sifen/` (`corepack pnpm sifen:migrar`) |
| `public` | Vacío: las tablas viejas de la maqueta se retiraron en la T56 | Respaldo en `datos/respaldos/t56-2026-12-23/tablas-public.sql` |

## 1. Variables de entorno

Crear un archivo `.env` en la raíz (no se versiona; ver `.env.example`):

```
DATABASE_URL=postgresql://usuario:contraseña@localhost:5432/farmacia
```

La misma variable la usan el POS (`lib/pos/db.ts`), el motor SIFEN (`lib/sifen/db/pool.ts`) y los scripts.

## 2. Crear o actualizar la base

```bash
corepack pnpm sifen:migrar                 # primero: esquema sifen (el esquema pos usa sifen.usuarios)
corepack pnpm pos:migrar                   # después: esquema pos
corepack pnpm pos:crear-admin --usuario admin --nombre "Nombre Apellido"   # primer administrador (clave temporal)
corepack pnpm pos:catalogo-paraguay        # opcional: 45 medicamentos que se venden en Paraguay, sin stock (se puede repetir)
corepack pnpm pos:semilla-demo             # opcional: 6 artículos y 11 lotes de demostración (solo con el catálogo vacío)
```

- `--verificar` (`pos:verificar-migraciones`, `sifen:verificar-migraciones`) no cambia nada y sale con 1 si hay
  migraciones pendientes. `--base <nombre>` trabaja sobre otra base del mismo servidor (por ejemplo, una copia `_test`).
- Cada migración aplicada queda registrada con su sha256 en `pos.schema_migraciones`. **Una migración aplicada no se
  edita:** los cambios van en un archivo nuevo `db/pos/00NN_*.sql`.
- `pos:migrar` se niega a trabajar sobre un esquema `pos` que ya tiene tablas y no creó él.
- La semilla demo escribe en la base de `DATABASE_URL`: no cargarla en la base de una farmacia en uso.

## 3. Esquema `pos`

| Migración | Tablas |
|---|---|
| `0001_base.sql` | `schema_migraciones`, `ajustes`, `bitacora`; funciones `pos.hoy()` (fecha de Asunción) y `pos.normalizar()` |
| `0002_seguridad.sql` | `roles`, `permisos`, `rol_permisos`, `usuario_roles`, `usuario_permisos`, `perfiles_usuario`, `sesiones`, `autorizaciones` |
| `0003_permisos_iniciales.sql` | Datos: los 23 permisos y los roles administrador, regente, cajero, auxiliar y auditor |
| `0004_catalogo.sql` | `principios_activos`, `articulos`, `articulo_principios`, `presentaciones`, `codigos_barra`; vista `v_articulos_busqueda` |
| `0005_inventario.sql` | `lotes`, `ingresos`, `movimientos_stock`, `libro_controlados`; función `pos.registrar_movimiento`, `pos.verificar_libro`; vista `v_stock_articulos` |
| `0006_comprobantes.sql` | `plantillas_comprobante` (versiones del ticket), `logos_historial` |
| `0007_ventas.sql` | `ventas`, `venta_items`, `venta_pagos`, `recetas`, `devoluciones`, `devolucion_items` |
| `0008_precio_lista.sql` | `presentaciones.precio_lista` (precio de la caja) y `venta_items.descuento_lista` (parte predeterminada del descuento) |
| `0009_reintentos.sql` | `idempotencia` y `hash_pedido` en `ingresos` y `devoluciones`: repetir el mismo pedido no lo registra dos veces |
| `0010_recetas_usadas.sql` | Función `pos.digitos()` (los números de un texto, sin ceros adelante) e índices para buscar en qué ventas se usó una receta; no cambia datos |
| `0011_cajas.sql` | `cajas` (con «Caja 1»), `arqueos`, `arqueo_medios`, `movimientos_caja`; de qué caja sale la plata que se devuelve, y cómo (`ventas.anulacion_caja_id` y `anulacion_reintegro`, `devoluciones.caja_id` y `reintegro`); permisos `caja.operar` y `caja.ver`. No cambia las ventas anteriores: quedan sin caja |
| `0012_sucursales.sql` | `sucursales` (con «Casa central»), `usuario_sucursales` y `sucursal_id` en lo que es de un local: lotes, ingresos, kardex, libro, ventas, devoluciones, cajas, movimientos de caja, autorizaciones y bitácora; vista `v_stock_sucursales`, `pos.verificar_libro(<sucursal>, <artículo>)`; permisos `sucursales.ver_todas` y `sucursales.administrar`. Lo que ya existía queda en la 1; por sí sola no deja crear la segunda |
| `0013_varias_sucursales.sql` | Deja crear más sucursales: el número de lote, el folio y el nombre de la caja se repiten en cada una, y guardar algo sin decir la sucursal pasa a ser un error. No borra datos. Con ella, una versión del programa anterior a las sucursales no puede vender ([DEPLOYMENT.md](./DEPLOYMENT.md) §5). Mientras haya una sola se deshace con `pendientes/deshacer_0013.sql` |

Los usuarios viven en `sifen.usuarios` (lo comparten el POS y el motor); sus roles y permisos, en el esquema `pos`.

### Reglas que impone la base

- **El stock solo cambia por `pos.registrar_movimiento(tipo, lote_id, cantidad, usuario_id, …)`.** Los triggers
  rechazan escribir `pos.lotes.saldo` o insertar en `pos.movimientos_stock` por otro camino, y la restricción
  `lotes_saldo_no_negativo` impide vender de más.
- **Registros que no se borran ni se corrigen:** `movimientos_stock`, `libro_controlados`, `bitacora`, `recetas` y
  `logos_historial` solo aceptan filas nuevas (UPDATE, DELETE y TRUNCATE dan error); un lote no se borra; una versión
  de la plantilla del ticket no cambia (se crea otra). Para corregir un error se registra un movimiento que lo revierte.
- **Libro de controlados:** `registrar_movimiento` escribe un folio por cada movimiento de un artículo controlado, con
  un hash encadenado. `SELECT * FROM pos.verificar_libro(<articulo_id>)` no devuelve filas si el libro de ese artículo
  está íntegro; «Verificar todo» en la pantalla del libro (`GET /api/farmacia/libro/verificar`) recorre todos.
- **Arqueos:** un arqueo abierto solo se puede cerrar, y a uno cerrado no le entra nada. Un movimiento de caja no se edita ni
  se borra; lo único que cambia, una sola vez, es el arqueo de uno que se confirmó con la caja cerrada (`arqueo_id` NULL),
  cuando se vuelve a abrir. Lo que tiene que haber es `arqueos.fondo_inicial` más la suma de `movimientos_caja.monto`.
- **Controlados coherentes:** `condicion_venta` y `es_controlado` van juntos, un controlado siempre controla lote, y
  `es_controlado` o `controla_lote` no cambian con stock.

### Reglas para el código

- Toda consulta califica el esquema (`pos.ventas`, `sifen.usuarios`): `sifen.lotes` existe y es otra cosa (lotes de
  envío a SIFEN). Lo controla la prueba `lib/pos/pruebas/sql-calificado.test.ts`.
- Siempre consultas parametrizadas (`$1`, `$2`). El acceso pasa por `consultar` y `enTransaccion` de `lib/pos/db.ts`;
  `traducirErrorPg` convierte los errores de PostgreSQL en códigos de la API (`STOCK_INSUFICIENTE`, `CONFLICTO`, …).
- Bloqueos: tomar el `FOR UPDATE` en una sentencia y leer lo demás en otra (en READ COMMITTED, las subconsultas de la
  sentencia que esperó el bloqueo no ven lo que se confirmó mientras tanto). Orden único: artículos y después lotes,
  cada grupo por `id`.
- Las tablas `sifen.*` se modifican solo por el motor (la API `/api/sifen` o `lib/sifen/pos-puente.ts`).

## 4. Pruebas sobre bases temporales

Ninguna prueba toca la base `farmacia`: cada corredor crea su base `_test` desde `template0` y la borra al terminar.

| Comando | Base temporal |
|---|---|
| `corepack pnpm test` | `farmacia_pos_test` y, con dos sucursales, `farmacia_pos_sucursales_test` |
| `corepack pnpm test:e2e` | `farmacia_e2e_test` |
| `corepack pnpm sifen:prueba` / `sifen:prueba:next` | `farmacia_sifen_test` |

Fuera de esas, no tocar otras bases del servidor.

## 5. Esquema `public` (vacío)

Las tablas de la maqueta (`producto`, `lote`, `kardex_entry`, `purchase_entry`, `sifen_document`), sus archivos
(`db/schema.sql`, `db/seed.sql`, `db/reset-and-seed.sql`, `lib/db.ts`) y las rutas `GET /api/products`, `/api/kardex`,
`/api/purchases` y `/api/sifens` se retiraron en la T56 (2026-12-23). El respaldo (volcado de las tablas y copia de los
archivos) está en `datos/respaldos/t56-2026-12-23/`, con un `LEEME.txt` que explica cómo restaurarlo.

### Datos de prueba

`corepack pnpm pos:datos-prueba` (exige `SIFEN_SIMULADO=true`; aditivo) configura SIFEN simulado con la empresa de
prueba si SIFEN está vacío, crea `demo_regente`, `demo_cajero`, `demo_auxiliar` y `demo_auditor` con clave temporal
(se muestra una vez y se cambia al entrar) y carga la semilla demo si no hay artículos. En `farmacia` se cargaron el
2026-12-23. Kardex, libro y bitácora no se borran: para la operación real hay que recrear la base.

## 6. Esquema `sifen`

Las tablas del motor (`emisor`, `establecimientos`, `puntos_expedicion`, `timbrados`, `numeraciones`, `certificados`,
`csc`, `documentos`, `eventos`, `lotes`, `configuracion`, `usuarios`, etc.) se crean con `corepack pnpm sifen:migrar`.
El motor usa su propio pool con `search_path=sifen,public`. Detalle en [docs/SIFEN.md](./docs/SIFEN.md).

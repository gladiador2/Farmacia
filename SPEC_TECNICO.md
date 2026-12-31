# SPEC_TECNICO — Lotes FEFO, farmacia y controlados, seguridad y comprobantes

**Fecha:** 2026-12-20 · **Estado:** especificación (nada implementado todavía).
**Lector:** el agente que implementará las tareas de la sección 13, una por vez, y quien revise su trabajo.
**Relación con `PLAN.md`:** este documento detalla y reemplaza las fases 8 (emitir al cobrar), 9 (pantallas de
configuración SIFEN), 10 (anulaciones y devoluciones) y 11 (autenticación) de `PLAN.md`. Las fases 12 y 13 siguen igual.

Índice: 0 Reglas · 1 Decisiones · 2 Estado actual · 3 Arquitectura · 4 Migraciones · 5 Lotes y FEFO ·
6 Farmacia y controlados · 7 Seguridad · 8 Comprobantes y factura electrónica · 9 API · 10 Pruebas ·
11 Archivos · 12 Riesgos · 13 Tareas · 14 Fuera de alcance

---

## 0. Reglas para el agente (no negociables)

1. Leer antes de empezar: `CLAUDE.md`, `PROGRAMMING-RULES.md`, `AGENTS.md`, `lib/sifen/LEEME.md` y, para Next.js 16, la
   guía que corresponda en `node_modules/next/dist/docs/` (en esta versión `middleware.ts` se llama **`proxy.ts`**:
   `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md`).
2. **Una tarea por vez** (sección 13), en orden. No empezar la siguiente si la verificación de la actual falla.
3. **Bases de datos:** solo `farmacia` y copias temporales cuyo nombre termina en `_test`. Las pruebas crean y borran su
   propia base (los scripts lo hacen solos). Nunca tocar otras bases del servidor (`cbaApp`, `karu_db`, `sifen_*`, …).
4. **Nada destructivo sin confirmación del usuario:** ningún `DROP`, `TRUNCATE` ni `DELETE` masivo sobre `farmacia`.
   Las migraciones de este documento solo crean objetos (son aditivas).
5. **Una migración aplicada no se edita nunca:** cualquier cambio va en un archivo nuevo (`db/pos/00NN_*.sql`).
6. **Todo SQL del POS califica el esquema** (`pos.lotes`, `sifen.usuarios`). El pool compartido usa
   `search_path=sifen,public` y **`sifen.lotes` existe** (son lotes de envío a SIFEN). Un `FROM lotes` sin esquema
   lee la tabla equivocada sin dar error. La prueba de la tarea T53 lo controla.
7. **Consultas parametrizadas siempre** (`$1`, `$2`, …). Nunca interpolar datos del usuario en SQL.
8. **Precios, impuestos, lotes y permisos se deciden en el servidor.** El navegador propone; el servidor valida y
   calcula de nuevo con los datos de la base.
9. TypeScript estricto, **sin `any`**, sin `@ts-ignore`, mensajes de error en español.
10. **Código que corre en `node --test`** (todo `lib/` salvo componentes):
    - imports relativos **con extensión `.ts`** (no `@/…`: Node no conoce ese alias);
    - `import type` para los tipos;
    - sin `enum`, `namespace` ni propiedades en parámetros del constructor (`constructor(readonly x)`): Node solo
      quita tipos;
    - sin `server-only` ni `next/*` dentro de `lib/`. Los handlers usan `Request` y `Response` estándar.
11. Estilo farmacia en código nuevo: sin punto y coma, comillas simples, archivos en kebab-case. `lib/sifen/` conserva su
    estilo (punto y coma, imports `.ts`). Cada cambio en un archivo copiado de BackendApp se marca
    `// ADAPTADO para farmacia: …`. Si el archivo todavía no está en el mapa `ADAPTADOS` de
    `scripts/sifen-comparar-origen.mjs` (`rutas/index.ts`, por ejemplo, ya está), se agrega con el sha256 de su
    original (sección 8.6) y se anota en `lib/sifen/LEEME.md`.
12. No diseñar interfaces: los componentes se cablean con las clases que ya existen en `pos-workspace.module.css`; el
    diseño visual lo hace otro modelo. Este documento define comportamiento, datos y estados.
13. Verificación mínima de cada tarea:
    - `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json`
    - `corepack pnpm test`
    - si tocó `lib/sifen`: `corepack pnpm sifen:tipos` y `corepack pnpm sifen:prueba`
14. No commitear salvo que el usuario lo pida (mensajes en español, modo imperativo). Nunca commitear `.env`, `.p12` ni
    `datos/`.

---

## 1. Decisiones de arquitectura

| # | Decisión | Por qué |
|---|---|---|
| D1 | Esquema nuevo **`pos`** con migrador propio (`scripts/pos-migrar.mjs`, carpeta `db/pos/`). Las tablas actuales de `public` no se tocan y se retiran al final, con confirmación (T56). | Las tablas de `public` no sirven para lo pedido: fechas en texto, kardex sin artículo ni lote, sin tablas de venta. Además, `db/reset-and-seed.sql` hace `DROP SCHEMA public CASCADE`. |
| D2 | La identidad vive en **`sifen.usuarios`**, que ya existe. Los roles y permisos granulares van en `pos`. | Esa tabla ya tiene bloqueo por intentos (`intentos_fallidos`, `bloqueado_hasta`), `version_sesion` y `debe_cambiar_clave`. Y el motor SIFEN ya une `usuarios` para mostrar quién emitió o anuló (`lib/sifen/repositorios/{documentos,historial,eventos,auditoria}.ts`). |
| D3 | **Sesiones guardadas en el servidor** (`pos.sesiones`): token aleatorio y solo su SHA-256 en la base. Expiran por tiempo total y por inactividad. Cookie `httpOnly` con `SameSite=Strict`. | karu firma un token sin estado (HMAC, 14 h). Así no se puede revocar una sesión ni medir la inactividad, y las dos cosas se piden. |
| D4 | **Todo movimiento de stock pasa por la función SQL `pos.registrar_movimiento`**. Bloquea primero el artículo y después el lote, actualiza el saldo, escribe el kardex y, si el artículo es controlado, el libro con cadena de hash. Unos triggers impiden escribir saldos, kardex o libro por otro camino. | Así el stock, el kardex y el libro no se desincronizan aunque un código nuevo se olvide de algo. El orden fijo de bloqueo evita interbloqueos. |
| D5 | **Un lote por línea de venta.** El navegador sugiere el lote por FEFO y parte la línea si un lote no alcanza; el servidor lo valida. Vender otro lote es un **cambio de lote**: pide el permiso `ventas.cambiar_lote` o una autorización de supervisor, y un motivo. | El selector es por ítem. Así cada línea de la factura lleva su lote y vencimiento (grupo `gRasMerc` de SIFEN), y la reversión es exacta. |
| D6 | **La venta, el descuento de stock, el libro y la factura electrónica se crean en una sola transacción.** Se usa `emitirEnTransaccion(cliente, …)` del motor, que ya existe (`lib/sifen/nucleo/emision.ts:199`). El envío a SIFEN sigue por la cola. | No pueden quedar ventas con stock descontado y sin factura, ni facturas sin venta. |
| D7 | La **anulación de una venta con factura** espera a que la cancelación quede registrada en SIFEN. Un conciliador la termina. La **devolución** es una saga idempotente: borrador, nota de crédito, confirmación. | La cancelación es un evento asíncrono. La nota de crédito del motor abre su propia transacción. |
| D8 | **Copia histórica de cada venta:** se guardan con la venta los ítems con precio, IVA y lote, y los datos del emisor. La plantilla del ticket tiene versiones que no se modifican; los logos se archivan por SHA-256. El KuDE histórico se rehace desde el XML firmado con el logo y el formato de ese momento. | Una reimpresión debe salir igual aunque cambien los precios, el IVA, la plantilla o el logo. karu no lo hace: genera el KuDE con el logo de hoy (`src/app/api/fe/[id]/kude/route.ts:14-31`). |
| D9 | **Los handlers HTTP viven en `lib/<módulo>/rutas.ts`** con `Request`/`Response` estándar. Cada `app/api/**/route.ts` solo los reexporta. | Así se prueban con `node --test`, sin Next, incluida la matriz de respuestas 401/403. |
| D10 | Pruebas con `node:test` sobre una base temporal `farmacia_pos_test`, creada desde `template0` y borrada al final. E2E con Playwright y el Chrome instalado, como karu (`channel: 'chrome'`). | Hoy `corepack pnpm test` escribe en la base real (ver 2.1). |
| D11 | De karu se adaptan **patrones**, no código. Sí: envoltorio de rutas con 401/403, aviso global de sesión vencida, guarda de pantallas, modelo de personalización del ticket en «renglones», cálculo de IVA de la NT 13, pestañas de configuración de factura electrónica y E2E con base propia. No: Prisma, el login solo con PIN ni la matriz fija por rol. | farmacia usa `pg` con migraciones SQL y necesita permisos por usuario. |

**Correspondencia de cada pedido con secciones, tareas y pruebas**

| Pedido | Secciones | Tareas | Pruebas clave |
|---|---|---|---|
| 1. Selector de lote FEFO, bloqueo de vencidos y cuarentena, descuento transaccional, reversión exacta | 4 (0005, 0007), 5 | T23–T27, T37, T40–T47 | U-FEFO-*, I-VEN-*, I-CON-*, I-ANU-*, E2E-FEFO, E2E-LOTE |
| 2. Farmacia y controlados (flag, búsqueda, fraccionamiento, receta, libro, alertas, cadena de frío) | 4 (0004, 0005, 0007), 6 | T18–T22, T25–T27, T38–T39, T49–T50 | U-REC-*, U-VTO-*, I-LIB-*, E2E-CTRL |
| 3. Seguridad (usuarios, roles, permisos, login, expiración, guardas) | 4 (0002, 0003), 7 | T05–T17 | U-AUTH-*, I-SES-*, I-ACC-*, E2E-ACC |
| 4. Comprobantes y factura electrónica (ticket, KuDE, parámetros, IVA por ítem, copia histórica) | 4 (0006), 8 | T28–T35 | U-IVA-*, U-TCK-*, I-SNAP-*, E2E-COMP |
| 5. Plan de pruebas | 10 | T01–T02, T43, T51–T53 | todas |

---

## 2. Estado actual (hallazgos)

### 2.1 farmacia

| Hallazgo | Dónde | Consecuencia |
|---|---|---|
| La capa de datos usa un solo `pg.Client`: no hay pool ni transacciones | `lib/db.ts:21-37` | No sirve para ventas concurrentes. Se reemplaza por el pool del motor (`lib/sifen/db/pool.ts`: `pool`, `consultar`, `conTransaccion`). |
| `getProducts()` no trae lotes ni presentaciones; la grilla desactiva «Agregar» en farmacia si no hay lotes | `lib/db.ts:121-127`, `components/pos-workspace.tsx:67,77` | Con datos de la base, **los productos de farmacia no se pueden vender**. |
| El FEFO está solo en la tarjeta del catálogo, del lado del navegador y sin permisos | `components/pos-workspace.tsx:58-84` | Hay que pasarlo a la línea del carrito y validarlo en el servidor. |
| `finishSale` fabrica el CDC y descuenta stock solo en memoria | `components/pos-workspace.tsx:311` | No hay venta persistida, kardex ni factura real. |
| Sin tablas de venta. `kardex_entry` no tiene artículo ni lote; fechas en `TEXT` | `db/schema.sql:21-47` | Se crea el esquema `pos` (D1). |
| El formulario de productos «Guarda en JSON» (estado de React). Si falta lote, crea uno que vence hoy | `components/pos-modules.tsx:76,86` | Hay que persistir y no inventar lotes. |
| Condición de venta: solo `'Venta libre' \| 'Bajo receta' \| 'Controlado'`; no existe `es_controlado` | `lib/pos-types.ts:42` | Nuevo modelo (sección 6). |
| IVA solo `10 \| 5 \| 0`; el carrito calcula el IVA en el navegador | `lib/pos-types.ts:1`, `components/pos-workspace.tsx:87-90` | Faltan exonerado y gravado parcial; no hay copia histórica. |
| Nombre, RUC y logo del negocio solo en estado de React | `components/pos-personalization.tsx` | Deben salir del emisor SIFEN y del logo guardado. |
| Sin usuarios. `/api/sifen` acepta pedidos locales y sus capacidades no controlan nada; `/api/products`, `/api/kardex`, `/api/purchases` y `/api/sifens` no tienen ninguna protección | `lib/sifen/seguridad/requerirCapacidad.ts:9-14`, `lib/sifen/seguridad/autenticar.ts:10-12,43-64`, `app/api/*/route.ts` | Sección 7. |
| **`corepack pnpm test` corre `lib/db.test.ts` contra `DATABASE_URL` (la base real) e inserta productos de prueba** | `package.json:10`, `lib/db.test.ts:11-32` | Viola la regla de bases `_test`. Se corrige en T02. |
| `db/reset-and-seed.sql` empieza con `DROP SCHEMA public CASCADE` | `db/reset-and-seed.sql:2` | Destructivo; se retira en T56 (con confirmación). |

**Lo que ya sirve del motor SIFEN:**

- `emitirEnTransaccion(c: PoolClient, …)` emite dentro de una transacción ajena (`lib/sifen/nucleo/emision.ts:199-277`).
  `pedidoMinimo` no se exporta (`lib/sifen/servicios/documentos.ts:288-303`): se replica en un archivo nuevo (T30).
- `despertarCola()` (`lib/sifen/nucleo/cola.ts:34`), `esperarResultado()` (`lib/sifen/nucleo/emision.ts:417`) y
  `obtenerResumen()` (`lib/sifen/servicios/documentos.ts:169`).
- Eventos:
  - `cancelarDocumento` (`lib/sifen/nucleo/eventos.ts:175`): plazo de 48 h; falla si la factura tiene notas de crédito
    activas.
  - `nominarDocumento` (`:252`).
  - `inutilizarNumeros` (`:329`): acepta documentos `rechazado`.
- Ajustes de sesión ya presentes en el motor: `seguridad.sesionHoras` (8), `seguridad.maxIntentosLogin` (5) y
  `seguridad.bloqueoMinutos` (15) (`lib/sifen/config/configuracion.ts:31-33,75-77`). Se leen con `leerConfig()` /
  `leerTodaConfig()`.
- Logo del KuDE: uno solo, en `sifen.archivos` (`db/sifen/0001_esquema_inicial.sql:115-126`). Se lee con
  `obtenerArchivo(pool, 'logo')`, que devuelve `{ tipoMime, contenido, sha256 }`. `generarKude()` siempre usa el logo
  actual (`lib/sifen/kude/kude.ts:26-49`).
- **Límites del ítem mínimo** (`lib/sifen/domain/esquemas.ts:138-147`, `lib/sifen/completado/documento.ts:34-38,121-133`):
  - solo `iva: 10|5|0`;
  - no lleva lote ni vencimiento.

  La librería `facturacionelectronicapy-xmlgen` sí acepta `items[].lote`, `items[].vencimiento`, `ivaTipo` 1–4 e
  `ivaProporcion`. Ver `node_modules/.pnpm/facturacionelectronicapy-xmlgen@1.0.283/…/jsonDteItem.service.js:94-101,
  309-427,446-452`, grupo E8.4 `gRasMerc`: `dNumLote` y `dVencMerc`.
- **La nota de crédito agrupa por `codigo`** los ítems de la factura (`lib/sifen/completado/notaCredito.ts:39-57`). Por
  eso cada presentación debe tener su propio código de ítem (`presentaciones.codigo_item`). Varias líneas del mismo
  código (lotes distintos) se suman; el POS reparte la devolución por lote con sus propios registros.

### 2.2 karuRestaureante (solo lectura)

| Qué | Dónde | Qué se adapta |
|---|---|---|
| Sesión | `src/server/auth.ts:10-15,52-71,83-91,121-128`, `src/app/api/login/route.ts:28-70` | PIN + cookie HMAC de 14 h. Rol releído de la base en cada pedido. Bloqueo de 5 intentos por 5 min. `con(regla, handler)` responde 401/403. → **Se adapta:** releer permisos en cada pedido, el envoltorio de rutas y el bloqueo. **Cambia:** usuario + clave, sesión guardada en el servidor, permisos por usuario. |
| Matriz fija por rol | `src/lib/permissions.ts:18-48` | → Se reemplaza por roles más excepciones por usuario. |
| Sesión vencida en el navegador | `src/lib/repo.ts:54-60`, `src/store/index.tsx:287-291` | Un 401 dispara el evento global `karu:sin-sesion` y vuelve a la pantalla de entrada. → Igual: `farmacia:sesion-terminada`. |
| Guarda de pantalla | `src/components/shell/GuardRol.tsx:20-40` | → `pos-requiere-permiso.tsx`. |
| Personalización del ticket | `prisma/schema.prisma:266-296`, `src/lib/ticketsTermicos.ts:9-19,80-163,235-308`, `src/lib/admin.ts:191-248`, `src/components/admin/PersonalizarTicket.tsx` | Encabezado y mensaje final libres, interruptores «mostrar…». En factura electrónica, cliente y fecha no se pueden ocultar. Renglones independientes de React. → Se adapta, sumando lote, vencimiento, principio activo, condición de venta y cadena de frío, y con **versiones**. |
| Logo para la térmica | `prisma/schema.prisma:300-309`, `src/server/logo.ts` | Mapa de bits de 1 bit para ESC/POS. → Futuro (impresión ESC/POS fuera de alcance). |
| IVA por producto con copia en la línea | `prisma/schema.prisma:119-122,204-208`, `src/lib/impuestos.ts` | `ivaTipo`/`ivaTasa`/`ivaBase`, base gravada según NT 13 y descuento global repartido. → Se porta tal cual a `lib/comprobantes/impuestos.ts`. |
| Datos del emisor en el ticket | `src/server/ajustes.ts:11-28` | → Igual, pero copiados en cada venta. |
| Pestañas de factura electrónica | `src/components/facturacion/Pestana{General,Empresa,Timbrados,Certificado,Documentos}.tsx`, `src/lib/configSifen.ts` | → Pantalla de la fase 9 sobre `/api/sifen/configuracion/*` (el motor de farmacia ya valida todo). |
| E2E | `playwright.config.ts`, `tests/e2e/preparar-base.ts`, `tests/e2e/acceso.spec.ts` | Base propia, build en otro puerto, Chrome del sistema, matriz 401/403 por rol. → Igual. |

---

## 3. Arquitectura objetivo

```
Navegador (componentes pos-*.tsx)
  │  lib/api-cliente.ts (envoltorio {ok,data}|{ok,error}; 401 → evento farmacia:sesion-terminada)
  ▼
proxy.ts ── sin cookie: páginas → /login ; /api/* → 401   (chequeo optimista, no reemplaza al de cada ruta)
  ▼
app/api/**/route.ts ── solo reexporta ──► lib/<módulo>/rutas.ts
                                             │ conPermiso(regla, manejador)   lib/auth/guardas.ts
                                             ▼
                        lib/ventas · lib/inventario · lib/catalogo · lib/farmacia · lib/comprobantes · lib/auth
                                             │                                   │
                                             ▼                                   ▼
                              pos.registrar_movimiento (SQL)        lib/sifen/pos-puente.ts (único punto de
                              pool compartido lib/sifen/db/pool.ts   integración con el motor SIFEN)
                                             ▼
                              PostgreSQL `farmacia`: esquemas pos · sifen · (public legado)
```

**Flujo de cobro (`POST /api/ventas`)** — una transacción:

```
 1 conPermiso('ventas.crear') → sesión con permisos
 2 validar cuerpo (zod)                                   lib/ventas/esquemas.ts
 3 BEGIN; SET LOCAL lock_timeout='5s', statement_timeout='20s'
 4 pg_advisory_xact_lock(hashtextextended(idempotencia,0)); si ya existe la venta → devolverla
 5 cargar presentaciones + artículos; SELECT … FROM pos.articulos WHERE id = ANY($1) ORDER BY id FOR UPDATE
 6 cargar todos los lotes de esos artículos; SELECT … FROM pos.lotes WHERE id = ANY($1) ORDER BY id FOR UPDATE
 7 por línea: lote del artículo, vendible (estado/vencimiento), saldo; FEFO → ¿cambio de lote? → permiso o autorización
 8 recetas y dispensa de controlados → permiso o autorización (regente)
 9 precios e IVA desde la base; descuentos → permiso; liquidar() ; pagos suman el total
10 INSERT recetas, INSERT pos.ventas (con plantilla vigente, logo archivado, copia del emisor)
11 por línea (ordenadas por articulo_id, lote_id): pos.registrar_movimiento('venta', …) → INSERT pos.venta_items
12 marcar autorizaciones usadas (UPDATE … WHERE usada_en IS NULL RETURNING; si falta alguna → error)
13 si ventas.emitirFactura: emitirFacturaEnTransaccion(c, ventaADocumentoMinimo(…), actor) → UPDATE documento_id
14 COMMIT
15 despertarCola(); esperar hasta N s el veredicto; responder ResultadoVenta
```

Si algo falla entre 3 y 14, **se revierte todo**: stock, libro, autorizaciones, venta y número de factura.

---

## 4. Modelo de datos y migraciones

**Migrador:** `scripts/pos-migrar.mjs` es una copia de `scripts/sifen-migrar.mjs` con estos cambios:

- `ESQUEMA = 'pos'`, `CARPETA_MIGRACIONES = db/pos`, `CLAVE_BLOQUEO = 727274102`.
- Mensajes que mencionan `pos:migrar`.
- Durante cada migración, `SET LOCAL search_path TO pos, sifen, public`.
- **Exige antes `sifen.schema_migraciones`.** Si no existe, falla con «Corré `corepack pnpm sifen:migrar` primero».

Sigue aplicando cada archivo en una transacción, registrando su sha256 y negándose a tocar un esquema `pos` ajeno.
Acepta `--verificar` y `--base <nombre>`.

Las migraciones nombran todo con su esquema. Convenciones, las de `db/sifen`:

- tablas en plural;
- PK `integer GENERATED ALWAYS AS IDENTITY`;
- enumerados como `text` + `CHECK`;
- marcas de tiempo `timestamptz`;
- guaraníes en `integer`;
- funciones con `SET search_path = pg_catalog`.

### 4.1 `db/pos/0001_base.sql`

```sql
-- 0001 · Base del esquema pos: funciones comunes, ajustes y bitácora.
CREATE FUNCTION pos.solo_agregar() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'La tabla %.% no admite %', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE FUNCTION pos.fijar_actualizado_en() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    NEW.actualizado_en := now();
    RETURN NEW;
END;
$$;

-- Minúsculas sin tildes. Primero quita las tildes (mayúsculas y minúsculas: 48 caracteres de cada lado) y después pasa
-- a minúsculas. Así no depende de la colación de la base: con colación "C", lower() solo cambia letras ASCII.
-- La misma regla en JS: lib/catalogo/busqueda.ts normalizar().
CREATE FUNCTION pos.normalizar(t text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
    SELECT lower(translate(coalesce(t, ''),
        'áàäâãéèëêíìïîóòöôõúùüûñçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇ',
        'aaaaaeeeeiiiiooooouuuuncAAAAAEEEEIIIIOOOOOUUUUNC'))
$$;

-- «Hoy» en Paraguay: los vencimientos se comparan con esta fecha.
CREATE FUNCTION pos.hoy() RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
    SELECT (now() AT TIME ZONE 'America/Asuncion')::date
$$;

-- Solo los valores cambiados; los por defecto viven en lib/pos/ajustes.ts.
CREATE TABLE pos.ajustes (
    clave            text PRIMARY KEY,
    valor            jsonb NOT NULL,
    actualizado_por  integer REFERENCES sifen.usuarios (id) ON DELETE SET NULL,
    actualizado_en   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ajustes_clave_formato CHECK (clave ~ '^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$')
);
CREATE TRIGGER ajustes_actualizado_en BEFORE UPDATE ON pos.ajustes
    FOR EACH ROW EXECUTE FUNCTION pos.fijar_actualizado_en();

CREATE TABLE pos.bitacora (
    id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    accion      text NOT NULL,                 -- 'sesion.iniciar', 'venta.anular', 'lote.cambiar_estado', ...
    exito       boolean NOT NULL DEFAULT true,
    usuario_id  integer REFERENCES sifen.usuarios (id),
    entidad     text,
    entidad_id  text,
    detalle     jsonb,                         -- nunca claves, tokens ni datos de pacientes
    ip          text,
    creado_en   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT bitacora_accion_formato CHECK (accion ~ '^[a-z_]+(\.[a-z_]+)+$')
);
CREATE INDEX bitacora_creado_en_idx ON pos.bitacora (creado_en DESC);
CREATE INDEX bitacora_usuario_idx ON pos.bitacora (usuario_id, creado_en DESC) WHERE usuario_id IS NOT NULL;
CREATE TRIGGER bitacora_solo_agregar BEFORE UPDATE OR DELETE ON pos.bitacora
    FOR EACH ROW EXECUTE FUNCTION pos.solo_agregar();
CREATE TRIGGER bitacora_sin_vaciar BEFORE TRUNCATE ON pos.bitacora
    FOR EACH STATEMENT EXECUTE FUNCTION pos.solo_agregar();
```

### 4.2 `db/pos/0002_seguridad.sql`

```sql
-- 0002 · Permisos, roles, sesiones y autorizaciones. Los usuarios son sifen.usuarios (ya existe).
CREATE TABLE pos.permisos (
    codigo       text PRIMARY KEY,
    modulo       text NOT NULL,
    descripcion  text NOT NULL,
    CONSTRAINT permisos_codigo_formato CHECK (codigo ~ '^[a-z_]+(\.[a-z_]+)+$')
);

CREATE TABLE pos.roles (
    id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    codigo       text NOT NULL,
    nombre       text NOT NULL,
    descripcion  text,
    es_sistema   boolean NOT NULL DEFAULT false,        -- los de fábrica no se borran ni cambian de código
    creado_en    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT roles_codigo_unico UNIQUE (codigo),
    CONSTRAINT roles_codigo_formato CHECK (codigo ~ '^[a-z_]{3,40}$'),
    CONSTRAINT roles_nombre_largo CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 80)
);

CREATE TABLE pos.rol_permisos (
    rol_id   integer NOT NULL REFERENCES pos.roles (id) ON DELETE CASCADE,
    permiso  text NOT NULL REFERENCES pos.permisos (codigo) ON DELETE CASCADE,
    PRIMARY KEY (rol_id, permiso)
);

CREATE TABLE pos.usuario_roles (
    usuario_id  integer NOT NULL REFERENCES sifen.usuarios (id) ON DELETE CASCADE,
    rol_id      integer NOT NULL REFERENCES pos.roles (id),
    PRIMARY KEY (usuario_id, rol_id)
);

-- Excepciones por usuario: concedido = true suma un permiso; false lo quita aunque un rol lo dé.
CREATE TABLE pos.usuario_permisos (
    usuario_id  integer NOT NULL REFERENCES sifen.usuarios (id) ON DELETE CASCADE,
    permiso     text NOT NULL REFERENCES pos.permisos (codigo) ON DELETE CASCADE,
    concedido   boolean NOT NULL,
    PRIMARY KEY (usuario_id, permiso)
);

CREATE TABLE pos.perfiles_usuario (
    usuario_id            integer PRIMARY KEY REFERENCES sifen.usuarios (id) ON DELETE CASCADE,
    documento             text,
    registro_profesional  text,                 -- matrícula del farmacéutico (va al libro de controlados)
    cargo                 text
);

CREATE TABLE pos.sesiones (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    token_hash           char(64) NOT NULL,     -- sha256 hex del token de la cookie (el token no se guarda)
    usuario_id           integer NOT NULL REFERENCES sifen.usuarios (id) ON DELETE CASCADE,
    version_sesion       integer NOT NULL,      -- copia de sifen.usuarios.version_sesion al entrar
    creada_en            timestamptz NOT NULL DEFAULT now(),
    expira_en            timestamptz NOT NULL,  -- vencimiento absoluto (seguridad.sesionHoras del motor)
    ultima_actividad_en  timestamptz NOT NULL DEFAULT now(),
    inactividad_minutos  integer NOT NULL,      -- copia de sesion.inactividadMinutos al entrar
    solo_cambio_clave    boolean NOT NULL DEFAULT false,
    ip                   text,
    agente               text,
    revocada_en          timestamptz,
    motivo_revocacion    text,
    CONSTRAINT sesiones_token_unico UNIQUE (token_hash),
    CONSTRAINT sesiones_token_formato CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    CONSTRAINT sesiones_expira_despues CHECK (expira_en > creada_en),
    CONSTRAINT sesiones_inactividad_valida CHECK (inactividad_minutos BETWEEN 1 AND 1440),
    CONSTRAINT sesiones_motivo_valido CHECK (motivo_revocacion IS NULL OR motivo_revocacion IN
        ('salida', 'expirada', 'inactividad', 'clave_cambiada', 'usuario_desactivado', 'administrador')),
    CONSTRAINT sesiones_revocada_con_motivo CHECK ((revocada_en IS NULL) = (motivo_revocacion IS NULL))
);
CREATE INDEX sesiones_usuario_activas_idx ON pos.sesiones (usuario_id) WHERE revocada_en IS NULL;

-- Autorización de un supervisor (regente) para una sola venta: dispensar un controlado o cambiar de lote.
CREATE TABLE pos.autorizaciones (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    permiso         text NOT NULL REFERENCES pos.permisos (codigo),
    autorizado_por  integer NOT NULL REFERENCES sifen.usuarios (id),
    solicitado_por  integer NOT NULL REFERENCES sifen.usuarios (id),
    contexto        jsonb NOT NULL,             -- { "articuloIds": [..] } o { "lotes": [{ "articuloId", "loteId" }], "motivo" }
    creada_en       timestamptz NOT NULL DEFAULT now(),
    expira_en       timestamptz NOT NULL,
    usada_en        timestamptz,
    venta_id        integer,                    -- FK en 0007
    CONSTRAINT autorizaciones_otra_persona CHECK (autorizado_por <> solicitado_por),
    CONSTRAINT autorizaciones_expira_despues CHECK (expira_en > creada_en),
    CONSTRAINT autorizaciones_uso_completo CHECK ((usada_en IS NULL) = (venta_id IS NULL))
);
```

### 4.3 `db/pos/0003_permisos_iniciales.sql`

```sql
-- 0003 · Catálogo de permisos y roles de fábrica. El catálogo en código (lib/auth/catalogo-permisos.ts) debe ser
-- idéntico: lo controla la prueba I-MIG-02. Permisos nuevos → migración nueva + constante.
INSERT INTO pos.permisos (codigo, modulo, descripcion) VALUES
    ('ventas.crear', 'ventas', 'Cobrar ventas (emite el comprobante)'),
    ('ventas.ver', 'ventas', 'Ver ventas y reimprimir ticket y KuDE'),
    ('ventas.anular', 'ventas', 'Anular ventas (cancela la factura electrónica)'),
    ('ventas.descuento', 'ventas', 'Aplicar descuentos hasta el máximo de los ajustes'),
    ('ventas.cambiar_lote', 'ventas', 'Vender un lote distinto del sugerido por FEFO'),
    ('devoluciones.crear', 'ventas', 'Registrar devoluciones con nota de crédito'),
    ('articulos.ver', 'catalogo', 'Ver catálogo, stock, lotes y alertas'),
    ('articulos.editar', 'catalogo', 'Crear y editar artículos, presentaciones, precios y códigos de barra'),
    ('stock.recibir', 'inventario', 'Ingresar mercadería (lotes)'),
    ('stock.ajustar', 'inventario', 'Ajustes de inventario y bajas'),
    ('lotes.cambiar_estado', 'inventario', 'Poner o quitar cuarentena, bloquear o retirar lotes'),
    ('farmacia.controlados.dispensar', 'farmacia', 'Dispensar medicamentos controlados o autorizar su dispensa'),
    ('farmacia.controlados.auditar', 'farmacia', 'Ver y exportar el libro de controlados y las recetas; verificar su integridad'),
    ('farmacia.controlados.ajustar', 'farmacia', 'Ajustes y bajas de stock de medicamentos controlados'),
    ('comprobantes.configurar', 'comprobantes', 'Personalizar el ticket, el logo y el formato del KuDE'),
    ('facturacion_electronica.ver', 'facturacion_electronica', 'Ver documentos electrónicos y la configuración (sin secretos)'),
    ('facturacion_electronica.emitir', 'facturacion_electronica', 'Emitir documentos a mano por la API SIFEN (fuera de la venta)'),
    ('facturacion_electronica.anular', 'facturacion_electronica', 'Cancelar, inutilizar, corregir y reenviar documentos'),
    ('facturacion_electronica.configurar', 'facturacion_electronica', 'Emisor, establecimientos, timbrados, numeración, certificado, CSC y ambiente'),
    ('facturacion_electronica.sistema', 'facturacion_electronica', 'Ver salud, registros y llamadas a SIFEN'),
    ('usuarios.administrar', 'seguridad', 'Usuarios, roles y permisos'),
    ('auditoria.ver', 'seguridad', 'Ver la bitácora'),
    ('ajustes.editar', 'sistema', 'Ajustes del POS: alertas, recetas, sesión y facturación en la venta');

INSERT INTO pos.roles (codigo, nombre, descripcion, es_sistema) VALUES
    ('administrador', 'Administrador', 'Todos los permisos, también los que se agreguen', true),
    ('regente', 'Farmacéutico regente', 'Dispensa y audita controlados; maneja lotes y stock', true),
    ('cajero', 'Cajero', 'Cobra ventas', true),
    ('auxiliar', 'Auxiliar de farmacia', 'Recibe mercadería y consulta', true),
    ('auditor', 'Auditor', 'Solo lectura: ventas, libro de controlados y bitácora', true);

-- El administrador no lleva filas: lib/auth le da siempre todo el catálogo.
INSERT INTO pos.rol_permisos (rol_id, permiso)
SELECT r.id, x.permiso
FROM pos.roles r
JOIN (VALUES
    ('regente', 'ventas.crear'), ('regente', 'ventas.ver'), ('regente', 'ventas.anular'),
    ('regente', 'ventas.descuento'), ('regente', 'ventas.cambiar_lote'), ('regente', 'devoluciones.crear'),
    ('regente', 'articulos.ver'), ('regente', 'articulos.editar'), ('regente', 'stock.recibir'),
    ('regente', 'stock.ajustar'), ('regente', 'lotes.cambiar_estado'),
    ('regente', 'farmacia.controlados.dispensar'), ('regente', 'farmacia.controlados.auditar'),
    ('regente', 'farmacia.controlados.ajustar'), ('regente', 'facturacion_electronica.ver'),
    ('cajero', 'ventas.crear'), ('cajero', 'ventas.ver'), ('cajero', 'articulos.ver'),
    ('cajero', 'facturacion_electronica.ver'),
    ('auxiliar', 'articulos.ver'), ('auxiliar', 'stock.recibir'), ('auxiliar', 'ventas.ver'),
    ('auditor', 'ventas.ver'), ('auditor', 'articulos.ver'), ('auditor', 'farmacia.controlados.auditar'),
    ('auditor', 'facturacion_electronica.ver'), ('auditor', 'auditoria.ver')
) AS x (rol, permiso) ON x.rol = r.codigo;
```

### 4.4 `db/pos/0004_catalogo.sql`

```sql
-- 0004 · Catálogo: artículos (con flags de farmacia), principios activos, presentaciones y códigos de barra.
CREATE TABLE pos.principios_activos (
    id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre              text NOT NULL,
    nombre_normalizado  text GENERATED ALWAYS AS (pos.normalizar(nombre)) STORED,
    CONSTRAINT principios_nombre_largo CHECK (char_length(btrim(nombre)) BETWEEN 2 AND 120),
    CONSTRAINT principios_nombre_unico UNIQUE (nombre_normalizado)
);

CREATE TABLE pos.articulos (
    id                       integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sku                      text NOT NULL,
    nombre_comercial         text NOT NULL,
    categoria                text NOT NULL DEFAULT 'General',
    rubro                    text NOT NULL DEFAULT 'general',
    laboratorio              text,
    unidad_base              text NOT NULL DEFAULT 'unidad',      -- comprimido, cápsula, ml, unidad
    controla_lote            boolean NOT NULL DEFAULT false,       -- false: un único lote genérico «S/L»
    condicion_venta          text NOT NULL DEFAULT 'venta_libre',
    es_controlado            boolean NOT NULL DEFAULT false,
    lista_control            text,                                  -- informativo: «Lista IV»
    max_unidades_por_receta  integer,                               -- unidades base; NULL = sin tope
    requiere_cadena_frio     boolean NOT NULL DEFAULT false,
    temperatura_min          numeric(4, 1),
    temperatura_max          numeric(4, 1),
    iva_tipo                 smallint NOT NULL DEFAULT 1,           -- 1 gravado · 2 exonerado · 3 exento · 4 gravado parcial
    iva_tasa                 smallint NOT NULL DEFAULT 10,
    iva_base                 smallint NOT NULL DEFAULT 100,         -- % gravado (solo tipo 4)
    stock_minimo             integer NOT NULL DEFAULT 0,            -- unidades base
    color                    text NOT NULL DEFAULT 'mint',
    icono                    text NOT NULL DEFAULT '◈',
    activo                   boolean NOT NULL DEFAULT true,
    creado_en                timestamptz NOT NULL DEFAULT now(),
    actualizado_en           timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT articulos_sku_unico UNIQUE (sku),
    CONSTRAINT articulos_sku_formato CHECK (sku ~ '^[A-Za-z0-9._-]{1,40}$'),
    CONSTRAINT articulos_nombre_largo CHECK (char_length(btrim(nombre_comercial)) BETWEEN 1 AND 120),
    CONSTRAINT articulos_rubro_valido CHECK (rubro IN ('general', 'farmacia', 'bodega')),
    CONSTRAINT articulos_condicion_valida CHECK (condicion_venta IN
        ('venta_libre', 'bajo_receta', 'receta_archivada', 'controlado_psicotropico', 'controlado_estupefaciente')),
    CONSTRAINT articulos_controlado_coherente CHECK
        (es_controlado = (condicion_venta IN ('controlado_psicotropico', 'controlado_estupefaciente'))),
    CONSTRAINT articulos_controlado_con_lote CHECK (NOT es_controlado OR controla_lote),
    CONSTRAINT articulos_max_receta CHECK (max_unidades_por_receta IS NULL OR max_unidades_por_receta > 0),
    CONSTRAINT articulos_temperaturas CHECK
        (temperatura_min IS NULL OR temperatura_max IS NULL OR temperatura_min <= temperatura_max),
    CONSTRAINT articulos_iva_coherente CHECK (
        (iva_tipo IN (2, 3) AND iva_tasa = 0 AND iva_base = 0)
        OR (iva_tipo = 1 AND iva_tasa IN (5, 10) AND iva_base = 100)
        OR (iva_tipo = 4 AND iva_tasa IN (5, 10) AND iva_base BETWEEN 1 AND 99)),
    CONSTRAINT articulos_stock_minimo CHECK (stock_minimo >= 0)
);
CREATE TRIGGER articulos_actualizado_en BEFORE UPDATE ON pos.articulos
    FOR EACH ROW EXECUTE FUNCTION pos.fijar_actualizado_en();

CREATE TABLE pos.articulo_principios (
    articulo_id    integer NOT NULL REFERENCES pos.articulos (id) ON DELETE CASCADE,
    principio_id   integer NOT NULL REFERENCES pos.principios_activos (id),
    concentracion  text,                      -- «500 mg», «5 mg/ml»
    orden          smallint NOT NULL DEFAULT 1,
    PRIMARY KEY (articulo_id, principio_id)
);
CREATE INDEX articulo_principios_principio_idx ON pos.articulo_principios (principio_id);

-- Fraccionamiento: cada presentación descuenta `factor` unidades base del lote elegido.
CREATE TABLE pos.presentaciones (
    id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    articulo_id          integer NOT NULL REFERENCES pos.articulos (id) ON DELETE CASCADE,
    nombre               text NOT NULL,       -- «Caja x 20», «Blíster x 10», «Unidad»
    factor               integer NOT NULL,    -- unidades base que contiene
    precio               integer NOT NULL,    -- Gs., IVA incluido
    codigo_item          text NOT NULL,       -- items[].codigo del DE: único por presentación (la NC agrupa por código)
    unidad_medida_sifen  smallint NOT NULL DEFAULT 77,   -- catálogo de SIFEN (77 = unidad)
    es_base              boolean NOT NULL DEFAULT false,
    vendible             boolean NOT NULL DEFAULT true,
    orden                smallint NOT NULL DEFAULT 1,
    activo               boolean NOT NULL DEFAULT true,
    CONSTRAINT presentaciones_nombre_unico UNIQUE (articulo_id, nombre),
    CONSTRAINT presentaciones_codigo_unico UNIQUE (codigo_item),
    CONSTRAINT presentaciones_nombre_largo CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 60),
    CONSTRAINT presentaciones_factor_positivo CHECK (factor > 0),
    CONSTRAINT presentaciones_precio_no_negativo CHECK (precio >= 0),
    CONSTRAINT presentaciones_codigo_formato CHECK (codigo_item ~ '^[A-Za-z0-9._-]{1,50}$'),
    CONSTRAINT presentaciones_base_factor_uno CHECK (NOT es_base OR factor = 1)
);
CREATE UNIQUE INDEX presentaciones_una_base ON pos.presentaciones (articulo_id) WHERE es_base;

-- Un código de barras apunta a una presentación: escanear el blíster agrega el blíster.
CREATE TABLE pos.codigos_barra (
    codigo           text PRIMARY KEY,
    presentacion_id  integer NOT NULL REFERENCES pos.presentaciones (id) ON DELETE CASCADE,
    CONSTRAINT codigos_barra_formato CHECK (codigo ~ '^[0-9A-Za-z-]{4,32}$')
);
CREATE INDEX codigos_barra_presentacion_idx ON pos.codigos_barra (presentacion_id);

CREATE VIEW pos.v_articulos_busqueda AS
SELECT a.id AS articulo_id,
       pos.normalizar(concat_ws(' ', a.nombre_comercial, a.laboratorio, a.sku,
           (SELECT string_agg(p.nombre, ' ' ORDER BY ap.orden)
              FROM pos.articulo_principios ap
              JOIN pos.principios_activos p ON p.id = ap.principio_id
             WHERE ap.articulo_id = a.id))) AS texto
FROM pos.articulos a
WHERE a.activo;
```

### 4.5 `db/pos/0005_inventario.sql`

```sql
-- 0005 · Lotes, ingresos, kardex (movimientos_stock), libro de controlados y la función única de movimientos.
CREATE TABLE pos.lotes (
    id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    articulo_id     integer NOT NULL REFERENCES pos.articulos (id),
    numero          text NOT NULL,             -- lote del fabricante; 'S/L' en el lote genérico
    vencimiento     date,                      -- último día válido; NULL solo en el lote genérico
    saldo           integer NOT NULL DEFAULT 0, -- unidades base; solo lo cambia pos.registrar_movimiento
    estado          text NOT NULL DEFAULT 'disponible',
    motivo_estado   text,
    costo_unitario  numeric(15, 4) NOT NULL DEFAULT 0,   -- por unidad base
    es_generico     boolean NOT NULL DEFAULT false,
    recibido_en     timestamptz NOT NULL DEFAULT now(),
    actualizado_en  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT lotes_numero_unico UNIQUE (articulo_id, numero),
    CONSTRAINT lotes_numero_formato CHECK (numero ~ '^[A-Za-z0-9./_-]{1,40}$'),
    CONSTRAINT lotes_saldo_no_negativo CHECK (saldo >= 0),
    CONSTRAINT lotes_estado_valido CHECK (estado IN ('disponible', 'cuarentena', 'bloqueado', 'retirado')),
    CONSTRAINT lotes_estado_con_motivo CHECK (estado = 'disponible' OR motivo_estado IS NOT NULL),
    CONSTRAINT lotes_costo_no_negativo CHECK (costo_unitario >= 0),
    CONSTRAINT lotes_generico_sin_vencimiento CHECK (NOT es_generico OR vencimiento IS NULL)
);
CREATE UNIQUE INDEX lotes_un_generico ON pos.lotes (articulo_id) WHERE es_generico;
CREATE INDEX lotes_fefo_idx ON pos.lotes (articulo_id, vencimiento, id) WHERE saldo > 0;
CREATE INDEX lotes_vencimiento_idx ON pos.lotes (vencimiento) WHERE saldo > 0;

CREATE TABLE pos.ingresos (
    id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    proveedor    text NOT NULL,
    comprobante  text,
    fecha        date NOT NULL DEFAULT pos.hoy(),
    usuario_id   integer NOT NULL REFERENCES sifen.usuarios (id),
    observacion  text,
    creado_en    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ingresos_proveedor_largo CHECK (char_length(btrim(proveedor)) BETWEEN 1 AND 120)
);

CREATE TABLE pos.movimientos_stock (
    id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    fecha           timestamptz NOT NULL DEFAULT now(),
    tipo            text NOT NULL,
    articulo_id     integer NOT NULL REFERENCES pos.articulos (id),
    lote_id         integer NOT NULL REFERENCES pos.lotes (id),
    cantidad        integer NOT NULL,          -- unidades base, con signo
    saldo_lote      integer NOT NULL,          -- después del movimiento
    saldo_articulo  integer NOT NULL,
    costo_unitario  numeric(15, 4) NOT NULL DEFAULT 0,
    venta_id        integer,                   -- FK en 0007
    devolucion_id   integer,                   -- FK en 0007
    ingreso_id      integer REFERENCES pos.ingresos (id),
    revierte_id     integer REFERENCES pos.movimientos_stock (id),
    usuario_id      integer REFERENCES sifen.usuarios (id),
    motivo          text,
    CONSTRAINT movimientos_tipo_valido CHECK (tipo IN ('apertura', 'ingreso_compra', 'venta', 'anulacion_venta',
        'devolucion_venta', 'ajuste_positivo', 'ajuste_negativo', 'baja_vencimiento', 'baja_retiro')),
    CONSTRAINT movimientos_signo CHECK (
        (tipo IN ('apertura', 'ingreso_compra', 'anulacion_venta', 'devolucion_venta', 'ajuste_positivo') AND cantidad > 0)
        OR (tipo IN ('venta', 'ajuste_negativo', 'baja_vencimiento', 'baja_retiro') AND cantidad < 0)),
    CONSTRAINT movimientos_saldos CHECK (saldo_lote >= 0 AND saldo_articulo >= saldo_lote),
    CONSTRAINT movimientos_reversion CHECK ((tipo IN ('anulacion_venta', 'devolucion_venta')) = (revierte_id IS NOT NULL)),
    CONSTRAINT movimientos_motivo CHECK
        (tipo NOT IN ('ajuste_positivo', 'ajuste_negativo', 'baja_vencimiento', 'baja_retiro') OR motivo IS NOT NULL)
);
CREATE INDEX movimientos_articulo_idx ON pos.movimientos_stock (articulo_id, id);
CREATE INDEX movimientos_lote_idx ON pos.movimientos_stock (lote_id, id);
CREATE INDEX movimientos_venta_idx ON pos.movimientos_stock (venta_id) WHERE venta_id IS NOT NULL;

-- Libro de controlados: autocontenido (copia lote, receta, prescriptor y paciente) y encadenado por hash.
CREATE TABLE pos.libro_controlados (
    id                    integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    articulo_id           integer NOT NULL REFERENCES pos.articulos (id),
    folio                 integer NOT NULL,     -- correlativo por artículo
    fecha                 timestamptz NOT NULL,
    tipo                  text NOT NULL,
    lote_id               integer NOT NULL REFERENCES pos.lotes (id),
    numero_lote           text NOT NULL,
    vencimiento           date,
    cantidad              integer NOT NULL,     -- unidades base, con signo
    saldo_lote            integer NOT NULL,
    saldo_articulo        integer NOT NULL,
    movimiento_id         integer NOT NULL REFERENCES pos.movimientos_stock (id),
    venta_id              integer,              -- FK en 0007
    receta_id             integer,              -- FK en 0007
    receta_numero         text,
    prescriptor_nombre    text,
    prescriptor_registro  text,
    paciente_nombre       text,
    paciente_documento    text,
    usuario_id            integer NOT NULL REFERENCES sifen.usuarios (id),
    autorizado_por        integer REFERENCES sifen.usuarios (id),
    observacion           text,
    hash_anterior         char(64),
    hash                  char(64) NOT NULL,
    CONSTRAINT libro_folio_unico UNIQUE (articulo_id, folio),
    CONSTRAINT libro_movimiento_unico UNIQUE (movimiento_id),
    CONSTRAINT libro_folio_positivo CHECK (folio > 0),
    CONSTRAINT libro_tipo_valido CHECK (tipo IN ('apertura', 'entrada_compra', 'entrada_devolucion',
        'salida_dispensacion', 'anulacion_dispensacion', 'salida_baja', 'ajuste_positivo', 'ajuste_negativo')),
    CONSTRAINT libro_cantidad_no_cero CHECK (cantidad <> 0),
    CONSTRAINT libro_saldos CHECK (saldo_lote >= 0 AND saldo_articulo >= saldo_lote),
    CONSTRAINT libro_dispensacion_con_receta CHECK (tipo <> 'salida_dispensacion' OR
        (receta_numero IS NOT NULL AND prescriptor_nombre IS NOT NULL AND paciente_documento IS NOT NULL)),
    CONSTRAINT libro_encadenado CHECK ((folio = 1) = (hash_anterior IS NULL))
);

-- ---------- Guardas: el saldo, el kardex y el libro solo cambian por pos.registrar_movimiento ----------
CREATE FUNCTION pos.solo_desde_registrar_movimiento() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF coalesce(current_setting('pos.movimiento', true), '') <> 'si' THEN
        RAISE EXCEPTION '%.% solo se escribe con pos.registrar_movimiento', TG_TABLE_SCHEMA, TG_TABLE_NAME
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION pos.lotes_proteger() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.saldo <> 0 THEN
            RAISE EXCEPTION 'Un lote se crea con saldo 0: el stock entra con pos.registrar_movimiento'
                USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
    END IF;
    IF NEW.saldo IS DISTINCT FROM OLD.saldo AND coalesce(current_setting('pos.movimiento', true), '') <> 'si' THEN
        RAISE EXCEPTION 'El saldo de un lote solo cambia con pos.registrar_movimiento'
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.articulo_id <> OLD.articulo_id THEN
        RAISE EXCEPTION 'Un lote no cambia de artículo' USING ERRCODE = 'check_violation';
    END IF;
    NEW.actualizado_en := now();
    RETURN NEW;
END;
$$;
CREATE TRIGGER lotes_proteger BEFORE INSERT OR UPDATE ON pos.lotes
    FOR EACH ROW EXECUTE FUNCTION pos.lotes_proteger();
CREATE TRIGGER lotes_sin_borrar BEFORE DELETE ON pos.lotes
    FOR EACH ROW EXECUTE FUNCTION pos.solo_agregar();

CREATE TRIGGER movimientos_solo_funcion BEFORE INSERT ON pos.movimientos_stock
    FOR EACH ROW EXECUTE FUNCTION pos.solo_desde_registrar_movimiento();
CREATE TRIGGER movimientos_solo_agregar BEFORE UPDATE OR DELETE ON pos.movimientos_stock
    FOR EACH ROW EXECUTE FUNCTION pos.solo_agregar();
CREATE TRIGGER movimientos_sin_vaciar BEFORE TRUNCATE ON pos.movimientos_stock
    FOR EACH STATEMENT EXECUTE FUNCTION pos.solo_agregar();
CREATE TRIGGER libro_solo_funcion BEFORE INSERT ON pos.libro_controlados
    FOR EACH ROW EXECUTE FUNCTION pos.solo_desde_registrar_movimiento();
CREATE TRIGGER libro_solo_agregar BEFORE UPDATE OR DELETE ON pos.libro_controlados
    FOR EACH ROW EXECUTE FUNCTION pos.solo_agregar();
CREATE TRIGGER libro_sin_vaciar BEFORE TRUNCATE ON pos.libro_controlados
    FOR EACH STATEMENT EXECUTE FUNCTION pos.solo_agregar();

-- Cambiar si un artículo controla lote o es controlado exige stock 0 (si no, el libro no cuadra).
CREATE FUNCTION pos.articulos_control_sin_stock() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF (NEW.es_controlado IS DISTINCT FROM OLD.es_controlado OR NEW.controla_lote IS DISTINCT FROM OLD.controla_lote)
       AND EXISTS (SELECT 1 FROM pos.lotes WHERE articulo_id = NEW.id AND saldo > 0) THEN
        RAISE EXCEPTION 'Para cambiar el control de lote o de controlados, el stock del artículo debe estar en 0'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER articulos_control_sin_stock BEFORE UPDATE OF es_controlado, controla_lote ON pos.articulos
    FOR EACH ROW EXECUTE FUNCTION pos.articulos_control_sin_stock();

-- ---------- Hash del libro (mismo cálculo al escribir y al verificar) ----------
CREATE FUNCTION pos.hash_libro(
    p_hash_anterior text, p_articulo_id integer, p_folio integer, p_fecha timestamptz, p_tipo text,
    p_lote_id integer, p_numero_lote text, p_vencimiento date, p_cantidad integer, p_saldo_lote integer,
    p_saldo_articulo integer, p_movimiento_id integer, p_receta_numero text, p_paciente_documento text,
    p_usuario_id integer
) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
    SELECT encode(sha256(convert_to(concat_ws('|',
        coalesce(p_hash_anterior, '-'), p_articulo_id::text, p_folio::text,
        to_char(p_fecha AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
        p_tipo, p_lote_id::text, p_numero_lote, coalesce(to_char(p_vencimiento, 'YYYY-MM-DD'), '-'),
        p_cantidad::text, p_saldo_lote::text, p_saldo_articulo::text, p_movimiento_id::text,
        coalesce(p_receta_numero, '-'), coalesce(p_paciente_documento, '-'), p_usuario_id::text), 'UTF8')), 'hex')
$$;

-- ---------- La única forma de mover stock ----------
-- p_datos: { ventaId, devolucionId, ingresoId, revierteId, motivo, costoUnitario,
--            libro: { recetaId, recetaNumero, prescriptorNombre, prescriptorRegistro, pacienteNombre,
--                     pacienteDocumento, autorizadoPor, observacion } }
-- Quien mueve varios artículos en una transacción bloquea antes los artículos en orden de id (ver 5.4).
CREATE FUNCTION pos.registrar_movimiento(
    p_tipo        text,
    p_lote_id     integer,
    p_cantidad    integer,
    p_usuario_id  integer,
    p_datos       jsonb DEFAULT '{}'::jsonb
) RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    v_articulo_id  integer;
    v_controlado   boolean;
    v_lote         pos.lotes%ROWTYPE;
    v_saldo_lote   integer;
    v_saldo_art    integer;
    v_mov_id       integer;
    v_fecha        timestamptz := clock_timestamp();
    v_libro        jsonb := coalesce(p_datos -> 'libro', '{}'::jsonb);
    v_tipo_libro   text;
    v_folio        integer;
    v_hash_ant     text;
BEGIN
    IF p_cantidad IS NULL OR p_cantidad = 0 THEN
        RAISE EXCEPTION 'La cantidad de un movimiento no puede ser 0' USING ERRCODE = 'check_violation';
    END IF;
    SELECT articulo_id INTO v_articulo_id FROM pos.lotes WHERE id = p_lote_id;
    IF v_articulo_id IS NULL THEN
        RAISE EXCEPTION 'No existe el lote %', p_lote_id USING ERRCODE = 'no_data_found';
    END IF;
    -- Orden fijo de bloqueo en todo el sistema: primero el artículo, después el lote.
    SELECT es_controlado INTO v_controlado FROM pos.articulos WHERE id = v_articulo_id FOR UPDATE;
    SELECT * INTO v_lote FROM pos.lotes WHERE id = p_lote_id FOR UPDATE;

    PERFORM set_config('pos.movimiento', 'si', true);
    -- lotes_saldo_no_negativo corta acá si no alcanza (check_violation → STOCK_INSUFICIENTE)
    UPDATE pos.lotes SET saldo = saldo + p_cantidad WHERE id = p_lote_id RETURNING saldo INTO v_saldo_lote;
    SELECT coalesce(sum(saldo), 0)::integer INTO v_saldo_art FROM pos.lotes WHERE articulo_id = v_articulo_id;

    INSERT INTO pos.movimientos_stock (fecha, tipo, articulo_id, lote_id, cantidad, saldo_lote, saldo_articulo,
        costo_unitario, venta_id, devolucion_id, ingreso_id, revierte_id, usuario_id, motivo)
    VALUES (v_fecha, p_tipo, v_articulo_id, p_lote_id, p_cantidad, v_saldo_lote, v_saldo_art,
        coalesce((p_datos ->> 'costoUnitario')::numeric, v_lote.costo_unitario),
        (p_datos ->> 'ventaId')::integer, (p_datos ->> 'devolucionId')::integer,
        (p_datos ->> 'ingresoId')::integer, (p_datos ->> 'revierteId')::integer,
        p_usuario_id, p_datos ->> 'motivo')
    RETURNING id INTO v_mov_id;

    IF v_controlado THEN
        IF p_usuario_id IS NULL THEN
            RAISE EXCEPTION 'Un movimiento de un controlado necesita al usuario responsable'
                USING ERRCODE = 'not_null_violation';
        END IF;
        v_tipo_libro := CASE p_tipo
            WHEN 'apertura' THEN 'apertura'
            WHEN 'ingreso_compra' THEN 'entrada_compra'
            WHEN 'venta' THEN 'salida_dispensacion'
            WHEN 'anulacion_venta' THEN 'anulacion_dispensacion'
            WHEN 'devolucion_venta' THEN 'entrada_devolucion'
            WHEN 'ajuste_positivo' THEN 'ajuste_positivo'
            WHEN 'ajuste_negativo' THEN 'ajuste_negativo'
            ELSE 'salida_baja'
        END;
        SELECT folio, hash INTO v_folio, v_hash_ant
          FROM pos.libro_controlados WHERE articulo_id = v_articulo_id ORDER BY folio DESC LIMIT 1;
        v_folio := coalesce(v_folio, 0) + 1;
        INSERT INTO pos.libro_controlados (articulo_id, folio, fecha, tipo, lote_id, numero_lote, vencimiento,
            cantidad, saldo_lote, saldo_articulo, movimiento_id, venta_id, receta_id, receta_numero,
            prescriptor_nombre, prescriptor_registro, paciente_nombre, paciente_documento,
            usuario_id, autorizado_por, observacion, hash_anterior, hash)
        VALUES (v_articulo_id, v_folio, v_fecha, v_tipo_libro, p_lote_id, v_lote.numero, v_lote.vencimiento,
            p_cantidad, v_saldo_lote, v_saldo_art, v_mov_id, (p_datos ->> 'ventaId')::integer,
            (v_libro ->> 'recetaId')::integer, v_libro ->> 'recetaNumero',
            v_libro ->> 'prescriptorNombre', v_libro ->> 'prescriptorRegistro',
            v_libro ->> 'pacienteNombre', v_libro ->> 'pacienteDocumento',
            p_usuario_id, (v_libro ->> 'autorizadoPor')::integer, v_libro ->> 'observacion',
            v_hash_ant,
            pos.hash_libro(v_hash_ant, v_articulo_id, v_folio, v_fecha, v_tipo_libro, p_lote_id, v_lote.numero,
                v_lote.vencimiento, p_cantidad, v_saldo_lote, v_saldo_art, v_mov_id,
                v_libro ->> 'recetaNumero', v_libro ->> 'pacienteDocumento', p_usuario_id));
    END IF;
    PERFORM set_config('pos.movimiento', '', true);
    RETURN v_mov_id;
END;
$$;

-- Verifica folios, cadena de hash, contenido y saldos de un artículo. Sin filas = libro íntegro.
CREATE FUNCTION pos.verificar_libro(p_articulo_id integer)
RETURNS TABLE (folio_con_problema integer, problema text)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
    r                 record;
    v_folio_esperado  integer := 1;
    v_hash_esperado   text := NULL;
    v_saldo           integer := 0;
BEGIN
    FOR r IN SELECT * FROM pos.libro_controlados l WHERE l.articulo_id = p_articulo_id ORDER BY l.folio LOOP
        IF r.folio <> v_folio_esperado THEN
            folio_con_problema := r.folio; problema := 'Falta el folio ' || v_folio_esperado; RETURN NEXT;
        END IF;
        IF r.hash_anterior IS DISTINCT FROM v_hash_esperado THEN
            folio_con_problema := r.folio; problema := 'La cadena de hash está cortada'; RETURN NEXT;
        END IF;
        IF r.hash <> pos.hash_libro(r.hash_anterior, r.articulo_id, r.folio, r.fecha, r.tipo, r.lote_id,
                r.numero_lote, r.vencimiento, r.cantidad, r.saldo_lote, r.saldo_articulo, r.movimiento_id,
                r.receta_numero, r.paciente_documento, r.usuario_id) THEN
            folio_con_problema := r.folio; problema := 'El contenido del folio fue alterado'; RETURN NEXT;
        END IF;
        IF r.saldo_articulo <> v_saldo + r.cantidad THEN
            folio_con_problema := r.folio; problema := 'El saldo no sigue al del folio anterior'; RETURN NEXT;
        END IF;
        v_folio_esperado := r.folio + 1;
        v_hash_esperado := r.hash;
        v_saldo := r.saldo_articulo;
    END LOOP;
    IF v_saldo <> (SELECT coalesce(sum(saldo), 0) FROM pos.lotes WHERE articulo_id = p_articulo_id) THEN
        folio_con_problema := NULL; problema := 'El saldo del libro no coincide con el stock de los lotes'; RETURN NEXT;
    END IF;
END;
$$;

CREATE VIEW pos.v_stock_articulos AS
SELECT a.id AS articulo_id,
       coalesce(sum(l.saldo), 0)::integer AS saldo_total,
       coalesce(sum(l.saldo) FILTER (WHERE l.estado = 'disponible'
           AND (l.vencimiento IS NULL OR l.vencimiento >= pos.hoy())), 0)::integer AS saldo_vendible,
       min(l.vencimiento) FILTER (WHERE l.saldo > 0 AND l.estado = 'disponible'
           AND l.vencimiento >= pos.hoy()) AS proximo_vencimiento
FROM pos.articulos a
LEFT JOIN pos.lotes l ON l.articulo_id = a.id
GROUP BY a.id;
```

### 4.6 `db/pos/0006_comprobantes.sql`

```sql
-- 0006 · Plantillas de ticket versionadas (inmutables) e historial de logos (para reimprimir igual).
CREATE TABLE pos.plantillas_comprobante (
    id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tipo        text NOT NULL,
    version     integer NOT NULL,
    config      jsonb NOT NULL,               -- ConfigTicket (8.2)
    vigente     boolean NOT NULL DEFAULT true,
    creada_por  integer REFERENCES sifen.usuarios (id),
    creada_en   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT plantillas_tipo_valido CHECK (tipo IN ('ticket')),
    CONSTRAINT plantillas_version_unica UNIQUE (tipo, version),
    CONSTRAINT plantillas_version_positiva CHECK (version > 0)
);
CREATE UNIQUE INDEX plantillas_una_vigente ON pos.plantillas_comprobante (tipo) WHERE vigente;

CREATE FUNCTION pos.plantillas_inmutables() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Una versión de plantilla no se borra: las ventas la referencian'
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.config IS DISTINCT FROM OLD.config OR NEW.tipo <> OLD.tipo OR NEW.version <> OLD.version
       OR (NOT OLD.vigente AND NEW.vigente) THEN
        RAISE EXCEPTION 'Una versión de plantilla no se modifica: se guarda una versión nueva'
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER plantillas_inmutables BEFORE UPDATE OR DELETE ON pos.plantillas_comprobante
    FOR EACH ROW EXECUTE FUNCTION pos.plantillas_inmutables();

INSERT INTO pos.plantillas_comprobante (tipo, version, config) VALUES ('ticket', 1, '{
    "anchoPapel": 80, "encabezado": [], "mensajeFinal": [],
    "mostrarLogo": true, "mostrarCajero": true, "mostrarCliente": true, "mostrarFechaHora": true,
    "mostrarCantidadArticulos": true, "mostrarLoteVencimiento": true, "mostrarPrincipioActivo": false,
    "mostrarCondicionVenta": true, "mostrarAvisoCadenaFrio": true, "leyendaControlados": null, "copias": 1
}'::jsonb);

CREATE TABLE pos.logos_historial (
    sha256        char(64) PRIMARY KEY,
    tipo_mime     text NOT NULL,
    contenido     bytea NOT NULL,
    archivado_en  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT logos_sha256_formato CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    CONSTRAINT logos_tipo_valido CHECK (tipo_mime IN ('image/png', 'image/jpeg')),
    CONSTRAINT logos_tamano CHECK (octet_length(contenido) BETWEEN 1 AND 512000)
);
CREATE TRIGGER logos_solo_agregar BEFORE UPDATE OR DELETE ON pos.logos_historial
    FOR EACH ROW EXECUTE FUNCTION pos.solo_agregar();
```

### 4.7 `db/pos/0007_ventas.sql`

```sql
-- 0007 · Recetas, ventas (con copia de todo lo impreso), pagos y devoluciones.
CREATE TABLE pos.recetas (
    id                        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tipo                      text NOT NULL,          -- simple · archivada (retenida) · oficial (formulario especial)
    numero                    text NOT NULL,
    fecha_emision             date NOT NULL,
    prescriptor_nombre        text NOT NULL,
    prescriptor_registro      text,                   -- matrícula profesional
    prescriptor_especialidad  text,
    paciente_nombre           text,
    paciente_documento_tipo   smallint,               -- 1 CI · 2 pasaporte · 3 cédula extranjera · 4 residencia · 9 otro
    paciente_documento        text,
    paciente_domicilio        text,
    retenida                  boolean NOT NULL DEFAULT false,
    observacion               text,
    registrada_por            integer NOT NULL REFERENCES sifen.usuarios (id),
    creada_en                 timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT recetas_tipo_valido CHECK (tipo IN ('simple', 'archivada', 'oficial')),
    CONSTRAINT recetas_numero_largo CHECK (char_length(btrim(numero)) BETWEEN 1 AND 40),
    CONSTRAINT recetas_prescriptor_largo CHECK (char_length(btrim(prescriptor_nombre)) BETWEEN 3 AND 120),
    CONSTRAINT recetas_documento_tipo CHECK (paciente_documento_tipo IS NULL OR paciente_documento_tipo IN (1, 2, 3, 4, 9)),
    CONSTRAINT recetas_documento_completo CHECK ((paciente_documento IS NULL) = (paciente_documento_tipo IS NULL))
);
CREATE TRIGGER recetas_solo_agregar BEFORE UPDATE OR DELETE ON pos.recetas
    FOR EACH ROW EXECUTE FUNCTION pos.solo_agregar();

CREATE TABLE pos.ventas (
    id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    idempotencia         uuid NOT NULL,              -- la genera el navegador por intento de cobro
    hash_pedido          char(64) NOT NULL,          -- sha256 del JSON canónico del pedido
    estado               text NOT NULL DEFAULT 'confirmada',
    fecha                timestamptz NOT NULL DEFAULT now(),
    usuario_id           integer NOT NULL REFERENCES sifen.usuarios (id),
    cliente              jsonb,                      -- ClienteMinimo del motor, tal como se validó · NULL = innominado
    total                integer NOT NULL,
    descuento_total      integer NOT NULL DEFAULT 0,
    gravada10            integer NOT NULL DEFAULT 0,
    iva10                integer NOT NULL DEFAULT 0,
    gravada5             integer NOT NULL DEFAULT 0,
    iva5                 integer NOT NULL DEFAULT 0,
    exenta               integer NOT NULL DEFAULT 0,
    total_iva            integer NOT NULL DEFAULT 0,
    documento_id         integer REFERENCES sifen.documentos (id),
    referencia_sifen     text,                       -- 'V-<id>'
    plantilla_ticket_id  integer NOT NULL REFERENCES pos.plantillas_comprobante (id),
    logo_sha256          char(64) REFERENCES pos.logos_historial (sha256),
    kude_formato         text,
    snapshot_emisor      jsonb NOT NULL,             -- SnapshotEmisor (8.1)
    anulada_en           timestamptz,
    anulada_por          integer REFERENCES sifen.usuarios (id),   -- NULL si la anuló el conciliador
    motivo_anulacion     text,
    anulacion_error      text,
    CONSTRAINT ventas_idempotencia_unica UNIQUE (idempotencia),
    CONSTRAINT ventas_referencia_unica UNIQUE (referencia_sifen),
    CONSTRAINT ventas_estado_valido CHECK (estado IN ('confirmada', 'anulacion_pendiente', 'anulada')),
    CONSTRAINT ventas_importes CHECK (total >= 0 AND descuento_total >= 0 AND total_iva = iva10 + iva5),
    CONSTRAINT ventas_kude_formato CHECK (kude_formato IS NULL OR kude_formato IN ('A4', 'Ticket')),
    CONSTRAINT ventas_factura_con_referencia CHECK (documento_id IS NULL OR referencia_sifen IS NOT NULL),
    CONSTRAINT ventas_anulada_completa CHECK (estado <> 'anulada' OR (anulada_en IS NOT NULL AND motivo_anulacion IS NOT NULL))
);
CREATE INDEX ventas_fecha_idx ON pos.ventas (fecha DESC);
CREATE INDEX ventas_documento_idx ON pos.ventas (documento_id) WHERE documento_id IS NOT NULL;
CREATE INDEX ventas_anulacion_pendiente_idx ON pos.ventas (id) WHERE estado = 'anulacion_pendiente';

-- Una línea = una presentación de un lote. Todo lo impreso se copia: la venta no depende del catálogo de mañana.
CREATE TABLE pos.venta_items (
    id                        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    venta_id                  integer NOT NULL REFERENCES pos.ventas (id),
    linea                     smallint NOT NULL,
    articulo_id               integer NOT NULL REFERENCES pos.articulos (id),
    presentacion_id           integer NOT NULL REFERENCES pos.presentaciones (id),
    lote_id                   integer NOT NULL REFERENCES pos.lotes (id),
    movimiento_id             integer NOT NULL REFERENCES pos.movimientos_stock (id),
    codigo_item               text NOT NULL,
    descripcion               text NOT NULL,
    presentacion_nombre       text NOT NULL,
    numero_lote               text NOT NULL,
    vencimiento               date,
    factor                    integer NOT NULL,
    cantidad                  integer NOT NULL,     -- en la presentación
    cantidad_base             integer NOT NULL,
    precio_unitario           integer NOT NULL,     -- IVA incluido
    descuento                 integer NOT NULL DEFAULT 0,   -- por unidad
    total                     integer NOT NULL,
    iva_tipo                  smallint NOT NULL,
    iva_tasa                  smallint NOT NULL,
    iva_base                  smallint NOT NULL,
    condicion_venta           text NOT NULL,
    es_controlado             boolean NOT NULL,
    requiere_cadena_frio      boolean NOT NULL DEFAULT false,
    principios                text,                 -- «Paracetamol 500 mg» para el ticket
    receta_id                 integer REFERENCES pos.recetas (id),
    lote_sugerido_id          integer REFERENCES pos.lotes (id),   -- FEFO al vender
    motivo_cambio_lote        text,
    autorizacion_cambio_lote  uuid REFERENCES pos.autorizaciones (id),
    autorizacion_dispensa     uuid REFERENCES pos.autorizaciones (id),
    CONSTRAINT venta_items_linea_unica UNIQUE (venta_id, linea),
    CONSTRAINT venta_items_movimiento_unico UNIQUE (movimiento_id),
    CONSTRAINT venta_items_cantidades CHECK (linea > 0 AND factor > 0 AND cantidad > 0 AND cantidad_base = cantidad * factor),
    CONSTRAINT venta_items_importes CHECK (precio_unitario >= 0 AND descuento BETWEEN 0 AND precio_unitario
        AND total = (precio_unitario - descuento) * cantidad),
    CONSTRAINT venta_items_receta CHECK (condicion_venta = 'venta_libre' OR receta_id IS NOT NULL),
    CONSTRAINT venta_items_cambio_lote CHECK (lote_sugerido_id IS NULL OR lote_sugerido_id = lote_id OR motivo_cambio_lote IS NOT NULL)
);
CREATE INDEX venta_items_venta_idx ON pos.venta_items (venta_id);

CREATE TABLE pos.venta_pagos (
    id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    venta_id     integer NOT NULL REFERENCES pos.ventas (id),
    tipo         text NOT NULL,                -- subconjunto de TIPOS_PAGO del motor (lib/sifen/domain/catalogos.ts:32)
    monto        integer NOT NULL,             -- aplicado a la venta (es lo que va al DE)
    entregado    integer,                      -- solo efectivo
    vuelto       integer,
    descripcion  text,                         -- obligatoria con 'otro' (el motor la exige, de 4 a 30 caracteres)
    tarjeta      jsonb,                        -- forma de objetoTarjeta del motor: { marca, procesamiento, codigoAutorizacion, ultimosDigitos }
    CONSTRAINT venta_pagos_tipo_valido CHECK (tipo IN
        ('efectivo', 'tarjeta_debito', 'tarjeta_credito', 'transferencia', 'billetera', 'pago_electronico', 'otro')),
    CONSTRAINT venta_pagos_monto CHECK (monto > 0),
    CONSTRAINT venta_pagos_efectivo CHECK (entregado IS NULL OR (tipo = 'efectivo' AND entregado >= monto AND vuelto = entregado - monto)),
    CONSTRAINT venta_pagos_otro CHECK (tipo <> 'otro' OR descripcion IS NOT NULL),
    CONSTRAINT venta_pagos_tarjeta CHECK (tarjeta IS NULL OR tipo IN ('tarjeta_debito', 'tarjeta_credito'))
);
CREATE INDEX venta_pagos_venta_idx ON pos.venta_pagos (venta_id);

CREATE TABLE pos.devoluciones (
    id                integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    venta_id          integer NOT NULL REFERENCES pos.ventas (id),
    estado            text NOT NULL DEFAULT 'borrador',
    motivo_sifen      smallint NOT NULL,          -- 1..8 del catálogo de SIFEN (2 = devolución)
    motivo            text NOT NULL,
    referencia_sifen  text,                       -- 'D-<id>'
    documento_nc_id   integer REFERENCES sifen.documentos (id),
    total             integer NOT NULL,
    usuario_id        integer NOT NULL REFERENCES sifen.usuarios (id),
    creada_en         timestamptz NOT NULL DEFAULT now(),
    confirmada_en     timestamptz,
    error             text,
    CONSTRAINT devoluciones_estado_valido CHECK (estado IN ('borrador', 'confirmada', 'fallida')),
    CONSTRAINT devoluciones_motivo_sifen CHECK (motivo_sifen BETWEEN 1 AND 8),
    CONSTRAINT devoluciones_referencia_unica UNIQUE (referencia_sifen),
    CONSTRAINT devoluciones_total CHECK (total >= 0),
    CONSTRAINT devoluciones_confirmada CHECK (estado <> 'confirmada' OR confirmada_en IS NOT NULL)
);
CREATE INDEX devoluciones_venta_idx ON pos.devoluciones (venta_id);

CREATE TABLE pos.devolucion_items (
    id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    devolucion_id  integer NOT NULL REFERENCES pos.devoluciones (id),
    venta_item_id  integer NOT NULL REFERENCES pos.venta_items (id),
    cantidad       integer NOT NULL,              -- en la presentación vendida
    cantidad_base  integer NOT NULL,
    movimiento_id  integer REFERENCES pos.movimientos_stock (id),   -- se completa al confirmar
    CONSTRAINT devolucion_items_unico UNIQUE (devolucion_id, venta_item_id),
    CONSTRAINT devolucion_items_movimiento_unico UNIQUE (movimiento_id),
    CONSTRAINT devolucion_items_cantidades CHECK (cantidad > 0 AND cantidad_base > 0)
);

ALTER TABLE pos.movimientos_stock
    ADD CONSTRAINT movimientos_venta_fk FOREIGN KEY (venta_id) REFERENCES pos.ventas (id),
    ADD CONSTRAINT movimientos_devolucion_fk FOREIGN KEY (devolucion_id) REFERENCES pos.devoluciones (id);
ALTER TABLE pos.libro_controlados
    ADD CONSTRAINT libro_venta_fk FOREIGN KEY (venta_id) REFERENCES pos.ventas (id),
    ADD CONSTRAINT libro_receta_fk FOREIGN KEY (receta_id) REFERENCES pos.recetas (id);
ALTER TABLE pos.autorizaciones
    ADD CONSTRAINT autorizaciones_venta_fk FOREIGN KEY (venta_id) REFERENCES pos.ventas (id);
```

### 4.8 Ajustes del POS (`lib/pos/ajustes.ts`, tabla `pos.ajustes`)

| Clave | Tipo / rango | Por defecto | Uso |
|---|---|---|---|
| `ventas.emitirFactura` | boolean | `true` | `false`: comprobante interno «SIN VALOR FISCAL» (durante la puesta en marcha) |
| `ventas.descuentoMaximoPorcentaje` | 0–100 | 10 | tope por línea con `ventas.descuento` |
| `ventas.esperarSifenSegundos` | 0–30 | 5 | espera del veredicto al cobrar |
| `farmacia.alertasVencimientoDias` | tres enteros decrecientes | `[90, 60, 30]` | niveles aviso / alerta / crítico |
| `farmacia.bloqueoVentaDiasAntesVencimiento` | 0–365 | 0 | lote no vendible si vence antes de N días |
| `farmacia.recetaValidezDias` | 1–365 | 30 | antigüedad máxima de la receta |
| `farmacia.autorizacionMinutos` | 1–30 | 5 | vigencia de una autorización de supervisor |
| `sesion.inactividadMinutos` | 1–480 | 30 | expiración por inactividad |
| `comprobantes.impresionFactura` | `'kude_pdf'` \| `'ticket'` | `'kude_pdf'` | qué se imprime en una venta con factura (riesgo R7) |

La duración total de la sesión, el máximo de intentos y el bloqueo salen del motor: `seguridad.sesionHoras`,
`seguridad.maxIntentosLogin` y `seguridad.bloqueoMinutos`, leídos con `leerConfig()` de
`lib/sifen/config/configuracion.ts`.

---

## 5. Lotes y FEFO en la venta

### 5.1 Reglas

- **Unidad base y fraccionamiento.** El stock de un lote está en unidades base (comprimidos, ml, unidades). Vender
  `n` de una presentación descuenta `n × factor` del lote de la línea: una caja x20 descuenta 20 y un blíster x10
  descuenta 10, del mismo lote.
- **Un artículo sin control de lote** tiene un único lote genérico (`numero = 'S/L'`, `es_generico`, sin vencimiento),
  que se crea junto con el artículo. Así todo el stock vive en `pos.lotes` y el código es uno solo. La interfaz no
  muestra el selector para esos artículos.
- **Vencimiento:** `vencimiento` es el último día válido. Si el envase dice «VTO 12/2027», se carga `2027-12-31`. Un lote
  está **vencido** si `vencimiento < hoy` (hoy en `America/Asuncion`, `pos.hoy()` / `hoyParaguay()`).
- **Lote vendible** = `estado = 'disponible'` y `saldo > 0` y (`vencimiento IS NULL` o
  `vencimiento − hoy >= farmacia.bloqueoVentaDiasAntesVencimiento`). Si no es vendible, el motivo es uno de: `vencido`,
  `bloqueo_previo_vencimiento`, `cuarentena`, `bloqueado`, `retirado` o `sin_saldo`.
- **Orden FEFO:** `vencimiento` ascendente (NULL al final), después `recibido_en` y después `id`.
- **Disponible para una presentación** = `floor((saldo − reservado) / factor)`. `reservado` es lo que ya ocupan las otras
  líneas del carrito o de la venta en ese lote. Una caja sale entera de un lote: un lote con 15 comprimidos no da una
  caja de 20.
- **Lote sugerido** para (presentación, carrito) = el primer lote vendible en orden FEFO con «disponible para la
  presentación» ≥ 1.
- **Cambio de lote** (definición exacta, `esCambioDeLote`). Una línea con lote L, presentación de factor f, es un cambio
  de lote si existe otro lote L' del mismo artículo que cumple las tres condiciones:
  1. L' es vendible;
  2. el vencimiento de L' es estrictamente anterior al de L (NULL cuenta como infinito);
  3. `floor((saldo(L') − reservado_en_la_venta(L')) / f) ≥ 1`.

  Dos lotes con el mismo vencimiento son intercambiables. Un cambio de lote exige:
  - el permiso `ventas.cambiar_lote` o una autorización de supervisor para ese (artículo, lote);
  - un `motivo_cambio_lote` (5 a 200 caracteres).

  Se guardan `lote_sugerido_id`, el motivo y la autorización.
- **Bloqueo:** un lote no vendible nunca se vende. El servidor responde `LOTE_NO_VENDIBLE` (409) con el motivo; la
  interfaz lo muestra deshabilitado en el selector.

### 5.2 Funciones puras (`lib/farmacia/fefo.ts`, `lib/farmacia/vencimientos.ts`)

```ts
export type EstadoLote = 'disponible' | 'cuarentena' | 'bloqueado' | 'retirado'
export type MotivoNoVendible = 'vencido' | 'bloqueo_previo_vencimiento' | 'cuarentena' | 'bloqueado' | 'retirado' | 'sin_saldo'
export interface LoteFefo { id: number; numero: string; vencimiento: string | null; saldo: number; estado: EstadoLote; recibidoEn: string }
export interface ContextoFefo { hoy: string; diasBloqueo: number }                  // hoy 'YYYY-MM-DD'
export function motivoNoVendible(lote: LoteFefo, ctx: ContextoFefo): MotivoNoVendible | null
export function ordenarFefo(lotes: readonly LoteFefo[]): LoteFefo[]
export function lotesVendibles(lotes: readonly LoteFefo[], ctx: ContextoFefo): LoteFefo[]   // filtrados y ordenados
export function disponiblePara(lote: LoteFefo, factor: number, reservado: ReadonlyMap<number, number>): number
export function loteSugerido(lotes: readonly LoteFefo[], factor: number, reservado: ReadonlyMap<number, number>, ctx: ContextoFefo): number | null
export interface Asignacion { loteId: number; unidades: number }                    // unidades de la presentación
export function asignarFefo(lotes: readonly LoteFefo[], factor: number, unidadesPedidas: number,
  reservado: ReadonlyMap<number, number>, ctx: ContextoFefo): { asignaciones: Asignacion[]; faltante: number }
export function esCambioDeLote(loteElegidoId: number, lotes: readonly LoteFefo[], factor: number,
  reservadoEnLaVenta: ReadonlyMap<number, number>, ctx: ContextoFefo): { cambio: boolean; loteSugeridoId: number | null }

// vencimientos.ts
export type NivelVencimiento = 'vencido' | 'critico' | 'alerta' | 'aviso' | 'ok' | 'sin_vencimiento'
export function diasHasta(vencimiento: string, hoy: string): number                 // días calendario, puede ser negativo
export function nivelVencimiento(vencimiento: string | null, hoy: string,
  umbrales: readonly [number, number, number]): { nivel: NivelVencimiento; dias: number | null }
// dias < 0 → vencido · <= umbrales[2] (30) → critico · <= [1] (60) → alerta · <= [0] (90) → aviso · si no → ok
```

`lib/pos/fechas.ts` define `hoyParaguay(ahora?: Date): string` con
`Intl.DateTimeFormat('en-CA', { timeZone: 'America/Asuncion' })`. Las pruebas pasan `hoy` fijo.

### 5.3 Carrito y selector de lote (navegador)

- **Modelo de línea:** la clave es `(presentacionId, loteId)`.

  ```ts
  interface LineaCarrito {
    idLinea: string; articulo: ArticuloCatalogo; presentacionId: number; cantidad: number;
    loteId: number; loteSugeridoId: number | null; motivoCambioLote?: string; autorizacionCambioLote?: string; recetaRef?: string
  }
  ```

- **Agregar una presentación** (clic o escaneo):
  1. `loteSugerido` con lo reservado en el carrito.
  2. Si hay lote, suma 1 a la línea de ese lote (o la crea).
  3. Si no hay, aviso «Sin stock vendible», con los motivos de los lotes bloqueados («L-123 vencido»,
     «L-456 en cuarentena»).
- **Aumentar cantidad:**
  - si el lote de la línea alcanza para una unidad más, suma;
  - si el lote era el sugerido y no alcanza, crea o incrementa una línea con el siguiente lote FEFO y avisa «Se
    completó con el lote X»;
  - si el lote fue elegido a mano, avisa «El lote X no tiene más saldo».
- **`components/pos-lote-combobox.tsx`, uno por línea:**
  - Lista arriba los lotes vendibles en orden FEFO: número, vencimiento (`MM/AAAA`), disponible en la presentación,
    marca «FEFO» en el sugerido y color por `nivelVencimiento`.
  - Abajo, los no vendibles, deshabilitados y con su motivo.
  - Al elegir otro lote:
    1. Si no alcanza, rechaza con un aviso.
    2. Si es un cambio de lote y el usuario no tiene `ventas.cambiar_lote`, abre `pos-autorizacion-dialog.tsx` (permiso
       `ventas.cambiar_lote`, contexto `{ lotes: [{ articuloId, loteId }] }`) y pide el motivo.
    3. Si tiene el permiso, solo pide el motivo.
    4. Si no es un cambio de lote (vence igual, o los anteriores ya no tienen disponible), lo aplica sin preguntar.
- El catálogo (`GET /api/articulos/buscar`) trae los lotes de cada artículo (vendibles y no vendibles, con motivo).
- **Conflicto al cobrar** (409 `STOCK_INSUFICIENTE` o `LOTE_NO_VENDIBLE`): el carrito vuelve a pedir los lotes de los
  artículos afectados, recalcula las sugerencias y marca las líneas a revisar. **No cobra solo.**

### 5.4 Descuento transaccional (servidor)

Pasos 3 a 14 del flujo de la sección 3, en `lib/ventas/preparar-venta.ts` (valida, bloquea y arma el plan) y
`lib/ventas/crear-venta.ts` (escribe). Reglas de concurrencia:

1. **Orden de bloqueo único en todo el código:** primero todos los artículos involucrados (`ORDER BY id FOR UPDATE`) y
   después todos los lotes (`ORDER BY id FOR UPDATE`). Las llamadas a `pos.registrar_movimiento` se hacen ordenadas
   por `(articulo_id, lote_id)`. Así no hay interbloqueos entre cajas.
2. Las validaciones de saldo y FEFO se hacen **después** de bloquear (en READ COMMITTED, cada sentencia ve lo
   confirmado por la caja que tenía el bloqueo).
3. La restricción `lotes_saldo_no_negativo` es la última defensa. `traducirErrorPg` convierte `23514` + esa restricción
   en `STOCK_INSUFICIENTE`.
4. `SET LOCAL lock_timeout = '5s'`: si otra caja retiene el artículo, se responde `CONFLICTO` («Otra caja está
   vendiendo este producto; reintentá») en lugar de esperar sin fin. `40P01` (interbloqueo) también da `CONFLICTO`.
5. **Idempotencia:** `pg_advisory_xact_lock(hashtextextended(idempotencia::text, 0))` y luego se busca la venta.
   - Si existe y `hash_pedido` coincide: responde 200 con `yaExistia: true`.
   - Si existe y no coincide: 409 `CONFLICTO`.

   El navegador genera `idempotencia` (`crypto.randomUUID()`) al abrir el cobro y la reusa en los reintentos, incluso
   después de volver a iniciar sesión.

### 5.5 Reversión exacta

- **Anulación** (`lib/ventas/anular-venta.ts` → `revertirVenta(c, ventaId, motivo, usuarioId | null)`, idempotente):
  1. Bloquea la venta (`FOR UPDATE`); si ya está `anulada`, no hace nada.
  2. Bloquea artículos y lotes en el orden de 5.4.
  3. Por cada `venta_item`, calcula `restante = cantidad_base − Σ cantidad_base devuelta (devoluciones confirmadas)`.
     Si `restante > 0`, llama `pos.registrar_movimiento('anulacion_venta', lote_id, +restante, …,
     { ventaId, revierteId: item.movimiento_id, motivo, libro: <datos de receta del ítem> })`.
  4. Deja la venta `anulada`.

  Cada lote vuelve exactamente a donde estaba (prueba I-ANU-01).
- **Cuándo se puede anular:**

  | Situación de la venta | Qué hace «anular» |
  |---|---|
  | Sin factura (`documento_id` NULL) | Revierte en la misma transacción. Exige que no tenga devoluciones confirmadas. |
  | Factura `aprobado`/`aprobado_observacion` dentro del plazo (48 h) | `cancelarFactura` por el puente. Si el documento queda `cancelado`, revierte; si el evento queda pendiente, la venta pasa a `anulacion_pendiente` y la termina el conciliador. |
  | Fuera de plazo o con notas de crédito activas | El motor responde `PLAZO_VENCIDO` / `ESTADO_NO_PERMITE`; la interfaz ofrece la **devolución total con nota de crédito**. |
  | Factura `rechazado`, o `error` que SIFEN no tiene | Inutiliza el número (`inutilizarNumeros` con desde = hasta = número); cuando queda `inutilizado`, revierte. |
  | Factura `pendiente`, `enviando` o `en_lote` | `ESTADO_NO_PERMITE`: «Esperá la respuesta de SIFEN». |

- **Conciliador** (`lib/ventas/conciliar.ts → conciliarVentas()`): corre cada 60 s desde `instrumentation.ts` (una sola
  vez por proceso, guardado en `globalThis`) y también al consultar una venta. Hace tres cosas:
  1. Si la venta está `anulacion_pendiente` y el documento quedó `cancelado` o `inutilizado`, revierte.
  2. Si el último evento de cancelación está `rechazado`, vuelve a `confirmada` y guarda `anulacion_error`.
  3. Si la venta está `confirmada` y el documento quedó `cancelado` o `inutilizado` (alguien lo anuló por
     `/api/sifen`), revierte con `anulada_por = NULL` y el motivo «Cancelada en SIFEN».
- **Devolución con nota de crédito** (`lib/ventas/devoluciones.ts`, saga idempotente):
  - **A** (transacción): bloquea la venta y sus ítems y valida, para cada ítem,
    `cantidad ≤ vendida − devuelta (borrador + confirmada)`, la venta `confirmada` y el permiso `devoluciones.crear`.
    Crea la devolución `borrador` (`referencia_sifen = 'D-<id>'`).
  - **B** (solo si hay factura):
    1. Si la factura es innominada y no fue nominada, exige `cliente` en el pedido y la nomina primero
       (`nominarFactura`). SIFEN no acepta notas de crédito a un receptor innominado.
    2. Emite la nota de crédito por el puente: ítems = `{ codigo: codigo_item, cantidad }`, motivo, referencia
       `D-<id>`. Es idempotente.
    3. Si falla por validación, la devolución pasa a `fallida` con el error.
  - **C** (transacción, idempotente):
    1. Si está en `borrador`, por cada ítem llama
       `registrar_movimiento('devolucion_venta', lote_id del venta_item, +cantidad_base, …, { devolucionId,
       revierteId: venta_item.movimiento_id, libro: … })` y guarda `movimiento_id`.
    2. Pasa a `confirmada` con `documento_nc_id`.
  - Sin factura, A y C van en una sola transacción.
  - `POST /api/devoluciones/{id}/reintentar` repite B y C.
  - El stock vuelve al **mismo lote** del que salió cada línea, aunque hoy esté vencido o en cuarentena. Sigue sin ser
    vendible; el regente puede darlo de baja.

---

## 6. Módulo de farmacia y medicamentos controlados

### 6.1 Artículo

- **Datos farmacéuticos:**
  - `nombre_comercial`, `laboratorio` y `principios` (N, con `concentracion`);
  - `unidad_base`, `controla_lote`, `condicion_venta`, `es_controlado`, `lista_control`;
  - `max_unidades_por_receta`;
  - `requiere_cadena_frio`, `temperatura_min/max`;
  - IVA: `iva_tipo` / `iva_tasa` / `iva_base`.
- **`condicion_venta` y `es_controlado`** van juntos. La restricción `articulos_controlado_coherente` lo garantiza y los
  controlados siempre controlan lote.
- **Al crear un artículo:**
  - sin `controla_lote`, se crea también su lote genérico;
  - se exige al menos una presentación `es_base` (factor 1);
  - cada presentación tiene `codigo_item` único (sugerido `SKU-CJ20`, `SKU-BL10`, `SKU-UN`) y 0..N códigos de barra.
- No se cambia `es_controlado` ni `controla_lote` con stock (trigger `articulos_control_sin_stock`): para reclasificar,
  ajuste a 0 → cambio → apertura.

### 6.2 Búsqueda rápida (`lib/catalogo/busqueda.ts`, `GET /api/articulos/buscar?q=`)

1. Si `q` es solo dígitos y tiene entre 8 y 14, busca el código de barras exacto en `pos.codigos_barra` y devuelve
   `{ articulo, presentacionId }`. La interfaz lo agrega con su lote FEFO (lector de códigos: entrada rápida + Enter).
2. Si no hay resultado y `q` tiene al menos 2 caracteres, `normalizar(q)` (JS:
   `q.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()`, la misma regla que `pos.normalizar`) busca
   en `pos.v_articulos_busqueda`:
   - `texto LIKE '%' || $1 || '%'`, escapando `%`, `_` y `\`;
   - orden: primero los que **empiezan** con `q` en nombre o principio, después el resto por nombre;
   - límite 30.
3. Cada resultado trae: presentaciones con precio, `saldoVendible`, lotes (5.3), marcas (controlado, cadena de frío,
   próximo a vencer) y `principios`.
4. «Alternativas con el mismo principio activo»: `GET /api/articulos/{id}/alternativas`. Opcional (T21).

Con miles de artículos alcanza sin extensiones. `pg_trgm` queda como mejora, y solo con aprobación del usuario (R11).

### 6.3 Recetas y dispensa (`lib/farmacia/recetas.ts`, función pura)

| Condición | Receta | Tipos aceptados | Paciente (doc.) | Registro del prescriptor | Retenida | Libro | Permiso para dispensar |
|---|---|---|---|---|---|---|---|
| `venta_libre` | no | — | — | — | — | no | — |
| `bajo_receta` | sí | simple, archivada, oficial | no | no | no | no | — |
| `receta_archivada` | sí | archivada, oficial | sí | sí | sí | no | — |
| `controlado_psicotropico` | sí | archivada, oficial | sí | sí | sí | **sí** | `farmacia.controlados.dispensar` |
| `controlado_estupefaciente` | sí | oficial | sí | sí | sí | **sí** | `farmacia.controlados.dispensar` |

`validarReceta(condicion, receta, hoy, validezDias)` devuelve `DetalleError[]` (vacío si está bien). Exige:

- `fecha_emision ≤ hoy` y `hoy − fecha_emision ≤ farmacia.recetaValidezDias`;
- los campos de la tabla;
- tope `max_unidades_por_receta`: suma de `cantidad_base` del artículo en la venta.

Una receta puede cubrir varias líneas (`recetaRef`). **«Validación de regente según permiso»:**

- si la venta tiene controlados y el cajero no tiene `farmacia.controlados.dispensar`, hace falta una autorización con
  ese permiso, cuyo `contexto.articuloIds` incluya esos artículos;
- el regente la da en el mismo mostrador: `POST /api/autorizaciones` con **su** usuario y clave;
- se guarda `autorizacion_dispensa`, y el libro registra `autorizado_por`.

Las reglas de esta tabla son configurables en código y **deben validarse con el regente y la normativa vigente de la
DNVS** antes de producción (R1).

### 6.4 Libro de controlados

- **Siempre lo escribe** `pos.registrar_movimiento` cuando el artículo es controlado. Folio correlativo por artículo,
  saldos por lote y por artículo, copia de receta, prescriptor y paciente, `hash = sha256(anterior | campos)`.
- **Tipos:**
  - entradas: `apertura`, `entrada_compra`, `entrada_devolucion`;
  - salidas: `salida_dispensacion`, `salida_baja`;
  - `anulacion_dispensacion`, que revierte una salida y apunta al movimiento original por `movimientos_stock.revierte_id`;
  - ajustes: `ajuste_positivo` / `ajuste_negativo`.
- **Consultar** (`farmacia.controlados.auditar`): por artículo y rango de fechas, con saldo inicial, entradas, salidas y
  saldo final.
- **Exportar CSV** con columnas: folio, fecha (hora de Asunción), tipo, lote, vencimiento, entrada, salida, saldo,
  receta, prescriptor (registro), paciente (documento), usuario, autorizó y hash. Se registra `libro.exportar` en la
  bitácora.
- **Verificar:** `SELECT * FROM pos.verificar_libro($1)`; sin filas, el libro está íntegro.
- Los datos del paciente son de salud: solo los ven quienes tienen `farmacia.controlados.auditar` (y la pantalla de
  cobro mientras se arma la venta). No van a logs ni a la bitácora (R9).

### 6.5 Alertas de vencimiento y cadena de frío

- **`GET /api/farmacia/alertas`** (`articulos.ver`). Agrupa los lotes con saldo > 0 por `nivelVencimiento`, con los
  umbrales de `farmacia.alertasVencimientoDias`:

  ```
  { vencidos[], criticos[], alertas[], avisos[], stockBajo[] }
  ```

  Cada lote trae artículo, número, vencimiento, días, saldo y estado. `stockBajo` = `saldo_vendible < stock_minimo`.
- **La vista «Alertas»** reemplaza a `AlertsOperationsView`. Muestra las tres franjas (90/60/30) y los vencidos con
  saldo, con las acciones «Cuarentena» (`lotes.cambiar_estado`) y «Baja por vencimiento» (`stock.ajustar`, más
  `farmacia.controlados.ajustar` si es controlado). La cantidad de la barra lateral es el total de vencidos, críticos y
  stock bajo.
- **Cadena de frío:**
  - marca en el catálogo y en la línea del carrito;
  - aviso en el ticket «Conservar refrigerado (2 a 8 °C)», con las temperaturas cargadas
    (`mostrarAvisoCadenaFrio`);
  - filtro «Cadena de frío» en Alertas.

  Registrar temperaturas queda fuera de alcance (sección 14).

---

## 7. Seguridad

### 7.1 Catálogo de permisos y roles

El catálogo está en la sección 4.3. `lib/auth/catalogo-permisos.ts` es puro y sirve también al navegador:

```ts
export const PERMISOS = { 'ventas.crear': 'Cobrar ventas (emite el comprobante)', /* … los 23 de 0003 … */ } as const
export type Permiso = keyof typeof PERMISOS
export const ROL_ADMINISTRADOR = 'administrador'
export function permisosEfectivos(roles: readonly string[], deRoles: readonly Permiso[],
  excepciones: readonly { permiso: Permiso; concedido: boolean }[]): Set<Permiso>
// administrador → todo PERMISOS (sin excepciones) · otros → (deRoles ∪ concedidos) − quitados
```

- Reglas de administración (`lib/auth/usuarios.ts`): no se puede desactivar ni quitarle el rol `administrador` al
  **último** administrador activo, ni quitarse a uno mismo `usuarios.administrar`.
- Todo cambio de roles o permisos queda en la bitácora (`usuario.cambiar_permisos`) y vale desde el siguiente pedido:
  los permisos se releen en cada pedido, como hace karu.
- `sifen.usuarios.rol` (CHECK `administrador|operador|consulta`, que el motor de farmacia no lee) se completa por
  coherencia:
  - `administrador` si tiene `usuarios.administrar`;
  - `operador` si tiene `ventas.crear` o `facturacion_electronica.emitir`;
  - si no, `consulta`.

**Capacidades del motor → permisos** (`lib/sifen/seguridad/requerirCapacidad.ts`, REEMPLAZO de farmacia):

| Capacidad (rutas de `lib/sifen/rutas`) | Permiso |
|---|---|
| `documentos:ver`, `configuracion:ver` | `facturacion_electronica.ver` |
| `documentos:emitir` | `facturacion_electronica.emitir` |
| `documentos:anular`, `numeracion:inutilizar` | `facturacion_electronica.anular` |
| `configuracion:editar` | `facturacion_electronica.configurar` |
| `sistema:ver` | `facturacion_electronica.sistema` |
| `usuarios:administrar` | `usuarios.administrar` |
| `asistente:consultar` | (ninguno: se rechaza) |

### 7.2 Claves y sesiones

- **Clave** (`lib/auth/claves.ts`): `scrypt` de `node:crypto` (N=16384, r=8, p=1, 64 bytes, sal de 16), guardada como
  `scrypt$16384$8$1$<sal b64url>$<hash b64url>` en `sifen.usuarios.clave_hash` (su comentario dice bcrypt: no importa,
  es texto). Comparación con `timingSafeEqual`. Política: de 10 a 128 caracteres y distinta del usuario. Sin
  dependencias nuevas.
- **Entrar** (`POST /api/auth/login { usuario, clave }`). El usuario se recorta y se pasa a minúsculas (formato de
  `sifen.usuarios.usuario`: `^[a-z0-9._-]{3,40}$`).
  1. Límite por IP en memoria (`globalThis`): 30 intentos cada 15 min, si no `DEMASIADAS_SOLICITUDES` (429).
  2. Si el usuario no existe o está inactivo, se calcula igual un hash de relleno (mismo tiempo) y se responde
     `CREDENCIALES_INVALIDAS` (401).
  3. Si `bloqueado_hasta > now()`, `USUARIO_BLOQUEADO` (429) con los minutos que faltan.
  4. Clave mal: `intentos_fallidos + 1`; al llegar a `seguridad.maxIntentosLogin`, `bloqueado_hasta = now() +
     bloqueoMinutos` e `intentos_fallidos = 0`.
  5. Clave bien: limpia los contadores, pone `ultimo_acceso_en`, crea la sesión y registra `sesion.iniciar` en la
     bitácora.

  Los fallos se registran como `sesion.fallida`, con el usuario escrito y nunca la clave.
- **Token:** 32 bytes aleatorios en base64url, enviado en la cookie `farmacia_sesion` con `HttpOnly; SameSite=Strict;
  Path=/`, `Secure` solo si el pedido llegó por https, y `Max-Age` hasta `expira_en`. En la base va su sha256.
- **Leer la sesión** (`leerSesion(token, ahora, { renovar })`, en cada pedido). Busca por `token_hash` y une
  `sifen.usuarios`. Es inválida si:

  | Condición | Respuesta |
  |---|---|
  | `revocada_en` no es NULL | `NO_AUTENTICADO` |
  | `ahora ≥ expira_en` | revoca con `expirada`; `SESION_EXPIRADA` |
  | `ahora ≥ ultima_actividad_en + inactividad_minutos` | revoca con `inactividad`; `SESION_EXPIRADA` |
  | `usuario.activo = false` | revoca con `usuario_desactivado` |
  | `version_sesion` distinta de la del usuario | revoca con `clave_cambiada` |

  Si es válida y `renovar`, actualiza `ultima_actividad_en` cuando pasaron más de 60 s. La decisión está en la función
  pura `decidirExpiracion(…)`, que se prueba con un reloj fijo.
- **`solo_cambio_clave`:** si el usuario `debe_cambiar_clave`, la sesión solo sirve para
  `POST /api/auth/cambiar-clave` y `logout`. El resto responde `CAMBIO_CLAVE_REQUERIDO` (403).
- **Cambiar la clave:** sube `version_sesion` (cierra las demás sesiones), marca `debe_cambiar_clave = false` y crea
  una sesión nueva en la misma respuesta.
- **Salir:** revoca con `salida` y borra la cookie (`Max-Age=0`).
- **Primer administrador:** `corepack pnpm pos:crear-admin --usuario admin --nombre "…"`.
  - Si ya hay usuarios con rol administrador, se niega salvo `--forzar`.
  - Crea el usuario con una clave temporal aleatoria que imprime **una sola vez**, `debe_cambiar_clave = true` y rol
    `administrador`.

### 7.3 Guardas del servidor

`lib/auth/guardas.ts` (como `con()` de karu, con permisos):

```ts
export type Regla = Permiso | readonly Permiso[] | 'sesion' | 'publica'
export function conPermiso<C>(regla: Regla,
  manejador: (req: Request, ctx: C, sesion: SesionActiva | null) => Promise<Response>): (req: Request, ctx: C) => Promise<Response>
// 1. verificarPeticion(req) del motor (lib/sifen/seguridad/autenticar.ts:43), en todo método y regla (también 'publica'):
//    host en la lista (locales + SIFEN_HOSTS_PERMITIDOS), sec-fetch-site no cross-site/same-site, Origin = Host
//    → si devuelve un error: 403 ORIGEN_NO_PERMITIDO con su mensaje
// 2. sesión desde la cookie → si falta o es inválida: 401 (NO_AUTENTICADO | SESION_EXPIRADA) y borra la cookie
//    (con regla 'publica' no hay 401: el manejador recibe sesion = null)
// 3. solo_cambio_clave → 403 CAMBIO_CLAVE_REQUERIDO (salvo rutas de auth)
// 4. regla: Permiso → tienePermiso; lista → todos; 'sesion' → cualquiera con sesión → si no, 403 SIN_PERMISO
// 5. try { manejador } catch → respuesta de error (lib/pos/respuesta.ts); agrega X-Sesion-Inactividad-Expira (ISO)
export function exigirPermiso(sesion: SesionActiva, permiso: Permiso): void           // dentro de una ruta: acciones extra
export function tienePermiso(sesion: SesionActiva, permiso: Permiso): boolean
```

- **`proxy.ts`** (raíz del proyecto; exporta la función `proxy(request)` y `config.matcher`). Es un chequeo optimista:
  solo mira si hay cookie.

  ```ts
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon|apple-icon|login|api/auth/|api/sifen/salud).*)']
  ```

  Sin cookie, `/api/*` responde 401 `{ ok: false, error: { codigo: 'NO_AUTENTICADO', … } }` y una página redirige a
  `/login?volver=<ruta>`. Con cookie, `NextResponse.next()`. La validación real está en cada ruta: la guía de Next 16
  pide no depender solo del proxy. `/api/auth/*` queda fuera del proxy: cada una se protege sola y
  `GET /api/auth/sesion` sin cookie debe responder `{ autenticado: false }`, no 401.
- **`app/page.tsx`** pasa a ser componente de servidor asíncrono. Leer `cookies()` ya la vuelve dinámica: no declarar
  `export const dynamic` (pertenece al modelo de caché anterior de Next 16). Pasos:
  1. Lee la cookie con `(await cookies()).get('farmacia_sesion')`.
  2. `estadoSesionParaPagina(token)` (no lanza).
  3. Sin sesión, `redirect('/login')`; con `debeCambiarClave`, `redirect('/login?cambiarClave=1')`.
  4. Si no, `<SesionProvider inicial={estado}><PosWorkspace /></SesionProvider>`.
- **`/api/sifen/*`:** `app/api/sifen/[...ruta]/route.ts` lee la sesión (`leerSesion`) y la pasa a
  `atenderPedidoSifen(peticion, sesion)`.
  - `lib/sifen/http/express.ts` (NUEVO en farmacia) suma `sesion?: SesionSifen` a `Request` y la opción
    `sesion` en `despachar`.
  - `requerirCapacidad` exige la sesión y el permiso de la tabla 7.1; `actorDe(req)` devuelve
    `{ usuarioId: req.sesion?.usuarioId ?? null, tokenId: null }`.
  - `verificarPeticion` sigue protegiendo contra CSRF y DNS rebinding. Para usar el POS desde otras PC de la red,
    agregar su nombre o IP a `SIFEN_HOSTS_PERMITIDOS`.
  - `GET /api/sifen/salud` sigue siendo público.

  `SesionSifen = { usuarioId: number; permisos: ReadonlySet<string>; debeCambiarClave: boolean }` se define en
  `lib/sifen/http/express.ts`, para que `lib/sifen` no importe de `lib/auth`.

### 7.4 Guardas de la interfaz

- **`lib/api-cliente.ts`** (navegador):

  ```ts
  llamarApi<T>(metodo, ruta, cuerpo?): Promise<T>   // envoltorio { ok, data } | { ok, error }; error → ErrorApiPos
  ```

  Con 401, emite `window.dispatchEvent(new CustomEvent('farmacia:sesion-terminada', { detail: codigo }))`, salvo en
  `/api/auth/login`: una clave mal no es una sesión terminada (karu hace la misma excepción con `/api/login`). Lee
  `X-Sesion-Inactividad-Expira`. `lib/sifen-api.ts` hace lo mismo con su 401 (cambio de 3 líneas en `llamar`).
- **`components/pos-sesion-provider.tsx`:**
  - Contexto `{ usuario, permisos, tiene(p), salir() }`.
  - **Latido:** si hubo teclado o clic en los últimos 2 min, llama a `POST /api/auth/sesion/renovar` cada 2 min.
  - **Aviso** 60 s antes de la expiración por inactividad, con el botón «Seguir conectado».
  - **Al terminar la sesión** (evento o vencimiento local):
    1. vacía el carrito y los datos de receta (no la idempotencia de un cobro en curso);
    2. muestra «Tu sesión terminó»;
    3. lleva a `/login?motivo=expirada`.
- **`components/pos-requiere-permiso.tsx`:**

  ```tsx
  <RequierePermiso permiso="…" alternativa={<SinPermiso/>}>
  ```

  Es el equivalente de `GuardRol` de karu. El servidor igual rechaza.
- **Navegación** (`pos-workspace.tsx`): cada `navItem` lleva su `permiso`, y la barra lateral muestra solo los
  permitidos. Las acciones sin permiso se ocultan, o abren la autorización de supervisor si existe esa vía
  (cambio de lote, dispensa). La barra superior muestra el usuario real y «Salir».
- **Acciones disponibles del servidor:** `GET /api/ventas/{id}` devuelve
  `acciones: { anular: { permitido, motivo }, devolver: { … }, reimprimir: { … } }`, como `AccionesDisponibles` del
  motor. La interfaz no decide sola.

### 7.5 Autorizaciones de supervisor (`lib/auth/autorizaciones.ts`)

- **`POST /api/autorizaciones`** (`conPermiso('sesion')`):

  ```
  { usuario, clave, permiso: 'farmacia.controlados.dispensar' | 'ventas.cambiar_lote', contexto }
  ```

  1. Valida las credenciales del autorizante con el mismo bloqueo que el login.
  2. Exige que el autorizante tenga el permiso y que sea otra persona.
  3. Crea la fila con `expira_en = now() + farmacia.autorizacionMinutos` y registra `autorizacion.crear` en la
     bitácora.
  4. Responde `{ id, expiraEn, autorizadoPor: nombre }`.
- **`consumirAutorizaciones(c, usos, ventaId)`**, dentro de la venta:
  - comprueba que cada uso esté dentro del `contexto`, que el permiso coincida y que no haya vencido;
  - marca `usada_en`/`venta_id` con `UPDATE … WHERE id = ANY($1) AND usada_en IS NULL AND expira_en > now()
    RETURNING id`;
  - si vuelven menos filas que las pedidas, `AUTORIZACION_INVALIDA` (403) y se revierte la venta.

  Una autorización sirve para una sola venta y puede cubrir varias líneas de esa venta.

---

## 8. Comprobantes y factura electrónica

### 8.1 Copia histórica

En la transacción de la venta se guardan:

- **los ítems con todo lo impreso** (sección 4.7);
- **`snapshot_emisor`**, armado por `snapshotEmisor(c)` del puente:

  ```ts
  { ruc; razonSocial; nombreFantasia; establecimiento: { codigo; direccion; ciudad; telefono; email } | null;
    punto; timbrado: { numero; fechaInicio; fechaFin } | null; ambiente: 'test' | 'prod' }
  ```

  Todos los campos de texto pueden ser `null`: con el emisor sin configurar (solo ticket interno) igual se guarda la
  copia, con los nulos;

- **`plantilla_ticket_id`**: la versión vigente;
- **`logo_sha256`**: el logo actual de `sifen.archivos`. Antes se archiva con
  `INSERT INTO pos.logos_historial … ON CONFLICT DO NOTHING`, sin importar por qué ruta cambió;
- **`kude_formato`**: `kude.formato` del motor.

Reimprimir usa solo esos datos y el XML firmado de `sifen.documentos`, que no cambia.

### 8.2 Plantilla de ticket (adaptada de karu, FASE 29)

```ts
export interface ConfigTicket {
  anchoPapel: 58 | 80
  encabezado: string[]          // hasta 4 renglones de 42 caracteres (teléfono, redes, horario)
  mensajeFinal: string[]        // hasta 3 renglones; vacío → «¡Gracias por su compra!»
  mostrarLogo: boolean
  mostrarCajero: boolean
  mostrarCliente: boolean       // con factura electrónica se muestra siempre
  mostrarFechaHora: boolean     // ídem
  mostrarCantidadArticulos: boolean
  mostrarLoteVencimiento: boolean
  mostrarPrincipioActivo: boolean
  mostrarCondicionVenta: boolean
  mostrarAvisoCadenaFrio: boolean
  leyendaControlados: string | null   // p. ej. «Dispensado bajo receta archivada»
  copias: 1 | 2
}
```

- `validarConfigTicket(entrada): Resultado<ConfigTicket>` es el equivalente de `validarAjustes` de karu
  (`src/lib/admin.ts:191-248`).
- **Guardar** (`PUT /api/comprobantes/plantilla`, `comprobantes.configurar`): en una transacción, se bloquea la versión
  vigente (`FOR UPDATE`), pasa a `vigente = false` y se inserta `version + 1`. Queda en la bitácora `plantilla.cambiar`.
- No confundir con `/api/sifen/plantillas` del motor: son plantillas de JSON para emitir documentos, otra cosa.

### 8.3 Renglones del ticket (`lib/comprobantes/ticket.ts`, puro)

Adaptación de `renglonesFactura` y `personalizar` de karu (`src/lib/ticketsTermicos.ts:132-163,235-308`):

```ts
export type Renglon =
  | { t: 'texto'; texto: string; alinear?: 'izq' | 'centro' | 'der'; negrita?: boolean; grande?: boolean }
  | { t: 'par'; izq: string; der: string; negrita?: boolean }
  | { t: 'separador' } | { t: 'espacio'; lineas?: number } | { t: 'qr'; datos: string }
  | { t: 'logo'; sha256: string } | { t: 'corte' }
export function renglonesTicket(datos: DatosTicket, config: ConfigTicket): Renglon[]
```

- **Con factura electrónica** (`datos.documento` presente):
  - «Factura electrónica 001-001-0000123», timbrado y vigencia, «CONTADO»;
  - cliente y fecha **siempre**;
  - liquidación de IVA;
  - leyenda de consulta y `https://ekuatia.set.gov.py/consultas`;
  - QR (`dCarQR` del XML, que lee `qrDeDocumento` del puente);
  - CDC y la leyenda del KuDE (constantes como las de karu).
- **Sin factura:** «COMPROBANTE INTERNO N° 0000123» y «SIN VALOR FISCAL - No es una factura».
- **Ítems:** `cantidad× descripción (presentación)` y total. Debajo, opcionalmente:
  - «Lote X · Vto MM/AAAA» (`mostrarLoteVencimiento`);
  - principio activo;
  - condición de venta;
  - receta N° (solo número, nunca datos del paciente).
- **Liquidación:** solo las tasas con monto (`renglonesLiquidacion` de karu): «Gravada 10%», «IVA 10%», «Gravada 5%»,
  «IVA 5%», «Exentas».
- Aviso de cadena de frío y `leyendaControlados` si corresponde.
- Pie: `mensajeFinal`.
- **`components/pos-ticket-preview.tsx`** dibuja los renglones en HTML de 58 u 80 mm, con CSS de impresión, para
  imprimir desde el navegador. La impresión ESC/POS con el `print-api` de karu queda para más adelante.

### 8.4 KuDE

- El KuDE oficial lo genera el motor desde el XML firmado.
- **KuDE histórico** (`lib/comprobantes/kude-historico.ts`):

  ```ts
  generarKudeHistorico(xml, formato, logoSha256 | null): Promise<Buffer>
  ```

  Escribe el logo de `pos.logos_historial` en `DIR_CACHE/logo-<sha>.<ext>` si no está (escritura atómica, como
  `rutaDelLogo` de `lib/sifen/kude/kude.ts:26-40`). Después llama a `generateKuDE` de
  `lib/sifen/kude/kudeGenerador.ts`, con la firma declarada en `kude.ts:14`. **No se modifica `kude.ts`.**
- `GET /api/ventas/{id}/kude` usa `kude_formato` y `logo_sha256` de la venta. `GET /api/sifen/documentos/{id}/kude`
  sigue existiendo, con el logo actual.
- `comprobantes.impresionFactura`:
  - `'kude_pdf'` (por defecto): al cobrar con factura se abre el KuDE histórico.
  - `'ticket'`: se imprime el ticket con factura de 8.3. Requiere validar el KuDE en formato ticket (R7).
- **Formato y logo** (`comprobantes.configurar`):
  - `PUT /api/comprobantes/kude { formato }` llama a `cambiarKude` del motor;
  - `PUT /api/comprobantes/logo { tipoMime, contenidoBase64 }` llama a `cambiarLogo` del motor (PNG o JPEG, hasta
    500 KB) y archiva;
  - `DELETE /api/comprobantes/logo` llama a `quitarLogo`;
  - `GET /api/comprobantes/logo/{sha}` (con sesión) entrega la imagen archivada para la vista previa del ticket.

  Las tres primeras envuelven `cambiarKude`, `cambiarLogo` y `quitarLogo` de `lib/sifen/servicios/ajustes.ts`, con el
  permiso `comprobantes.configurar`. Las rutas del motor `/api/sifen/configuracion/kude` y
  `/api/sifen/configuracion/kude/logo` siguen existiendo y piden `facturacion_electronica.configurar`. Como el logo
  también se archiva al vender (8.1), el historial queda completo aunque se cambie por la ruta del motor.

### 8.5 IVA por ítem (`lib/comprobantes/impuestos.ts`, port de `karu/src/lib/impuestos.ts`)

- Se portan tal cual: `Impuesto { ivaTipo, ivaTasa, ivaBase }`, `validarImpuesto`, `textoIva`, `desglosar` (base
  gravada según NT 13: `[100·T·P]/[10000+tasa·P]`) y `liquidar(lineas, descuentoGlobal)`. El descuento global se
  reparte por el bruto de cada línea y se redondea solo en los totales.
- **El servidor liquida con los datos copiados** en `venta_items`. La prueba I-VEN-10 compara `liquidar()` con los
  totales del motor (`total` y `totalIva` de `obtenerDetalle(id)`, `lib/sifen/servicios/documentos.ts:175`) en casos de
  10 %, 5 %, exento, exonerado y gravado parcial, con descuento. Si no coinciden, se corrige el POS, no el motor.
- El carrito muestra el IVA con la misma función: `impuestos.ts` es puro y lo importa el componente.

### 8.6 Cambios en el motor SIFEN (ADAPTADO, mínimos)

1. **`lib/sifen/domain/esquemas.ts`, `objetoItem`.** Agregar campos opcionales:

   ```ts
   lote: texto(1, 80).optional()            // E751 dNumLote
   vencimiento: esquemaDia.optional()        // E752 dVencMerc (AAAA-MM-DD)
   ivaTipo: z.literal([1, 2, 3, 4]).optional()
   ivaBase: <entero 1–99>.optional()
   ```

   Reglas cruzadas en `esquemaItemMinimo`:
   - `ivaTipo` 2 o 3 → `iva` 0 y sin `ivaBase`;
   - `ivaTipo` 1 → `iva` 5 o 10 y sin `ivaBase`;
   - `ivaTipo` 4 → `iva` 5 o 10 y `ivaBase` obligatorio;
   - sin `ivaTipo`, como hoy.
2. **`lib/sifen/completado/documento.ts`, `mapearItem`.** Si viene `ivaTipo`, calcular
   `{ ivaTipo, ivaProporcion: tipo 4 ? ivaBase : tipo 1 ? 100 : 0, iva }`; si no, `IVA[i.iva]` como hoy. Copiar
   `lote` y `vencimiento` al ítem: xmlgen arma `gRasMerc`.
3. Registrar ambos archivos en `ADAPTADOS` de `scripts/sifen-comparar-origen.mjs`. El sha256 del original (fin de
   línea LF) se obtiene con:

   ```
   node -e "const f=require('fs'),c=require('crypto');for(const p of process.argv.slice(1))console.log(p,c.createHash('sha256').update(f.readFileSync(p,'utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n'),'utf8').digest('hex'))" ../BackendApp/src/domain/esquemas.ts ../BackendApp/src/completado/documento.ts
   ```

   Es el mismo cálculo que `lf()` + `sha256()` de `scripts/sifen-comparar-origen.mjs:67-68` y solo lee BackendApp.
   Anotar también los dos archivos en `lib/sifen/LEEME.md`. Los archivos que solo existen en farmacia (`pos-puente.ts`,
   `http/express.ts`, `pruebas/configurar.ts`) no van en `ADAPTADOS`: el comparador recorre solo los de BackendApp.
4. **Nuevo `lib/sifen/pos-puente.ts`** (NUEVO en farmacia). Es el único punto por donde el POS usa el motor:

   ```ts
   export async function emitirFacturaEnTransaccion(c: PoolClient, minimo: DocumentoMinimo, actor: Actor):
     Promise<{ documentoId: number; yaExistia: boolean; advertencias: string[] }>
     // = esquemaDocumentoMinimo.safeParse (errores → ErrorApi VALIDACION con detalles ruta/mensaje)
     //   + completarDocumento(minimo, await valoresEmision(), new Date()) (como pedidoMinimo, servicios/documentos.ts:288)
     //   + emitirEnTransaccion(c, pedido, actor, 'interfaz')
   export async function despuesDeConfirmar(documentoId: number, esperarSegundos: number): Promise<DocumentoResumen>
     // despertarCola(); esperarResultado(id, min(esperar, envio.esperaMaximaSegundos)); obtenerResumen(id)
   export async function snapshotEmisor(c: Ejecutor): Promise<SnapshotEmisor>
   export async function logoVigente(c: Ejecutor): Promise<{ sha256: string; tipoMime: string; contenido: Buffer } | null>
   export async function qrDeDocumento(documentoId: number): Promise<string | null>     // <dCarQR> del xml_firmado, des-escapado
   export async function cancelarFactura(documentoId: number, motivo: string, actor: Actor): Promise<EstadoDocumento>
   export async function inutilizarFactura(documentoId: number, motivo: string, actor: Actor): Promise<EstadoDocumento>
   export async function nominarFactura(documentoId: number, cliente: ClienteMinimo, motivo: string, actor: Actor): Promise<void>
   export async function emitirNotaCredito(facturaId: number, nc: NotaCreditoMinima, actor: Actor): Promise<{ documentoId: number }>
   export async function estadoDocumento(documentoId: number): Promise<EstadoDocumento>
   ```

### 8.7 De la venta al documento mínimo (`lib/ventas/documento-sifen.ts`, puro)

| Venta | DocumentoMinimo |
|---|---|
| `referencia_sifen` (`V-<id>`) | `referencia` |
| `cliente` (ya es un `ClienteMinimo`), o nada | `cliente` tal cual (innominado si falta) |
| cada `venta_item` | `items[]`: `codigo = codigo_item`, `descripcion = "<nombre> <presentación>"`, `cantidad`, `precioUnitario`, `descuento` (si > 0), `iva = iva_tasa`, `ivaTipo`, `ivaBase` (solo tipo 4), `unidadMedida = unidad_medida_sifen`, `lote` y `vencimiento` (si el lote no es genérico) |
| `venta_pagos` | `pagos[]`: `{ tipo, monto, descripcion?, tarjeta? }`. El monto aplicado, no lo entregado (el motor no conoce el vuelto). |

### 8.8 Parámetros de factura electrónica (pantalla de la fase 9)

`components/pos-sifen-settings.tsx`, con pestañas como las de karu. Ver se permite con `facturacion_electronica.ver`;
editar, con `.configurar`.

1. **General:** ambiente y modo de envío (`PUT /configuracion/sifen`), emisión por defecto (`/configuracion/emision`),
   `ventas.emitirFactura` y salud del sistema (`/sistema/salud`, `/sifen/semaforo`).
2. **Empresa:** emisor y actividades; establecimientos con buscador de ciudades; puntos de expedición.
3. **Timbrados y numeración:** timbrados, CSC por timbrado, numeraciones de factura y nota de crédito, huecos.
4. **Certificado:** carga del `.p12` (FileReader a base64), vigencia y activación.

Los cuerpos están en `docs/SIFEN.md` §3. Las funciones nuevas van en `lib/sifen-api.ts`. Los errores de validación
traen `detalles[].ruta` para marcar el campo.

---

## 9. Contratos de API

Toda respuesta usa el envoltorio del motor: `{ ok: true, data }` o `{ ok: false, error: { codigo, mensaje, detalles } }`.
Las fechas van en ISO 8601; los importes en guaraníes enteros.

**Códigos de error del POS** (`lib/pos/errores.ts`). Los del motor (`ErrorApi`) pasan con su propio estado HTTP.

| Código | HTTP | Código | HTTP |
|---|---|---|---|
| `VALIDACION` | 400 | `REQUIERE_AUTORIZACION` | 403 |
| `NO_AUTENTICADO`, `SESION_EXPIRADA`, `CREDENCIALES_INVALIDAS` | 401 | `AUTORIZACION_INVALIDA` | 403 |
| `CAMBIO_CLAVE_REQUERIDO`, `SIN_PERMISO`, `ORIGEN_NO_PERMITIDO` | 403 | `NO_ENCONTRADO` | 404 |
| `USUARIO_BLOQUEADO`, `DEMASIADAS_SOLICITUDES` | 429 | `CONFLICTO`, `STOCK_INSUFICIENTE`, `LOTE_NO_VENDIBLE`, `ESTADO_NO_PERMITE` | 409 |
| `RECETA_REQUERIDA`, `RECETA_INVALIDA` | 422 | `INTERNO` | 500 |

`traducirErrorPg(e)` convierte los errores de PostgreSQL:

| Error de PostgreSQL | Código del POS |
|---|---|
| `23514` en `lotes_saldo_no_negativo` | `STOCK_INSUFICIENTE` |
| `23514` en `libro_dispensacion_con_receta` / `venta_items_receta` | `RECETA_REQUERIDA` |
| `55P03` y `40P01` | `CONFLICTO` |
| `P0002` (`no_data_found`) | `NO_ENCONTRADO` |

**Rutas** (handler en `lib/<módulo>/rutas.ts`; `app/api/…/route.ts` solo lo reexporta, sin configuración de segmento:
desde Next 15 los GET de las rutas ya son dinámicos):

| Método y ruta | Regla | Cuerpo / consulta → respuesta |
|---|---|---|
| `POST /api/auth/login` | pública | `{ usuario, clave }` → `EstadoSesionPos` + cookie |
| `POST /api/auth/logout` | sesión | → `{}` (borra cookie) |
| `GET /api/auth/sesion` | pública (no renueva) | → `EstadoSesionPos { autenticado, usuario: { id, usuario, nombre, roles, permisos, debeCambiarClave } \| null, expiraEn, inactividadExpiraEn }` |
| `POST /api/auth/sesion/renovar` | sesión | → `EstadoSesionPos` |
| `POST /api/auth/cambiar-clave` | sesión (incluye solo cambio de clave) | `{ claveActual, claveNueva }` → `EstadoSesionPos` |
| `POST /api/autorizaciones` | sesión | `{ usuario, clave, permiso, contexto }` → `{ id, expiraEn, autorizadoPor }` |
| `GET`/`POST /api/usuarios`, `PUT /api/usuarios/{id}`, `POST /api/usuarios/{id}/restablecer-clave` | `usuarios.administrar` | alta, edición (roles, excepciones, perfil, activo), clave temporal |
| `GET`/`POST /api/roles`, `PUT /api/roles/{id}` | `usuarios.administrar` | roles y sus permisos (los de sistema no cambian de código) |
| `GET /api/articulos` | `articulos.ver` | `?q&pagina` → `Listado<ArticuloCatalogo>` |
| `GET /api/articulos/buscar` | `articulos.ver` | `?q` → `ArticuloCatalogo[]` (≤30) o coincidencia por código de barras |
| `GET /api/articulos/{id}` | `articulos.ver` | → `ArticuloCatalogo` con todos sus lotes |
| `POST /api/articulos`, `PUT /api/articulos/{id}` | `articulos.editar` | `ArticuloEntrada` (artículo + principios + presentaciones + códigos) |
| `POST /api/lotes` | `stock.recibir` | `{ proveedor, comprobante?, items: [{ articuloId, presentacionId, cantidad, lote, vencimiento, costoUnitario }] }` → ingreso. Crea el lote o suma al existente (el vencimiento debe coincidir). Movimiento `ingreso_compra`. |
| `GET /api/lotes` | `stock.ajustar` | `?articuloId` → `LoteAjuste[]`: los lotes que se pueden ajustar, también los agotados, con su último movimiento |
| `PUT /api/lotes/{id}/estado` | `lotes.cambiar_estado` | `{ estado, motivo }` (bitácora `lote.cambiar_estado`) |
| `POST /api/inventario/ajustes` | `stock.ajustar` (+ `farmacia.controlados.ajustar` si es controlado) | `{ loteId, tipo: ajuste_positivo\|ajuste_negativo\|baja_vencimiento\|baja_retiro, cantidad, motivo, despuesDe? }` → 201 (200 si `yaExistia`). `despuesDe`: el último movimiento del lote que vio la pantalla; si después hubo otro → `CONFLICTO`, y si es este mismo ajuste, no se repite. |
| `GET /api/inventario/movimientos` | `articulos.ver` | `?q&articuloId&loteId&desde&hasta&sentido=entrada\|salida&pagina` → `Listado<MovimientoKardex>` (de a 50) |
| `GET /api/farmacia/alertas` | `articulos.ver` | → 6.5 |
| `GET /api/farmacia/libro`, `GET /api/farmacia/libro/exportar`, `GET /api/farmacia/libro/verificar` | `farmacia.controlados.auditar` | 6.4 |
| `POST /api/ventas` | `ventas.crear` | `PedidoVenta` (abajo), `?esperarSegundos` → 201 `ResultadoVenta` (200 si `yaExistia`) |
| `GET /api/ventas` | `ventas.ver` | `?desde&hasta&estado&q&pagina` → `Listado<VentaResumen>` |
| `GET /api/ventas/{id}` | `ventas.ver` | → `VentaDetalle` (ítems, lotes, documento, devoluciones, `acciones`) |
| `GET /api/ventas/{id}/ticket` | `ventas.ver` | → `{ renglones, config }` (copia histórica) |
| `GET /api/ventas/{id}/kude` | `ventas.ver` | → `application/pdf` (KuDE histórico) |
| `POST /api/ventas/{id}/anular` | `ventas.anular` | `{ motivo }` (5 a 500 caracteres) → `VentaDetalle` |
| `POST /api/ventas/{id}/devoluciones` | `devoluciones.crear` | `{ items: [{ ventaItemId, cantidad }], motivoSifen, motivo, cliente?: ClienteMinimo }` (cliente: para nominar una factura innominada) → devolución |
| `POST /api/devoluciones/{id}/reintentar` | `devoluciones.crear` | → devolución |
| `GET /api/comprobantes/plantilla` / `PUT` | sesión / `comprobantes.configurar` | `ConfigTicket` |
| `PUT`/`DELETE /api/comprobantes/logo`, `PUT /api/comprobantes/kude` | `comprobantes.configurar` | 8.4 |
| `GET /api/comprobantes/logo/{sha}` | sesión | imagen |
| `GET /api/ajustes` / `PUT` | sesión / `ajustes.editar` | 4.8 |
| `GET /api/bitacora` | `auditoria.ver` | `?accion&usuarioId&desde&hasta&pagina` |
| `/api/sifen/*` | tabla 7.1 | sin cambios de contrato |

```ts
// lib/ventas/esquemas.ts (zod) — PedidoVenta = z.infer<typeof esquemaPedidoVenta>
{
  idempotencia: string (uuid),
  cliente?: ClienteMinimo,   // validado con esquemaClienteMinimo del motor (lib/sifen/domain/esquemas.ts:88):
                             // { ruc, nombre } o { documento, documentoTipo, nombre }; nombre de 4 a 250 caracteres
  items: Array<{ presentacionId: number, cantidad: number (1..10000), loteId: number, descuento?: number (>=0),
                 motivoCambioLote?: string (5..200), recetaRef?: string }> (1..200),
  recetas?: Array<{ ref: string, tipo: 'simple'|'archivada'|'oficial', numero: string, fechaEmision: 'YYYY-MM-DD',
                    prescriptor: { nombre: string, registro?: string, especialidad?: string },
                    paciente?: { nombre: string, documentoTipo: 1|2|3|4|9, documento: string, domicilio?: string },
                    retenida: boolean }>,
  autorizaciones?: string[] (uuid),
  pagos: Array<{ tipo: 'efectivo'|'tarjeta_debito'|'tarjeta_credito'|'transferencia'|'billetera'|'pago_electronico'|'otro',
                 monto: number, entregado?: number (solo efectivo), descripcion?: string (obligatoria con 'otro'),
                 tarjeta?: { marca?, procesamiento?, codigoAutorizacion?, ultimosDigitos? } }> (1..10)
                 // Σ monto = total de la venta; vuelto = entregado − monto
}
// ResultadoVenta = { venta: VentaResumen, yaExistia: boolean, documento: DocumentoResumen | null, advertencias: string[] }
```

---

## 10. Plan de pruebas

### 10.1 Infraestructura

- **`corepack pnpm test`** = `node scripts/pos-pruebas.mjs`:
  1. Crea `farmacia_pos_test` desde `template0`. Si quedó de una corrida anterior, la borra con `WITH (FORCE)`.
  2. Migra `sifen` y `pos` (`--base`).
  3. Corre `node --test --test-force-exit --test-concurrency=1 --disable-warning=MODULE_TYPELESS_PACKAGE_JSON` sobre
     los `*.test.ts` de `lib/`. La lista la arma el corredor con `fs.readdirSync('lib', { recursive: true })` y deja
     afuera `lib/sifen/pruebas/`, que corre `sifen:prueba`. Variables:
     - `DATABASE_URL` apuntando a la base de prueba;
     - `SIFEN_SIMULADO=true`;
     - un directorio de datos temporal, con las mismas variables que `scripts/sifen-prueba.mjs`.
  4. **Siempre** borra la base y el directorio al terminar.

  **Guarda:** se niega a correr si el nombre de la base no termina en `_test`.
- **`lib/pos/pruebas/fixtures.ts`** crea datos únicos por prueba: usuarios con rol, artículo con presentaciones,
  lote con stock por `registrar_movimiento('apertura')`, sesión iniciada y Request con cookie.
  `asegurarSifenConfigurado()` configura el motor una sola vez y es idempotente. Sale de
  `lib/sifen/pruebas/flujo-completo.test.ts`, extraído a `lib/sifen/pruebas/configurar.ts`, con el certificado de
  prueba de node-forge.
- **E2E:** `corepack pnpm test:e2e` = `node scripts/pos-e2e.mjs`:
  1. Prepara `farmacia_e2e_test` (migra, crea usuarios y catálogo de prueba, configura SIFEN simulado).
  2. Corre `playwright test` con esa `DATABASE_URL`. `playwright.config.ts` usa `channel: 'chrome'`, puerto 3200 y
     `webServer: corepack pnpm build && corepack pnpm start -p 3200`, con `workers: 1`.
  3. Borra la base.
- **Reloj:** las funciones con tiempo reciben `ahora`/`hoy`. Para la expiración en E2E se «viaja en el tiempo» con SQL
  sobre la base `_test` (`UPDATE pos.sesiones SET ultima_actividad_en = now() - interval '2 hours'`).

### 10.2 Unitarias (sin base)

| Id | Archivo | Caso → esperado |
|---|---|---|
| U-FEFO-01 | `lib/farmacia/fefo.test.ts` | Orden: vencimiento ascendente, NULL al final, empate por `recibidoEn` y por `id` |
| U-FEFO-02 | idem | Vencido (vencimiento = ayer) → `vencido`; vencimiento = hoy → vendible |
| U-FEFO-03 | idem | Cuarentena, bloqueado, retirado y saldo 0 → su motivo; nunca sugeridos |
| U-FEFO-04 | idem | `diasBloqueo = 30`: vence en 29 días → `bloqueo_previo_vencimiento` |
| U-FEFO-05 | idem | Fraccionamiento: lote A con 15, B con 40; caja x20 → sugiere B; blíster x10 → sugiere A |
| U-FEFO-06 | idem | `asignarFefo` reparte 3 cajas entre A (1 caja) y B (2); `faltante` cuando no alcanza |
| U-FEFO-07 | idem | `reservado` del carrito descuenta |
| U-FEFO-08 | idem | `esCambioDeLote`: elegir B con A vendible y disponible → `cambio: true`, `loteSugeridoId: A` |
| U-FEFO-09 | idem | Mismo vencimiento → no es cambio; A sin disponible para la presentación → no es cambio |
| U-VTO-01..03 | `lib/farmacia/vencimientos.test.ts` | Bordes 90/60/30/0/−1 días; `sin_vencimiento`; días calendario sin errores de zona horaria |
| U-REC-01..06 | `lib/farmacia/recetas.test.ts` | Cada fila de la tabla 6.3: falta receta, tipo no aceptado, falta documento o registro, no retenida, vencida (31 días), tope de unidades |
| U-IVA-01..04 | `lib/comprobantes/impuestos.test.ts` | Portar los casos de `karu/tests/unit/impuestos.test.ts`: 10 %, 5 %, exento, exonerado, gravado parcial y descuento global repartido |
| U-TCK-01 | `lib/comprobantes/ticket.test.ts` | Venta interna de referencia → igual al archivo `lib/comprobantes/fixtures/ticket-interno.json` (con `ACTUALIZAR_GOLDEN=1` se regenera) |
| U-TCK-02 | idem | Con factura → cliente y fecha aunque `mostrarCliente` y `mostrarFechaHora` sean false; QR, CDC y leyendas presentes |
| U-TCK-03 | idem | Interruptores apagados → desaparecen cajero, lote, principio y cantidad de artículos; encabezado y pie propios |
| U-TCK-04 | idem | Ticket con controlado → leyenda y N° de receta, **sin** datos del paciente |
| U-AUTH-01 | `lib/auth/claves.test.ts` | El hash verifica; otra clave no; formato `scrypt$…`; política de largo |
| U-AUTH-02 | `lib/auth/catalogo-permisos.test.ts` | Administrador = todo; rol más concedido menos quitado; quitado gana sobre el rol |
| U-AUTH-03 | `lib/auth/sesiones-reglas.test.ts` | `decidirExpiracion`: vigente, expirada (absoluta), inactividad (borde exacto) y revocada |
| U-AUTH-04 | `lib/auth/cookies.test.ts` | `Set-Cookie` con HttpOnly, SameSite=Strict y Path=/; Secure solo con https; leer la cookie entre varias |
| U-DOC-01 | `lib/ventas/documento-sifen.test.ts` | Venta → DocumentoMinimo: código por presentación, lote y vencimiento solo en lotes reales, `ivaTipo`/`ivaBase`, pagos aplicados |
| U-BUS-01 | `lib/catalogo/busqueda.test.ts` | `normalizar` JS = tabla de `pos.normalizar` (casos con tildes, ñ y mayúsculas); escape de `%`/`_` |

### 10.3 Integración (base `farmacia_pos_test`)

| Id | Archivo | Caso → esperado |
|---|---|---|
| I-MIG-01 | `lib/pos/pruebas/migraciones.test.ts` | `pos:migrar --verificar` sin pendientes; las 7 migraciones registradas con sha256 |
| I-MIG-02 | idem | `pos.permisos` = `PERMISOS` del código (mismo conjunto y descripciones) |
| I-MIG-03 | idem | Escribir directo `UPDATE pos.lotes SET saldo …`, `INSERT` en `movimientos_stock` o `libro_controlados`, `UPDATE`/`DELETE`/`TRUNCATE` del libro o la bitácora → error `42501` |
| I-INV-01 | `lib/inventario/movimientos.test.ts` | `apertura` +100 → saldos de lote y artículo correctos; `venta` −30 → 70; −80 → `STOCK_INSUFICIENTE` |
| I-INV-02 | idem | Cambiar `es_controlado` con stock → error; con stock 0 → permitido |
| I-LIB-01 | `lib/farmacia/libro.test.ts` | Controlado: apertura, venta, anulación y devolución → folios 1..4 contiguos, saldos encadenados, `verificar_libro` sin filas |
| I-LIB-02 | idem | Falsificación: en la base de prueba, `ALTER TABLE pos.libro_controlados DISABLE TRIGGER USER`, alterar una cantidad, volver a habilitar → `verificar_libro` informa ese folio |
| I-LIB-03 | idem | Venta de un controlado sin datos de receta en `libro` → `RECETA_REQUERIDA` y nada escrito |
| I-SES-01 | `lib/auth/sesiones.test.ts` | Login bien → cookie y sesión; clave mal × N → `USUARIO_BLOQUEADO`; con `bloqueado_hasta` pasado → entra |
| I-SES-02 | idem | Expiración absoluta y por inactividad (se cambia la fila) → `SESION_EXPIRADA` y la sesión queda revocada |
| I-SES-03 | idem | Cambiar la clave → las otras sesiones dan 401; usuario desactivado → 401; logout → 401 |
| I-SES-04 | idem | `debe_cambiar_clave` → otras rutas 403 `CAMBIO_CLAVE_REQUERIDO`; tras cambiarla → 200 |
| I-ACC-01 | `lib/pos/pruebas/matriz-acceso.test.ts` | Tabla (ruta, método, regla): sin cookie → 401; con un usuario sin el permiso → 403; con el permiso → distinto de 401/403. Cubre **todas** las rutas de la sección 9, incluidas las `/api/sifen/*` principales (por `atenderPedidoSifen`). |
| I-ACC-02 | idem | POST con `Origin: https://otro.sitio`, o cualquier pedido con `Host: otro.example` → 403 `ORIGEN_NO_PERMITIDO` |
| I-ACC-03 | `lib/pos/pruebas/rutas-protegidas.test.ts` | Estática: cada `app/api/**/route.ts` reexporta de un `lib/*/rutas.ts` y cada handler exportado está envuelto en `conPermiso` (lista de excepciones: login, salud) |
| I-AUT-01 | `lib/auth/autorizaciones.test.ts` | Regente autoriza a cajero → id; el cajero no se autoriza a sí mismo; autorizante sin el permiso → 403; clave mal suma intentos |
| I-AUT-02 | idem | Reusar una autorización en otra venta → `AUTORIZACION_INVALIDA`; vencida → idem; fuera de contexto (otro artículo) → idem |
| I-VEN-01 | `lib/ventas/crear-venta.test.ts` | Venta libre FEFO con factura (simulador): lote descontado, kardex, ítems copiados, documento `aprobado`, `referencia = V-<id>`, totales iguales a los del motor |
| I-VEN-02 | idem | Lote no FEFO sin permiso → `REQUIERE_AUTORIZACION`; con permiso y sin motivo → `VALIDACION`; con autorización de regente y motivo → OK con `lote_sugerido_id` y autorización guardados |
| I-VEN-03 | idem | Lote vencido, en cuarentena o bloqueado → `LOTE_NO_VENDIBLE`; sin saldo → `STOCK_INSUFICIENTE`; nada cambia en la base |
| I-VEN-04 | idem | Controlado: sin receta → `RECETA_REQUERIDA`; receta vencida → `RECETA_INVALIDA`; cajero sin permiso y sin autorización → `REQUIERE_AUTORIZACION`; con autorización → OK, libro con `autorizado_por` y datos del paciente |
| I-VEN-05 | idem | Fraccionamiento: blíster + unidad del mismo lote → descuenta `10 + 1` unidades base |
| I-VEN-06 | idem | Precio o IVA mandados por el navegador se ignoran: el servidor usa los de la base |
| I-VEN-07 | idem | Falla la factura (se quita el certificado en la base de prueba → `CONFIGURACION_INCOMPLETA`) → **todo revertido**: saldo, kardex, libro, autorizaciones y numeración sin cambios |
| I-VEN-08 | idem | `ventas.emitirFactura = false` → venta sin `documento_id`, ticket interno |
| I-VEN-09 | idem | Misma `idempotencia` dos veces → una sola venta, la segunda con `yaExistia`; mismo id y cuerpo distinto → `CONFLICTO` |
| I-VEN-10 | idem | Una venta por caso de IVA (10 %, 5 %, exento, exonerado, gravado parcial, con descuento) → `total` y `total_iva` de la venta = `total` y `totalIva` del documento (`obtenerDetalle`) |
| I-CON-01 | `lib/ventas/concurrencia.test.ts` | Lote con 5; dos ventas simultáneas de 5 (`Promise.allSettled`) → una 201 y otra `STOCK_INSUFICIENTE`; saldo 0; Σ movimientos = −5 |
| I-CON-02 | idem | Lote con 10; 20 ventas simultáneas de 1 → exactamente 10 confirmadas; saldo 0; nunca negativo; libro (controlado) con folios contiguos y `verificar_libro` limpio |
| I-CON-03 | idem | 20 pares de ventas cruzadas (artículos 1 y 2, en orden inverso) → ningún `40P01` sin traducir; todas las respuestas son 201 o `CONFLICTO` |
| I-CON-04 | idem | Misma `idempotencia` en paralelo → una venta; ambas respuestas con el mismo `venta.id` |
| I-CON-05 | idem | La misma autorización en dos ventas paralelas → solo una la usa |
| I-CON-06 | idem | Anulación y devolución en paralelo sobre la misma venta → una gana y la otra recibe `ESTADO_NO_PERMITE`; stock coherente |
| I-ANU-01 | `lib/ventas/anular-venta.test.ts` | Venta sin factura con 2 lotes → anular → cada lote vuelve a su saldo exacto; movimientos `anulacion_venta` con `revierte_id`; libro `anulacion_dispensacion`; segunda anulación → sin cambios |
| I-ANU-02 | idem | Con factura aprobada → cancelación registrada (simulador) → `anulada` y stock repuesto |
| I-ANU-03 | idem | Documento cancelado por `/api/sifen` directamente → `conciliarVentas()` revierte (`anulada_por` NULL) |
| I-ANU-04 | idem | Factura con más de 48 h (se ajusta `aprobado_en` en la base de prueba) → `PLAZO_VENCIDO`; la devolución total funciona |
| I-DEV-01 | `lib/ventas/devoluciones.test.ts` | Devolución parcial (1 de 3) de una factura innominada sin cliente → `VALIDACION`; con cliente → nominada, NC emitida, 1 unidad al **mismo lote**, devolución `confirmada` |
| I-DEV-02 | idem | Devolver más de lo vendido (sumando devoluciones previas) → `VALIDACION`; reintentar una devolución en borrador → idempotente |
| I-SNAP-01 | `lib/comprobantes/plantillas.test.ts` | Vender (plantilla v1); cambiar la plantilla (v2) y el logo → `GET /ticket` de la venta vieja = mismos renglones que antes (igualdad profunda); venta nueva → v2 |
| I-SNAP-02 | idem | Cambiar el IVA y el precio del artículo → el ticket viejo no cambia |
| I-SNAP-03 | `lib/comprobantes/kude-historico.test.ts` | Con el logo cambiado, el KuDE de la venta vieja usa `logo_sha256` viejo (se verifica la ruta del logo pasada al generador) y responde `application/pdf` |
| I-SIF-01 | `corepack pnpm sifen:prueba` (actualizada en T13/T29) | Las 13 pruebas siguen pasando con sesión; el ítem con `lote`/`vencimiento` y un ítem exento o gravado parcial firman y se aprueban |

### 10.4 E2E (Playwright)

| Id | Spec | Recorrido |
|---|---|---|
| E2E-ACC-01 | `tests/e2e/acceso.spec.ts` | Sin sesión → `/login`. Clave mal → mensaje; × N → bloqueado. Entrar → POS. «Salir» → `/login`. |
| E2E-ACC-02 | idem | Expiración: con la sesión abierta, viajar en el tiempo (SQL) → la siguiente acción muestra «Tu sesión terminó» y lleva a `/login?motivo=expirada`; el carrito queda vacío. |
| E2E-ACC-03 | idem | Cajero: no ve «Usuarios», «Libro de controlados» ni «Configuración SIFEN»; entrar por URL o API → 403 con mensaje. Auditor: ve el libro y no ve «Cobrar». |
| E2E-ACC-04 | `tests/e2e/permisos-api.spec.ts` | Matriz 401/403 con `request` y las cookies de cada rol (como `karu/tests/e2e/acceso.spec.ts`). |
| E2E-FEFO-01 | `tests/e2e/venta-fefo.spec.ts` | Buscar «paracet» → agregar caja → selector con el lote FEFO preseleccionado; vencido y cuarentena deshabilitados con su motivo; agregar más que el lote → la línea se parte con aviso; cobrar → KuDE. |
| E2E-FEFO-02 | idem | Escanear el código del blíster → se agrega el blíster con su lote FEFO. |
| E2E-LOTE-01 | `tests/e2e/cambio-lote.spec.ts` | Cajero elige otro lote → pide autorización → regente con clave mal (error) y después bien → motivo → venta OK; el detalle muestra el lote sugerido y el elegido. |
| E2E-CTRL-01 | `tests/e2e/controlados.spec.ts` | Controlado: cobrar sin receta → bloquea; con receta y cajero → pide regente; regente vendiendo → directo; el libro muestra la salida y «Verificar» da íntegro. |
| E2E-ANU-01 | `tests/e2e/anulacion-devolucion.spec.ts` | Anular una venta interna → stock repuesto; devolución parcial de una venta con factura → NC aprobada y stock en el lote original; devolver de más → bloquea. |
| E2E-COMP-01 | `tests/e2e/comprobantes.spec.ts` | Cambiar la plantilla (encabezado, ocultar lote) → reimprimir una venta vieja: sale como antes; venta nueva: sale con lo nuevo. |
| E2E-CONC-01 | `tests/e2e/concurrencia.spec.ts` | Dos navegadores, última unidad del lote: los dos cobran a la vez → uno OK, el otro ve «sin stock», el carrito se actualiza. |

---

## 11. Archivos a crear, modificar y retirar

### 11.1 Crear

| Archivo | Tarea |
|---|---|
| `db/pos/0001_base.sql` … `db/pos/0007_ventas.sql` | T01, T05, T06, T18, T23, T31, T36 |
| `db/pos/semillas/demo.sql` (catálogo y lotes de ejemplo; exige un administrador) | T27 |
| `scripts/pos-migrar.mjs`, `scripts/pos-pruebas.mjs`, `scripts/pos-crear-admin.mjs`, `scripts/pos-semilla-demo.mjs`, `scripts/pos-e2e.mjs` | T01, T02, T12, T27, T51 |
| `lib/pos/{db,errores,respuesta,fechas,ajustes,bitacora}.ts` + pruebas, `lib/pos/pruebas/{fixtures,migraciones.test,matriz-acceso.test,rutas-protegidas.test,sql-calificado.test}.ts` | T02–T04, T13, T53 |
| `lib/auth/{catalogo-permisos,claves,usuarios,sesiones,cookies,guardas,autorizaciones,limite-intentos,rutas}.ts` + pruebas | T06–T11, T17, T39 |
| `lib/catalogo/{esquemas,articulos,busqueda,rutas}.ts` + pruebas | T19–T21 |
| `lib/inventario/{lotes,movimientos,rutas}.ts` + pruebas | T24, T26 |
| `lib/farmacia/{fefo,vencimientos,recetas,libro,rutas}.ts` + pruebas | T25, T37, T38, T49 |
| `lib/comprobantes/{impuestos,ticket,plantillas,kude-historico,rutas}.ts`, `lib/comprobantes/fixtures/*.json` + pruebas | T28, T31–T34 |
| `lib/ventas/{esquemas,documento-sifen,preparar-venta,crear-venta,anular-venta,devoluciones,conciliar,consultas,rutas}.ts` + pruebas | T40–T47 |
| `lib/sifen/pos-puente.ts` (NUEVO en lib/sifen), `lib/sifen/pruebas/configurar.ts` | T30, T13 |
| `lib/api-cliente.ts` | T15 |
| `proxy.ts`, `app/login/page.tsx` | T15 |
| `app/api/{auth/…,autorizaciones,usuarios/…,roles/…,articulos/…,lotes/…,inventario/…,farmacia/…,ventas/…,devoluciones/…,comprobantes/…,ajustes,bitacora}/route.ts` (solo reexportan) | en cada tarea de rutas |
| `components/pos-{login-form,sesion-provider,requiere-permiso,usuarios,articulo-form,ingreso-mercaderia,alertas-vencimiento,kardex,lote-combobox,receta-dialog,autorizacion-dialog,ventas-historial,devolucion-dialog,libro-controlados,bitacora,ticket-preview,comprobantes-config,sifen-settings}.tsx` | T15–T17, T22, T27, T33, T35, T44, T45, T48, T50 |
| `playwright.config.ts`, `tests/e2e/{utils.ts, acceso, permisos-api, venta-fefo, cambio-lote, controlados, anulacion-devolucion, comprobantes, concurrencia}.spec.ts` | T51, T52 |
| `docs/FARMACIA.md` (operación: lotes, FEFO, controlados, roles) | T54 |

### 11.2 Modificar

| Archivo | Cambio | Tarea |
|---|---|---|
| `package.json` | scripts `test`, `pos:migrar`, `pos:verificar-migraciones`, `pos:crear-admin`, `pos:semilla-demo`, `test:e2e`; devDependency `@playwright/test` | T01, T02, T12, T27, T51 |
| `lib/db.test.ts` | se borra (lo reemplazan las pruebas nuevas; hoy escribe en la base real) | T02 |
| `lib/sifen/http/express.ts` | `sesion` en `Request` y en `OpcionesDespacho` | T13 |
| `lib/sifen/rutas/index.ts` | `atenderPedidoSifen(peticion, sesion)` | T13 |
| `lib/sifen/seguridad/{autenticar,requerirCapacidad}.ts` | actor real y control de permisos (tabla 7.1) | T13 |
| `app/api/sifen/[...ruta]/route.ts` | leer la sesión y pasarla | T13 |
| `lib/sifen/pruebas/flujo-completo.test.ts`, `scripts/sifen-prueba.mjs` | sesión de prueba; base desde `template0`; migrar también `pos` | T13 |
| `lib/sifen/domain/esquemas.ts`, `lib/sifen/completado/documento.ts` | lote, vencimiento, `ivaTipo`, `ivaBase` (ADAPTADO) | T29 |
| `scripts/sifen-comparar-origen.mjs` | registrar en `ADAPTADOS` los dos archivos adaptados | T29 |
| `lib/sifen/LEEME.md` | anotar los adaptados (T29) y el puente, archivo propio de farmacia (T30) | T29, T30 |
| `lib/sifen-api.ts` | 401 → evento; funciones de configuración (fase 9) | T15, T35 |
| `app/page.tsx` | componente de servidor con sesión | T15 |
| `instrumentation.ts` | arrancar el conciliador de ventas | T46 |
| `next.config.mjs` | `distDir: process.env.NEXT_DIST_DIR ?? '.next'` (build E2E aparte) | T51 |
| `app/api/{products,kardex,purchases,sifens}/route.ts` | protegidas con `conPermiso` (después se retiran) | T14 |
| `components/pos-workspace.tsx` | navegación por permisos, usuario real, búsqueda, carrito con lote, cobro real, vistas de Kardex, Compras y Alertas | T16, T27, T44, T45 |
| `components/pos-modules.tsx` | ProductManager sobre `/api/articulos` | T22 |
| `components/billing-dashboard.tsx` | lista desde `listarDocumentos()` | T48 |
| `components/pos-personalization.tsx` | nombre y RUC desde el emisor; el tema queda local | T35 |
| `lib/pos-types.ts` | tipos nuevos: `ArticuloCatalogo`, `PresentacionCatalogo`, `LoteVendible`, `LineaCarrito`, `VentaResumen`, `VentaDetalle`, `EstadoSesionPos` | T21, T42 |
| `CLAUDE.md`, `CONTEXT.md`, `PLAN.md`, `docs/SIFEN.md`, `DB-CONNECTION.md`, `.env.example` | documentación | T54 |

### 11.3 Retirar (solo en T56 y con confirmación explícita del usuario)

`lib/db.ts`, `lib/db-types.ts`, `lib/pos-data.ts`, `lib/billing-demo-data.ts`, `app/api/{products,kardex,purchases,sifens}`,
`db/schema.sql`, `db/seed.sql`, `db/reset-and-seed.sql`, los tipos `Product`/`CartItem`/`KardexEntry`/`PurchaseEntry`/`SifenDocument`
y, **en la base `farmacia`**, `DROP TABLE public.producto, public.lote, public.kardex_entry, public.purchase_entry,
public.sifen_document` (DDL destructivo: pedir confirmación antes).

---

## 12. Riesgos y mitigaciones

| # | Riesgo | Mitigación |
|---|---|---|
| R1 | Las reglas legales de los controlados (tipos de receta, retención, formato del libro, informes a la DNVS) no están verificadas | Reglas centralizadas en `lib/farmacia/recetas.ts` (tabla 6.3) y fáciles de cambiar; revisión del regente antes de producción; libro exportable |
| R2 | El puente depende de funciones internas del motor (`emitirEnTransaccion`, `completarDocumento`) que pueden cambiar si se trae una versión nueva de BackendApp | Un solo archivo (`lib/sifen/pos-puente.ts`) con pruebas I-VEN-01/07 e I-SIF-01; `sifen:comparar-origen` avisa los cambios del origen |
| R3 | El cobro retiene el bloqueo de la numeración mientras firma el XML (~100–300 ms): con muchas cajas, las ventas se ordenan | Aceptable para una farmacia; `lock_timeout` de 5 s con mensaje claro; la firma va al final de la transacción |
| R4 | Interbloqueos o esperas entre cajas | Orden único de bloqueo (5.4), pruebas I-CON-03, `40P01` y `55P03` traducidos a `CONFLICTO` |
| R5 | Un agente olvida calificar el esquema y lee `sifen.lotes` o `sifen.usuarios` sin querer | Regla 0.6; prueba estática `sql-calificado.test.ts` (T53); nombres distintos para lo que choca (`pos.bitacora`, `pos.ajustes`) |
| R6 | La anulación con factura depende de un evento asíncrono; si el conciliador no corre (hosting serverless), la venta queda `anulacion_pendiente` | Proceso Node permanente (ya exigido por la cola SIFEN); también se concilia al consultar la venta; aviso en el tablero de salud |
| R7 | El ticket térmico con factura podría no cumplir los requisitos del KuDE del Manual Técnico | Por defecto se imprime el KuDE PDF del motor (`comprobantes.impresionFactura = 'kude_pdf'`); el ticket con factura se habilita después de validarlo |
| R8 | En la red local por http, las cookies viajan sin cifrar | Recomendar https (proxy inverso) para varias cajas; `Secure` automático con https; `SameSite=Strict`; sesiones cortas y revocables |
| R9 | Datos de salud (pacientes, recetas) expuestos | Solo con `farmacia.controlados.auditar`; nunca en logs ni bitácora; el ticket lleva solo el N° de receta; respaldos cifrados (fase 12) |
| R10 | Diferencias de redondeo entre el IVA del POS y el del motor | `impuestos.ts` replica xmlgen (NT 13); pruebas I-VEN-01 e I-VEN-10 contra los totales del motor |
| R11 | La búsqueda sin índices de trigramas se vuelve lenta con catálogos grandes (> 50 000) | Medir; si hace falta, `CREATE EXTENSION pg_trgm` + índice GIN **con aprobación del usuario** |
| R12 | Cajas abiertas: el saldo en unidades base no distingue cajas cerradas de sueltas | Documentado; el regente usa cambio de lote con motivo «caja abierta»; futuro: unidades sueltas por lote |
| R13 | El libro con hash detecta alteraciones pero no las impide a un superusuario de PostgreSQL | Exportes periódicos firmados por el regente; respaldos; acceso restringido al servidor |
| R14 | Migraciones aplicadas a `farmacia` que después cambian | Regla 0.5; el migrador rechaza un sha256 distinto |
| R15 | Cambios de Next 16 (`proxy.ts`, APIs asíncronas `cookies()`/`params`) mal usados por conocimiento viejo | Regla 0.1: leer `node_modules/next/dist/docs` antes de tocar rutas o páginas |
| R16 | Zona horaria: Paraguay usa UTC−3 fijo desde 2024; un tzdata viejo daría fechas corridas | Todo «hoy» sale de `America/Asuncion` (Node ICU y PostgreSQL 17.5 traen tzdata 2025); pruebas con `hoy` fijo |

---

## 13. Tareas atómicas (en orden)

Formato: **Depende de** · **Archivos** · **Hacer** · **Verificar**. «Verificación estándar» = `tsc --noEmit` del proyecto
+ `corepack pnpm test` en verde. En las tareas que tocan `lib/sifen`, además `sifen:tipos` y `sifen:prueba`.

### Fase A — Cimientos

**T01 · Migrador del esquema pos**
- Depende de: —
- Archivos: crear `scripts/pos-migrar.mjs`, `db/pos/0001_base.sql` (4.1); `package.json` (`pos:migrar`,
  `pos:verificar-migraciones`).
- Hacer: copiar `scripts/sifen-migrar.mjs` con los cambios de la sección 4 (esquema, carpeta, clave de bloqueo,
  requisito `sifen.schema_migraciones`, `search_path`). Exportar `aplicarMigraciones` igual.
- Verificar:
  1. `psql -U postgres -c "CREATE DATABASE farmacia_migrar_test TEMPLATE template0"`
  2. `node scripts/sifen-migrar.mjs --base farmacia_migrar_test`
  3. `node scripts/pos-migrar.mjs --base farmacia_migrar_test` (aplica 0001)
  4. Lo mismo con `--verificar` (sale 0).
  5. `DROP DATABASE farmacia_migrar_test`.

**T02 · Corredor de pruebas con base temporal**
- Depende de: T01
- Archivos: crear `scripts/pos-pruebas.mjs`, `lib/pos/pruebas/migraciones.test.ts` (I-MIG-01); borrar
  `lib/db.test.ts`; `package.json` (`"test": "node scripts/pos-pruebas.mjs"`).
- Hacer: lo de 10.1. El corredor se basa en `scripts/sifen-prueba.mjs` (crear y borrar, guarda `_test`).
- Verificar: `corepack pnpm test` en verde. Después,
  `psql -U postgres -c "SELECT datname FROM pg_database WHERE datname LIKE '%_test'"` no devuelve filas y la base
  `farmacia` no cambió.

**T03 · Base común del POS**
- Depende de: T02
- Archivos: crear `lib/pos/{db,errores,respuesta,fechas}.ts` + `errores.test.ts`, `fechas.test.ts`.
- Hacer:
  - `db.ts` reexporta `pool`/`consultar`/`Ejecutor` de `../sifen/db/pool.ts` y define
    `enTransaccion(fn, { lockTimeoutMs = 5000, statementTimeoutMs = 20000 })`.
  - `errores.ts`: `ErrorPos`, `ESTADO_HTTP` y `traducirErrorPg` (sección 9).
  - `respuesta.ts`: `ok()` y `error()`. Acepta también `ErrorApi` del motor.
  - `fechas.ts`: `hoyParaguay`.
- Verificar: estándar; pruebas de traducción de errores y de `hoyParaguay` con fecha fija.

**T04 · Ajustes y bitácora**
- Depende de: T03
- Archivos: crear `lib/pos/{ajustes,bitacora}.ts` + pruebas.
- Hacer:
  - `leerAjustes()`, `escribirAjuste(clave, valor, usuarioId)`, con valores por defecto y validación zod (tabla 4.8);
  - `registrarBitacora(ejecutor, { accion, exito, usuarioId, entidad, entidadId, detalle, ip })`.
- Verificar: estándar; una clave inválida rechazada; un valor fuera de rango rechazado.

### Fase B — Seguridad

**T05 · Migración de seguridad**
- Depende de: T04
- Archivos: crear `db/pos/0002_seguridad.sql` (4.2).
- Verificar: estándar (el corredor la aplica); I-MIG-01 ahora espera 2.

**T06 · Catálogo de permisos**
- Depende de: T05
- Archivos: crear `db/pos/0003_permisos_iniciales.sql` (4.3), `lib/auth/catalogo-permisos.ts` +
  `catalogo-permisos.test.ts` (U-AUTH-02); I-MIG-02 en `migraciones.test.ts`.
- Verificar: estándar.

**T07 · Claves**
- Depende de: T03
- Archivos: crear `lib/auth/claves.ts` + prueba (U-AUTH-01).
- Hacer: 7.2 «Clave».
- Verificar: estándar.

**T08 · Usuarios, roles y permisos efectivos**
- Depende de: T06, T07
- Archivos: crear `lib/auth/usuarios.ts` + prueba; `lib/pos/pruebas/fixtures.ts` (crear usuario con rol).
- Hacer:
  - `crearUsuario`, `editarUsuario` (roles, excepciones, perfil, activo), `restablecerClave` (temporal +
    `debe_cambiar_clave`);
  - `permisosDeUsuario(usuarioId)`, `sincronizarRolSifen`;
  - reglas del último administrador (7.1);
  - toda modificación sube `version_sesion` cuando corresponde: desactivar o cambiar la clave.
- Verificar: estándar (casos: último admin, excepción que quita, rol `sifen.usuarios.rol` derivado).

**T09 · Sesiones**
- Depende de: T08
- Archivos: crear `lib/auth/{sesiones,cookies,limite-intentos}.ts` + pruebas (U-AUTH-03/04, I-SES-01..04).
- Hacer: 7.2 completo, con `decidirExpiracion` pura y `ahora` inyectable.
- Verificar: estándar.

**T10 · Guardas de rutas**
- Depende de: T09
- Archivos: crear `lib/auth/guardas.ts` + prueba (401, 403, `CAMBIO_CLAVE_REQUERIDO`, I-ACC-02 origen, cabecera
  `X-Sesion-Inactividad-Expira`).
- Verificar: estándar.

**T11 · Rutas de autenticación**
- Depende de: T10
- Archivos: crear `lib/auth/rutas.ts` (login, logout, sesión, renovar, cambiar clave) + `app/api/auth/**/route.ts`.
- Verificar: estándar; prueba que llama a los handlers con `new Request(…)`: login, la cookie vuelve a entrar, logout.

**T12 · Primer administrador**
- Depende de: T08
- Archivos: crear `scripts/pos-crear-admin.mjs`; `package.json`.
- Hacer: 7.2 «Primer administrador». Importa `lib/auth/usuarios.ts` (Node quita los tipos). Corre con
  `--env-file=.env` y acepta `--base <nombre>`, como los migradores.
- Verificar:
  1. Crear `farmacia_admin_test` desde `template0` y migrarla (`sifen-migrar` y `pos-migrar` con `--base`).
  2. `node --env-file=.env scripts/pos-crear-admin.mjs --base farmacia_admin_test --usuario admin --nombre "Prueba"`
     crea el admin e imprime la clave una vez.
  3. La segunda corrida sin `--forzar` se niega.
  4. `DROP DATABASE farmacia_admin_test`.

**T13 · Permisos en la API SIFEN**
- Depende de: T10
- Archivos: los de 11.2 marcados T13; crear `lib/sifen/pruebas/configurar.ts` (extraído de `flujo-completo.test.ts`).
- Hacer:
  - 7.3 «/api/sifen/*» y la tabla 7.1;
  - `sifen-prueba.mjs`: base desde `template0` + migrar `pos` + usuario administrador de prueba;
  - pruebas del flujo con sesión (en proceso: sesión sintética con todos los permisos; con `--next`: login real).
  - Marcar los cambios ADAPTADO/REEMPLAZO.
- Verificar:
  - `corepack pnpm sifen:tipos`, `corepack pnpm sifen:prueba` (13/13) y `corepack pnpm sifen:prueba:next`;
  - nueva prueba: sin sesión → 401, con un usuario sin `facturacion_electronica.configurar` → 403 en
    `PUT /configuracion/emisor`.

**T14 · Proteger las rutas existentes**
- Depende de: T10
- Archivos: `app/api/{products,kardex,purchases,sifens}/route.ts`.
- Hacer: envolver con `conPermiso('articulos.ver')` (y `facturacion_electronica.ver` en `sifens`).
- Verificar: estándar + I-ACC-01 parcial.

**T15 · Login, proxy y cliente**
- Depende de: T11, T12
- Archivos: crear `proxy.ts`, `app/login/page.tsx`, `components/pos-login-form.tsx`, `lib/api-cliente.ts`;
  modificar `app/page.tsx` y `lib/sifen-api.ts` (401 → evento).
- Hacer: 7.3 «proxy» y «app/page.tsx»; 7.4 cliente. El formulario cubre entrar, cambiar la clave obligatoria y los
  mensajes de bloqueo.
- Verificar:
  1. Estándar.
  2. `corepack pnpm pos:migrar` (aditivo, en `farmacia`) y `corepack pnpm pos:crear-admin`.
  3. `corepack pnpm dev`: `localhost:3000` lleva a `/login`; entrar con la clave temporal obliga a cambiarla; después
     se ve el POS.

**T16 · Guardas de interfaz**
- Depende de: T15
- Archivos: crear `components/pos-{sesion-provider,requiere-permiso}.tsx`; modificar `components/pos-workspace.tsx`
  (permiso por `navItem`, usuario real, «Salir»).
- Hacer: 7.4.
- Verificar: estándar; a mano, con un usuario cajero, no aparecen secciones ajenas; con la sesión revocada en la base
  (`UPDATE pos.sesiones SET revocada_en = now(), motivo_revocacion = 'administrador'`), la próxima acción lleva a
  `/login`. Esto lo hace el usuario o el agente **solo sobre la sesión de prueba que creó**.

**T17 · Administración de usuarios y roles**
- Depende de: T16
- Archivos: crear `lib/auth/rutas.ts` (usuarios, roles, autorizaciones quedan para T39), `app/api/{usuarios,roles}/**`,
  `components/pos-usuarios.tsx`.
- Verificar: estándar + I-ACC-01 para estas rutas.

### Fase C — Catálogo farmacéutico

**T18 · Migración de catálogo**
- Depende de: T05
- Archivos: crear `db/pos/0004_catalogo.sql` (4.4).
- Verificar: estándar.

**T19 · Servicio de artículos**
- Depende de: T18, T03
- Archivos: crear `lib/catalogo/{esquemas,articulos}.ts` + prueba.
- Hacer:
  - alta y edición de artículo, principios (alta implícita por nombre normalizado), presentaciones (exactamente una
    `es_base`) y códigos de barra, en una transacción;
  - lote genérico si no controla lote;
  - validaciones de 6.1;
  - bitácora `articulo.crear`/`articulo.editar`.
- Verificar: estándar (presentación base obligatoria, código de ítem duplicado, controlado sin lote rechazado).

**T20 · Búsqueda**
- Depende de: T19
- Archivos: crear `lib/catalogo/busqueda.ts` + prueba (U-BUS-01 y casos con base: código de barras, principio activo
  sin tildes, orden).
- Verificar: estándar.

**T21 · Rutas del catálogo**
- Depende de: T20, T10
- Archivos: crear `lib/catalogo/rutas.ts`, `app/api/articulos/**`; tipos en `lib/pos-types.ts`.
- Hacer: sección 9 (artículos), con lotes en la respuesta (después de T24 se agregan los lotes reales; hasta entonces,
  lista vacía). Opcional: `/alternativas`.
- Verificar: estándar + I-ACC-01.

**T22 · Formulario de artículos**
- Depende de: T21
- Archivos: crear `components/pos-articulo-form.tsx`; modificar `components/pos-modules.tsx` (ProductManager con
  `llamarApi`).
- Hacer: campos de 6.1 (condición, lista, cadena de frío, principios con concentración, presentaciones con código de
  ítem y códigos de barra, IVA tipo/tasa/base). Sacar «Guardar en JSON» y la creación de lotes del formulario.
- Verificar: estándar; a mano, crear un artículo controlado con dos presentaciones; recargar y sigue ahí.

### Fase D — Inventario por lotes

**T23 · Migración de inventario y libro**
- Depende de: T18
- Archivos: crear `db/pos/0005_inventario.sql` (4.5).
- Verificar: estándar + I-MIG-03 (guardas) + I-INV-02.

**T24 · Servicios de lotes y movimientos**
- Depende de: T23
- Archivos: crear `lib/inventario/{lotes,movimientos}.ts` + pruebas (I-INV-01, I-LIB-01..03).
- Hacer:
  - `registrarMovimiento(c, tipo, loteId, cantidad, usuarioId, datos)`, que llama a `pos.registrar_movimiento`;
  - `ingresarMercaderia(…)` (ingreso + lote nuevo o existente + `ingreso_compra`). Antes de mover, ordena los ítems
    por artículo y lote: es el orden de bloqueo de 5.4;
  - `cambiarEstadoLote(…)`;
  - `ajustar(…)`;
  - `lotesDeArticulos(c, ids, ctx)` con `motivoNoVendible` y `nivelVencimiento`.
- Verificar: estándar.

**T25 · Vencimientos**
- Depende de: T03
- Archivos: crear `lib/farmacia/vencimientos.ts` + prueba (U-VTO-*).
- Verificar: estándar.

**T26 · Rutas de inventario y alertas**
- Depende de: T24, T25, T10
- Archivos: crear `lib/inventario/rutas.ts`, `lib/farmacia/rutas.ts` (alertas), `app/api/{lotes,inventario,farmacia/alertas}/**`.
- Verificar: estándar + I-ACC-01 (ajuste de un controlado sin `farmacia.controlados.ajustar` → 403).

**T27 · Pantallas de inventario y datos de ejemplo**
- Depende de: T26, T22
- Archivos: crear `components/pos-{ingreso-mercaderia,alertas-vencimiento,kardex}.tsx`, `db/pos/semillas/demo.sql`,
  `scripts/pos-semilla-demo.mjs`; modificar `components/pos-workspace.tsx` (Compras → ingresos, Kardex → movimientos,
  Alertas → 6.5).
- Hacer:
  - la semilla solo corre si `pos.articulos` está vacío;
  - crea:
    - Paracetamol (caja x20, blíster x10, unidad), con lotes vencido, ≤30, ≤60, ≤90 y lejano;
    - Ibuprofeno;
    - Amoxicilina (`receta_archivada`);
    - Clonazepam (`controlado_psicotropico`);
    - Insulina (cadena de frío);
    - un lote en cuarentena.
- Verificar: estándar; `corepack pnpm pos:semilla-demo` en `farmacia` (aditivo); las vistas muestran los datos y las
  franjas 90/60/30.

### Fase E — Impuestos, comprobantes y factura electrónica

**T28 · Impuestos**
- Depende de: T03
- Archivos: crear `lib/comprobantes/impuestos.ts` + prueba (U-IVA-01..04).
- Hacer: portar `karu/src/lib/impuestos.ts` y sus casos de `karu/tests/unit/impuestos.test.ts` (copiar a mano,
  adaptando el estilo; karu es solo lectura).
- Verificar: estándar.

**T29 · Motor: lote, vencimiento y afectación de IVA**
- Depende de: T13
- Archivos: los de 8.6 puntos 1–3.
- Verificar: `corepack pnpm sifen:tipos`, `corepack pnpm sifen:prueba` (agregar a `flujo-completo.test.ts` un ítem con
  `lote`/`vencimiento` y otro exento o gravado parcial, I-SIF-01), `corepack pnpm sifen:comparar-origen` (los dos
  aparecen como adaptados al día).

**T30 · Puente POS–SIFEN**
- Depende de: T29, T03
- Archivos: crear `lib/sifen/pos-puente.ts` + `lib/sifen/pos-puente.test.ts`; `lib/sifen/LEEME.md`.
- Hacer: 8.6 punto 4.
- Verificar: estándar; la prueba emite en una transacción y confirma (aprobado con el simulador), y otra revierte y
  comprueba que la numeración no avanzó.

**T31 · Plantillas y logos**
- Depende de: T05, T30
- Archivos: crear `db/pos/0006_comprobantes.sql` (4.6), `lib/comprobantes/plantillas.ts` + prueba.
- Hacer: `plantillaVigente`, `guardarPlantilla` (8.2), `validarConfigTicket`, `archivarLogoActual(c)` (desde
  `logoVigente`).
- Verificar: estándar; modificar una versión vieja → error `42501`.

**T32 · Renglones del ticket**
- Depende de: T28, T31
- Archivos: crear `lib/comprobantes/ticket.ts`, `lib/comprobantes/fixtures/*.json` + prueba (U-TCK-01..04).
- Hacer: 8.3.
- Verificar: estándar.

**T33 · Pantalla de comprobantes**
- Depende de: T32, T10
- Archivos: crear `lib/comprobantes/rutas.ts`, `app/api/comprobantes/**`,
  `components/pos-{ticket-preview,comprobantes-config}.tsx`.
- Hacer: formulario con vista previa en vivo (como `PersonalizarTicket.tsx` de karu), logo y formato del KuDE (8.4).
- Verificar: estándar + I-ACC-01 (`comprobantes.configurar`).

**T34 · KuDE histórico**
- Depende de: T31
- Archivos: crear `lib/comprobantes/kude-historico.ts` + prueba (selección de logo por sha; PDF no vacío).
- Verificar: estándar.

**T35 · Configuración de factura electrónica (fase 9)**
- Depende de: T16
- Archivos: crear `components/pos-sifen-settings.tsx`; modificar `lib/sifen-api.ts` y
  `components/pos-personalization.tsx`.
- Hacer: 8.8.
- Verificar: estándar; a mano, en una base `_test` recién migrada, configurar todo desde la interfaz hasta que
  `faltantes` quede vacío.

### Fase F — Venta con FEFO y controlados

**T36 · Migración de ventas**
- Depende de: T23, T31
- Archivos: crear `db/pos/0007_ventas.sql` (4.7).
- Verificar: estándar.

**T37 · FEFO**
- Depende de: T25
- Archivos: crear `lib/farmacia/fefo.ts` + prueba (U-FEFO-01..09).
- Verificar: estándar.

**T38 · Recetas**
- Depende de: T03
- Archivos: crear `lib/farmacia/recetas.ts` + prueba (U-REC-*).
- Verificar: estándar.

**T39 · Autorizaciones de supervisor**
- Depende de: T09, T36
- Archivos: crear `lib/auth/autorizaciones.ts` + prueba (I-AUT-01/02), ruta `POST /api/autorizaciones`.
- Verificar: estándar.

**T40 · Pedido y documento mínimo**
- Depende de: T28, T29
- Archivos: crear `lib/ventas/esquemas.ts`, `lib/ventas/documento-sifen.ts` + prueba (U-DOC-01).
- Verificar: estándar.

**T41 · Preparar la venta (validar y bloquear)**
- Depende de: T24, T37, T38, T39, T40
- Archivos: crear `lib/ventas/preparar-venta.ts` + prueba.
- Hacer: pasos 4–9 de la sección 3 y las reglas de 5.4. Devuelve `PlanVenta` sin escribir nada (salvo los bloqueos).
- Verificar: estándar (I-VEN-02, -03, -04 a nivel plan, -05, -06).

**T42 · Crear la venta**
- Depende de: T41, T30, T31
- Archivos: crear `lib/ventas/{crear-venta,consultas,rutas}.ts`, `app/api/ventas/**` + `crear-venta.test.ts`.
- Hacer:
  - pasos 3 y 10–15;
  - `GET` de lista, detalle con `acciones`, ticket y KuDE;
  - idempotencia (5.4).
- Verificar: estándar (I-VEN-01..10, I-SNAP-01..03, I-ACC-01 de ventas).

**T43 · Concurrencia**
- Depende de: T42
- Archivos: crear `lib/ventas/concurrencia.test.ts` (I-CON-01..05).
- Verificar: estándar, tres corridas seguidas sin fallas intermitentes.

**T44 · Carrito con lote por línea**
- Depende de: T42, T21, T16
- Archivos: crear `components/pos-lote-combobox.tsx`; modificar `components/pos-workspace.tsx` (búsqueda con
  `/api/articulos/buscar`, escaneo, `LineaCarrito`, partición automática, IVA con `impuestos.ts`).
- Hacer: 5.3. Sacar el selector de lote de la tarjeta del catálogo.
- Verificar: estándar; a mano con la semilla: preselección FEFO, vencidos deshabilitados, partición al pasar el saldo.

**T45 · Cobro real, receta y autorización**
- Depende de: T44, T39
- Archivos: crear `components/pos-{receta-dialog,autorizacion-dialog}.tsx`; modificar `components/pos-workspace.tsx`
  (`finishSale` → `POST /api/ventas` con idempotencia; resultado → KuDE o ticket; conflictos → refrescar lotes).
- Verificar: estándar; a mano: venta libre, controlado con regente y cambio de lote autorizado.

### Fase G — Anulación y devoluciones

**T46 · Anulación y conciliador**
- Depende de: T42
- Archivos: crear `lib/ventas/{anular-venta,conciliar}.ts` + pruebas (I-ANU-01..04); modificar `instrumentation.ts`
  (intervalo de 60 s, una vez por proceso, nunca en build).
- Verificar: estándar.

**T47 · Devoluciones**
- Depende de: T46
- Archivos: crear `lib/ventas/devoluciones.ts` + prueba (I-DEV-01/02, I-CON-06); rutas de anulación, devoluciones y
  reintento.
- Verificar: estándar + I-ACC-01.

**T48 · Historial de ventas**
- Depende de: T47
- Archivos: crear `components/pos-{ventas-historial,devolucion-dialog}.tsx`; modificar
  `components/billing-dashboard.tsx` y la sección «Comprobantes» de `pos-workspace.tsx`.
- Hacer: lista, detalle, reimprimir, anular y devolver según `acciones`; estados de la factura (mapa de PLAN 8.3).
- Verificar: estándar; a mano, anular una venta y ver el stock repuesto en Kardex.

### Fase H — Libro, auditoría, E2E y cierre

**T49 · Libro de controlados**
- Depende de: T42
- Archivos: crear `lib/farmacia/libro.ts` + prueba; rutas de libro, exportar y verificar.
- Hacer: 6.4 (saldos inicial y final del período; CSV con `;` y BOM UTF-8 para Excel).
- Verificar: estándar.

**T50 · Pantallas de libro y bitácora**
- Depende de: T49, T16
- Archivos: crear `components/pos-{libro-controlados,bitacora}.tsx`, `app/api/bitacora/route.ts`.
- Verificar: estándar; a mano, «Verificar» da íntegro con la semilla.

**T51 · Infraestructura E2E**
- Depende de: T45
- Archivos: crear `playwright.config.ts`, `scripts/pos-e2e.mjs`, `tests/e2e/utils.ts`; modificar `package.json`
  (`@playwright/test` y `test:e2e`) y `next.config.mjs` (`distDir`).
- Hacer: 10.1 E2E. Instalar con `corepack pnpm add -D @playwright/test`; no descargar navegadores (usa Chrome del
  sistema).
- Verificar: `corepack pnpm test:e2e` corre una prueba de humo (login) y borra `farmacia_e2e_test`.

**T52 · Pruebas E2E**
- Depende de: T51, T48, T50
- Archivos: los specs de 10.4.
- Verificar: `corepack pnpm test:e2e` en verde, dos corridas seguidas.

**T53 · Controles estáticos**
- Depende de: T47
- Archivos: crear `lib/pos/pruebas/{rutas-protegidas,sql-calificado}.test.ts` (I-ACC-03; toda palabra después de
  `FROM|JOIN|INTO|UPDATE|TABLE` en literales SQL de `lib/{pos,auth,catalogo,inventario,farmacia,comprobantes,ventas}`
  empieza con `pos.`, `sifen.` o es un alias o subconsulta).
- Verificar: estándar.

**T54 · Documentación**
- Depende de: T52
- Archivos:
  - `CLAUDE.md`: estado, comandos y reglas nuevas;
  - `CONTEXT.md`;
  - `PLAN.md`: fases 8–11 → «ver SPEC_TECNICO.md», marcadas hechas;
  - `docs/SIFEN.md`: §4.1 con `lote`, `vencimiento`, `ivaTipo`; §9 seguridad;
  - `DB-CONNECTION.md`: esquema `pos`;
  - `docs/FARMACIA.md`;
  - `.env.example`: explicar `SIFEN_HOSTS_PERMITIDOS` (ya está, comentada). Ahora también la usan las rutas del POS,
    así que hace falta para usar el POS desde otras PC de la red.
- Verificar: revisión del usuario.

**T55 · Revisión final**
- Depende de: T54
- Hacer:
  1. `tsc`, `corepack pnpm test`, `sifen:tipos`, `sifen:prueba`, `sifen:prueba:next`, `sifen:verificar-parches`,
     `sifen:comparar-origen` y `test:e2e`.
  2. Comprobar que no quedan bases `_test`.
  3. Informar al usuario qué quedó y qué no.
- Verificar: todo en verde.

**T56 · Retiro de lo viejo (con confirmación)**
- Depende de: T55
- Hacer: **preguntar al usuario** antes. Si confirma, quitar los archivos de 11.3, sacar los tipos viejos y, en
  `farmacia`, el `DROP TABLE` de 11.3. Sin confirmación, no se hace.
- Verificar: estándar.

---

## 14. Fuera de alcance (anotado para después)

- Impresión ESC/POS directa (`print-api` y agente de karu, logo de 1 bit) y cajón de dinero.
- Propinas y reservas (karu FASE 17). El arqueo de caja ya está: 2026-12-30, por totales y sin billetes
  (`docs/FARMACIA.md` §6).
- Registro de temperaturas de la heladera y alarmas de cadena de frío.
- Unidades sueltas por lote (cajas abiertas), lotes por ubicación o depósito, transferencias entre sucursales.
- Compras completas (proveedores, órdenes, costo promedio ponderado contable) e informes a la DNVS.
- Ingreso con PIN para cambiar de cajero rápido (karu) y autenticación de dos factores.
- `pg_trgm` para búsqueda difusa (con aprobación).
- Asistente de consultas IA (fase 13 de `PLAN.md`).

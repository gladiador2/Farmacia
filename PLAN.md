# PLAN — Farmacia POS

Plan de desarrollo a partir del estado actual del proyecto (versión preparada para AWS Amplify, con esquema GraphQL de AppSync, pero con la base de datos local PostgreSQL ya creada como `farmacia`).  
**Objetivo:** pasar de la maqueta/demo a una aplicación con datos persistentes en PostgreSQL.  
**Alcance:** código y lógica; el diseño de interfaces se delega en otro modelo.

**Reglas de programación:** ver [PROGRAMMING-RULES.md](./PROGRAMMING-RULES.md). Este plan se basa en el contexto consolidado en [CONTEXT.md](./CONTEXT.md).

> **Estado (2026-12-22):** las fases 8 a 11 se detallaron y reemplazaron por [SPEC_TECNICO.md](./SPEC_TECNICO.md)
> (tareas T01–T56) y están hechas. Lo que sigue de este plan es la fase 12 (SIFEN de pruebas y producción) y la 13
> (opcional). La operación diaria está en [docs/FARMACIA.md](./docs/FARMACIA.md).
>
> **Varias sucursales (2026-12-31):** tiene su propio plan, [PLAN_MULTISUCURSAL.md](./PLAN_MULTISUCURSAL.md), hecho en la rama
> `multisucursal` y sin publicar.

---

## Contexto global para el modelo

- **Stack:** Next.js 16 (App Router), React 19, TypeScript 5.7 strict, Tailwind CSS 4, pnpm.
- **Estructura relevante:**
  - `app/` — `layout.tsx`, `page.tsx`.
  - `components/pos-workspace.tsx` — contenedor principal (TopBar, Sidebar, catálogo, carrito, pago, modales).
  - `components/pos-modules.tsx` — `ProductManager`, `ModuleSettingsView`.
  - `components/billing-dashboard.tsx` — `BillingDashboard`, `SqlCoderView`.
  - `components/pos-personalization.tsx`.
  - `lib/pos-types.ts` — tipos del dominio: `Product`, `ProductPresentation`, `Lot` (BatchLot), `CartItem`, `KardexEntry`, `PurchaseEntry`, `SifenDocument`, `PosMode`, `PosModules`.
  - `lib/pos-data.ts` — datos demo (a reemplazar por datos reales).
  - `lib/billing-demo-data.ts` — datos demo del dashboard.
  - `lib/db.ts` — capa de datos vieja (esquema `public`); se retiró en la T56. El POS actual está en `lib/{pos,auth,catalogo,inventario,farmacia,comprobantes,ventas}` y `app/api/*` (ver `SPEC_TECNICO.md`).
  - `lib/sifen/`, `app/api/sifen/`, `instrumentation.ts`, `lib/sifen-api.ts` — facturación electrónica SIFEN (fase 7; guía en `docs/SIFEN.md`).
  - `amplify.yml`, `.env.example`, `DEPLOYMENT.md` — configuración de AWS Amplify (dejarán de usarse al migrar a PostgreSQL local; la cola SIFEN necesita un servidor Node permanente).
- **Base de datos local:** PostgreSQL 17.5 en `localhost:5432`, usuario `postgres`, contraseña la de `.env` (no se sube al repo), base `farmacia` (tablas del POS en el esquema `pos`; facturación electrónica y usuarios en `sifen`; las tablas viejas de la maqueta de `public` se retiraron en la T56).
- **Comandos:** `pnpm` no está en el PATH de esta PC: usar `corepack pnpm <script>` (p. ej. `corepack pnpm dev`).
- **Regla de datos:** solo tocar la base `farmacia` y, para pruebas, copias temporales (`CREATE DATABASE <nombre>_test TEMPLATE farmacia;` luego `DROP DATABASE <nombre>_test;`).

---

## Fase 0: Preparación del entorno y repositorio

**Objetivo:** dejar el proyecto listo para desarrollo con datos reales.

**Tareas:**

0.1. Inicializar el repositorio Git (el proyecto no es repo git):
```bash
git init
git add -A
git commit -m "Inicial: proyecto NEXO POS con configuración Amplify y esquema AppSync"
git remote add origin <url-del-repo>
git push -u origin main
```

0.2. Verificar la base `farmacia` existe (ya está creada).

**Criterio de aceptación:** el proyecto es un repo git con un commit inicial.

---

## Fase 1: Definir el esquema SQL en la base `farmacia`

**Objetivo:** crear el esquema PostgreSQL que refleje los tipos del dominio (`lib/pos-types.ts`).

**Archivos:**
- Crear `db/schema.sql` (nuevo).

**Contexto:** los tipos del dominio son:
- `Product` (id, name, sku, barcode, category, price, cost, vat, stock, minimumStock, color, icon, module, baseUnit, laboratory?, activeIngredient?, saleCondition?, presentations[] (label, factor, price), lots[] (id, expiry, quantity, status: available|soon|expired))
- `KardexEntry` (id, date, kind: Entrada|Salida, detail, quantity, unitCost, balance)
- `PurchaseEntry` (id, supplier, product, presentation, baseUnits, total, date)
- `SifenDocument` (id, state: approved|contingency|rejected, cdc, number, customer, ruc, total, date)

**Tareas:**

1.1. Crear `db/schema.sql` con DDL:
```sql
CREATE TABLE producto (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sku TEXT NOT NULL UNIQUE,
  barcode TEXT NOT NULL,
  category TEXT NOT NULL,
  price NUMERIC NOT NULL,
  cost NUMERIC NOT NULL,
  vat SMALLINT NOT NULL,
  stock INTEGER NOT NULL,
  minimum_stock INTEGER NOT NULL,
  color TEXT NOT NULL,
  icon TEXT NOT NULL,
  module TEXT NOT NULL,
  base_unit TEXT NOT NULL,
  laboratory TEXT,
  active_ingredient TEXT,
  sale_condition TEXT
);

CREATE TABLE lote (
  id TEXT PRIMARY KEY,
  producto_id TEXT NOT NULL REFERENCES producto(id),
  expiry DATE NOT NULL,
  quantity INTEGER NOT NULL,
  status TEXT NOT NULL
);

CREATE TABLE kardex_entry (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  unit_cost NUMERIC NOT NULL,
  balance NUMERIC NOT NULL
);

CREATE TABLE purchase_entry (
  id TEXT PRIMARY KEY,
  supplier TEXT NOT NULL,
  product TEXT NOT NULL,
  presentation TEXT NOT NULL,
  base_units INTEGER NOT NULL,
  total NUMERIC NOT NULL,
  date TEXT NOT NULL
);

CREATE TABLE sifen_document (
  id TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  cdc TEXT NOT NULL,
  number TEXT NOT NULL,
  customer TEXT NOT NULL,
  ruc TEXT NOT NULL,
  total NUMERIC NOT NULL,
  date TEXT NOT NULL
);
```

1.2. Aplicar el esquema a la base `farmacia`:
```bash
psql "postgresql://postgres:<contraseña>@localhost:5432/farmacia?schema=public" -f db/schema.sql
```

1.3. Verificar con `\dt` (debe listar las tablas).

**Criterio de aceptación:** `\dt` en `farmacia` lista `producto`, `lote`, `kardex_entry`, `purchase_entry`, `sifen_document`.

---

## Fase 2: Implementar la capa de acceso a datos (PostgreSQL)

**Objetivo:** reemplazar el cliente AppSync en `lib/db.ts` por un cliente PostgreSQL y exponer funciones de lectura/escritura para las entidades.

**Archivos:**
- Modificar `lib/db.ts` (reescribir).
- Modificar `package.json` (añadir dependencia `pg`).
- Crear `lib/db-types.ts` (nuevos tipos de fila, para evitar `any`).

**Contexto:** las funciones existentes en `lib/db.ts` (AppSync) son: `getProducts`, `getKardexEntries`, `getPurchaseEntries`, `getSifenDocuments`, `createProduct`. Deben reescribirse sobre PostgreSQL.

**Tareas:**

2.1. Añadir `"pg": "^8.11.0"` a `dependencies` en `package.json`.

2.2. Crear `lib/db-types.ts` con interfaces que modelen las filas de las tablas (por ejemplo, `ProductoRow`, `LoteRow`, `KardexEntryRow`, `PurchaseEntryRow`, `SifenDocumentRow`).

2.3. Reescribir `lib/db.ts`:
- Una función `getDbClient()` (o `getConnection()`) que devuelva un cliente `pg.Client` usando la variable de entorno `DATABASE_URL` (definida en `.env`).
- Funciones de consulta: `getProducts()`, `getKardexEntries()`, `getPurchaseEntries()`, `getSifenDocuments()`.
- Funciones de mutación: `createProduct(input)`, `createKardexEntry(input)`, `createPurchaseEntry(input)`, `createSifenDocument(input)`.
- Cada función debe devolver los datos tipados (usando los interfaces de `lib/db-types.ts`).
- Manejar errores con try/catch y lanzar un `Error` con mensaje descriptivo.

**Criterio de aceptación:** las funciones de `lib/db.ts` devuelven datos desde la base `farmacia`.

---

## Fase 3: Migrar la UI para consumir la base de datos

**Objetivo:** que los componentes dejen de usar datos demo (`lib/pos-data.ts`) y consuman la BD.

**Archivos:**
- Modificar `components/pos-workspace.tsx` (cargar productos desde `getProducts()`).
- Modificar `components/pos-modules.tsx` (listado de productos en `ProductManager`).
- Modificar `components/billing-dashboard.tsx` (listado de comprobantes).
- Modificar `lib/pos-data.ts` (opcional: dejar como fallback, pero ya no debe ser la única fuente).

**Contexto:** los componentes actualmente importan `products` desde `@/lib/pos-data`. Hay que reemplazarlos por llamadas asíncronas a las funciones de `lib/db.ts`.

**Tareas:**

3.1. En `pos-workspace.tsx`, reemplazar el `useState<Product[]>(products)` por un estado que se llene con `getProducts()` (usando `useEffect` y `useState`). Manejar estado de carga y error (mostrar un mensaje si falla).

3.2. En `pos-modules.tsx`, en el listado de productos (`filtered.map(...)`), obtener los productos desde la BD (misma estrategia).

3.3. En `billing-dashboard.tsx`, reemplazar los datos demo de `billingDemoDocuments` por `getSifenDocuments()`.

3.4. Eliminar o comentar los imports de datos demo (pueden quedar como fallback, pero no deben usarse si la BD responde).

**Criterio de aceptación:** la UI muestra datos de la base `farmacia`, no los datos demo.

---

## Fase 4: Implementar Kardex y compras

**Objetivo:** exponer y usar las tablas `kardex_entry` y `purchase_entry` desde la capa de datos y las vistas correspondientes.

**Archivos:**
- Modificar `lib/db.ts` (añadir funciones de mutación para Kardex y compras).
- Modificar `components/pos-workspace.tsx` (vistas "Kardex" y "Compras" ya existen como vistas estáticas; conectarlas a la BD).

**Contexto:** las vistas "Kardex" y "Compras" están en `OperationsView` (dentro de `pos-workspace.tsx`) y muestran filas hardcodeadas. Deben consumir `getKardexEntries()` y `getPurchaseEntries()`.

**Tareas:**

4.1. Añadir a `lib/db.ts`:
- `createKardexEntry(input)` (insertar en `kardex_entry`).
- `createPurchaseEntry(input)` (insertar en `purchase_entry`).

4.2. En `OperationsView`, reemplazar las filas hardcodeadas por datos de `getKardexEntries()` y `getPurchaseEntries()`.

4.3. (Opcional) Añadir botones/formularios mínimos para crear nuevas entradas (fuera del alcance de diseño de interfaz).

**Criterio de aceptación:** las vistas Kardex y Compras muestran datos de la BD.

---

## Fase 5: Conectar SQLCoder a la base de datos

**Objetivo:** documentar y, si corresponde, exponer cómo SQLCoder puede consultar la BD (solo lectura).

**Tareas:**

5.1. Añadir al `DEPLOYMENT.md` (o nuevo `DB-CONNECTION.md`) la información de conexión a PostgreSQL (URL, variables).

5.2. (Opcional) Si SQLCoder se integra vía cliente, usar `lib/db.ts` para ejecutar consultas restringidas.

**Criterio de aceptación:** la conexión a la BD está documentada.

---

## Fase 6: Tests y limpieza

**Objetivo:** agregar tests para la capa de datos y limpiar los datos ficticios.

**Tareas:**

6.1. Añadir un test (p. ej., con `node:test` o `vitest`) para `lib/db.ts` que verifique que `getProducts()` devuelve los productos insertados en la base `farmacia`.

6.2. Eliminar los datos demo de `lib/pos-data.ts` y `lib/billing-demo-data.ts` (o dejarlos como fallback documentado).

6.3. Eliminar archivos obsoletos (p. ej., el esquema AppSync `amplify/backend/api/nexopos/schema.graphql` si ya no se usa).

**Criterio de aceptación:** los tests pasan y los datos demo ya no son la única fuente.

---

## Fase 7: Motor de facturación electrónica SIFEN — HECHA (2026-12-20)

**Qué se hizo:** se copió de `BackendApp` (sistema de facturación del mismo autor, commit `0dc913c`) todo lo de
facturación electrónica: configuración del emisor, actividades, establecimientos, puntos de expedición, timbrados,
CSC, certificados, numeraciones, emisión (JSON mínimo → XML → firma → QR → envío), cola de envío, lotes, eventos
(cancelación, inutilización, nominación), notas de crédito, KuDE en PDF, consultas a SIFEN y simulador.

- Código: `lib/sifen/` (ver `lib/sifen/LEEME.md`). API: `/api/sifen/*` (`app/api/sifen/[...ruta]/route.ts`).
  Arranque de la cola: `instrumentation.ts`. Cliente para la UI: `lib/sifen-api.ts`.
- Base: esquema `sifen` en `farmacia` (migraciones `db/sifen/`, ya aplicadas con `corepack pnpm sifen:migrar`).
- Guía completa: [docs/SIFEN.md](./docs/SIFEN.md).
- Verificación: `corepack pnpm sifen:tipos`, `corepack pnpm sifen:prueba` y `corepack pnpm sifen:prueba:next`
  (13 pruebas de punta a punta con el simulador sobre una base temporal que se borra al terminar).

Se conectó a la venta y a la interfaz en las fases 8 a 11 (ver abajo).

---

## Fases 8 a 11 — HECHAS (2026-12-22): ver [SPEC_TECNICO.md](./SPEC_TECNICO.md)

Estas fases se detallaron en `SPEC_TECNICO.md`, que además sumó lotes FEFO, medicamentos controlados y comprobantes
con copia histórica. El avance tarea por tarea está en la sección «Progreso de SPEC_TECNICO» de `CLAUDE.md`.

| Fase | Qué pedía | Dónde quedó |
|---|---|---|
| 8. Emitir la factura al cobrar y mostrar los comprobantes reales | Venta → documento SIFEN real, KuDE y estados del motor | `POST /api/ventas` emite dentro de la transacción por `lib/sifen/pos-puente.ts` (T40–T42); historial «Ventas» y tablero con `listarDocumentos()` (T48). `public.sifen_document` y `GET /api/sifens` se retiraron en la T56 |
| 9. Pantallas de configuración de la facturación | Emisor, establecimientos, timbrados, certificado, CSC, ajustes y salud | `components/pos-sifen-settings.tsx` (T35); ticket y KuDE en `components/pos-comprobantes-config.tsx` (T33) |
| 10. Anulaciones, devoluciones y numeración | Cancelar, nota de crédito con nominación, inutilizar | `lib/ventas/{anular-venta,devoluciones,conciliar}.ts` (T46–T47) y botones del historial (T48) |
| 11. Autenticación y usuarios | Login, sesión en cookie, roles y capacidades, `/api/*` con 401/403 | `lib/auth/` (T05–T17): sesiones, 23 permisos y 5 roles, guardas `conPermiso`, autorizaciones del regente; el motor exige permiso por capacidad (T13) |

Verificación: `corepack pnpm test` (pruebas de la capa de datos, rutas y controles estáticos), `corepack pnpm
sifen:prueba` y `corepack pnpm test:e2e` (Playwright: venta FEFO, cambio de lote, controlados, anulación, devolución,
comprobantes, concurrencia y permisos).

---

## Varias sucursales — HECHA (2026-12-31), sin publicar: ver [PLAN_MULTISUCURSAL.md](./PLAN_MULTISUCURSAL.md)

Va aparte de las fases porque no depende de la 12. Una empresa con un solo RUC, una base y un servidor; cada sucursal con su stock,
sus cajas, su libro de controlados y su establecimiento, y cada usuario con las suyas. Está en la rama `multisucursal`, con las
migraciones `0012` y `0013` de `db/pos`.

Falta publicarla (respaldo, migraciones y código: [DEPLOYMENT.md](./DEPLOYMENT.md) §5) y, para abrir la segunda, los trámites de
[docs/FARMACIA.md](./docs/FARMACIA.md) §13. Lo que quedó para después está en la sección 16 de ese plan: traspasos con nota de remisión,
precios por sucursal y ver el stock de las otras.

---

## Fase 12: Pasar a SIFEN de pruebas y a producción

**Tareas (en orden):**

12.1. Certificado digital real del RUC del emisor (`.p12`) y `SIFEN_SIMULADO=false` con ambiente `test`: emitir unas
facturas contra SIFEN de pruebas (sin valor fiscal) y revisar los KuDE. Nunca desde una PC de desarrollo con datos de
producción.

12.2. Timbrado de producción y CSC (los da la SET en Marangatu); numeraciones de producción; luego
`PUT /api/sifen/configuracion/sifen` con `{ "ambiente": "prod", "modoEnvio": "sincrono", "confirmarProduccion": true }`
(rechaza el cambio y lista lo que falta si algo no está).

12.3. Instalar como proceso permanente (`next build` + `next start`, como servicio de Windows o con PM2): la cola y
los temporizadores no funcionan en hosting serverless. Respaldo diario de la base y copia segura de
`SIFEN_CLAVE_CIFRADO`.

**Criterio de aceptación:** facturas aprobadas por SIFEN de producción y KuDE con QR válido en la consulta pública de
la SET.

---

## Fase 13 (opcional): Consultas IA con el asistente de BackendApp

BackendApp tiene un asistente que traduce preguntas en español a SQL con SQLCoder (Ollama) y las ejecuta con un rol
de solo lectura sobre vistas sin datos sensibles (`src/asistente/`, migración `0003_asistente.sql`). No se copió.
Puede reemplazar el plan de la fase 5. La vista «Consultas IA» de la maqueta, que nunca se conectó, se retiró el
2026-12-29.

---

## Cómo usar este plan

- Trabaja fase por fase, en el orden indicado.
- Cada fase es autocontenida: incluye archivos, funciones y criterios de aceptación.
- Respeta siempre `PROGRAMMING-RULES.md`.

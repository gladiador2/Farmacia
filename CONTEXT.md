# CONTEXT — Farmacia POS

Este archivo consolida el contexto del proyecto (stack, estructura, estado real vs. maqueta, inconsistencias y próximos pasos). **No reemplaza a `CLAUDE.md`** (ese sigue siendo el archivo de instrucciones del proyecto).

## 1. Qué es

Export de una plantilla **v0.app** ("my-project") para un **Sistema de Punto de Venta (POS)** de una farmacia, con facturación electrónica tipo SIFEN (contexto: Paraguay: CDC, KuDe, RUC, guaraníes).

- Stack: Next.js 16.4.6, React 19, TypeScript 5.7.3 (strict), Tailwind CSS 4.3.3, pnpm 12.3.4, shadcn / Base UI, `lucide-react`, `@vercel/analytics`.
- Secciones 2 a 6: estado de la plantilla original, como registro histórico. El estado actual (usuarios y permisos,
  catálogo con lotes, venta con FEFO y factura electrónica, controlados, comprobantes y pruebas) está en la sección 9.

## 2. Estructura del proyecto

```
app/                     # layout.tsx, page.tsx, globals.css
components/
  pos-workspace.tsx      # contenedor principal: TopBar, Sidebar, catálogo, carrito, pago, modal KuDe
  pos-modules.tsx        # ProductManager (CRUD + import/export JSON), ModuleSettingsView (toggles Farmacia/Bodega)
  pos-personalization.tsx # temas de color, nombre comercial, RUC, logo (PNG/JPG/WEBP ≤ 2MB)
  billing-dashboard.tsx  # resumen de facturación, SqlCoderPanel, vista "Consultas IA"
  ui/button.tsx, *.module.css
lib/
  pos-types.ts           # tipos: Product, ProductPresentation, BatchLot, CartItem, KardexEntry,
                         # PurchaseEntry, SifenDocument, PosMode, PosModules, VatRate, SifenState
  pos-data.ts            # datos demo: 8 productos, 2 documentos SIFEN
  billing-demo-data.ts   # datos demo: resumen, evolución 7 días, estado de documentos, IVA
public/                  # iconos y placeholders
```

## 3. Qué es "real" (lógica que funciona en cliente)

Toda la lógica vive en `useState` de React; no hay backend ni persistencia (se pierde al recargar).

- **Catálogo:** búsqueda por nombre/SKU/barcode, filtro por categoría, modo **Táctil / Clásico** (con foco automático en teclado), atajos `F2` buscar, `F4` cliente, `F8` cobrar, `ESC` limpiar.
- **Carrito:** cantidades por línea, **presentaciones** (`factor` a unidades base, precio por presentación), **lotes** con selección **FEFO** (vencimiento), validación de stock (producto y por lote), alerta de stock bajo mínimo.
- **Pago:** modal con medios (Efectivo, Débito, Crédito, Transferencia/QR), numerador, cambio por efectivo.
- **Cierre de venta:** genera un documento SIFEN "aprobado", decrementa stock y lotes, muestra la vista **KuDe** (representación gráfica).
- **Productos:** crear/editar/eliminar, import/export JSON con validación (`isProduct`/`isProductArray`: ids y SKUs únicos, formatos de presentaciones/lots).
- **Módulos:** toggles Farmacia / Bodega (activan/ocultan laboratorio, principio activo, lotes, presentaciones de cada rubro).
- **Personalización:** 4 temas (Bosque, Océano, Arcilla, Pizarra), nombre comercial, RUC, logo.

## 4. Qué es maqueta / demo (sin datos reales)

- Datos demo estáticos: `products`, `documents` (solo 2 comprobantes), `billingDemo*` (resumen, tendencia simulada, estado 21 aprobados / 2 contingencia / 1 rechazado).
- Vistas **Compras**, **Kardex** y **Alertas** muestran filas y métricas hardcodeadas.
- `SqlCoder` (Consultas IA) solo guarda la pregunta; dice que la BD no está conectada.
- SIFEN: el flujo descrito (emitir → transmitir → confirmar CDC → KuDe) existe en la UI, pero el CDC y las fechas son ficticios (p. ej. `finishSale` fabrica `CDC` y `date: '19 may · ahora'`).
- El nav "Comprobantes" muestra count `24`, pero solo hay 2 documentos reales.

Código que lo declara explícitamente: "No hay persistencia ni base de datos", "El catálogo vive en memoria durante esta sesión", "Datos de demostración", etc.

## 5. Inconsistencias / puntos a decidir

1. Count `24` en nav y en el filtro "Todos" de Comprobantes, pero solo hay 2 documentos.
2. `KardexEntry` y `PurchaseEntry` existen en tipos, pero no hay lógica de Kardex/compras (las vistas son estáticas).
3. `finishSale` fabrica CDC y fecha; la vista KuDe muestra fecha fija `19/05/2026`.
4. El documento creado al pagar no se agrega al array `documents` (historial no lo refleja).
5. Todas las métricas de Compras/Kardex/Alertas son estáticas.
6. No hay persistencia: recargar pierde productos, carrito, tema, logo, etc.

## 6. Próximos pasos recomendados

1. Definir la base de datos (Postgres/Supabase) y una capa de acceso (server actions o `app/api`).
2. Implementar Kardex y compras (usar los tipos `KardexEntry` / `PurchaseEntry`).
3. Conectar SQLCoder a la BD con consultas de solo lectura y límites de filas.
4. Integrar SIFEN real (transmisión de DE, recepción de CDC) en lugar de datos simulados.
5. Persistir productos, lotes, transacciones/documentos, tema, logo y datos de negocio.
6. Agregar tests y limpiar los datos ficticios.

## 7. Base de datos local (PostgreSQL)

- Servidor local: PostgreSQL 17.5 en `localhost:5432`.
- Credenciales de conexión: usuario `postgres`, contraseña la de `.env` (no se sube al repo).
- Base principal: `farmacia`. Tablas del POS en el esquema `pos` (migraciones `db/pos/`, `corepack pnpm pos:migrar`);
  facturación electrónica y usuarios en el esquema `sifen` (migraciones `db/sifen/`, `corepack pnpm sifen:migrar`,
  que va primero). Las tablas de la maqueta de `public` se retiraron en la T56 (respaldo en
  `datos/respaldos/t56-2026-12-23/`). Detalle en [DB-CONNECTION.md](./DB-CONNECTION.md).
- Estado de la base `farmacia` (2026-12-23): esquemas `pos` (0001–0008) y `sifen` migrados, con los datos de prueba
  (`corepack pnpm pos:datos-prueba`): SIFEN simulado con la empresa de prueba (RUC 80069563-1), usuarios `admin` y
  `demo_regente`, `demo_cajero`, `demo_auxiliar`, `demo_auditor` (clave temporal) y la semilla demo (6 artículos,
  11 lotes). Lo que se registra ahí no se borra: para la operación real hay que recrear la base.
- `0009_reintentos.sql` y `0010_recetas_usadas.sql` (2026-12-29) hay que aplicarlas con `corepack pnpm pos:migrar` en
  cada base antes de usar el código nuevo. En la de Neon (la demo) ya están, desde el 2026-12-30.
- `0011_cajas.sql` (2026-12-30), igual: sin ella la pantalla principal no abre. En la de Neon ya está, desde el
  2026-12-31.
- `0012_sucursales.sql` y `0013_varias_sucursales.sql` (2026-12-31) todavía no están en ninguna base: van con el código de la rama
  `multisucursal`, con la farmacia cerrada y un respaldo antes ([DEPLOYMENT.md](./DEPLOYMENT.md) §5).
- En la base de la demo (Neon) están además los 45 medicamentos de `corepack pnpm pos:catalogo-paraguay`, sin stock, desde
  el 2026-12-30. En la `farmacia` local hay que correr el comando.
- **Regla:** solo tocar la base principal `farmacia` y, para pruebas, bases temporales `*_test`. Los corredores de
  pruebas (`test`, `test:e2e`, `sifen:prueba`) las crean desde `template0` y las borran al terminar.
- No tocar las demás bases de datos (p. ej., `karu_db`, `backend`, etc.).

## 8. Facturación electrónica SIFEN (2026-12-20)

- Motor completo copiado del sistema de facturación **BackendApp** (`C:\Users\jukyl\Desktop\proyectos\BackendApp`,
  commit `0dc913c`) en `lib/sifen/`: configuración del emisor, establecimientos, puntos de expedición, timbrados, CSC,
  certificados, numeraciones, emisión con firma y QR, cola de envío, lotes, cancelación, inutilización, nominación,
  notas de crédito, KuDE en PDF y simulador de SIFEN.
- API en `/api/sifen/*` (las mismas rutas que BackendApp sirve en `/api/v1`), con la sesión del POS y un permiso por
  capacidad. La cola de envío y el conciliador de ventas los arranca `instrumentation.ts` al iniciar el servidor.
  Cliente tipado para la UI: `lib/sifen-api.ts`.
- En desarrollo se usa el simulador (`SIFEN_SIMULADO=true` en `.env`): nada sale de la PC.
- Conectado a la venta por `lib/sifen/pos-puente.ts` (único punto de contacto): cobrar emite la factura en la misma
  transacción; anular cancela o inutiliza; devolver emite la nota de crédito (nominando antes si hace falta). El motor
  se ADAPTÓ para aceptar `lote`, `vencimiento`, `ivaTipo` e `ivaBase` por ítem.
- Guías: [docs/SIFEN.md](./docs/SIFEN.md) (uso y API) y [lib/sifen/LEEME.md](./lib/sifen/LEEME.md) (mantenimiento y
  cómo traer cambios de BackendApp).

## 9. Estado actual (2026-12-31): SPEC_TECNICO.md

`SPEC_TECNICO.md` reemplazó las fases 8 a 11 de `PLAN.md` con 56 tareas (T01–T56). Están hechas todas, incluida la
T56 (retiro de lo viejo, 2026-12-23).

| Área | Código | Notas |
|---|---|---|
| Seguridad | `lib/auth/`, `proxy.ts`, `app/login/`, `components/pos-{login-form,sesion-provider,requiere-permiso,usuarios}.tsx` | 27 permisos, 5 roles (administrador, regente, cajero, auxiliar, auditor) y excepciones por usuario; sesión en cookie con expiración por inactividad; cada ruta envuelta en `conPermiso`; autorizaciones del regente en el mostrador |
| Catálogo | `lib/catalogo/`, `components/pos-articulo-form.tsx` | Artículos con principios activos, presentaciones con factor, códigos de barra, condición de venta, controlados, cadena de frío, IVA por ítem; búsqueda rápida |
| Inventario | `lib/inventario/`, `components/pos-{ingreso-mercaderia,kardex,ajuste-stock,alertas-vencimiento}.tsx` | Stock por lote solo por `pos.registrar_movimiento`; estados de lote; alertas 90/60/30 |
| Venta | `lib/ventas/`, `lib/farmacia/{fefo,recetas}.ts`, `components/pos-{venta,lote-combobox,receta-dialog,autorizacion-dialog}.tsx` | FEFO con selector de lote, cambio de lote con motivo y autorización, recetas, idempotencia, concurrencia entre cajas |
| Anulación y devolución | `lib/ventas/{anular-venta,devoluciones,conciliar}.ts`, `components/pos-{ventas-historial,devolucion-dialog}.tsx` | Reversión exacta al mismo lote; saga de nota de crédito; conciliador cada 60 s |
| Caja | `lib/caja/`, `components/pos-{caja,caja-provider,caja-abrir,caja-cerrar,arqueo,arqueos-anteriores,cajas-admin}.tsx` | Arqueo por totales de cada medio de pago: ventas, anulaciones, notas de crédito, ingresos y retiros; una o más cajas; el cajero cuenta sin ver las cuentas |
| Sucursales | `lib/sucursales/`, `components/pos-{sucursal,sucursales,filtro-sucursal,usuario-sucursales}.tsx` | Varias con el mismo RUC y un solo servidor. Cada una con su stock, sus cajas, su libro y su establecimiento; cada usuario ve solo las suyas, salvo permiso. Con una sola nada cambia. En la rama `multisucursal`, sin publicar |
| Controlados | `lib/farmacia/libro.ts`, `components/pos-libro-controlados.tsx` | Libro con hash encadenado, exportar CSV, verificar |
| Comprobantes | `lib/comprobantes/`, `components/pos-{comprobantes-config,ticket-preview}.tsx` | Plantillas versionadas; reimpresión fiel; KuDE histórico |
| Auditoría | `lib/pos/bitacora.ts`, `components/pos-bitacora.tsx` | Bitácora que no se borra |
| Pruebas | `lib/**/*.test.ts`, `tests/e2e/` | `corepack pnpm test` (476) y `corepack pnpm test:e2e` (104, Playwright con el Chrome del sistema) |

Entre el 2026-12-29 y el 2026-12-30 se corrigieron las 39 fallas que encontró la revisión QA de la demo y se retiraron las
pantallas de la maqueta que no hacían nada: «Módulos» y «Consultas IA» (SQLCoder). El sistema es solo para farmacias: no se
elige el rubro en ninguna pantalla. El detalle está al final de `CLAUDE.md`.

Lo que queda:

- Las pantallas las recorre el E2E y tuvieron una revisión visual por capturas (2026-12-23); falta que el personal de
  la farmacia las use en el mostrador.
- Las reglas de recetas y controlados deben validarse con el regente y la normativa de la DNVS antes de producción.
- Publicar las sucursales: respaldo, migraciones 0012 y 0013 y el código de la rama, con el visto bueno del dueño. Antes de abrir la
  segunda, los trámites de [docs/FARMACIA.md](./docs/FARMACIA.md) §13.
- Fase 12 de `PLAN.md`: certificado real, SIFEN de pruebas y producción.

Guías: [docs/FARMACIA.md](./docs/FARMACIA.md) (operación), [docs/SIFEN.md](./docs/SIFEN.md) (facturación) y
[DB-CONNECTION.md](./DB-CONNECTION.md) (base de datos).

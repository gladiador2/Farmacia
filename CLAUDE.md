# Farmacia POS - Contexto del Proyecto

## 📋 Descripción General

Aplicación web de **Sistema de Punto de Venta (POS)** para farmacia en Paraguay. Nació como template de v0.app con
Next.js, React y Tailwind CSS; hoy tiene PostgreSQL, usuarios y permisos, catálogo con lotes, venta con FEFO y
factura electrónica SIFEN, arqueo de caja, medicamentos controlados, comprobantes y pruebas E2E.

**Estado:** `SPEC_TECNICO.md` (T01–T56) reemplazó las fases 8–11 de `PLAN.md`; están hechas todas (detalle al final
de este archivo). Varias sucursales (`PLAN_MULTISUCURSAL.md`) está hecho y publicado en la demo. Lo que sigue es la fase 12 de `PLAN.md`
(certificado real y SIFEN de producción).
Contexto en `CONTEXT.md`; operación de la farmacia en `docs/FARMACIA.md`; facturación en `docs/SIFEN.md`; base de
datos en `DB-CONNECTION.md`; reglas de código en `PROGRAMMING-RULES.md`.

## 🛠️ Stack Tecnológico

- **Framework:** Next.js 16.4.6 (App Router, Turbopack)
- **Runtime:** React 19 + TypeScript 5.7.3 (strict) + Node.js 22
- **Styling:** Tailwind CSS 4.3.3 + Tailwind Merge
- **UI Components:** shadcn, Base UI (lucide-react para iconos)
- **Base de datos:** PostgreSQL 17 (`pg`), base `farmacia` (esquemas `pos` y `sifen`; `public` quedó vacío en T56)
- **Facturación electrónica:** librerías `facturacionelectronicapy-*` (xmlgen, xmlsign, qrgen, setapi), pdfkit, zod
- **Pruebas:** `node:test` (capa de datos) y Playwright con el Chrome del sistema (E2E)
- **Package Manager:** pnpm 12.3.4 — en esta PC no está en el PATH: usar `corepack pnpm <comando>`
- **Analytics:** Vercel Analytics, solo cuando corre en Vercel (en otro servidor su guion no existe y daba error)

## 📁 Estructura del Proyecto

```
farmacia/
├── app/
│   ├── page.tsx, login/           # page.tsx exige sesión (SesionProvider + PosWorkspace)
│   └── api/                       # route.ts que solo reexportan de lib/<módulo>/rutas.ts; sifen/[...ruta] (motor)
├── components/                    # pos-*.tsx (venta, historial, libro, bitácora, usuarios…), billing-dashboard.tsx, ui/
│   └── *.module.css               # pos-workspace (el POS), pos-venta-clasica, pos-caja, pos-login, pos-apariencia: todo sale de los tokens
├── lib/
│   ├── pos/                       # db, errores, respuesta, fechas, ajustes, bitácora; pruebas/ (fixtures, matriz, estáticas)
│   ├── auth/                      # permisos, claves, usuarios, sesiones, guardas (conPermiso), autorizaciones
│   ├── catalogo/, inventario/     # artículos, búsqueda; lotes y movimientos
│   ├── farmacia/                  # FEFO, vencimientos, recetas (y las ya usadas), alertas, libro de controlados
│   ├── comprobantes/, ventas/     # impuestos, ticket, plantillas, KuDE histórico; venta, anulación, devoluciones
│   ├── caja/                      # cajas, movimientos, cuentas del arqueo, con qué se devuelve la plata
│   ├── sucursales/                # qué sucursales alcanza cada uno (puro) y sus datos; cookie y cabecera; administrarlas
│   ├── sifen/                     # Motor SIFEN copiado de BackendApp (ver lib/sifen/LEEME.md); pos-puente.ts
│   ├── apariencia.ts              # Sistema de apariencia: tema, claro/oscuro, densidad, tamaño, bordes, contraste
│   ├── api-cliente.ts, sifen-api.ts  # clientes del navegador
│   └── pos-types.ts               # Tipos del dominio del POS
├── db/
│   ├── pos/                       # Migraciones del esquema pos (0001–0013), pendientes/deshacer_0013.sql y semillas/demo.sql
│   └── sifen/                     # Migraciones del esquema sifen
├── docs/                          # FARMACIA.md (operación), SIFEN.md (facturación)
├── tests/e2e/                     # Specs de Playwright (playwright.config.ts en la raíz)
├── tests/capturas/                # Capturas de pantalla para revisar el diseño (playwright.capturas.config.ts)
├── scripts/                       # pos-*, sifen-* (migrar, pruebas, crear-admin, semilla, e2e, capturas…)
├── patches/                       # Parches de pnpm a librerías SIFEN (no editar node_modules)
├── proxy.ts                       # Chequeo optimista de la cookie de sesión
├── instrumentation.ts             # Arranca la cola SIFEN y el conciliador de ventas
└── datos/                         # (ignorado) certificado materializado, caché y logs de SIFEN
```

## 📝 Características

✅ Usuarios, roles y permisos; sesión con expiración; autorizaciones del regente  
✅ Catálogo farmacéutico, lotes, ingreso de mercadería, kardex, ajuste de stock y alertas de vencimiento  
✅ Venta con FEFO, recetas, controlados y factura electrónica real (simulador en desarrollo)  
✅ Punto de venta Táctil (tarjetas) o Clásico (grillas, todo con el teclado), a elección de cada terminal  
✅ Historial con anulación y devolución con nota de crédito al mismo lote  
✅ Arqueo de caja por totales de cada medio de pago, con ventas, anulaciones, notas de crédito, ingresos y retiros; una o más cajas  
✅ Libro de controlados (exportar, verificar), bitácora, ticket versionado y KuDE histórico  
✅ Pantallas de configuración SIFEN, de ticket/KuDE y de ajustes del POS; descuentos por línea con tope  
✅ Facturación por período (hoy, 7 o 30 días, mes, año) con todos los comprobantes  
✅ Apariencia configurable por terminal (6 temas, claro/oscuro/automático, densidad, tamaño, bordes, contraste)  
✅ Varias sucursales con un mismo RUC: cada una con su stock, sus cajas, su libro y su factura, y cada usuario con las suyas  
❌ Certificado real y SIFEN de producción (`PLAN.md` fase 12)  

## 🚀 Comandos Disponibles

```bash
corepack pnpm dev                     # Servidor de desarrollo (localhost:3000)
corepack pnpm build                   # Compilar para producción
corepack pnpm start                   # Servidor de producción
corepack pnpm test [palabra…]         # Pruebas del POS (base temporal `farmacia_pos_test`; las `*.sucursales.test.ts`, en otra); con palabras, solo esos archivos
corepack pnpm test:e2e                # E2E con Playwright y Chrome del sistema (compila en .next-e2e, base `farmacia_e2e_test`)
corepack pnpm capturas                # Capturas del diseño en 6 resoluciones y 6 variantes de apariencia → datos/capturas/
corepack pnpm pos:migrar              # Crear/actualizar el esquema pos (después de sifen:migrar)
corepack pnpm pos:verificar-migraciones
corepack pnpm pos:crear-admin --usuario admin --nombre "…"   # Primer administrador (clave temporal)
corepack pnpm pos:semilla-demo        # Catálogo demo (escribe en la base de DATABASE_URL: preguntar antes en `farmacia`)
corepack pnpm pos:catalogo-paraguay   # 45 medicamentos de Paraguay (DINAVISA), sin stock; aditivo, se puede repetir
corepack pnpm pos:datos-prueba        # SIFEN simulado + usuarios demo_<rol> (clave temporal) + semilla demo; aditivo, exige SIFEN_SIMULADO=true
corepack pnpm sifen:migrar            # Crear/actualizar el esquema sifen
corepack pnpm sifen:prueba            # Prueba de punta a punta de SIFEN (simulador, base temporal)
corepack pnpm sifen:prueba:next       # La misma prueba contra un servidor Next.js real (compila antes)
corepack pnpm sifen:tipos             # Revisión estricta de tipos de lib/sifen
corepack pnpm sifen:verificar-parches # Parches de las librerías SIFEN aplicados
corepack pnpm sifen:comparar-origen   # Qué cambió en BackendApp desde la copia
corepack pnpm sifen:generar-clave     # Nueva SIFEN_CLAVE_CIFRADO
```

`next.config.mjs` tiene `typescript.ignoreBuildErrors: true`: revisar tipos aparte con
`node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json`.

## 💡 Pautas de Desarrollo

### Principios Generales
- Mantener el código modular y escalable; componentes pequeños y reutilizables
- Types del POS en `lib/pos-types.ts`; tipos de SIFEN en `lib/sifen/domain/contratos.ts`
- Reglas completas en `PROGRAMMING-RULES.md` y en `SPEC_TECNICO.md` §0 (sin `any`, errores en español, sin DDL
  destructivo sin confirmación)
- **El servidor decide** precios, impuestos, lotes y permisos; la interfaz solo arma el pedido

### Estilo de Código
- TypeScript strict (tipos explícitos)
- Color, espaciado, redondeo y tipografía salen **siempre** del sistema de diseño de `app/globals.css`
  (`var(--acento)`, `var(--superficie)`, `var(--texto)`, `var(--radio)`, `var(--alto-control)`…): un color literal
  no cambia con el tema ni con el modo oscuro. Lo controla `lib/pos/pruebas/estilos-tokens.test.ts` (U-EST-01)
- **Nada queda cortado, en ningún ancho ni tamaño de letra.** El tamaño elegido es un `zoom`, y ni `@media` ni `vh` lo ven: el lugar que
  hay se mide con `@container`, con porcentajes en `clamp()` y con `var(--alto-ventana)` (en `components/` no va `vh`: U-EST-03). Lo que
  no entra en un renglón baja al otro
- Reusar las clases que ya existen (`pos-workspace.module.css`); lo nuevo, en su propio `*.module.css` con tokens
- Nombres en kebab-case para archivos componentes y PascalCase para componentes React
- Código de farmacia sin punto y coma y con comillas simples; en `lib/` imports relativos con `.ts`, `import type`,
  sin enum, namespace, parameter properties, `next/*` ni `server-only`
- `lib/sifen/` sigue el estilo de BackendApp (punto y coma, imports `.ts`): cambiar lo mínimo los archivos copiados
  y marcar los cambios propios con `// ADAPTADO para farmacia: …` (ver `lib/sifen/LEEME.md`)

### Rutas y seguridad
- Cada `app/api/**/route.ts` solo reexporta handlers de `lib/<módulo>/rutas.ts`, y cada handler va envuelto en
  `conPermiso('permiso' | 'sesion' | 'publica', …)`. Lo controla `lib/pos/pruebas/rutas-protegidas.test.ts`
- Toda ruta nueva entra en la matriz `lib/pos/pruebas/matriz-acceso.test.ts` (y en `tests/e2e/permisos-api.spec.ts`) y en la tabla de
  `lib/pos/pruebas/aislamiento.sucursales.test.ts`, con su caso o con el motivo por el que no hace falta (I-SUC-50)
- La sesión vence por la hora del servidor: la pantalla la mide con `EstadoSesionPos.ahora`, no con la de la PC, y antes de cerrarla se lo
  pregunta. Sigue si es de la misma persona; si en otra pestaña entró otra, se cierra (E2E-ACC-06/07)
- Los permisos están en `lib/auth/catalogo-permisos.ts` y `db/pos/0003_permisos_iniciales.sql`; uno nuevo va en una
  migración nueva

### Base de datos
- Toda consulta califica el esquema (`pos.`, `sifen.`): `sifen.lotes` existe y es otra cosa. Lo controla
  `lib/pos/pruebas/sql-calificado.test.ts`. Siempre parametrizadas
- El stock cambia solo por `pos.registrar_movimiento`; movimientos, libro, bitácora y recetas no se editan ni se borran
- Nunca editar una migración aplicada: los cambios van en `db/pos/00NN_*.sql` nuevo
- Bloqueos: el `FOR UPDATE` en una sentencia y lo demás en otra; orden artículos → lotes, por `id`
- Lo que corre al arrancar o por su cuenta no toma bloqueos de sesión (`pg_advisory_lock`): Amplify congela el servidor entre
  pedidos y el bloqueo queda tomado sin límite. Trababa «Estado de SIFEN» y, en el servidor que esperaba, la cola de facturas no
  arrancaba: `verificarMigraciones` ya no lo toma (2026-12-31, I-MIG-06)
- La plata que entra o sale de una caja se anota en `pos.movimientos_caja` en la misma transacción que la operación
  (`lib/caja/movimientos.ts`). Al bloquear, la caja va antes que los artículos
- Lo que suma stock, cobra o emite lleva una clave de reintento (`idempotencia` + `hash_pedido`, `lib/pos/idempotencia.ts`):
  la pantalla la genera con `uuidNuevo()` y la cambia solo cuando el servidor contesta qué se registró, nunca porque
  cambiaron los datos

### Facturación electrónica (SIFEN)
- `lib/sifen/pos-puente.ts` es el único punto de contacto entre el POS y el motor; desde la UI, `lib/sifen-api.ts`
  (nunca escribir directo en las tablas del esquema `sifen`)
- En desarrollo, siempre `SIFEN_SIMULADO=true` en `.env`: nunca enviar a SIFEN real desde una PC de desarrollo
- `SIFEN_CLAVE_CIFRADO`, el `.p12` y `datos/` son secretos: nunca al repositorio
- Guía: `docs/SIFEN.md`

### Testing/Validación
- Mínimo después de cada cambio: `tsc` y `corepack pnpm test`; si se tocó `lib/sifen`, también `sifen:tipos` y
  `sifen:prueba`; si se tocó una pantalla, `corepack pnpm test:e2e`
- Validar cambios en `localhost:3000` durante desarrollo

## 📌 Consideraciones Importantes

1. **Modelo Gratuito:** se usará para desarrollo; seguir `SPEC_TECNICO.md` tarea por tarea
2. **Base de datos:** solo tocar la base `farmacia`; para pruebas, bases temporales `*_test` que los corredores crean
   y borran solos. No tocar otras bases del servidor. La base `farmacia` tiene los datos de prueba (2026-12-23, a pedido
   del usuario): SIFEN simulado con la empresa de prueba, usuarios `admin` y `demo_<rol>`, y la semilla demo. Lo que se
   vende ahí queda para siempre (kardex, libro, bitácora): para la operación real hay que recrear la base
3. **Seguridad:** todo `/api` exige sesión y permiso; además, solo se aceptan pedidos de `localhost` o de los hosts de
   `SIFEN_HOSTS_PERMITIDOS` (hace falta para usar el POS desde otras PC de la red)
4. **Despliegue:** la cola SIFEN y el conciliador necesitan un proceso Node permanente (`next start`), no hosting
   serverless. Publicado en AWS Amplify (GitHub `gladiador2/Farmacia`, rama `main`) con PostgreSQL en Neon: ver
   `DEPLOYMENT.md` y sus limitaciones
5. **Git:** no hacer commit si el usuario no lo pide; mensajes en español, en imperativo

## 🎨 Convenciones de Nomenclatura

- Componentes POS: `pos-*.tsx`
- Componentes UI: `ui/*.tsx`
- Archivos de datos: `*-data.ts`
- Archivos de tipos: `*-types.ts`
- Módulos de CSS: `*.module.css`
- Pruebas: `*.test.ts` junto al módulo; E2E en `tests/e2e/*.spec.ts`

---

**Última actualización:** 2027-01-01  
**Versión del Stack:** Next.js 16.4.6, React 19, TypeScript 5.7.3

## Progreso de SPEC_TECNICO (T01–T56 hechos)

- T01: `db/pos/0001_base.sql` + `scripts/pos-migrar.mjs`.
- T02: `scripts/pos-pruebas.mjs` + `lib/pos/pruebas/migraciones.test.ts`.
- T03: `lib/pos/{db,errores,respuesta,fechas}.ts` + pruebas.
- T04: `lib/pos/{ajustes,bitacora}.ts` + `ajustes.test.ts`.
- T05: `db/pos/0002_seguridad.sql`.
- T06: `db/pos/0003_permisos_iniciales.sql`, `lib/auth/catalogo-permisos.ts` (+`catalogo-permisos.test.ts`), I-MIG-02 en `migraciones.test.ts`.
- T07: `lib/auth/claves.ts` (+`claves.test.ts`).
- T08: `lib/auth/usuarios.ts` (+`usuarios.test.ts`), `lib/pos/pruebas/fixtures.ts`.
- T09: `lib/auth/{sesiones,sesiones-reglas,cookies,limite-intentos}.ts` + pruebas (U-AUTH-03/04, I-SES-01..04).
- T10: `lib/auth/guardas.ts` (+`guardas.test.ts`, I-ACC-02).
- T11: `lib/auth/rutas.ts` (+`rutas.test.ts`) y `app/api/auth/{login,logout,sesion,sesion/renovar,cambiar-clave}/route.ts`.
- T12: `scripts/pos-crear-admin.mjs` (`pos:crear-admin`).
- T13: sesión y permisos en el motor (`lib/sifen/{http/express,seguridad/*,rutas/index}.ts`, `app/api/sifen/[...ruta]/route.ts`), `lib/sifen/pruebas/configurar.ts`; `sifen:prueba` desde template0 con usuarios de prueba.
- T14: rutas viejas protegidas con `conPermiso`; `lib/pos/pruebas/matriz-acceso.test.ts` (I-ACC-01, se amplía con cada ruta).
- T15: `proxy.ts`, `app/login/page.tsx`, `components/pos-login-form.tsx`, `lib/api-cliente.ts`, `app/page.tsx` con sesión.
- T16: `components/pos-{sesion-provider,requiere-permiso}.tsx`; navegación por permisos, usuario real y «Salir».
- T17: usuarios y roles (`lib/auth/usuarios.ts`, `lib/auth/rutas.ts`, `app/api/{usuarios,roles}/**`, `components/pos-usuarios.tsx`).
- T18: `db/pos/0004_catalogo.sql` (ya aplicada; idéntica a la spec).
- T19: `lib/catalogo/{esquemas,articulos}.ts` + prueba; `datosArticulo` en fixtures; `traducirErrorPg` con 23505 y 23514 de triggers.
- T20: `lib/catalogo/busqueda.ts` + prueba (U-BUS-01).
- T21: `lib/catalogo/rutas.ts`, `app/api/articulos/**`, tipos `ArticuloCatalogo` en `lib/pos-types.ts`, `lib/pos/http.ts`.
- T22: `components/pos-articulo-form.tsx`; `ProductManager` sobre `/api/articulos` (sin JSON ni lotes en el formulario).
- T23: `db/pos/0005_inventario.sql` (ya aplicada; idéntica a la spec); I-MIG-03 en `migraciones.test.ts`, I-INV-02 en `lib/inventario/movimientos.test.ts`.
- T24: `lib/inventario/{lotes,movimientos}.ts` + pruebas (I-INV-01/02, I-LIB-01..03); `lib/farmacia/fefo.ts` (funciones puras; sus pruebas U-FEFO van en T37).
- T25: `lib/farmacia/vencimientos.ts` + prueba (U-VTO-*).
- T26: `lib/{inventario,farmacia}/rutas.ts`, `lib/farmacia/alertas.ts`, `app/api/{lotes,inventario,farmacia/alertas}/**`.
- T27: `components/pos-{ingreso-mercaderia,alertas-vencimiento,kardex}.tsx`, `db/pos/semillas/demo.sql`, `scripts/pos-semilla-demo.mjs` (`pos:semilla-demo`).
- T28: `lib/comprobantes/impuestos.ts` + prueba (U-IVA-01..04), port de karu.
- T29: motor ADAPTADO (`domain/esquemas.ts`, `completado/documento.ts`: lote, vencimiento, ivaTipo, ivaBase); I-SIF-01 en `flujo-completo.test.ts`. El problema de xmlgen con gravado parcial + redondeo SEDECO se corrige en `generarXml` (ver `lib/sifen/LEEME.md`).
- T30: `lib/sifen/pos-puente.ts` + `pos-puente.test.ts`; `configurarSifenPrueba` en `lib/sifen/pruebas/configurar.ts`.
- T31: `lib/comprobantes/plantillas.ts` + prueba (versiones inmutables, logos archivados).
- T32: `lib/comprobantes/ticket.ts`, `fixtures/ticket-interno.json` + prueba (U-TCK-01..04).
- T33: `lib/comprobantes/rutas.ts`, `app/api/comprobantes/**`, `components/pos-{ticket-preview,comprobantes-config}.tsx`.
- T34: `lib/comprobantes/kude-historico.ts` + prueba.
- T35: `components/pos-sifen-settings.tsx`, funciones de configuración en `lib/sifen-api.ts`, `lib/pos/rutas.ts` + `app/api/ajustes` (no estaba asignada a ninguna tarea).
- T36: `db/pos/0007_ventas.sql` (ya estaba aplicada).
- T37: `lib/farmacia/fefo.test.ts` (U-FEFO-01..09).
- T38: `lib/farmacia/recetas.ts` + prueba (U-REC-01..06).
- T39: `lib/auth/autorizaciones.ts` + prueba (I-AUT-01/02), `POST /api/autorizaciones`; `comprobarCredenciales` sale de `entrar` en `lib/auth/sesiones.ts`.
- T40: `lib/ventas/{esquemas,documento-sifen}.ts` + prueba (U-DOC-01).
- T41–T42: `lib/ventas/{preparar-venta,crear-venta,consultas,rutas}.ts`, `app/api/ventas/**` + `crear-venta.test.ts` (I-VEN-01..10). Desde 2026-12-30 un parcialmente gravado se factura también con `emision.redondeoSedeco`.
- T43: `lib/ventas/concurrencia.test.ts` (I-CON-01..05).
- T44–T45: `lib/ventas/carrito.ts` (+prueba), `components/pos-{venta,lote-combobox,receta-dialog,autorizacion-dialog}.tsx`; la sección «Punto de venta» de `pos-workspace.tsx` es `PosVenta` (sin `/api/products` ni `finishSale`).
- T46: `lib/ventas/{anular-venta,conciliar}.ts` + prueba (I-ANU-01..04); el conciliador arranca en `instrumentation.ts`.
- T47: `lib/ventas/devoluciones.ts` + prueba (I-DEV-01/02, I-CON-06); `app/api/ventas/[id]/{anular,devoluciones}`, `app/api/devoluciones/[id]/reintentar`.
- T48: `components/pos-{ventas-historial,devolucion-dialog}.tsx`; la sección «Ventas» (id `documents`, permiso `ventas.ver`) es el historial; `billing-dashboard.tsx` lista con `listarDocumentos()` y el mapa de PLAN 8.3 (grupo `annulled` nuevo en su CSS). La interfaz ya no usa `/api/sifens` (retirarla es T56).
- T49: `lib/farmacia/libro.ts` + prueba (U-LIB-01/02, I-LIB-04..07); `app/api/farmacia/libro/{,exportar,verificar}` (permiso `farmacia.controlados.auditar`). `GET /api/farmacia/libro` devuelve `{ articulos, libro }` (libro null sin `articuloId`); CSV con BOM, `;`, CRLF y textos tipo fórmula con `'` delante.
- T50: `components/pos-{libro-controlados,bitacora}.tsx` (secciones `libro` y `bitacora` del menú); `listarBitacora` en `lib/pos/bitacora.ts` (+`bitacora.test.ts`), `GET /api/bitacora` (`auditoria.ver`; `accion` exacta o grupo, `usuarioId`, `desde`, `hasta`, `fallidas=1`, `pagina`). «Verificar» da íntegro con la semilla demo (probado en una base `_test`).
- T51: `@playwright/test` (dev), `playwright.config.ts` (channel chrome, puerto 3200, se niega sin base `*_test`), `scripts/pos-e2e.mjs` (`test:e2e`; `-- --sin-compilar` reusa `.next-e2e`; otras opciones o filtros van a Playwright), `tests/e2e/{preparar-base,utils,humo.spec}.ts`; `next.config.mjs` con `distDir: NEXT_DIST_DIR`. Usuarios E2E `e2e_<rol>` (administrador, regente, cajero, auxiliar, auditor) + semilla demo + SIFEN simulado. Quien tiene `ventas.crear` entra al punto de venta.
- T52: `tests/e2e/{acceso,permisos-api,venta-fefo,cambio-lote,controlados,anulacion-devolucion,comprobantes,concurrencia}.spec.ts` (13 pruebas, ~1 min). `utils.ts`: `test` propio que da a cada prueba su X-Forwarded-For (el login limita 30 intentos/15 min por IP), `crearArticulo` (artículo y lotes propios por SQL: cada spec no depende del stock de otro; solo venta-fefo usa el Paracetamol y controlados el Clonazepam de la semilla), `apiComo(rol)`, pasos de venta. Usuario extra `e2e_bloqueo` (cajero) para el bloqueo por intentos. Arreglos que salieron del E2E: `lib/api-cliente.ts` ya no cierra la sesión con el 401 de una clave mal escrita en `/api/autorizaciones` o `/api/auth/cambiar-clave` (antes, una clave mal del regente sacaba al cajero y vaciaba el carrito); `refrescarArticulos` conserva el número del lote agotado en el aviso. El cajero ve «Factura electrónica» en solo lectura (tiene `facturacion_electronica.ver`): E2E-ACC-03 comprueba que no la puede editar.
- T53: `lib/pos/pruebas/rutas-protegidas.test.ts` (I-ACC-03: cada `app/api/**/route.ts` solo reexporta de `lib/<módulo>/rutas.ts`; todo `export const` de un rutas.ts es `conPermiso('regla', …)`; `'publica'` solo en `auth/login` y `auth/sesion`; las rutas viejas, con `conPermiso` en su archivo hasta T56 (lista `RUTAS_VIEJAS`); cada ruta de `lib/sifen/rutas/*.ts` empieza con `requerirCapacidad`, salvo `GET /salud`) y `lib/pos/pruebas/sql-calificado.test.ts` (después de FROM/JOIN/INTO/UPDATE/TABLE en literales SQL de `lib/{pos,auth,catalogo,inventario,farmacia,comprobantes,ventas}` va `pos.`/`sifen.`, una subconsulta, un CTE del mismo literal o una función de tabla conocida; una interpolación `${…}` como tabla no pasa). Las dos traen casos que tienen que marcar, para que el analizador no pase vacío.
- T54: documentación: `docs/FARMACIA.md` (nuevo: operación, roles, lotes, FEFO, recetas, controlados, anulación, ajustes), `docs/SIFEN.md` (§1–4 con la venta y el puente, §4.1 `lote`/`vencimiento`/`ivaTipo`, §9 seguridad con sesión y permisos), `DB-CONNECTION.md` (esquema `pos`), `CONTEXT.md` (§9 estado), `PLAN.md` (fases 8–11 → SPEC, hechas), `.env.example` (`SIFEN_HOSTS_PERMITIDOS`) y este archivo.
- T55: revisión final (2026-12-22): `tsc`, `test` 196/196, `sifen:tipos`, `sifen:prueba` 15/15, `sifen:prueba:next` 15/15, `sifen:verificar-parches`, `sifen:comparar-origen` (79 al día) y `test:e2e` 13/13. Se borró la base sobrante `farmacia_login_test` (de una prueba manual) y `scripts/_tmp_base.mjs`; `fenix_pos_test` y `odontoflow_test` son de otros proyectos.
- Después de T55 (2026-12-23), pendientes fuera de la spec:
  - `components/pos-ajustes.tsx` (sección «Ajustes del POS», `ajustes.editar`): los ajustes de SPEC 4.8 salvo `ventas.emitirFactura` y `comprobantes.impresionFactura`, y, con `facturacion_electronica.configurar`, la seguridad del motor (`cambiarSeguridad` en `lib/sifen-api.ts`). `PUT /api/ajustes` valida todas las claves antes y las guarda en una transacción (`escribirAjustes`).
  - Descuento por línea en la venta: `aplicarDescuento`/`descuentoMaximo` en `lib/ventas/carrito.ts`, botón «Descuento» (solo con `ventas.descuento`, monto por unidad con `window.prompt`) y renglón «Descuentos» en los totales.
  - `tests/e2e/ajustes-descuentos.spec.ts` (E2E-AJU-01, E2E-DES-01: la factura con descuento la aprueba el simulador).
  - Precio de lista (descuento predeterminado de las farmacias): `db/pos/0008_precio_lista.sql` (aplicada en `farmacia`) agrega `presentaciones.precio_lista` (> `precio`, o NULL) y `venta_items.descuento_lista`. `precio` sigue siendo lo que se cobra. `prepararVenta` pone `precioUnitario = precio_lista` y `descuento = (precio_lista − precio) + manual`; el predeterminado no pide `ventas.descuento` ni cuenta para el tope, que se mide sobre `precio`. El pedido del navegador solo manda el manual. Carrito: `precioListaLinea`, `descuentoListaLinea`, `descuentoLinea`, `descuentosCarrito`. Ticket: renglón «Precio … - Desc. … c/u» por ítem y «Subtotal» antes de «Descuento». La NC acredita el precio efectivo (el motor ya restaba el descuento). Pruebas: I-VEN-11, U-TCK-05, carrito, `tests/e2e/precio-lista.spec.ts` (E2E-PLI-01).
  - Revisión visual por capturas (venta, cobro, resultado, historial, detalle, devolución, libro, bitácora, ajustes, kardex, alertas, facturación). Se corrigieron: el encabezado y la barra lateral mostraban «COMERCIAL SAN MIGUEL», «Sucursal Centro», «SIFEN conectado» y «Conector SIFEN activo» fijos de la maqueta (ahora salen del emisor, del establecimiento por defecto y del estado real: sin configurar / simulado / pruebas / producción); `textoFaltante` para los faltantes de la configuración; inputs sin estilo en `.cardSelectLabel` y tablas; la columna «Devolver» cortada; `.rowAction` con texto se pisaba; «0 M» en el gráfico de facturación (`montoCorto`). Falta que una persona las use en el mostrador.
- `lib/sifen/pos-puente.ts` suma `resumenDocumento`, `xmlFirmadoDe`, `detalleDocumento` y `resumenesBreves`.
- `corepack pnpm test <palabra…>` corre solo los archivos de prueba cuya ruta contiene alguna palabra (p. ej. `test ventas`).
- Bloqueos: tomar el `FOR UPDATE` en una sentencia y leer lo demás en otra; en READ COMMITTED las subconsultas de la sentencia que esperó el bloqueo no ven lo confirmado mientras tanto.
- T56 (2026-12-23, con el visto bueno del usuario: «lo que tengas pendiente terminalo»): se borraron `lib/{db,db-types,pos-data,billing-demo-data}.ts`, `app/api/{products,kardex,purchases,sifens}`, `db/{schema,seed,reset-and-seed}.sql`, los tipos viejos de `lib/pos-types.ts` (`Product`, `CartItem`, `KardexEntry`, `PurchaseEntry`, `SifenDocument`…) y `RUTAS_VIEJAS` de `rutas-protegidas.test.ts`; en `farmacia`, `DROP TABLE public.producto, lote, kardex_entry, purchase_entry, sifen_document`. Respaldo (tablas con `pg_dump` y archivos) en `datos/respaldos/t56-2026-12-23/` (ignorado por git; `tsconfig.json` excluye `datos`). Antes se cargaron los datos de prueba en `farmacia` con el nuevo `scripts/pos-datos-prueba.mjs` (`pos:datos-prueba`); el Ibuprofeno de la semilla trae precio de lista. Verificado: `tsc`, `test` 200/200, `build`, `test:e2e` 16/16.

## Diseño de la interfaz (2026-12-24)

Pedido del usuario: «aun le falta mucho diseño frontend empezando por el login… que sea un diseño configurable».

- **Sistema de diseño en `app/globals.css`**: todo el color, el espaciado, el redondeo y la tipografía salen de
  variables CSS calculadas con `oklch()` a partir de tres números por tema (`--tono`, `--croma`, `--acento-l`).
  Atributos en `<html>`: `data-tema` (bosque, oceano, indigo, violeta, arcilla, pizarra), `data-apariencia`
  (claro/oscuro, con el «automático» ya resuelto), `data-densidad`, `data-escala` (90/100/110/125 %, con `zoom`),
  `data-bordes`, `data-tipografia` y `data-contraste`. `[data-tema]` está en la lista de selectores de los dos
  modos para que un subárbol con su propio tema (las muestras del panel) recalcule la paleta.
- `components/pos-workspace.module.css` y `billing-dashboard.module.css` se migraron de 366 colores literales a
  esas variables, clasificando cada color por luminosidad/croma/tono (neutro → superficie/borde/texto; verde de
  marca → acento; rojo/ámbar/azul… → peligro/aviso/info/tintes). También los `border-radius`. De ahí salen gratis
  el modo oscuro y los seis temas. `lib/pos/pruebas/estilos-tokens.test.ts` (U-EST-01) impide que vuelva a
  colarse un color literal en un `*.module.css`.
- **`lib/apariencia.ts`**: tipos, valores por defecto, normalización, atributos y el guion que corre antes de
  pintar (sin parpadeo). `components/pos-apariencia-provider.tsx` guarda la elección de la terminal en
  `localStorage`; el servidor manda la de la farmacia (ajustes `apariencia.*`, leídos en `app/layout.tsx` y en las
  dos páginas con `lib/pos/apariencia-servidor.ts`). «Guardar para la farmacia» escribe esos ajustes con
  `PUT /api/ajustes` (`ajustes.editar`): no hizo falta ninguna ruta nueva ni migración (`pos.ajustes` es clave/valor).
- **Login rehecho** (`components/pos-login-form.tsx` + `pos-login.module.css`): dos paneles (marca con el nombre
  del emisor —`lib/pos/negocio.ts`, una consulta— y tarjeta de ingreso), campos con icono, ver/ocultar la clave,
  aviso de Bloq Mayús, errores con icono, requisitos y fuerza de la clave en el cambio obligatorio, recuerda el
  último usuario, y atajos de modo y tamaño. Una sola columna debajo de 880 px.
- Arreglos de diseño que salieron de las capturas: el menú lateral encogido no tenía nombre accesible (ahora
  `aria-label`), barra lateral con desplazamiento propio, `.switchLabel` escondía 11 casillas que no tenían riel
  (ahora `:has()` decide), campos de `.fieldLabel` sin estilo (usuarios, bitácora, compras), el selector de lote se
  cortaba en pantallas angostas (va en su propio renglón del carrito), botones de presentación con precio alineado,
  cabeceras de panel propias (`.panelTitulo`), franjas de vencimiento por color, condición de venta por color,
  «Descuento» con aspecto de botón, y modo claro/oscuro en la barra superior.
- **`corepack pnpm capturas`** (`scripts/pos-capturas.mjs`, `playwright.capturas.config.ts`,
  `tests/capturas/pantallas.captura.ts`): base temporal propia, 6 resoluciones (1920, 1440, 1366, 1024, 768, 390) y
  6 variantes de apariencia, más una captura con `media: print`. Las imágenes van a `datos/capturas/` (ignorado).
- Imprimir estaba roto desde la maqueta: `@media print` escondía por `display` a todos los hijos de `.appShell`, y
  la vista previa del ticket cuelga de `.mainLayout` (hoja en blanco). Ahora manda `.ticket-preview` y `@media print`
  de `globals.css` fuerza negro sobre blanco y `zoom: 1`, aunque la terminal esté en oscuro o en 125 %.
- Dos fallas que salieron de la última ronda de capturas: con `zoom`, `100vh` sigue midiendo la pantalla sin
  escalar, así que el modal de cobro se salía en tamaño 125 % → token `--alto-ventana: calc(100dvh /
  var(--escala-num))` y nada de `100vh`/`100dvh` en los módulos; y los botones de presentación cortaban el nombre
  en tablet y celular → `@container (max-width: 212px)` sobre `.productCard` baja el precio a su propio renglón.
- Pruebas: `tests/e2e/apariencia.spec.ts` (E2E-APA-01/02) y U-EST-01/02. Verificado: `tsc`, `test` 210/210,
  `test:e2e` 18/18, `build` (lo corre `capturas`).

## Correcciones de la revisión QA (2026-12-29)

De la revisión de la demo publicada salieron 39 fallas: 6 graves, 13 importantes y 20 menores. Pedido del usuario:
«corrige lo importante primero la firma no importa se corregira al usar en un hosting local», y después «ahora corrige
los 20 detalles menores». Hechas 5 graves, las 13 importantes y las 20 menores (lista aparte, al final). La grave que
faltaba, la hora de la firma, se hizo el 2026-12-30 (sección siguiente).

- **Nota de crédito:** `emitirNc` agrupa por código **y precio cobrado**; con solo el código, el motor acreditaba el
  precio mayor cuando el mismo producto estaba en dos líneas y una llevaba descuento.
- **Reintentos** (`db/pos/0009_reintentos.sql`, `lib/pos/idempotencia.ts`): ingresos y devoluciones usan la misma clave
  que ya tenían las ventas. `respondio(e)` (`lib/api-cliente.ts`) separa «la API contestó un error» de «no se sabe si se
  hizo». La misma clave con otros datos → `CONFLICTO` con el número de lo ya registrado en `detalles`. `uuidNuevo()`
  (`lib/pos/uuid.ts`) reemplaza a `crypto.randomUUID`, que no existe en `http://` fuera de localhost (otras PC de la red).
- **Receta de un controlado ya usada** (el usuario: «que pida autorización del regente»): `lib/farmacia/recetas-usadas.ts`
  y `db/pos/0010_recetas_usadas.sql`. Si vende quien no puede dispensar, `REQUIERE_AUTORIZACION` con
  `detalles: [{ permiso, receta, usos }]`, y solo sirve la autorización cuyo contexto nombra la receta
  (`recetasRepetidas`); si puede, `REQUIERE_CONFIRMACION` y el pedido se repite con `recetasRepetidas`. Queda en la
  bitácora como `receta.repetida`, a nombre de quien autorizó. La pantalla ya no pide la firma antes de mandar el pedido:
  la pide la respuesta del servidor, así una sola firma cubre la dispensa y la receta. Pruebas: I-REC-01..06, E2E-CTRL-02.
- **Cobro:** `lib/ventas/cliente-cobro.ts` (un RUC sin nombre se descartaba en silencio); el pie con «Confirmar cobro»
  queda siempre a la vista (`pos-venta.module.css`). `CODIGO_BARRAS` (`lib/catalogo/codigo-barras.ts`) es una sola regla
  para guardar, buscar y escanear.
- **Compras:** `lib/inventario/avisos-ingreso.ts` (comprobante repetido, lote vencido o por vencer) → error
  `REQUIERE_CONFIRMACION` (409); la pantalla repite el pedido con `confirmar: [avisos]`. La caja amarilla de esos avisos es
  `components/pos-revisar.tsx`, la misma del cobro y de la firma del regente.
- **Historial:** busca por número de factura, RUC o cédula y CDC. **Venta anulada:** `marcaDeAnulacion`
  (`lib/comprobantes/ticket.ts`) en el ticket y en el KuDE.
- **KuDE A4** (`lib/sifen/kude/kudeGenerador.ts`): los textos largos se encimaban y una factura de 40 ítems salía en 64
  hojas. `lib/comprobantes/kude.test.ts` lee el PDF con `lib/pos/pruebas/textos-pdf.ts` y comprueba que nada se pise.
- **Bitácora:** `articulo.editar` guarda qué cambió (`lib/catalogo/cambios.ts`) y la pantalla lo muestra
  (`lib/pos/bitacora-texto.ts`). El formulario de productos reiniciaba el color, el icono y la unidad de medida SIFEN en
  cada edición.
- **Dirección IP** (`lib/sifen/seguridad/ip.ts`, `SIFEN_PROXIES_CONFIABLES`): se tomaba la primera de `X-Forwarded-For`,
  que escribe el navegador; con eso se evitaba también el límite de intentos de ingreso. La variable cuenta solo los
  proxies que están en **otra** máquina (Amplify: 1, lo pone `amplify.yml`); en una PC local no hace falta.
- **Datos inválidos:** `esDia` y `diaDeFiltro` (`lib/pos/fechas.ts`) para toda fecha que llega de afuera, y los errores
  22xxx de PostgreSQL son `VALIDACION` (antes, 500).
- **Estilos:** `.appShell button { font: inherit; color: inherit }` pesa más que una clase sola y dejaba texto oscuro
  sobre el acento: un botón de color lleva dos clases. En las tablas, `td b` y `td small` son `display: block` y `small`
  corta con «…»: dentro del renglón, `span` con clase propia.
- **Celular:** menú completo y resumen de la venta. E2E-CEL-02 mide que ningún botón ni campo de los diálogos quede fuera
  de la pantalla a 390 px con tamaño 125 %: las filas de botones bajan de renglón (`.modalActions`) y las grillas van con
  `minmax(0, 1fr)`, porque `1fr` se ensancha con lo que tiene adentro.
- **Impresión del ticket** (`components/pos-ticket-preview.tsx`): en papel de 80 mm salían 3 hojas, la primera en blanco y
  el ticket partido. `backdrop-filter` (fondo de los diálogos) hace que un `position: absolute` de adentro se ubique
  respecto de ese fondo, y lo escondido con `visibility: hidden` sigue ocupando papel. Ahora, al imprimir, lo que no es el
  ticket no se dibuja (`display: none`) y sus contenedores no cuentan (`display: contents`). El tamaño del papel lo pone la
  impresora. `tests/e2e/impresion.spec.ts` cuenta las hojas del PDF; falta probarlo con una impresora de tickets.
- Pruebas E2E nuevas: `tests/e2e/{reintentos,venta-mostrador,historial,celular,bitacora,impresion}.spec.ts`.
  Verificado: `tsc`, `test` 260/260, `sifen:tipos`, `sifen:prueba` 15/15, `build` y `test:e2e` 35/35.
  `sifen:comparar-origen` no se pudo correr (BackendApp no está en esta PC).

Las 20 menores:

- **Venta guardada:** F5 no pierde el carrito. `lib/ventas/carrito-guardado.ts` (puro) y `components/venta-guardada.ts`
  (`sessionStorage`, clave `farmacia.venta`) guardan solo ids, cantidades, lote y descuento; nunca la receta, el paciente,
  el cliente ni la autorización de la dispensa. Al volver se piden los artículos de nuevo y lo que ya no se vende sale con
  aviso. «Limpiar» pregunta.
- **La clave del cobro se guarda solo mientras hay un cobro enviado sin saber si entró** (`sinRespuesta` en
  `components/pos-venta.tsx`); al terminar la sesión es lo único que queda (SPEC 7.4). «Duplicar pestaña» copia el
  `sessionStorage`: con la misma clave, dos ventas iguales se registrarían como una (E2E-CAR-05).
- **Varios medios de pago:** `lib/ventas/pagos-cobro.ts`. El servidor ya aceptaba diez; faltaba la pantalla. El efectivo
  es siempre el principal (es el que da vuelto) y el principal paga el resto. `NOMBRE_PAGO` (`lib/comprobantes/ticket.ts`)
  es el nombre de cada medio en el ticket y en las pantallas.
- **Una sola fuente para cada texto:** condiciones de venta en `lib/farmacia/condiciones.ts` (`TEXTO_CONDICION`); fechas y
  plurales en `lib/format.ts` (`fechaDia`, `fechaHora`, `mesAnio`, `plural`, `contar`). En pantalla las fechas van
  DD/MM/AAAA, salvo el selector de lote, que lleva `MM/AAAA` (SPEC 5.3).
- **Esc:** `useEscape` (`components/usar-escape.ts`) cierra solo el diálogo de arriba; con `null` (se está enviando),
  ninguno. Todo diálogo nuevo lo usa, salvo los que perderían datos escritos (el formulario de productos).
- **Lotes:** `motivoNoVendible` (`lib/farmacia/fefo.ts`) en las alertas: un vencido ya no figura «disponible». El servidor
  rechaza `baja_vencimiento` de un lote que no venció (`exigirVencido`); la pantalla ofrece «Baja por retiro» con motivo.
  Kardex: `GET /api/inventario/movimientos?q=` busca por producto, código o lote.
- **Filtros inválidos** de los listados del POS → 400 (`opcionDeFiltro`, `enteroDeFiltro`, `marcaDeFiltro` en
  `lib/pos/http.ts`); antes se ignoraban y la lista salía sin filtrar.
- **Cabeceras** (`next.config.mjs`): `nosniff`, `X-Frame-Options`, HSTS, política de contenido y sin `x-powered-by`. La
  política no va en `/api` (los PDF). El `test` de `tests/e2e/utils.ts` falla si alguna pantalla choca con ella.
- **Terminal:** recuerda Táctil/Clásico (hoy, en la cookie `farmacia_modo`); la campana cuenta las alertas de verdad y las
  abre; las listas dicen «Cargando…» y no «0» mientras cargan (el dato arranca en `null`); los avisos llevan tilde solo si
  salió bien (`avisar(texto, true)`).
- **Se retiró** lo que no hacía nada: «Módulos», «Consultas IA» (SQLCoder) y la marca «NEXO POS v2.4.0».
- **Varios:** el ticket de una factura en ambiente de prueba dice, como el KuDE, que no tiene valor comercial ni fiscal;
  una venta ya devuelta entera explica por qué no se puede anular.
- Pruebas nuevas: `tests/e2e/{venta-guardada,terminal,stock-listas}.spec.ts`, E2E-PAG-01, E2E-CEL-03, I-VEN-12 y las de
  cada módulo. Verificado: `tsc`, `test` 279/279, `test:e2e` 51/51, `sifen:tipos`, `sifen:prueba` y `sifen:prueba:next`
  15/15.

## Lo que quedaba de la revisión QA (2026-12-30)

Pedido del usuario: «primero me gustaria solucionar todo los problemas que encontraste como QA». Con esto están las 39 de
la lista y lo que apareció al corregirlas. No hizo falta ninguna migración.

- **Hora de la firma:** `generacion.ts` y `eventos.ts` (`lib/sifen/nucleo/`) le pasan a xmlgen
  `fechaFirmaDigital: ahoraParaguay()`. Sin ese dato la librería usa la zona del servidor: en uno en UTC, tres horas
  adelantada. `sifen:prueba` y el servidor del E2E corren con `TZ=UTC` para que se note (I-SIF-02).
- **Se cobra lo que dice la factura:** la caja cobraba Gs. 1.030 y la factura decía 1.000 (redondeo SEDECO).
  `lib/ventas/redondeo.ts` (`redondeoDe`) hace la misma cuenta que xmlgen y la usan el servidor, el ticket, la devolución y
  las pantallas, siempre según `redondeoActivo()` (`pos-puente.ts`). `GET /api/ajustes` agrega
  `emision.redondeoSedeco` de solo lectura: se cambia en «Factura electrónica». Si el total cambia con el cobro abierto, la
  pantalla lo trae de nuevo y avisa. Pruebas: U-RED-01/02, I-VEN-13, I-DEV-08, E2E-RED-01/02.
- **Gravados en parte con redondeo:** no se podían facturar. `generarXml` genera otra vez sin redondeo cuando xmlgen le
  baja 50 Gs. a un total que ya era redondo (I-SIF-01, I-VEN-10).
- **Apartados de la venta** (Alertas de stock): los lotes en cuarentena, bloqueados o retirados que todavía tienen saldo,
  venzan cuando venzan, con su motivo y «Habilitar». Pruebas: I-ALE-01/02, E2E-ALE-02.
- **Identidad del negocio:** se guarda. `datosDelNegocio()` (`lib/pos/negocio.ts`) es la única fuente del nombre, el RUC y
  el logo del encabezado, y sirve también a quien no puede ver la configuración de SIFEN. El nombre es el de fantasía de la
  factura (`components/pos-identidad.tsx`) y el logo es uno solo (`components/pos-logo.tsx`, el mismo de «Ticket y KuDE»).
  Después de guardar, `router.refresh()` actualiza el encabezado sin perder lo que hay en pantalla (E2E-IDE-01).
- **Dirección IP en Amplify:** `amplify.yml` pone `SIFEN_PROXIES_CONFIABLES=1` si no está cargada en la consola.
- **Formularios:** los campos de «Factura electrónica» no tenían marco y sus tablas ensanchaban la página en el celular.
  `.formGrid label` ya no alcanza a las casillas ni a los botones con etiqueta; un `fieldset` necesita `minWidth: 0` para
  que lo de adentro se desplace. E2E-APA-03 recorre **todas** las secciones y falla si un campo no tiene marco, si una
  casilla queda encima de su texto o si algo ensancha la página a 390 px.
- **Salud del sistema** decía siempre «advertencia: la API todavía no tiene usuarios» (era de antes de T13).
- **Ver la venta en el celular:** si la lista de productos llegaba después de tocar el botón, empujaba el carrito fuera de
  la pantalla. El pedido de verlo (`verCarrito`) sigue en pie hasta que la lista está completa (E2E-CEL-03).
- **Solo farmacia.** La idea original era un POS para varios tipos de negocio; pedido del usuario: «hoy es solo para
  farmacias, oculta esa pantalla y del menu de manera que siempre este activo farmacia». «Módulos» ya se había quitado, y
  ahora el formulario de productos tampoco muestra «Rubro». El dato sigue en `pos.articulos.rubro`: a lo nuevo el servidor le
  pone `farmacia` y editar no lo cambia (E2E-ART-01, E2E-BIT-01). No mostrar opciones de otros negocios si no lo pide.
- Verificado: `tsc`, `test` 289/289, `test:e2e` 57/57, `sifen:tipos`, `sifen:verificar-parches`, `sifen:prueba` y
  `sifen:prueba:next` 17/17. La dirección IP en Amplify se comprobó después, con la demo publicada. Sin probar: SIFEN real y
  una impresora de 80 mm.

## Catálogo de medicamentos de Paraguay (2026-12-30)

Pedido del usuario: «Necesito poblar mi base de datos con un catálogo de medicamentos comercializados en Paraguay (usando como
referencia información del Farmanuario de Paraguay)… 10 principios activos comunes… entre 3 y 4 artículos distintos… luego
otros 5 medicamentos controlados».

- `lib/catalogo/catalogo-paraguay.ts` tiene los datos y `cargarCatalogoParaguay`; el comando es `pos:catalogo-paraguay`. Pasa
  por `crearArticulo` (validaciones y bitácora) y no toca los SKU que ya existen. Pruebas: U-CPY-01..05, I-CPY-01/02.
- **No inventar medicamentos:** cada uno está en la lista de precios de DINAVISA (`idPrecio`) y con registro sanitario vigente
  (`registro`). Farmanuario es pago y no deja copiar su contenido: no se usó. Para agregar otros, las consultas públicas están
  en `dnvspy.mspbs.gov.py`; una marca parecida puede tener otro principio activo (Zival es levocetirizina).
- Cargado en la demo por la API, como administrador. **Sin stock** a propósito: los lotes, el kardex y el libro no se borran.
- **Listas de más de 50 productos:** «Productos» y «Punto de venta» mostraban solo la primera página, sin avisar. «Productos»
  va por páginas (`components/pos-paginas.tsx`, el mismo pie del historial y la bitácora) y la venta dice «50 de 51 productos»;
  `buscarArticulos` devuelve `total`. El orden no distingue tildes («Átomo» quedaba después de la Z). Pruebas: E2E-ART-02/03,
  U-BUS-03/04.
- **Comandos con «--»:** pnpm le pasa el `--` al guion. `pos:crear-admin -- --usuario …`, como decía la guía, fallaba, y
  `pos:semilla-demo -- --base X` ignoraba la base y trabajaba sobre la principal. Los guiones que escriben en la base lo
  saltean y no aceptan palabras sueltas (I-CMD-01).
- Verificado: `tsc`, `test` 301/301, `test:e2e` 59/59; los 45 ingresados, vendidos con su receta y facturados con el simulador
  en una base temporal.

## Kardex, ajuste de stock y facturación por período (2026-12-30)

Al cargar stock de prueba en la demo aparecieron tres faltantes. Pedido del usuario: «si, corrige todo y hace el commit y push a
main tambien corrige el diseño del kardex de manera a entender cual es un un ingreso y cual una salida». Sin migraciones.

- **Kardex** (`components/pos-kardex.tsx`): cada renglón dice «Ingreso» o «Salida» con su flecha (`components/pos-sentido.tsx`)
  y la cantidad va en la columna INGRESO o SALIDA, con «+» o «−»; el color solo acompaña. Abajo del nombre, de dónde viene:
  proveedor y comprobante, venta o motivo (`lib/inventario/kardex-texto.ts`). «Ingreso» es la palabra del usuario; el libro de
  controlados sigue diciendo «Entrada». El color lleva 15 % del texto: solo, sobre su fondo tenue, no llegaba a 4,5 de contraste.
- **Cortaba en 200 movimientos sin avisar.** `listarMovimientos` devuelve `Listado<MovimientoKardex>` (de a 50, con `sentido`
  y `pagina`) y la pantalla usa el pie de `PosPaginas`.
- **Ajustar stock** (`components/pos-ajuste-stock.tsx`, botón del Kardex, `stock.ajustar`): el servidor ya lo aceptaba y no
  había pantalla. El motivo decide el tipo de movimiento (`lib/inventario/ajuste-stock.ts`) y al contar se escribe cuántas hay.
  El pedido lleva `despuesDe`, el último movimiento del lote que vio la pantalla (`GET /api/lotes?articuloId=`): hace de clave
  de reintento sin columna nueva y, si el lote se vendió mientras se contaba, el servidor contesta `CONFLICTO` con lo que tiene.
  Lo vencido sale por «Alertas de stock», no por acá.
- **Facturación** sumaba los últimos 100 comprobantes como si fueran todos. Ahora se elige el período y agrupa la base
  (`lib/sifen/repositorios/resumen.ts`, `GET /api/sifen/documentos/resumen`, montada antes que `documentos.ts` para que
  `/documentos/:id` no la tome). Las cuentas están en `lib/comprobantes/facturacion.ts` y el gráfico en
  `components/pos-grafico-facturacion.tsx`: una barra por día (por mes si es el año), con los días sin ventas.
- **Bitácora:** guarda el motivo de los ajustes y de las devoluciones; la pantalla ya decía que quedaba ahí.
- **Encabezados en el celular:** `.sectionTitle` apretaba sus botones y el texto, en dos renglones, no entraba en su alto
  («Productos», «Kardex», «Libro de controlados», «Estado de SIFEN»). E2E-APA-03 lo mide en todas las secciones, al
  100 y al 125 %. Dos botones juntos en un encabezado van en `.productRowActions`, que en el celular los pone uno debajo del otro.
- **Listas con buscador** (`components/usar-buscador.ts`, para toda lista nueva por páginas): la espera del buscador corría
  también al abrir la pantalla, y al terminar volvía a la página 1 a quien ya había pasado a otra (Productos, Ventas y Kardex).
  E2E-ART-02 falló por eso una sola vez; E2E-LIS-01 lo reproduce siempre, con el reloj del navegador quieto.
- Tailwind pone los `svg` en `display: block`: un icono dentro de un texto necesita `inline-block` para no bajar de renglón.
- Pruebas: U-KAR-01..03, I-KAR-02..04, U-AJU-01..05, I-AJU-01..06, I-DEV-09, U-FAC-01..04, I-FAC-01/02, E2E-KAR-02/03,
  E2E-AJS-01..04, E2E-FAC-01/02, E2E-CEL-04 y E2E-LIS-01. Verificado: `tsc`, `test` 327/327, `test:e2e` 69/69, `sifen:tipos`,
  `sifen:verificar-parches`, `sifen:prueba` y `sifen:prueba:next` 17/17.

## Punto de venta Clásico en grillas (2026-12-30)

Pedido del usuario: «esta opcion de tactil o clasico quiero que solo este en el pos de venta cuando este activado tactil se vea
como se esta bien pero cuando sea clasico quiero que se vea como un datagrip». «Datagrip» se tomó como grilla de datos (*data
grid*): filas, columnas y celdas. Sin migraciones ni rutas nuevas.

- **Selector** (`components/pos-modo-venta.tsx`): lo dibuja solo `PosVenta`. El modo va en la cookie `farmacia_modo`
  (`lib/modo-venta.ts`) y no en `localStorage`, para que `app/page.tsx` la lea y el servidor ya mande la pantalla elegida. F2
  lleva al buscador y ya no cambia el modo.
- **Táctil no cambió. Clásico** es `components/pos-venta-clasica.tsx`: `GrillaProductos` (una fila por presentación) y
  `GrillaVenta`. Es la misma venta: el estado, las reglas y los diálogos siguen en `pos-venta.tsx`, que arma las dos pantallas
  (`tactil()` y `clasica()`) con los mismos trozos. Lo que se agregue a la venta tiene que verse en las dos.
- **El foco es del buscador**, para que el lector pueda leer en cualquier momento (`esperarLector`, E2E-GRI-08): lo recupera al
  cerrarse un diálogo, al confirmar una celda, con un clic fuera de un campo y, si quedó en un botón, con la primera tecla.
  Siempre con lo escrito seleccionado: el código leído lo reemplaza en lugar de sumarse. Con un diálogo abierto, la grilla de
  atrás queda `inert`. La fila elegida se guarda por presentación, no por posición, y se olvida al escribir: Enter no agrega otra.
- **Cantidad escrita** (`ponerCantidad`, `lib/ventas/carrito.ts`): reparte entre los lotes que vencen primero. Si no alcanza,
  queda la que había y la línea marcada, que no se cobra hasta corregirla. La celda confirma con `flushSync`, porque F8 abre el
  cobro con esa misma tecla.
- **La página no se desplaza** (`.pantallaFija`): cada grilla lo hace adentro de su caja. Las columnas se van según el ancho de
  la caja y, con poco alto, se van las ayudas (`@container`); el total y «Cobrar» se ven siempre (E2E-GRI-04, diez tamaños).
- El Chrome de Playwright esconde las barras de desplazamiento: una que sobra no se ve en las capturas. Para verlas, abrirlo con
  `ignoreDefaultArgs: ['--hide-scrollbars']`.
- **Dos fallas que ya estaban, también en Táctil:** si otra terminal vendía parte del lote, bajar la cantidad hasta lo que quedaba no
  destrababa la línea y no se podía cobrar; F8 con la receta abierta abría el cobro por detrás.
- Pruebas: `lib/modo-venta.test.ts`, tres del carrito, E2E-GRI-01..08, E2E-TER-01 (rehecha) y E2E-TER-05; `capturas` saca
  también la venta en Clásico. Verificado: `tsc`, `test` 331/331, `build` y `test:e2e` 78/78. Táctil se comparó píxel por píxel con
  el de antes: solo cambia el lugar del selector.

## Arqueo de caja (2026-12-30)

Pedido del usuario: «trabaja lo que es el arqueo de caja no nos interesa saber cada billete solo los totales para control de la
caja con todas las ventas correspondientes a esa caja tambien las anulaciones y notas de credito todo deve tenerse en cuenta».
Migración `0011_cajas.sql` (solo agrega). El uso está en `docs/FARMACIA.md` §6.

- **Las cuentas** (`lib/caja/cuentas.ts`): lo que tiene que haber es el fondo más la suma de `pos.movimientos_caja`, que tiene una
  fila por operación y medio de pago, con su signo. No se calcula mirando las ventas: la venta, la anulación y la devolución
  anotan su plata al registrarse. Lo que se agregue y cobre o devuelva plata tiene que anotarla también.
- **Sin una caja abierta no se vende, ni se anula, ni se devuelve** (`exigirCajaAbierta`, error `CAJA_CERRADA`). Lo que se confirma
  solo (el conciliador, una factura cancelada en SIFEN, `reintentar`) nunca se frena: con la caja cerrada queda con `arqueo_id`
  NULL y entra en el próximo arqueo. Uno cerrado no cambia: lo impide la base (I-MIG-04).
- **Con qué se devuelve** (`reintegro.ts`): como se pagó, primero el efectivo, o todo en efectivo. Se guarda al pedirlo, porque la
  confirmación de SIFEN puede llegar más tarde. Lo que se espera en un medio puede quedar en negativo; un retiro no puede sacar
  más efectivo del que tiene que haber.
- **El cajero cuenta a ciegas:** con `caja.operar` sin `caja.ver`, el servidor no manda las cuentas mientras la caja está abierta
  (`cuentas: null`) y de una diferencia dice el medio, no el importe. Si algo no coincide hay que confirmarlo, y
  `ultimoMovimientoId` avisa si entró otra operación mientras se contaba.
- **Bloqueos:** una venta toma la caja con `FOR KEY SHARE`; abrir, cerrar y retirar, con `FOR UPDATE`. El cierre espera a los
  cobros en curso y los cobros no se esperan entre ellos (I-CAJ-11).
- **La caja de la terminal** va en la cookie `farmacia_caja` (`lib/caja/terminal.ts`), por lo mismo que `farmacia_modo`. En las
  pantallas, `conCaja(seguir)` pide abrirla o elegirla antes de seguir y `porLaCaja(error, seguir)` resuelve el rechazo del
  servidor si la cerraron en otra PC (`components/pos-caja-provider.tsx`).
- **Una respuesta vieja pisaba a la nueva:** la consulta de las cajas pedida antes de abrir llegaba después y la mostraba cerrada.
  E2E-CAJ-01 falló por eso una sola vez; E2E-CAJ-07 lo reproduce siempre. Un dato que se consulta y también se cambia
  numera los pedidos y descarta los viejos.
- **Tablas en el celular:** `.compacta`, `.enAncha` y `.enAngosta` (`pos-caja.module.css`) ponen la fecha y el medio debajo del
  nombre cuando la tabla es angosta, para que los importes se vean sin desplazarla (E2E-CAJ-06, a 390 px y 125 %).
- El motivo de una anulación no tenía marco: un campo va **adentro** de su `.fieldLabel`, no al lado.
- Pruebas: U-CAJ-01..07, U-IMP-01..03, I-CAJ-01..12, I-MIG-04/05 y E2E-CAJ-01..07. En las pruebas, `fixtures.ts` y
  `preparar-base.ts` dejan «Caja 1» abierta. Verificado: `tsc`, `test` 373/373, `build` y `test:e2e` 85/85. Sin probar: el
  arqueo impreso en papel de 80 mm.

## Varias sucursales (2026-12-31)

Pedido del usuario: «hacer esta aplicacion multisucursal sin romper nada, permisos por roles para que los usuarios no puedan ver
cosas de otra sucursal a no ser tengan el permiso». Decidió: mismo RUC para todas y un solo servidor (se vende con internet). Las
reglas, el modelo y las tareas (M01–M20, hechas) están en `PLAN_MULTISUCURSAL.md`. Publicado en la demo el 2027-01-01, a pedido del usuario
(«merge en main y aplica los cambios en neon»), con una sola sucursal. Aplicar 0012 y 0013 a otra base que se use pide su visto bueno y un
respaldo antes (`DEPLOYMENT.md` §5). En la demo no crear la segunda sin preguntar: con dos ya no se puede deshacer.

- **Con una sola sucursal nada cambia**: ni un texto, ni un dato, ni un permiso. Es la regla que no se negocia.
- **Base** (0012 y 0013): `sucursal_id` en lo que es de un local, sin valor por defecto, y claves foráneas de dos columnas que impiden
  mezclar dos sucursales en una operación. Con 0013, el código que no escribe la sucursal no puede vender: van juntos. Mientras haya una
  sola se deshace con `db/pos/pendientes/deshacer_0013.sql`, que `pos:migrar` no lee (I-SUC-06).
- **El alcance de un pedido** (`lib/sucursales/alcance.ts`, puro): qué sucursales ve quien lo hace y en cuál está. Ver no es trabajar:
  `sucursalVista` para mirar, `sucursalDe` para operar, y `exigirVisible` / `exigirActual` para algo que se pide por su id. `conPermiso`
  lo deja en la sesión con la cabecera `X-Sucursal` (la pone cada pestaña) o la cookie `farmacia_sucursal`, y no corta: salir tiene
  que andar aunque le hayan sacado la sucursal.
- **La sucursal nunca es opcional:** lo que lee o escribe algo de una recibe `ActorPos` (`actorDe(s)` en las rutas,
  `await actorDeProceso(id)` en guiones y pruebas) o `sucursalId`, sin valor por defecto. Así `tsc` marca al que se la olvide.
  Las consultas las vigila `lib/pos/pruebas/consultas-sucursal.test.ts` (I-SUC-17): la que toca algo de una sucursal nombra
  `sucursal_id` o lleva arriba `// sucursal: <por qué no hace falta>`.
- **Catálogo:** el producto, sus precios y sus códigos son de la empresa; el stock, los lotes y el próximo vencimiento, de la sucursal
  desde la que se mira (`pos.v_stock_sucursales`; `v_stock_articulos` es el total). Lo que no controla lote tiene un «S/L» en cada
  sucursal: `asegurarLotesGenericos`, para un producto o para una sucursal nueva.
- **Ingresos, ajustes y kardex:** cada lote es de una sucursal, así que el mismo número puede tener otro vencimiento en otra. Lo que no
  se repite en toda la empresa (la clave de reintento, la factura de un proveedor) se busca en todas: si está en otra, se avisa con
  `enCual`, que dice «en otra sucursal» a quien no la ve.
- **La venta:** FEFO, lotes, caja y firma del regente son los de la sucursal; un lote de otra se contesta como uno de otro producto. El
  bloqueo de los artículos sigue siendo de toda la empresa. La clave del cobro se busca en todas: el que quedó registrado en otra
  contesta `CONFLICTO` con su número. Una receta usada en otra avisa siempre, y a quien no la ve solo le dice la fecha; lo mismo guarda la
  bitácora, sin mirar quién la hizo.
- **Historial:** una venta se mira si se ve su sucursal, y se anula o se devuelve solo desde ella: a las demás `acciones` llega negado con
  el texto de `impedimento`, el mismo que lanza `exigirActual`. Lo que cambia algo por mirarlo (conciliar) va después de comprobar que se
  ve. Lo que SIFEN confirma solo no mira desde dónde: el stock y la plata vuelven a la que vendió, aunque ya haya cerrado.
- **Factura:** cada sucursal factura y acredita con su establecimiento y su punto (`emisionDe`), y su dirección es la que va en el ticket.
  `null` = «Emisión por defecto», como con una sola. El motor no sabe de sucursales: el puente recibe la `Emision`.
- **La API de facturación** tiene una sola puerta, antes que todas sus rutas (`lib/sifen/seguridad/establecimientos.ts`). Cada ruta va en
  `CLASE_DE_RUTA` (I-SUC-42): la que falta se le niega a quien no ve todas. Lo de otra sucursal se contesta como si no existiera, y se
  cambia solo desde la suya. Las listas filtran con `establecimientosDe(res)` y aceptan `?establecimiento=002|todos`.
- **Cajas:** cada una es de una sucursal, y sus arqueos y su plata también. Se cobra en las de `sucursalDe(alcance)`; al anular o devolver,
  en las de la sucursal que vendió (`exigirCajaAbierta(c, cajaId, sucursalId)`), aunque se confirme sola. `trabarCaja` y `trabarTodas`
  no frenan a las demás sucursales.
- **Libro de controlados y alertas:** cada sucursal lleva el suyo, con sus folios y su saldo, y se consulta de a una
  (`sucursalDeFiltro`; las listas, con `sucursalesDeFiltro`). Un enlace que abre el navegador no lleva la cabecera `X-Sucursal`: el
  que descarga algo de una sucursal lleva `?sucursal=`. Lo que se imprime o se exporta la nombra solo si hay más de una
  (`sucursalImpresa`).
- **Bitácora:** `registrarBitacora` exige `sucursalId`: donde pasó, o `null` si es de toda la empresa (sesiones, usuarios, roles, productos,
  ajustes, plantillas), que lo ve solo quien ve todas y pide todas. La lee gente que ve menos que quien lo hizo: un texto que nombra otra
  sucursal se arma con `soloLaActual(alcance)`.
- **Usuarios** (`lib/auth/limites-usuarios.ts`): con varias sucursales, quien administra usuarios sin administrar las sucursales no da un
  permiso que no tiene, no le cambia los datos ni la clave a quien puede más y asigna solo donde trabaja. A los de otra sucursal no
  los ve, y a quien también trabaja en otra solo lo pone o lo saca de la suya (`trabajaEnOtra`): con su clave entraría allá, y lo que se
  le cambie vale en las dos. Los roles los cambia solo quien ve todas, y cada uno cuenta los usuarios que ve. En la pantalla, «ver todas»
  es una excepción del usuario y se guarda solo si cambia lo que ya da su rol (`pos-usuario-sucursales.tsx`).
- **Administrarlas** (`lib/sucursales/administrar.ts`, sección «Sucursales»): va aparte de `sucursales.ts`, que lo carga cada pedido y no
  puede arrastrar el motor. Nace cerrada, y al crear la segunda se le escribe a la primera el establecimiento de «Emisión por defecto».
  Se activa cuando `faltantes` está vacío y se cierra cuando no le queda nada a medias: `abrirCaja` vuelve a mirar, con la caja
  trabada, que su sucursal siga activa. Lo que no pueda quedar pendiente en una cerrada se agrega en `exigirTerminada`. Lo que guarda algo
  en una sucursal sin una caja abierta (ingresos, ajustes, lotes, cajas) pide `exigirSucursalAbierta` antes que cualquier otro bloqueo:
  si la están cerrando, espera y se rechaza (I-SUC-60).
- **La pantalla** es de una sola sucursal, `useSesion().sucursal`, y no cambia mientras está abierta: `irASucursal` guarda la cookie y
  recarga, así no queda a la vista nada de la anterior. Se fija al abrirla porque `router.refresh()` vuelve a leer la cookie, que puede ser
  la que eligió otra pestaña. Los dos clientes la mandan (`lib/sucursales/navegador.ts`); un `REQUIERE_SUCURSAL` abre el diálogo de
  `components/pos-sucursal.tsx` y renueva la sesión una sola vez: cada renovación hace que las pantallas pidan lo suyo de nuevo, y si se lo
  negaban otra vez no terminaba nunca (E2E-SUC-04). Lo que se muestra solo con varias pregunta `unaSola(usuario.alcance)`.
- **Las listas** (`components/pos-filtro-sucursal.tsx`): `useFiltroSucursal` empieza en la de la pantalla. `parametro` va en `?sucursal=`; en
  `onCambio` se vacía lo que había, para que nada de una quede con el nombre de otra; la columna sale solo con «Todas». Lo que se opera
  pregunta `filtro.motivo` (la lista) o `impedimento` (el renglón) y, donde irían los botones, va `AvisoSucursal`. Con una sola no
  cambia ni el marcado.
- **La venta sin cobrar** queda guardada con su sucursal. La de otra no se repone: se vuelve a ella o se descarta. Con un cobro en duda y
  algo en el carrito no se cambia de sucursal: en la otra se cobraría de nuevo.
- **Aislamiento** (`lib/pos/pruebas/aislamiento.sucursales.test.ts`): Centro se llena por donde se llena de verdad, marcado, y alguien que
  puede hacer de todo pero solo en Norte recorre todas las rutas del POS y del motor: la marca no puede salir en ninguna respuesta, nada
  de Centro puede cambiar y, pase lo que pase ahí, a Norte no le cambia nada, ni un número (I-SUC-59). Si dos comprobaciones cuidan lo
  mismo (`obtenerVenta` y `exigirVentaVisible`, `cerrarArqueo` y `trabarCaja`), la prueba falla recién cuando faltan las dos.
- **Pruebas:** los `*.sucursales.test.ts` corren en `farmacia_pos_sucursales_test`, con dos sucursales (`dosSucursales()` en
  `lib/pos/pruebas/fixtures.ts`: Centro, 001, y Norte, 002). Lo que se prueba con una sola no puede compartir la base con ellos. En el
  E2E, `sucursales.spec.ts` corre después de todas las demás y abre la segunda; sola, `corepack pnpm test:e2e -- sucursales --no-deps`.
  Cada comando usa una sola base para todo, y repartido en varias no se ve que dos pruebas se chocan: antes de terminar, los dos enteros.
  Verificado el 2027-01-01: `tsc`, `test` 481/481, `build`, `test:e2e` 104/104, `sifen:tipos`, `sifen:verificar-parches`, `sifen:prueba`
  y `sifen:prueba:next` 17/17. Sin probar: SIFEN real, una base con años de movimientos y el ticket en papel de 80 mm.

## Detalles menores (2027-01-01)

Pedido del usuario: «corrige los detalles menores», los cinco que había dejado anotados la revisión final de las sucursales. Sin
migraciones. Publicado el mismo día, junto con las sucursales.

- **Táctil** se salía de costado con algunos anchos, sobre todo al 125 %. El lugar que hay para vender lo mide `.zona`
  (`pos-venta.module.css`): las columnas ceden, las tarjetas pasan a dos por fila y, con menos de 585 px, la venta baja y aparece «Ver la
  venta», como en el celular. Una `@container` sin nombre mira el contenedor más cercano: adentro de una tarjeta es `.productCard`, no
  `.zona`. Donde ya entraba no cambió (comparado píxel por píxel). E2E-TER-06.
- **Detalle de una venta** (`pos-ventas-historial.module.css`): al 125 % el diálogo era más alto que la pantalla. E2E-CEL-05.
- **«Factura electrónica» › Empresa:** los establecimientos y los puntos van en tablas, con «Desactivar» y «Activar». El `PUT` de un
  establecimiento reemplaza todos sus datos: `editarEstablecimiento` los pide completos. E2E-SIF-01.
- **Menú:** «SISTEMA» queda separado de la última sección aunque no entren todas. E2E-APA-04.
- **Guardar algo en una sucursal mientras la cierran:** ver «Administrarlas», arriba. I-SUC-60.

Al comprobarlos aparecieron dos más, también corregidos:

- **Filtros cortados** en Ventas, Kardex, el libro y la bitácora: en una tablet parada no se llegaba a «Hasta». `.tableToolbar` baja de
  renglón, y lo que va junto (las dos fechas) va en `deFiltro.grupo`. E2E-APA-03 mide todas las secciones en cinco tamaños.
- **La hora de la PC:** adelantada más que el tiempo de inactividad, no se podía entrar. La pantalla daba por vencida una sesión abierta y
  el ingreso la devolvía al POS, sin parar. Atrasada, el aviso salía tarde. E2E-ACC-06/07 e I-SES-07.

Verificado: `tsc`, `test` 484/484, `build`, `test:e2e` 111/111, `sifen:tipos`, `sifen:verificar-parches`, `sifen:prueba` y
`sifen:prueba:next` 17/17. Sin probar: una tablet y un celular de verdad (se midió con el tamaño de la ventana).

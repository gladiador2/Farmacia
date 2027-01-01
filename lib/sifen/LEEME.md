# lib/sifen — motor de facturación electrónica

Copia del motor SIFEN de **BackendApp** (`C:\Users\jukyl\Desktop\proyectos\BackendApp`, carpeta `src/`, commit
`0dc913c` del 2026-12-14), adaptada para correr dentro de Next.js. La guía de uso (configuración, API, emisión desde
el POS) está en [docs/SIFEN.md](../../docs/SIFEN.md). Este archivo es para quien mantenga el motor.

## Regla principal

**Cambiar lo menos posible los archivos copiados.** Así, cuando BackendApp corrija algo, se trae con
`corepack pnpm sifen:comparar-origen` y una copia. Todo cambio propio de farmacia va marcado al principio del archivo
o junto al cambio con uno de estos comentarios:

- `NUEVO en farmacia`: no existe en BackendApp.
- `REEMPLAZO para farmacia` / `REESCRITO para farmacia`: mismo nombre que en BackendApp, contenido distinto.
- `ADAPTADO para farmacia`: copia con cambios puntuales (el comentario explica cuál).

Dentro de `lib/sifen` se sigue el estilo de BackendApp (punto y coma, nombres en español, imports relativos con
extensión `.ts`) y sus reglas de tipos, más estrictas que las del resto de farmacia: `corepack pnpm sifen:tipos`
(usa `lib/sifen/tsconfig.json`).

## Qué se copió y cómo quedó

| Tipo | Archivos |
|---|---|
| Copias idénticas (salvo `.js` → `.ts` en los imports) | `completado/*` (menos `documento.ts`), `correo/*`, `domain/*` (menos `catalogos.ts` y `esquemas.ts`), `nucleo/{conciliacion,contexto,emision,posproceso}.ts`, `repositorios/*` (menos `documentos.ts`, `eventos.ts` y `resumen.ts`), `seguridad/cifrado.ts`, `servicios/*` (menos `documentos.ts`, `numeracion.ts` y `sistema.ts`), `sifen/{libConfig,respuestas,semaforo}.ts`, `utils/{describirError,xml}.ts` |
| Copias con `from 'express'` → `from '../http/express.ts'` | `rutas/{catalogos,plantillas,respuesta,sifen}.ts` |
| Adaptadas | ver la tabla siguiente |
| Nuevas | `arranque.ts`, `http/express.ts`, `repositorios/resumen.ts` y `rutas/resumen.ts` (los comprobantes de un período, para «Facturación»), `seguridad/establecimientos.ts`, `seguridad/ip.ts`, `utils/global.ts`, `utils/interop.ts`, `pruebas/flujo-completo.test.ts`, `pruebas/configurar.ts`, `tsconfig.json` |
| No copiadas | usuarios, sesiones, tokens de integración, auditoría por API, el asistente de consultas (SQLCoder/Ollama), la CLI y el servidor Express (`app.ts`, `servidor.ts`) |

| Archivo adaptado | Cambio |
|---|---|
| `config/env.ts` | Solo variables `SIFEN_*` y `RESEND_*`; se leen al usarlas (sin `SIFEN_CLAVE_CIFRADO` el POS arranca igual) |
| `config/paths.ts` | Raíz = `process.cwd()`; datos en `SIFEN_DATA_DIR` (por defecto `datos/sifen`) |
| `config/configuracion.ts`, `sifen/credenciales.ts`, `sifen/parches.ts`, `sifen/simulador.ts`, `sifen/cliente.ts`, `nucleo/{cola,envio,lotes,eventos}.ts` | Estado de módulo movido a `globalThis` (ver «Estado global») |
| `nucleo/{generacion,firma,eventos}.ts`, `domain/catalogos.ts`, `sifen/cliente.ts` | Export por defecto de las librerías CommonJS con `utils/interop.ts` |
| `nucleo/generacion.ts` | Hora de la firma en la de Paraguay y redondeo que sobra (ver «Problemas de xmlgen») |
| `nucleo/eventos.ts` | Hora de la firma de los eventos en la de Paraguay |
| `db/pool.ts` | `DATABASE_URL` con `search_path=sifen,public`; lectores de tipos propios del pool; un pool por proceso |
| `db/migraciones.ts` | Usa `scripts/sifen-migrar.mjs` con `import(/* webpackIgnore: true */ ...)` |
| `sifen/parches.ts` | `import(/* webpackIgnore: true */ ...)` del script de verificación |
| `seguridad/autenticar.ts`, `seguridad/requerirCapacidad.ts` | Actor = usuario de la sesión del POS (`req.sesion`); cada capacidad exige un permiso del POS (SPEC 7.1); `verificarPeticion` sigue contra CSRF y DNS rebinding |
| `rutas/index.ts` | Monta las rutas bajo `/api/sifen`, atiende el `Request` de Next.js, recibe la sesión del POS y pone primero la puerta de los establecimientos |
| `repositorios/{documentos,eventos}.ts`, `servicios/{documentos,numeracion,sistema}.ts`, `rutas/{documentos,numeracion,configuracion,sistema}.ts` | Los listados, los números, la configuración y lo que cuenta la salud del sistema son solo de los establecimientos que dejó anotados la puerta (ver «Varias sucursales») |
| `servicios/documentos.ts` | La nota de crédito sale con el establecimiento y el punto de su factura (`valoresEmisionDe`), no con los de «Emisión por defecto»: con varias sucursales son de otra |
| `rutas/salud.ts`, `servicios/sistema.ts` | Comentarios y datos del servidor (no hay host/puerto propios ni `AUTH_MODE`) |
| `utils/logger.ts` | Sin el registro de peticiones de Express; el logger no falla si falta la carpeta |
| `domain/esquemas.ts`, `completado/documento.ts` | El ítem acepta `lote`, `vencimiento` (gRasMerc), `ivaTipo` e `ivaBase` (gravado parcial, exonerado) — SPEC 8.6 |
| `kude/kudeGenerador.ts` | `turbopackIgnore` en un `path.resolve` (si no, `next build` arrastra todo el proyecto). En A4, cada bloque mide sus textos antes de dibujarse (los largos se encimaban: pdfkit corta en renglones si recibe `width`, aunque lleve `lineBreak: false`) y las facturas largas siguen en otra hoja con encabezado y número. `marca` («ANULADA») en A4 y Ticket. El ítem gravado en parte se reparte entre «Exentas» y su tasa, y el redondeo del total tiene su renglón. Pruebas: `lib/comprobantes/kude.test.ts` |
| `kude/kude.ts`, `rutas/documentos.ts` | El KUDE de un documento cancelado sale con la marca «ANULADA» |

## Piezas propias de farmacia

- **`http/express.ts`**: el subconjunto de Express que usan las rutas copiadas (Router con `get/post/put/delete/use`,
  `req.params/query/body`, `res.status/json/send/type/setHeader/locals`) y `despachar()`, que convierte el `Request`
  de Next.js en ese formato: lee el JSON (límite 2 MB, errores como body-parser) y la consulta (claves repetidas →
  arreglo).
  `req.ruta` dice qué ruta va a atender el pedido (`GET /documentos/:id`) antes de llegar a ella: la puerta de los
  establecimientos se fía de eso y no vuelve a leer la dirección por su cuenta.
- **`app/api/sifen/[...ruta]/route.ts`**: entrega todo `/api/sifen/*` a `rutas/index.ts`.
- **`seguridad/ip.ts`**: de qué dirección viene cada pedido. `anotarConexiones()` (la llama `instrumentation.ts`) agrega a
  `X-Forwarded-For` la de quien se conectó, porque Next.js no se la da a las rutas, e `ipDePeticion()` elige la que vale.
  También la usa el ingreso al POS (`lib/auth/rutas.ts`). Variable: `SIFEN_PROXIES_CONFIABLES` (`docs/SIFEN.md` §9).
- **`arranque.ts`** + **`instrumentation.ts`** (raíz del proyecto): al iniciar el servidor verifican migraciones y
  parches, recuperan documentos y eventos interrumpidos y arrancan la cola, la consulta de lotes y la recuperación de
  eventos. Nunca lanzan: si algo falta, queda en el log y la ruta reintenta (como mucho cada 30 s).
- **Estado global (`utils/global.ts`)**: Next.js carga `instrumentation.ts` y las rutas en capas distintas, cada una
  con su copia de los módulos. Lo que tiene que ser uno solo por proceso (pool, cola, temporizadores, cachés de
  configuración y credenciales, estado de parches, simulador, logger) vive en `globalThis.__sifenFarmacia`. Así, una
  ruta que emite despierta a la cola que arrancó `instrumentation.ts`, y un cambio de configuración invalida la caché
  que usa la cola. Al agregar estado de módulo nuevo, usar `estadoGlobal()`.
- **Interop CommonJS (`utils/interop.ts`)**: las librerías `facturacionelectronicapy-*` exportan `exports.default =
  new Clase()`. Node entrega la instancia en `.default` del export por defecto; el empaquetador de Next.js, directo.
  `instanciaPorDefecto()` / `objetoPorDefecto()` funcionan en los dos casos.
- **`next.config.mjs` → `serverExternalPackages`**: las librerías SIFEN, pdfkit (lee fuentes del disco), node-forge,
  qrcode, xml2js, winston y resend se cargan de `node_modules` sin empaquetar.

## Base de datos

- Esquema `sifen` de la base de `DATABASE_URL`. El SQL copiado nombra las tablas sin esquema: el pool fija
  `search_path=sifen,public` y el migrador aplica cada migración con `SET LOCAL search_path TO sifen, public`.
- `db/sifen/0001_*.sql` y `0002_*.sql` son copias **idénticas** de BackendApp. Las de BackendApp se copian con su
  número; las propias de farmacia van de `1001` en adelante (`1001_farmacia_search_path.sql` fija el `search_path` de
  las funciones de los disparadores). `0003_asistente.sql` de BackendApp no se copió (es del asistente).
- `scripts/sifen-migrar.mjs` (adaptado de BackendApp `scripts/migrar-base.mjs`) registra cada migración con su sha256
  en `sifen.schema_migraciones`. **Una migración aplicada no se edita**: los cambios van en un archivo nuevo. Verificar
  (`soloVerificar`) no toma el bloqueo que impide dos migraciones a la vez: el de BackendApp sí, y en Amplify quedaba tomado.
- Acceder a las tablas SIFEN solo desde `lib/sifen` (o con `sifen.` delante); para cambiar datos, usar la API o los
  servicios: guardan historial y auditoría y respetan los disparadores (por ejemplo, la numeración nunca baja).

## Parches de las librerías

BackendApp corrige errores de `facturacionelectronicapy-setapi` 1.0.38 (respuestas de SIFEN con BOM o declaración
XML) y de `facturacionelectronicapy-qrgen` 1.0.9 (hash del QR) escribiendo en `node_modules` al instalar. En farmacia
eso lo hace **pnpm** con `patches/*.patch` (`patchedDependencies` en `pnpm-workspace.yaml`): nunca se escribe en
`node_modules` a mano (con pnpm apunta al almacén compartido).

- Verificar: `corepack pnpm sifen:verificar-parches` (el motor también lo verifica al arrancar y no envía a SIFEN si
  falta un cambio obligatorio).
- La lista de cambios es la de BackendApp: `scripts/parches-sifen-lib.mjs` (copia idéntica; aquí solo se usa en modo
  verificación).
- Al actualizar una de esas librerías: `corepack pnpm patch <paquete>@<versión>`, aplicar en la carpeta que indica los
  cambios de `CAMBIOS` en `scripts/parches-sifen-lib.mjs`, `corepack pnpm patch-commit <carpeta>` y verificar. Ver
  también BackendApp `parches-librerias/LEEME.md`.

## Traer cambios de BackendApp

1. `corepack pnpm sifen:comparar-origen` (o `-- --origen <carpeta>`). Lista copias desactualizadas, archivos
   adaptados cuyo original cambió y archivos o migraciones nuevos. Si BackendApp está en otra versión de Git, mirar
   `git log -p -- src/<archivo>` allá.
2. Copias: volver a copiar el archivo y cambiar `.js` por `.ts` en los imports relativos (en `rutas/`, además,
   `'express'` → `'../http/express.ts'`).
3. Adaptados: portar el cambio a mano conservando la adaptación; después actualizar su sha256 en `ADAPTADOS` de
   `scripts/sifen-comparar-origen.mjs` (sha256 del archivo de BackendApp con fin de línea LF).
4. Migraciones nuevas: copiarlas idénticas a `db/sifen/` y correr `corepack pnpm sifen:migrar`.
5. Verificar: `corepack pnpm sifen:tipos`, `corepack pnpm sifen:prueba` y `corepack pnpm sifen:prueba:next`.

## Seguridad

La sesión y los permisos son los del POS: `app/api/sifen/[...ruta]/route.ts` lee la cookie y la deja en `req.sesion`, de
ahí saca el actor `seguridad/autenticar.ts`, y `seguridad/requerirCapacidad.ts` traduce cada capacidad de BackendApp
(`documentos:emitir`, `configuracion:editar`, ...) a un permiso del POS. Además, `verificarPeticion` acepta solo pedidos
locales o de los hosts de `SIFEN_HOSTS_PERMITIDOS` (ver docs/SIFEN.md §9).

## Varias sucursales

El motor no sabe de sucursales: sabe de establecimientos. El POS le dice en la sesión cuáles alcanza quien pide
(`AlcanceSifen`, lo arma `alcanceSifen` en `lib/sucursales/alcance.ts`; `null` con una sola sucursal, que no limita nada).

- **Una sola puerta** (`seguridad/establecimientos.ts`), antes que todas las rutas. `CLASE_DE_RUTA` dice de qué clase es cada
  una. **Al traer o agregar una ruta hay que anotarla ahí**: si falta, falla `I-SUC-42` y, mientras tanto, se le niega a quien no
  ve todas las sucursales.
- Las rutas que listan (clase `lista`) filtran con `establecimientosDe(res)` o `muestra(res)`. Si el pedido no pasó por la puerta,
  lanzan un error en lugar de mostrar todo.
- Las que reciben el id de un documento no tienen que hacer nada: la puerta ya comprobó que se ve y, si cambia algo, que es del
  establecimiento donde está trabajando quien pide.
- Pruebas: `rutas/establecimientos.sucursales.test.ts` (corre con `pnpm test`, con dos sucursales).

## Problemas de xmlgen que se corrigen de este lado (`nucleo/generacion.ts`)

- **Hora de la firma.** Sin `fechaFirmaDigital`, la librería escribe `dFecFirma` con la hora local del servidor: en uno que
  está en UTC, tres horas adelantada. Se le pasa la de Paraguay. Lo cubre `I-SIF-02` (`sifen:prueba` corre con `TZ=UTC`).
- **Redondeo que sobra.** Con un ítem gravado en parte (`ivaTipo: 4`) suma `dBasGravIVA + dLiqIVAItem + dBasExe` en coma
  flotante y `redondeoSedeco` recibe, por ejemplo, 30999,9999 en vez de 31000: `dRedon` sale 50 y `dTotGralOpe` 30950. Si el
  total ya era múltiplo de 50, `generarXml` lo genera de nuevo sin el redondeo. Lo cubren `I-SIF-01` e `I-VEN-10`.

## Puente con el POS (`pos-puente.ts`, NUEVO)

Único punto por donde el POS usa el motor (SPEC 8.6.4): `emitirFacturaEnTransaccion` (dentro de la transacción de la
venta), `redondeoActivo`, `despuesDeConfirmar`, `snapshotEmisor`, `logoVigente`, `qrDeDocumento`, `cancelarFactura`, `inutilizarFactura`,
`nominarFactura`, `emitirNotaCredito` y `estadoDocumento`. Sus pruebas (`pos-puente.test.ts` y, con dos
sucursales, `pos-puente.sucursales.test.ts`) corren con `pnpm test` (base del POS) y usan `configurarSifenPrueba` de
`pruebas/configurar.ts`; quedan fuera de `sifen:tipos` porque importan el POS.

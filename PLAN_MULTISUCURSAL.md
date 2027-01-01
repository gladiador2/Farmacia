# PLAN MULTISUCURSAL — Farmacia POS

> **Para quien lo programe (agente o persona):** SUB-SKILL OBLIGATORIA: `superpowers:subagent-driven-development` o
> `superpowers:executing-plans`, tarea por tarea. Los pasos llevan casillas (`- [ ]`) para ir marcando.

**Fecha:** 2026-12-31 · **Estado:** hechas las 20 tareas, corregido lo que encontró la revisión final y publicado en la demo el
2027-01-01, con las migraciones 0012 y 0013 y una sola sucursal. Desde la sección 1 se lee como se escribió, antes de empezar; lo que se
midió y se corrigió al final está en el anexo B, y lo que se decidió en el camino, en el C.

**Objetivo:** que la farmacia trabaje con varias sucursales en un solo sistema, y que cada usuario vea y opere solo las
suyas, salvo que su rol tenga el permiso de ver todas.

**Arquitectura:** una empresa, una base, y la sucursal anotada en cada dato que pertenece a una. El servidor decide en cada
pedido qué puede ver y dónde puede operar quien lo hace; la base impide mezclar datos de dos sucursales.

**Tecnología:** la que ya usa el proyecto (Next.js 16, React 19, TypeScript, PostgreSQL, Playwright). Nada nuevo.

**Diseño:** las secciones 1 a 12 de este mismo documento. La 6 son las reglas para todas las tareas; la 12, los casos que más
cuidado piden.

**Cómo leerlo:** la **parte 1** es para decidir y no hace falta saber programar. La **parte 2** es para quien lo programe.

---

# Parte 1 · Para decidir

## 1. En pocas palabras

Hoy el programa es de una farmacia con un solo local: puede tener varias cajas y varias PC, pero el stock, las ventas y el
libro de controlados son de un único lugar.

Se lo puede llevar a varias sucursales sin rehacerlo y sin perder nada de lo cargado. Lo que ya existe pasa a ser de la
primera sucursal y, **mientras haya una sola, todo sigue como hoy**. Eso se probó antes de escribir el plan, en una copia del
proyecto con bases temporales: sobre la base ya cambiada, el programa actual, sin tocarle una línea, pasa sus 85 pruebas de
pantalla y 373 de las 374 de datos. La que falta compara la lista de permisos, y pasa al agregar los dos nuevos (anexo B).

| De cada sucursal | De toda la empresa |
|---|---|
| Stock, lotes, ingresos, ajustes y kardex | Productos, precios y códigos de barras |
| Ventas, anulaciones y devoluciones | Usuarios, roles y permisos |
| Cajas y arqueos | RUC, timbrado, certificado y logo |
| Libro de controlados | Ajustes del POS y formato del ticket |
| Establecimiento, punto y numeración de sus facturas | |

## 2. Decisiones para confirmar

Las dos primeras cambian el plan de raíz: hay que tenerlas antes de empezar. Las demás se pueden cambiar sobre la marcha.

**Respondidas el 2026-12-31:** la 1 (mismo RUC) y la 2 (se vende con internet, con un solo servidor). Las demás se hicieron como dice la
propuesta. La 9 (aplicar 0013 en la base de la farmacia) se aprobó el 2027-01-01.

| # | Pregunta | Propuesta | Si la respuesta es otra |
|---|---|---|---|
| 1 | ¿Todas las sucursales facturan con el **mismo RUC**? | Sí. | Cada RUC va en su propia instalación, como hoy. Este plan no sirve para juntarlos. |
| 2 | ¿Una sucursal tiene que poder **vender sin internet**? | No: hay un solo servidor (puede ser la PC del local principal) y las demás entran por internet. Si se corta, esa sucursal no vende hasta que vuelva; conviene una segunda conexión. | Es otro proyecto: un servidor en cada local que después se sincroniza. Es bastante más grande. |
| 3 | ¿Los **precios** son iguales en todas? | Sí. | Se agrega después (etapa 9), sin rehacer lo anterior. |
| 4 | ¿Quién ve **todas** las sucursales sin que se lo den? | El administrador, siempre, y el rol Auditor. A los demás se les da por rol o a una persona, en «Usuarios». | Se cambia una línea de la primera migración, o la casilla del rol. |
| 5 | ¿Una persona puede tener **un rol distinto** en cada sucursal? | Por ahora no: su rol es el mismo en todas las que tiene asignadas. | Se puede agregar; toca usuarios y permisos. |
| 6 | Si falta un producto, ¿el cajero puede ver si **hay en otra sucursal**? | Más adelante, con un permiso propio que muestra solo la cantidad. | Se suma a la etapa 7. |
| 7 | ¿Se puede **devolver en una sucursal** lo comprado en otra? | Por ahora no: se anula y se devuelve donde se vendió. | Se agrega después: cambia de qué caja sale la plata y a qué stock vuelve. |
| 8 | ¿Los **traspasos de mercadería** entre sucursales entran ya? | Después, en un plan aparte: llevan nota de remisión electrónica, que el programa hoy no emite. Mientras tanto: salida con «Ajustar stock» en una e ingreso en la otra. | Se hace enseguida después de la etapa 8. |
| 9 | La etapa 8 saca de la base las reglas que hoy impiden una segunda sucursal (por ejemplo, que no haya dos «Caja 1»). **No borra datos**, pero las reglas del proyecto piden que lo confirmes. | Sí, con un respaldo antes. | Se llega hasta la etapa 7: todo preparado, con una sola sucursal. |

## 3. Quién ve qué

| Quién | Ve | Trabaja en |
|---|---|---|
| Cajero de Centro | Ventas, stock y caja de Centro | Centro |
| Regente de Centro y Norte | Las dos | La que elige arriba; una por vez |
| Encargado de Norte con permiso de «Usuarios» | Los usuarios de Norte. No puede tocar roles, ni a alguien con más permisos que él, ni dar un permiso que no tiene | Norte |
| Auditor con «ver todas» | Todas | Ninguna: mira, no cambia nada |
| Administrador | Todas | La que elija |

- **Ver y trabajar son cosas distintas.** El permiso de ver todas no habilita a vender, anular ni ajustar en una sucursal que
  no se tiene asignada.
- **Lo de otra sucursal se contesta como si no existiera.** Quien no la puede ver no se entera ni de que el dato está.
- **Con más de una, siempre se ve arriba en cuál se está trabajando**, y cada pantalla le dice al servidor cuál está
  mostrando. Con dos pestañas en dos sucursales, ninguna venta va a la equivocada.
- **Dos excepciones a propósito**, para no dispensar ni cargar dos veces lo mismo. Si la receta de un controlado ya se usó en otra
  sucursal, avisa el día y pide la firma del regente, como hoy, pero no dice qué se llevó ni en qué venta. Y si el comprobante de un
  proveedor ya se cargó en otra, avisa que está repetido, sin decir cuándo ni quién.

## 4. Etapas

Cada etapa se publica sola y deja el sistema funcionando.

| Etapa | Qué se hace | Qué se nota | Si algo sale mal |
|---|---|---|---|
| 0 | Confirmar las decisiones y hacer un respaldo | Nada | — |
| 1 | La base: lo cargado pasa a «Casa central» | Dos permisos nuevos en «Usuarios», todavía sin efecto | El programa de hoy sigue andando sobre la base nueva |
| 2 | Permisos, usuarios y sucursal de cada pedido | Nada | Se publica la versión anterior |
| 3 | Stock, kardex, alertas y libro por sucursal | Nada | Ídem |
| 4 | Ventas, cajas y arqueos por sucursal | Nada | Ídem |
| 5 | Cada sucursal factura con su establecimiento | Nada | Ídem |
| 6 | Bitácora por sucursal y control automático de fugas | Nada | Ídem |
| 7 | Pantallas: elegir sucursal, sección «Sucursales», filtros | El administrador ve la sección «Sucursales» | Ídem |
| 8 | **Abrir la segunda sucursal** | Se pueden crear sucursales | Hasta crear la segunda se deshace; después, solo con el respaldo |
| 9 | Aparte y a pedido: traspasos con nota de remisión, precios por sucursal, stock de las otras | — | — |

La etapa 8 es la única sin vuelta atrás fácil. Hasta la 7 se vuelve a la versión anterior del programa sin tocar la base.

## 5. Qué hace falta fuera del programa

Son trámites y equipos: no los resuelve el sistema, y conviene empezarlos antes de la etapa 8.

- **DNIT.** Cada local es un «establecimiento» con su punto de expedición. Un mismo timbrado admite varios
  ([DNIT, preguntas frecuentes](https://www.dnit.gov.py/web/e-kuatia/preguntas-frecuentes/-/categories/400189)) y cada
  combinación lleva su propia numeración ([explicación de un proveedor](https://yo-facturo.com/dev/paraguay-sifen/timbrado-establecimiento-punto-de-expedicion/)).
  Cómo se da de alta el segundo, lo confirma el contador.
- **Libro de controlados.** La ley pide un «Libro de Drogas» foliado y rubricado a cada farmacia o establecimiento autorizado
  ([Ley 1340/88, art. 5](https://paraguay.justia.com/nacionales/leyes/ley-1340-nov-22-1988/gdoc)). No habla de sucursales. El
  plan lleva **un libro por sucursal**; que así corresponde lo confirma el regente con DINAVISA, y también si cada local
  necesita su propio regente.
- **Mover mercadería entre locales.** Transportar mercadería pide nota de remisión
  ([RG 23/19](https://www.dnit.gov.py/web/portal-institucional/w/resolucion-general-n-23-19)) y sin documento la pueden retener
  ([nota de ABC](https://www.abc.com.py/economia/2025/02/28/estos-son-los-requisitos-de-la-dnit-para-trasladar-mercaderias-dentro-del-territorio/)).
  No encontré un texto oficial que diga si alcanza a los traslados entre locales propios: hay que preguntárselo al contador.
- **Servidor.** Uno, siempre encendido y con respaldo diario: la PC del local principal o un servidor alquilado. Las otras
  sucursales entran por una conexión segura (una VPN o un dominio con HTTPS). Si está en un local y ahí se corta internet, las
  demás no venden. La demo de Amplify no sirve para operar: congela el programa entre pedidos y la cola de facturas necesita un
  proceso permanente (`DEPLOYMENT.md`).

---

# Parte 2 · Para programarlo

## 6. Reglas generales

Valen para todas las tareas, además de `CLAUDE.md`, `PROGRAMMING-RULES.md` y `SPEC_TECNICO.md` §0.

1. **Con una sola fila en `pos.sucursales` nada cambia:** ni un texto, ni un dato, ni un permiso; solo se agrega la sección
   «Sucursales» para quien las administra. Las pruebas de hoy pasan sin tocar lo que comprueban; a algunas hay que cambiarles
   la preparación, porque las funciones piden la sucursal.
2. **La sucursal nunca es opcional.** El alcance o el `sucursalId` es un parámetro obligatorio, sin valor por defecto: así
   `tsc` lista cada llamada que falta. Olvidarse tiene que ser un error, no «la 1». `tsc` no mira los guiones `.mjs`: cada
   tarea nombra los que llaman a lo que cambia.
3. **Migraciones:** `db/pos/0012_*.sql` y `0013_*.sql`. **Ninguna en `db/sifen`:** el servidor publicado compara esa carpeta
   con la base al arrancar y, si no coinciden, la cola de facturas no arranca.
4. **Orden al publicar:** respaldo, migración, código. Por eso cada migración tiene que andar con el código anterior.
5. **Rama `multisucursal`.** Un `push` a `main` publica la demo: se une al terminar cada etapa. Los commits, con el visto
   bueno del usuario; mensajes en español e imperativo.
6. **Un solo código de error nuevo:** `REQUIERE_SUCURSAL` (HTTP 409), con `detalles: SucursalRef[]`, las que puede elegir.
7. **Nombres fijos:** cabecera `X-Sucursal`, cookie `farmacia_sucursal`, filtro `?sucursal=<id>|todas`, permisos
   `sucursales.ver_todas` y `sucursales.administrar`.
8. **Verificación estándar** de cada tarea: `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` sin errores y
   `corepack pnpm test` con 0 fallas. Con `lib/sifen`: además `sifen:tipos` y `sifen:prueba`. Con pantallas: `test:e2e`.
9. **`lib/sifen`:** cambiar lo mínimo, marcar `// ADAPTADO para farmacia: …` y anotar en `lib/sifen/LEEME.md` y en `ADAPTADOS`
   de `scripts/sifen-comparar-origen.mjs`.
10. La documentación y `CLAUDE.md` se actualizan en la misma tarea que cambia el comportamiento.

## 7. Cómo es hoy y qué se consideró

- Ninguna tabla de `pos` sabe de qué sucursal es. Hay **147 lecturas y escrituras** de datos que van a ser de una sucursal, en 18
  archivos de `lib/`; los que más tienen: `ventas/devoluciones.ts` 25, `caja/arqueos.ts` 22, `ventas/consultas.ts` 17,
  `inventario/movimientos.ts` 17, `ventas/anular-venta.ts` 11, `caja/movimientos.ts` 11.
- El motor SIFEN ya está preparado a medias: `sifen.documentos` guarda establecimiento y punto, y hay una numeración por
  combinación. Pero la venta no le dice con cuál facturar, y la nota de crédito usa el de «Emisión por defecto», no el de su
  factura.
- Quien tiene `usuarios.administrar` hoy puede dar cualquier rol y restablecer cualquier clave. Con una sucursal no importa;
  con dos, un encargado podría darse acceso a todo.

| Camino | A favor | En contra |
|---|---|---|
| Una instalación por sucursal (hoy) | No hay que cambiar nada; cada una vende sin internet | Nadie ve todo junto; productos y usuarios repetidos |
| **Una base, con la sucursal en cada dato** | Una sola verdad; «ver todas» sale solo; un catálogo | Hay que revisar esas 147 lecturas y escrituras; depende de internet |
| Un esquema de base por sucursal | Aislamiento fuerte | Catálogo y migraciones repetidos; «ver todas» suma N esquemas |
| Que filtre PostgreSQL (RLS) | Un olvido no filtra datos | El grupo de conexiones es compartido y los procesos de fondo no tienen usuario; un error se ve como «no hay datos». Se puede sumar después |

## 8. Modelo de datos

`pos.sucursales` (nombre, establecimiento y punto, activa) y `pos.usuario_sucursales` (dónde trabaja cada uno). Establecimiento
y sucursal van uno a uno, y un establecimiento no se reutiliza ni al cerrar la sucursal: de ahí sale de quién es cada factura.
Con `establecimiento` en NULL se factura con «Emisión por defecto», como hoy.

| Tabla | De dónde sale su sucursal |
|---|---|
| `ventas`, `ingresos`, `lotes`, `cajas`, `autorizaciones` | Del pedido: `sucursalDe(actor.alcance)` |
| `movimientos_stock`, `libro_controlados` | Del lote, adentro de `pos.registrar_movimiento` |
| `devoluciones` | De su venta |
| `movimientos_caja` | De su caja |
| `bitacora` | Explícita; NULL = de la empresa. Hasta 0013, lo que no la diga queda en la 1 |
| `venta_items`, `venta_pagos`, `devolucion_items`, `arqueos`, `arqueo_medios`, `recetas` | No llevan: son de su venta, su devolución o su caja |

Dos migraciones, con el SQL ya probado en el anexo A:

- **0012** solo agrega. Lo que se inserta sin sucursal va a la 1 y los índices de antes siguen: el código publicado no nota
  nada. El índice `sucursales_una_sola` no deja crear la segunda.
- **0013** saca ese candado, los cuatro índices viejos y los diez valores por defecto. Con ella aplicada, el código que todavía no
  escribe la sucursal (el de hoy y el de las etapas 1 a 3) no puede vender, ni siquiera con una sola (probado con el de hoy).
  `deshacer_0013.sql` vuelve a 0012 mientras haya una sola.

La base rechaza por su cuenta, con claves foráneas de dos columnas `(id, sucursal_id)`, que un movimiento, su lote, su venta, su
ingreso, su devolución y su caja sean de sucursales distintas.

El folio, el saldo y la cadena de hash del libro pasan a contarse por sucursal y artículo. Lo que se resume en el hash no
cambia, así que los folios de antes siguen verificando. El número interno de venta, de ingreso y de arqueo sigue siendo uno
para toda la empresa: en cada sucursal se ven salteados.

## 9. Alcance de un pedido

```ts
// lib/sucursales/alcance.ts — puro, sin base
export interface SucursalRef { id: number; nombre: string }
export interface SucursalVisible extends SucursalRef { activa: boolean; propia: boolean; establecimiento: string | null }
export interface AlcanceSucursales {
    actual: number | null          // la sucursal de este pedido; null = falta elegirla
    ajena: boolean                 // pidió una que no puede ver (o la perdió mientras trabajaba)
    todas: boolean                 // ve todas y también lo que es de la empresa
    sucursales: readonly SucursalVisible[]   // solo las que ve
}
/** Quién pide y desde dónde. No es el `Actor` del motor (lib/sifen/domain/actor.ts). */
export interface ActorPos { usuarioId: number; permisos: ReadonlySet<Permiso>; alcance: AlcanceSucursales }
export interface FilaSucursal extends SucursalRef { activa: boolean; asignada: boolean; establecimiento: string | null }

export function armarAlcance(filas: readonly FilaSucursal[], permisos: ReadonlySet<Permiso>): AlcanceSucursales
export function elegirSucursal(a: AlcanceSucursales, pedida: { cabecera: string | null; cookie: string | null }): AlcanceSucursales
export function idsVisibles(a: AlcanceSucursales): number[]
export function sucursalVista(a: AlcanceSucursales): number   // para mirar: la actual
export function sucursalDe(a: AlcanceSucursales): number      // para operar: la actual, si es propia
export function exigirVisible(a: AlcanceSucursales, sucursalId: number, noExiste: string): void
export function exigirActual(a: AlcanceSucursales, sucursalId: number, noExiste: string): void
```

- **`armarAlcance`** recibe todas las sucursales, también las cerradas. Ve todas quien tiene `sucursales.ver_todas` o
  `sucursales.administrar`, y todo el mundo **mientras haya una sola fila**. `propia` = activa y (asignada, o administra
  sucursales, o es la única).
- **`elegirSucursal`**, en orden: la cabecera; la cookie, si es de una que ve; la única propia; la única visible; si no, null.
  Una cabecera de una sucursal que no ve, o mal escrita, deja `actual: null, ajena: true`. No lanza: salir o cambiar la clave
  tienen que andar igual.
- **Se opera solo en la sucursal actual.** Lo de otra propia pide cambiarse antes, para que lo que se toca sea siempre lo que
  dice el encabezado.
- El alcance se calcula en cada pedido. Si a alguien le sacan la sucursal, vale desde su próxima acción.

| Situación | Respuesta |
|---|---|
| Falta elegir | `REQUIERE_SUCURSAL`, «Elegí en qué sucursal estás trabajando» |
| `ajena` | `REQUIERE_SUCURSAL`, «Ya no podés ver esa sucursal: elegí otra» |
| No tiene ninguna | `REQUIERE_SUCURSAL`, «No tenés ninguna sucursal asignada: pedile a quien administra los usuarios» |
| Por id, de una que no ve | `NO_ENCONTRADO`, el mismo texto que si no existiera |
| Operar en una que ve y no es propia | `SIN_PERMISO`, «No trabajás en «Norte»: solo podés ver sus datos». Cerrada: ««Norte» está cerrada: solo podés ver sus datos» |
| Operar en una propia que no es la actual | `REQUIERE_SUCURSAL`, «Es de «Norte»: cambiá a esa sucursal para seguir» |
| `?sucursal=` de una que no ve | `SIN_PERMISO` |

## 10. Mapa de rutas

| Grupo | Rutas de `app/api` | Regla |
|---|---|---|
| Un registro de una sucursal | `ventas/[id]` y sus `ticket`, `kude`, `anular`, `devoluciones`; `devoluciones/[id]/reintentar`; `arqueos/[id]` y sus `cerrar`, `movimientos`, `ticket`; `cajas/[id]` y sus `abrir`, `movimientos`; `lotes/[id]/estado` | Leer: `exigirVisible`. Cambiar: `exigirActual` |
| Listas | `ventas`, `arqueos`, `cajas`, `inventario/movimientos`, `farmacia/alertas`, `farmacia/libro` (y `exportar`, `verificar`), `bitacora` | Por defecto, la actual; `?sucursal=` dentro de las visibles. El libro, de a una |
| Lo que se crea | `ventas`, `lotes`, `inventario/ajustes`, `cajas`, `autorizaciones` (POST) | En `sucursalDe(alcance)` |
| Catálogo con stock | `articulos`, `articulos/buscar`, `articulos/[id]`, `articulos/[id]/alternativas`, `lotes?articuloId=` | Producto de la empresa, stock de `sucursalVista(alcance)` |
| De la empresa | `auth/*`, `ajustes`, `comprobantes/*`, `roles`, `usuarios` (con los límites de M05), `sucursales` (nueva) | Como hoy |
| Motor | `sifen/*` | Una sola puerta (M14) |

El conciliador, la cola SIFEN y lo que se confirma solo no tienen sesión: trabajan sobre la sucursal de cada venta.

## 11. Cinco redes contra las fugas

1. **`tsc`:** el parámetro obligatorio marca cada llamada sin sucursal.
2. **Prueba de consultas (M06):** toda consulta sobre una tabla con sucursal la nombra, o explica arriba por qué no.
3. **Puerta del motor (M14):** una ruta de `/api/sifen` sin clasificar se niega a quien no ve todas.
4. **Matriz de aislamiento (M16):** un usuario de Norte recorre todas las rutas con datos de Centro y ninguna respuesta los
   contiene. Una ruta nueva sin su caso hace fallar la prueba.
5. **La base:** aunque el código se equivoque, no deja mezclar dos sucursales en una operación.

## 12. Cinco casos que se pasan por alto

Cada uno tiene su prueba en la tarea que se indica.

1. **Dos pestañas en dos sucursales:** la venta va a la que muestra su pantalla, no a la última elegida (E2E-SUC-02, M17).
2. **Un cobro sin respuesta y después un cambio de sucursal:** no se cobra dos veces ni pasa a la otra (I-SUC-32, M11;
   E2E-SUC-03, M17).
3. **Le sacan la sucursal a alguien que está trabajando:** su próxima acción pide elegir otra, y puede salir (I-SUC-09, M04;
   E2E-SUC-04, M17).
4. **SIFEN confirma una cancelación de una sucursal ya cerrada:** el stock y la plata vuelven a ella (I-SUC-37, M12).
5. **El mismo número de lote en dos sucursales, con otro vencimiento:** cada una tiene el suyo; hoy el ingreso lo rechazaría
   (I-SUC-22, M08).

## 13. Archivos nuevos

Los que se modifican están en cada tarea.

| Archivo | Para qué |
|---|---|
| `db/pos/0012_sucursales.sql`, `db/pos/pendientes/0013_varias_sucursales.sql`, `db/pos/pendientes/deshacer_0013.sql` | Anexo A. El migrador no lee subcarpetas: lo de `pendientes/` no se aplica hasta moverlo (M20) |
| `lib/sucursales/alcance.ts` | Las reglas de la sección 9 |
| `lib/sucursales/sucursales.ts` | Leer el alcance de un usuario; crear, editar y revisar sucursales |
| `lib/sucursales/rutas.ts`, `app/api/sucursales/route.ts`, `app/api/sucursales/[id]/route.ts` | La API |
| `lib/sucursales/terminal.ts`, `lib/sucursales/navegador.ts` | La cookie de la terminal; la cabecera de la pestaña |
| `lib/sifen/seguridad/establecimientos.ts` | La puerta del motor |
| `components/pos-sucursal.tsx`, `components/pos-sucursales.tsx` | Elegir y mostrar la sucursal; la sección «Sucursales» |
| `lib/pos/pruebas/{literales-sql.ts,consultas-sucursal.test.ts,aislamiento.sucursales.test.ts}` | Redes 2 y 4 |

**No cambian:** `lib/farmacia/{fefo,recetas,vencimientos,condiciones}.ts`, `lib/ventas/{carrito,pagos-cobro,cliente-cobro,redondeo}.ts`,
`lib/caja/{cuentas,reintegro,terminal}.ts`, los impuestos, el KuDE y todo `db/sifen`.

## 14. Tareas

- **Tamaño:** chico (hasta 3 archivos), mediano (hasta 10), grande (más).
- **Deja:** los nombres y las firmas que usan las tareas siguientes. «Depende de» dice de cuáles hay que leerlos.
- **Pruebas:** las `*.sucursales.test.ts` corren en la base de dos sucursales (M02); las demás, en la de una sola, como hoy. La
  de dos tiene 0013: ahí no se puede vender hasta M11, y las pruebas anteriores cargan por SQL lo que todavía no ande.
- **Ciclo:** escribir las pruebas que se listan, verlas fallar porque falta lo que se pide, implementar, verificación estándar
  (regla 8), commit.

### Etapa 1 — La base

#### M01 · Sucursales en la base (mediano)

Depende de: decisiones 1, 2 y 4.

**Archivos:** crear `db/pos/0012_sucursales.sql`; modificar `lib/auth/catalogo-permisos.ts`, `docs/FARMACIA.md` §2 (pasan a ser
27 permisos), `DB-CONNECTION.md`. Prueba: `lib/pos/pruebas/migraciones.test.ts`.

**Deja:** las tablas, las funciones, la vista y los permisos del anexo A.1.

- [x] Pruebas que fallan:
  - `I-SUC-01` lo que se inserta sin sucursal queda en la 1: `INSERT INTO pos.lotes (articulo_id, numero, vencimiento)` devuelve
    `sucursal_id === 1`.
  - `I-SUC-02` todavía no se puede crear la segunda: `INSERT INTO pos.sucursales (nombre) VALUES ('Norte')` → `code === '23505'`,
    `constraint === 'sucursales_una_sola'`.
  - `I-SUC-03` con una sola, los dos `verificar_libro` dan lo mismo: `pos.verificar_libro($1)` y `pos.verificar_libro(1, $1)` → `[]`.
- [x] `corepack pnpm test migraciones` → falla: no existe `pos.sucursales`.
- [x] Copiar el anexo A.1 y agregar los dos permisos a `PERMISOS`, con el mismo texto que en la migración (I-MIG-02 los compara).
- [x] Verificación estándar y `corepack pnpm test:e2e`: 0 fallas **sin tocar ninguna prueba ni otra línea del programa**.
- [x] Commit: «Agregar las sucursales a la base».

#### M02 · La base de dos sucursales para probar (mediano)

Depende de: M01.

**Archivos:** crear los dos de `db/pos/pendientes/` y `lib/sucursales/base.sucursales.test.ts`; modificar
`scripts/{pos-migrar,pos-pruebas}.mjs`, `lib/pos/pruebas/{fixtures,migraciones.test}.ts`.

**Deja:**

```ts
// scripts/pos-migrar.mjs — solo en bases *_test: lo de db/pos más las migraciones de db/pos/pendientes
export async function aplicarConPendientes(cliente, { log } = {})
// lib/pos/pruebas/fixtures.ts
export interface SucursalDePrueba { id: number; nombre: string; establecimiento: string; cajaId: number }
/** Centro (001) y Norte (002): SIFEN simulado, numeración de factura y de nota de crédito, y una caja abierta en cada una.
 *  Crea lo que falte: se puede llamar en cada archivo. */
export async function dosSucursales(usuarioId: number): Promise<{ centro: SucursalDePrueba; norte: SucursalDePrueba }>
// crearUsuarioConRol y usuarioConSesion suman, al final,  sucursales?: number[]   (dónde trabaja)
// articuloConLote suma  sucursalId?: number   (1 si no se dice)
```

`aplicarConPendientes` junta en una carpeta temporal los `NNNN_*.sql` de las dos y llama a `aplicarMigraciones(cliente, { carpeta })`
(probado; con la de pendientes sola, el migrador corta). El corredor manda los `*.sucursales.test.ts` a una segunda base,
`farmacia_pos_sucursales_test`, creada así, y también la borra al terminar.

- [x] Pruebas que fallan:
  - `I-SUC-04` en dos sucursales se repiten el número de lote, el lote «S/L», el folio 1 y «Caja 1»; los dos libros, `[]`.
  - `I-SUC-05` la base rechaza: vender en Centro un lote de Norte (`23503`, `movimientos_venta_sucursal`), mudar un lote
    (`23514`), devolver en la caja de Norte una venta de Centro (`23503`), insertar un lote sin sucursal (`23502`) y correr
    `deshacer_0013.sql` («Ya hay más de una sucursal»).
  - `I-SUC-06` (en `migraciones.test.ts`, dentro de una transacción que se descarta) con una sola, correr 0013 y después
    `deshacer_0013.sql` deja iguales `pg_indexes`, `pg_constraint` y los `column_default` del esquema `pos`.
- [x] `corepack pnpm test sucursales migraciones` → falla: no existen la segunda base ni los archivos.
- [x] Implementar. `configurarSifenPrueba`, que ya existe, carga el 001, y el 002 va por la API del motor. Norte y su caja se
  crean por SQL; las cajas se abren con `abrirCaja`.
- [x] Verificación estándar. Commit: «Probar con dos sucursales».

### Etapa 2 — Quién puede qué

#### M03 · Las reglas del alcance (mediano)

Depende de: M01.

**Archivos:** crear `lib/sucursales/alcance.ts` y su prueba, `lib/sucursales/terminal.ts`; modificar `lib/pos/errores.ts`.

**Deja:** las firmas de la sección 9; `REQUIERE_SUCURSAL: 409`; y en `terminal.ts`:

```ts
export const COOKIE_SUCURSAL = 'farmacia_sucursal'
export const CABECERA_SUCURSAL = 'X-Sucursal'
export const sucursalDeTexto: (valor: string | null | undefined) => number | null   // como cajaDeCookie
export const cookieDeSucursal: (id: number) => string                              // como cookieDeCaja
```

- [x] Pruebas que fallan (`C` = Centro, id 1; `N` = Norte, id 2; `cajero` = `new Set(['ventas.crear'])`):
  - `U-SUC-01` una sola, sin asignar: `armarAlcance([C], cajero)` → `todas === true`, `propia === true`; sin cabecera ni cookie,
    `elegirSucursal` deja `actual === 1`.
  - `U-SUC-02` dos, asignada N: `idsVisibles(a)` → `[2]`, `todas === false`; sin cabecera ni cookie, `actual === 2`.
  - `U-SUC-03` la cabecera le gana a la cookie; una cookie de una que no ve se ignora; una cabecera de una que no ve, o `'abc'`,
    da `{ actual: null, ajena: true }`.
  - `U-SUC-04` con `sucursales.ver_todas` y sin asignar: `idsVisibles` → `[1, 2]`; `sucursalVista` devuelve la elegida;
    `sucursalDe` lanza `SIN_PERMISO`.
  - `U-SUC-05` asignada a las dos y sin elegir: `sucursalVista` y `sucursalDe` lanzan `REQUIERE_SUCURSAL` con
    `detalles` `[{ id: 1, nombre: 'Centro' }, { id: 2, nombre: 'Norte' }]`.
  - `U-SUC-06` `exigirVisible(a, 1, 'No existe la venta')` desde N lanza `NO_ENCONTRADO` con ese texto; `exigirActual` sigue la
    tabla de la sección 9.
  - `U-SUC-07` una cerrada se ve (si estaba asignada) y no es propia; con dos filas y una cerrada, el alcance **no** pasa a `todas`.
- [x] `corepack pnpm test alcance` → falla: no existe el módulo.
- [x] Implementar. Verificación estándar. Commit: «Definir qué sucursales alcanza cada usuario».

#### M04 · Sesión y guarda (grande)

Depende de: M02, M03.

**Archivos:** crear `lib/sucursales/sucursales.ts` y su prueba, `lib/auth/guardas.sucursales.test.ts`; modificar
`lib/auth/{sesiones,guardas}.ts`, `lib/pos/http.ts`, `lib/ventas/{preparar-venta,rutas}.ts`, `lib/caja/arqueos.ts`, `app/page.tsx` (le
pasa la cookie), las listas de carpetas de `lib/pos/pruebas/{sql-calificado,rutas-protegidas}.test.ts` (sumar `sucursales`) y donde la
sesión se arma a mano: `lib/pos/pruebas/fixtures.ts`, `lib/caja/arqueos.test.ts`,
`lib/ventas/{anular-venta,concurrencia,consultas,crear-venta,devoluciones,receta-repetida}.test.ts`, `tests/e2e/preparar-base.ts` y
`scripts/sifen-enviar-prueba.mjs`.

**Deja:**

```ts
// lib/sucursales/sucursales.ts
export async function alcanceDeUsuario(usuarioId: number, permisos: ReadonlySet<Permiso>, c?: Ejecutor): Promise<AlcanceSucursales>
export async function emisionDe(c: Ejecutor, sucursalId: number): Promise<{ establecimiento: string; punto: string } | null>
/** Para los guiones y las pruebas: el usuario con sus permisos, parado en esa sucursal (sin decirla, la primera activa). */
export async function actorDeProceso(usuarioId: number, sucursalId?: number): Promise<ActorPos>
// lib/auth/sesiones.ts: SesionPos y EstadoSesionPos.usuario suman  alcance: AlcanceSucursales
export async function estadoSesionParaPagina(token: string | null | undefined, sucursal?: string | null): Promise<EstadoSesionPos>
// lib/auth/guardas.ts: la usan conPermiso (después de los permisos; también en las públicas con sesión) y la ruta del motor (M14)
export function conSucursalDelPedido(sesion: SesionPos, req: Request): SesionPos
// lib/pos/http.ts
export function actorDe(s: SesionPos | null): ActorPos
export function sucursalesDeFiltro(req: Request, a: AlcanceSucursales): number[]
// SesionVenta (lib/ventas/preparar-venta.ts) y SesionCaja (lib/caja/arqueos.ts) pasan a ser ActorPos
```

En lugar de `{ usuarioId, permisos }`: `actorDe(s)` en las rutas y `await actorDeProceso(id)` en las pruebas y los guiones.

- [x] Pruebas que fallan:
  - `I-SUC-07` con una sola, los cinco roles de fábrica reciben `{ actual: 1, ajena: false, todas: true }`.
  - `I-SUC-08` cajero de Norte con la cabecera de Norte: `actual === norte.id`; con la de Centro, una ruta de prueba que usa
    `sucursalDe` contesta 409 `REQUIERE_SUCURSAL` y `logout` contesta 200.
  - `I-SUC-09` sin volver a entrar: se borra su fila de `usuario_sucursales` y el pedido siguiente contesta 409.
  - `I-SUC-10` sin ninguna sucursal: `detalles` vacío y el tercer texto de la sección 9.
  - `I-SUC-11` `sucursalesDeFiltro`: sin parámetro → `[actual]`; `todas` → las visibles; una que no ve → 403; `x` → 400.
- [x] Implementar. `alcanceDeUsuario` es una sola consulta: todas las sucursales con `LEFT JOIN` a las del usuario.
- [x] Verificación estándar. Commit: «Llevar la sucursal en la sesión y en cada pedido».

#### M05 · Usuarios y roles sin escalada (mediano)

Depende de: M04.

**Archivos:** `lib/auth/{usuarios,rutas}.ts`, `lib/pos/pruebas/fixtures.ts`, `scripts/pos-datos-prueba.mjs`; crear
`lib/auth/usuarios.sucursales.test.ts`.

**Deja:** `crearUsuario(datos, actor: ActorPos | null = null)` (null: un guion), `editarUsuario(id, cambios, actor: ActorPos)`,
`restablecerClave(id, actor: ActorPos)`, `listarUsuarios(actor: ActorPos, c?)`, `crearRol(datos, actor: ActorPos)`,
`editarRol(id, cambios, actor: ActorPos)`. `esquemaCrear` y `esquemaEditar` suman `sucursales?: number[]`. `UsuarioListado` suma
`sucursales: SucursalRef[]` y `editable: boolean`.

Con una sola sucursal, todo como hoy, y al usuario nuevo se le asigna esa. Con varias:

- Sin `sucursales`, `VALIDACION` «Elegí en qué sucursales trabaja», salvo que sea administrador.
- Dar `sucursales.ver_todas` o `sucursales.administrar` (por rol o a una persona) pide tener `sucursales.administrar`.
- Quien no ve todas: lista solo a quienes comparten una sucursal con él; no edita ni restablece la clave de alguien con un permiso
  que él no tiene; no da un permiso que no tiene; asigna solo sucursales propias y **no quita las que no ve**; no toca roles.

- [x] Pruebas que fallan (`encargado` = rol con `usuarios.administrar` y permisos de cajero, asignado a Norte):
  - `I-SUC-12` con una sola, `crearUsuario` sin `sucursales` deja la fila `(usuario, 1)`; con dos, lanza `VALIDACION`.
  - `I-SUC-13` `listarUsuarios(encargado)` no trae a los de Centro; editar a uno de Centro → `NO_ENCONTRADO`.
  - `I-SUC-14` restablecer la clave de un administrador asignado a Norte → `SIN_PERMISO`; dar el rol `regente` → `SIN_PERMISO`;
    `editarRol` → `SIN_PERMISO`.
  - `I-SUC-15` alguien de Centro y Norte, editado por el encargado con `sucursales: [norte.id]`, conserva Centro.
- [x] Implementar. Verificación estándar. Commit: «Limitar la administración de usuarios a sus sucursales».

#### M06 · Prueba de consultas sin sucursal (chico)

Depende de: M04.

**Archivos:** crear `lib/pos/pruebas/literales-sql.ts` (el lector que hoy está adentro de `sql-calificado.test.ts`: `literales`,
`esSql`) y `lib/pos/pruebas/consultas-sucursal.test.ts`; modificar `sql-calificado.test.ts` para usarlo.

**Regla:** todo literal SQL de `lib/{pos,auth,catalogo,inventario,farmacia,comprobantes,ventas,caja,sucursales}` que nombre `pos.` más
`lotes`, `ingresos`, `movimientos_stock`, `libro_controlados`, `ventas`, `devoluciones`, `cajas`, `arqueos`, `movimientos_caja`,
`autorizaciones`, `bitacora` o `v_stock_articulos` contiene `sucursal_id`, o lleva en la línea de arriba `// sucursal: <por qué no>`.

- [x] Pruebas:
  - `I-SUC-16` el analizador marca `FROM pos.ventas WHERE id = $1` y acepta la misma con `// sucursal: …` arriba o con `sucursal_id`.
  - `I-SUC-17` lo que falta, por archivo, es **exactamente** `PENDIENTES: Record<string, number>`: ni más ni menos. Arranca con la
    cuenta de hoy; cada tarea de las etapas 3 a 6 baja sus archivos y M16 exige `{}`.
- [x] Verificación estándar. Commit: «Vigilar las consultas sin sucursal».

### Etapa 3 — Stock

#### M07 · Catálogo con el stock de la sucursal (mediano)

Depende de: M06.

**Archivos:** `lib/catalogo/{articulos,busqueda,catalogo-paraguay,rutas}.ts`, `lib/pos/pruebas/fixtures.ts`,
`scripts/pos-catalogo-paraguay.mjs`; crear `lib/catalogo/articulos.sucursales.test.ts`.

**Deja:** `listarArticulos(opciones, sucursalId: number)`, `obtenerArticulo(id, sucursalId: number, c?)`,
`obtenerArticulos(ids, sucursalId: number, c?)`, `buscarArticulos(q, sucursalId: number, c?)`,
`alternativas(articuloId, sucursalId: number, c?)`, `crearArticulo(datos, actor: ActorPos)`,
`editarArticulo(id, datos, actor: ActorPos)`, `cargarCatalogoParaguay(actor: ActorPos)`, y
`asegurarLotesGenericos(c, de: { articuloId: number } | { sucursalId: number })` en lugar de `asegurarLoteGenerico`.

- [x] Pruebas que fallan:
  - `I-SUC-18` un artículo con 10 en Centro y 3 en Norte: desde Norte, lista, búsqueda, detalle y alternativas dicen 3 y traen solo
    lotes de Norte.
  - `I-SUC-19` un artículo sin control de lote tiene su «S/L» en cada sucursal; `asegurarLotesGenericos(c, { sucursalId })` los crea
    para los artículos que ya existían.
- [x] Implementar con `pos.v_stock_sucursales` y `ON CONFLICT (sucursal_id, articulo_id) WHERE es_generico`. Pasar un producto a
  controlar lote, o a controlado, sigue pidiendo que no quede stock en **ninguna** (lo mira la base): con más de una, el error lo
  dice.
- [x] Verificación estándar. Las 35 llamadas a `crearArticulo` de las pruebas de `lib/` se cambian con un reemplazo; `tsc` marca la
  que falte. El `crearArticulo` de `tests/e2e/utils.ts` es otro y no cambia.
- [x] Commit: «Mostrar en el catálogo el stock de la sucursal».

#### M08 · Ingresos, ajustes y kardex (mediano)

Depende de: M07.

**Archivos:** `lib/inventario/{lotes,movimientos,avisos-ingreso,rutas}.ts`, `lib/pos/pruebas/fixtures.ts`; crear
`lib/inventario/movimientos.sucursales.test.ts`.

**Deja:** `ingresarMercaderia(datos, actor: ActorPos)`, `ajustar(datos, actor: ActorPos)`,
`abrirStock(loteId, cantidad, actor: ActorPos, c?)`, `cambiarEstadoLote(loteId, datos, actor: ActorPos)`,
`lotesDeArticulos(c, ids, ctx, sucursalId: number)`, `lotesParaAjustar(articuloId, sucursalId: number, c?)`,
`avisosDelIngreso(c, ingreso, lotes, alcance: AlcanceSucursales)`; `FiltroKardex` suma `sucursales: readonly number[]`
(obligatorio) y `MovimientoKardex`, `sucursal: SucursalRef`.

- [x] Pruebas que fallan:
  - `I-SUC-20` el kardex de Norte no trae movimientos de Centro; con los dos ids, sí, cada uno con su `sucursal`.
  - `I-SUC-21` desde Norte, ajustar o poner en cuarentena un lote de Centro → `NO_ENCONTRADO`; con `ver_todas`, `SIN_PERMISO`.
  - `I-SUC-22` Norte ingresa `LOTE-COMUN` con otro vencimiento que el de Centro: crea su propio lote y no pide confirmación.
  - `I-SUC-23` el comprobante repetido de Centro avisa en Norte «… ya está cargado en otra sucursal», sin número, fecha ni usuario.
  - `I-SUC-24` la misma clave de reintento usada en la otra sucursal → `CONFLICTO` con el número del ingreso en `detalles`.
- [x] Implementar. Verificación estándar. Commit: «Separar por sucursal los ingresos, los ajustes y el kardex».

#### M09 · Alertas y libro de controlados (mediano)

Depende de: M08.

**Archivos:** `lib/farmacia/{alertas,libro,rutas}.ts`; crear `lib/farmacia/libro.sucursales.test.ts`.

**Deja:** `obtenerAlertas(sucursales: readonly number[], c?, ahora?)` (`LoteAlerta` y `StockBajo` suman `sucursal: SucursalRef`),
`articulosConLibro(sucursalId: number)`, `consultarLibro(articuloId, periodo, sucursalId: number)`,
`exportarLibro(articuloId, periodo, sucursalId: number)`, `verificarLibro(sucursales: readonly number[], articuloId?: number)`.
El stock mínimo es uno por producto y se compara con el stock de cada sucursal.

- [x] Pruebas que fallan:
  - `I-SUC-25` el libro de Norte empieza en el folio 1 y su saldo es el de Norte; el CSV dice la sucursal cuando hay más de una.
  - `I-SUC-26` si se altera el libro de Centro (como en I-LIB), `verificarLibro([norte.id])` da íntegro y `verificarLibro([centro.id])`, no.
  - `I-SUC-27` una alerta de Centro no aparece en Norte.
- [x] Implementar. Verificación estándar. Commit: «Llevar un libro de controlados por sucursal».

### Etapa 4 — Ventas y caja

#### M10 · Cajas y arqueos (grande)

Depende de: M06.

**Archivos:** `lib/caja/{cajas,movimientos,arqueos,arqueo-ticket,rutas}.ts`, `lib/ventas/{crear-venta,anular-venta,devoluciones}.ts` (las
llamadas a `exigirCajaAbierta`), `lib/pos-types.ts`, `app/page.tsx`, `lib/pos/pruebas/fixtures.ts`, `tests/e2e/preparar-base.ts`; crear
`lib/caja/arqueos.sucursales.test.ts`.

**Deja:** `listarCajas(sucursales: readonly number[])`, `cajasPara(actor: ActorPos)`, `crearCaja(datos, actor: ActorPos)`,
`editarCaja(id, datos, actor: ActorPos)`, `exigirCajaAbierta(c, cajaId: number | undefined, sucursalId: number)`;
`FiltroArqueos` suma `sucursales: readonly number[]`; `CajaEstado` suma `sucursalId: number` y `ArqueoResumen`,
`sucursal: SucursalRef`.

- `exigirCajaAbierta` recibe `sucursalDe(sesion.alcance)` al vender y la sucursal de la venta al anular y al devolver.
- `cajaDeLaPlata` busca solo entre las cajas de la sucursal de la venta: hoy puede elegir cualquiera de la empresa.
- `trabarTodas` traba las cajas de **esa** sucursal: si no, crear una caja frena los cobros de las demás.
- «La única caja activa» y el nombre repetido se miran por sucursal. El arqueo impreso dice la sucursal cuando hay más de una.
- `cajasPara`, sin sucursal elegida, devuelve `[]` y no lanza: `app/page.tsx` tiene que dibujarse para preguntar cuál (M17).
- La caja guardada en la terminal no necesita cambios: `cajaDeTrabajo` ya ignora la que no está en la lista.

- [x] Pruebas que fallan:
  - `I-SUC-28` con una caja abierta en cada sucursal, `exigirCajaAbierta(c, undefined, norte.id)` da la de Norte; con el id de la de
    Centro → `VALIDACION`, «Esa caja no existe o está desactivada: elegí otra».
  - `I-SUC-29` abrir, cerrar o ver el arqueo de Centro desde Norte → `NO_ENCONTRADO`; `GET /api/cajas` no lista su caja; con
    `actual: null`, `cajasPara` → `[]`.
  - `I-SUC-30` `anotarAnulacion` de una venta de Norte (cargada por SQL) cobrada en una caja que después se desactivó: la plata sale
    de la otra caja de Norte, no de la de Centro.
- [x] Implementar. Verificación estándar. Commit: «Separar las cajas y los arqueos por sucursal».

#### M11 · La venta (mediano)

Depende de: M07, M10.

**Archivos:** `lib/ventas/{preparar-venta,crear-venta,rutas}.ts`, `lib/auth/{autorizaciones,rutas}.ts`,
`lib/farmacia/recetas-usadas.ts`, `scripts/sifen-enviar-prueba.mjs` (busca un producto con stock en la sucursal); crear
`lib/ventas/crear-venta.sucursales.test.ts`.

**Deja:** `crearAutorizacion(datos, actor: ActorPos, opciones)`, `cargarAutorizaciones(c, ids, actor: ActorPos)`,
`recetaUsada(c, r, alcance: AlcanceSucursales)`. `prepararVenta` y `crearVenta` conservan su firma.

- [x] Pruebas que fallan:
  - `I-SUC-31` en Norte, el FEFO usa los lotes de Norte aunque los de Centro venzan antes; un `loteId` de Centro → `VALIDACION`,
    «el lote no corresponde a …», igual que uno de otro artículo.
  - `I-SUC-32` la misma clave de cobro en la otra sucursal → `CONFLICTO` con el número de la venta; sigue habiendo una sola.
  - `I-SUC-33` la firma de un regente que no trabaja en Norte → `SIN_PERMISO`, y queda como `autorizacion.fallida`; una dada en
    Centro y usada en Norte → `AUTORIZACION_INVALIDA`.
  - `I-SUC-34` una receta usada en Centro avisa en Norte: `usos` dice «En otra sucursal, el 31/12/2026», sin venta ni productos.
- [x] Implementar. El `FOR UPDATE` de los artículos sigue siendo de toda la empresa; el de los lotes filtra por sucursal.
- [x] Verificación estándar (incluye I-CON-01..06). Commit: «Vender con el stock y la caja de la sucursal».

#### M12 · Historial, anulación y devoluciones (mediano)

Depende de: M11.

**Archivos:** `lib/ventas/{consultas,anular-venta,devoluciones,conciliar,rutas}.ts`, `lib/pos-types.ts`; crear
`lib/ventas/consultas.sucursales.test.ts`.

**Deja:** `FiltroVentas` suma `sucursales: readonly number[]`; `obtenerVenta(id, actor: ActorPos)`,
`ticketDeVenta(id, actor: ActorPos)`, `kudeDeVenta(id, actor: ActorPos)`, `anularVenta(id, datos, actor: ActorPos)`,
`crearDevolucion(id, datos, actor: ActorPos)`, `reintentarDevolucion(id, actor: ActorPos)`; `VentaResumen` suma
`sucursal: SucursalRef`. `conciliarVenta`, `conciliarVentas` y `revertirVenta` no cambian de firma.

- La ruta comprueba `exigirVisible` **antes** de `conciliarVenta`: hoy concilia primero.
- En una venta de otra sucursal, `acciones` viene negado con el texto que le toca de la sección 9.

- [x] Pruebas que fallan:
  - `I-SUC-35` desde Norte, una venta de Centro → `NO_ENCONTRADO` al verla, pedir su ticket o su KuDE, anularla y devolverla.
  - `I-SUC-36` con `ver_todas`: la ve, `acciones.anular.permitido === false`, y `anularVenta` → `SIN_PERMISO`.
  - `I-SUC-37` con Norte cerrada (`activa = false`, por SQL) y una anulación pendiente que SIFEN confirma: `conciliarVentas()`
    devuelve el stock al lote de Norte y la plata a su caja.
  - `I-SUC-38` la búsqueda por número de factura, RUC o CDC no encuentra ventas de Centro.
- [x] Implementar. Verificación estándar. Commit: «Separar por sucursal el historial, las anulaciones y las devoluciones».

### Etapa 5 — Factura electrónica

#### M13 · Facturar con el establecimiento de la sucursal (mediano)

Depende de: M12.

**Archivos:** `lib/ventas/{crear-venta,documento-sifen}.ts`, `lib/sifen/pos-puente.ts`, `lib/sifen/servicios/documentos.ts`,
`scripts/sifen-enviar-prueba.mjs`, `docs/SIFEN.md` §3 y §5; crear `lib/sifen/pos-puente.sucursales.test.ts`.

**Deja:**

```ts
// lib/ventas/documento-sifen.ts: VentaParaDocumento suma  emision: { establecimiento: string; punto: string } | null
// lib/sifen/pos-puente.ts
export async function snapshotEmisor(c: Ejecutor, emision: { establecimiento: string; punto: string } | null): Promise<SnapshotEmisor>
// lib/sifen/servicios/documentos.ts: los de valoresEmision(), con el establecimiento y el punto de esa factura
export async function valoresEmisionDe(facturaId: number): Promise<ValoresEmision>
```

`emision: null` hace lo de hoy. `emitirNotaCredito` (puente) y `emitirNotaCreditoApi` pasan a usar `valoresEmisionDe`.

- [x] Pruebas que fallan:
  - `I-SUC-39` una venta de Norte sale `002-001-0000001`, con su dirección en `dDirEmi` y en el ticket.
  - `I-SUC-40` su nota de crédito sale `002-001-…`. Hoy sale `001-001-…` (anexo B).
  - `I-SUC-41` con una sola y `establecimiento` NULL, el documento mínimo no lleva `establecimiento` ni `punto`: igual que hoy.
- [x] Implementar. Verificación estándar más `sifen:tipos` y `sifen:prueba`. Commit: «Facturar con el establecimiento de cada sucursal».

#### M14 · Una sola puerta en el motor (grande)

Depende de: M04, M13.

**Archivos:** crear `lib/sifen/seguridad/establecimientos.ts` y `lib/sifen/rutas/establecimientos.sucursales.test.ts`; modificar
`lib/sifen/http/express.ts`, `lib/sifen/rutas/{index,documentos,numeracion,resumen,configuracion}.ts`,
`lib/sifen/repositorios/{documentos,resumen,eventos}.ts`, `lib/sifen/servicios/{documentos,numeracion}.ts`,
`app/api/sifen/[...ruta]/route.ts`, `lib/sucursales/alcance.ts`, `lib/sifen-api.ts`, y las cinco pruebas que arman la sesión a mano
(`alcance: null`): `lib/comprobantes/facturacion.test.ts`, `lib/pos/pruebas/{datos-invalidos,matriz-acceso}.test.ts`,
`lib/sifen/pruebas/{configurar,flujo-completo.test}.ts`.

**Deja:**

```ts
// lib/sifen/http/express.ts — el motor sabe de establecimientos, no de sucursales
export interface AlcanceSifen {
  todas: boolean;                  // ve todos, también los que no son de ninguna sucursal
  visibles: readonly string[];
  actual: string | null;           // el que muestran las listas si no se pide otro; null = los visibles
  opera: string | null;            // el único donde puede cancelar, corregir, inutilizar…
}
// SesionSifen suma  alcance: AlcanceSifen | null   (obligatorio; null = sin límite)
// lib/sucursales/alcance.ts — null con una sola sucursal
export function alcanceSifen(a: AlcanceSucursales): AlcanceSifen | null
// lib/sifen/seguridad/establecimientos.ts
export type ClaseRuta = 'libre' | 'empresa' | 'lista' | 'documento' | 'referencia' | 'numeracion'
export const CLASE_DE_RUTA: Readonly<Record<string, ClaseRuta>>   // clave: 'GET /documentos/:id'
export const limitarEstablecimientos: RequestHandler              // primero de todos en crearRouter()
```

| Clase | Rutas | Con límite |
|---|---|---|
| `libre` | `/salud`, `/catalogos/:nombre`, GET `/plantillas`, GET `/configuracion/kude/logo`, `/sistema/salud`, `/sifen/consulta-ruc`, `/sifen/consulta-cdc`, `/sifen/semaforo` | Como hoy |
| `lista` | GET `/documentos`, `/documentos/resumen`, `/numeracion`, `/numeracion/huecos`, `/eventos`, `/configuracion` | Solo los que corresponden |
| `documento` | `/documentos/:id` y todo lo que cuelga | GET: visible, o 404. POST: además, el de `opera`, o 403 |
| `referencia` | `/documentos/por-referencia/:referencia` | Visible, o la respuesta de «no hay» |
| `numeracion` | POST `/inutilizaciones` | La numeración: visible, o 404; y del establecimiento de `opera`, o 403 |
| `empresa` | Los tres POST de `/documentos` sin id, los cambios de `/configuracion` y `/plantillas`, `/sistema/logs`, `/sistema/llamadas-sifen`, `/sifen/consulta-lote` | 403, salvo quien ve todas |

- La puerta corre antes que la ruta, así que saca los parámetros de `req.path`. Sin sesión deja pasar: contesta `requerirCapacidad`.
- En las rutas `lista` se puede pedir `?establecimiento=002` o `todos`. La puerta lo saca de `req.query`, porque los esquemas de hoy
  son estrictos, y deja en `res.locals['establecimientos']` la lista a filtrar, o `null` si no se filtra.
- Lo que no está en la tabla se niega a quien no ve todas.
- Textos del 403: en `documento` y `numeracion`, «Es de otra sucursal: cambiá a esa para seguir»; en `empresa` y en lo que no está en la
  tabla, «Es de toda la empresa: lo hace quien ve todas las sucursales».

- [x] Pruebas que fallan:
  - `I-SUC-42` cada una de las 61 rutas registradas en `lib/sifen/rutas/*.ts` está en `CLASE_DE_RUTA` una sola vez, y no sobra ninguna.
  - `I-SUC-43` regente de Norte: detalle, KuDE, XML y referencia de una factura de Centro → 404; la lista, el resumen, la numeración,
    los eventos y la configuración no nombran el `001`.
  - `I-SUC-44` con `ver_todas`: `?establecimiento=todos` trae los dos; cancelar una de Centro → 403.
  - `I-SUC-45` una ruta de prueba sin clasificar → 403 para quien no ve todas y 200 para quien sí.
- [x] Implementar. `sesionDe` usa `conSucursalDelPedido` y conserva la forma
  `atenderPedidoSifen(peticion, await sesionDe(peticion))`, que I-ACC-03 comprueba.
- [x] Verificación estándar más `sifen:tipos`, `sifen:prueba` y `sifen:prueba:next`. Commit: «Limitar la API de facturación a los
  establecimientos de cada uno».

### Etapa 6 — Bitácora y control

#### M15 · Bitácora por sucursal (grande)

Depende de: M12.

**Archivos:** `lib/pos/{bitacora,rutas}.ts` y los archivos que llaman a `registrarBitacora` (30 llamadas); crear
`lib/pos/bitacora.sucursales.test.ts`.

**Deja:** `DatosBitacora` suma `sucursalId: number | null` (obligatorio); `listarBitacora(f: FiltroBitacora, alcance: AlcanceSucursales)`;
`EntradaBitacora` suma `sucursal: SucursalRef | null`.

Con sucursal: ventas, recetas, cajas, arqueos, lotes, stock, ingresos, devoluciones y autorizaciones. De la empresa (NULL): sesiones,
usuarios, roles, productos, ajustes, comprobantes y sucursales; estas las ve solo quien ve todas.

- [x] Pruebas que fallan:
  - `I-SUC-46` un auditor de Norte sin `ver_todas` no ve entradas de Centro ni de la empresa, y el filtro de usuarios no los nombra.
  - `I-SUC-47` con una sola sucursal ve todo, también lo que está en NULL.
- [x] Implementar. Verificación estándar. Commit: «Anotar la sucursal en la bitácora».

#### M16 · Matriz de aislamiento (chico)

Depende de: M05, M09, M14, M15.

**Archivos:** crear `lib/pos/pruebas/aislamiento.sucursales.test.ts`; modificar `lib/pos/pruebas/{matriz-acceso,consultas-sucursal}.test.ts`.

Se cargan en Centro datos con marcas únicas (cliente, lote, caja, proveedor, usuario y motivo que dicen `MARCA-CENTRO`) y se recorren
todas las rutas con un usuario de Norte que tiene **todos** los permisos menos los dos de sucursales.

- [x] Pruebas:
  - `I-SUC-48` por id: 404 al leer y al cambiar. Listas: 200 y el cuerpo **no contiene** `MARCA-CENTRO`.
  - `I-SUC-49` el mismo usuario con `ver_todas`: 200 al leer, 403 al cambiar, y la base no cambió.
  - `I-SUC-50` todo handler de `lib/*/rutas.ts` (hoy 55) y toda clave de `CLASE_DE_RUTA` tiene su caso, o está en
    `SIN_DATOS_DE_SUCURSAL: Record<string, string>` con el motivo.
  - `I-SUC-17` con `PENDIENTES = {}`.
- [x] Verificación estándar. Commit: «Comprobar que ninguna ruta muestra datos de otra sucursal».

### Etapa 7 — Pantallas

#### M17 · La sucursal en la pantalla (grande)

Depende de: M16.

**Archivos:** crear `lib/sucursales/navegador.ts`, `components/pos-sucursal.tsx`, `tests/e2e/sucursales.spec.ts`; modificar
`app/page.tsx`, `components/{pos-workspace,pos-sesion-provider,pos-venta}.tsx`, `components/venta-guardada.ts`,
`lib/{api-cliente,sifen-api}.ts`, `lib/ventas/carrito-guardado.ts`, `playwright.config.ts`, `scripts/pos-e2e.mjs`,
`tests/e2e/{utils,venta-fefo.spec}.ts`, `db/pos/semillas/demo.sql`.

**Deja:** `fijarSucursal(id: number | null): void` y `cabeceraSucursal(): Record<string, string>` (la usan los dos clientes);
`useSesion()` suma `sucursal: SucursalVisible | null`; `escribirCarrito(usuarioId, sucursalId, venta)` y
`leerCarrito(texto, usuarioId, sucursalId)`.

- Con una sola, el encabezado queda como hoy. Con más, dice la sucursal; si el usuario ve más de una, es un selector.
- Cambiar guarda la cookie y **recarga la página**: así no queda en pantalla nada de la anterior. Con una venta sin cobrar, pregunta;
  con un cobro sin confirmar, no deja.
- Sin sucursal elegida se muestra el diálogo para elegir, antes que nada. Un `REQUIERE_SUCURSAL` de la API abre el mismo diálogo.
- Un carrito guardado sin sucursal es de la 1. El de otra no se repone: la pantalla dice de cuál es y ofrece volver a ella o
  descartarlo.
- Los enlaces que abre el navegador (KuDE, logo, exportar el libro) no llevan la cabecera. Por id da igual; el de exportar el libro
  lleva `?sucursal=`.
- La base del E2E se crea con `aplicarConPendientes`. `sucursales.spec.ts` va en un proyecto de Playwright con `dependencies` del
  resto: crea Norte cuando las demás ya probaron con una sola (`--no-deps` para correrla sola).

- [x] Pruebas que fallan:
  - `E2E-SUC-01` con una sola, un cajero no ve el selector ni la palabra «Sucursales», y el encabezado dice lo de hoy.
  - `E2E-SUC-02` dos pestañas, Centro y Norte: cada venta queda en la que dice su encabezado.
  - `E2E-SUC-03` un cobro sin respuesta: el selector no deja cambiar hasta resolverlo; si otra pestaña cambió la cookie y esta se
    recarga, ofrece volver, y queda una sola venta.
  - `E2E-SUC-04` el administrador le saca Norte a un cajero que está vendiendo: el próximo clic abre el diálogo, y puede salir.
- [x] Implementar. Verificación estándar y `test:e2e` completo. Commit: «Mostrar y elegir la sucursal».

#### M18 · «Sucursales» y «Usuarios» (grande)

Depende de: M17.

**Archivos:** crear `lib/sucursales/rutas.ts`, `app/api/sucursales/route.ts`, `app/api/sucursales/[id]/route.ts`,
`components/pos-sucursales.tsx`, `lib/sucursales/sucursales.sucursales.test.ts`; modificar `lib/sucursales/sucursales.ts` y su prueba,
`components/{pos-usuarios,pos-workspace,pos-sifen-settings}.tsx`, `lib/pos-types.ts`, las dos matrices de acceso.

**Deja:** `GET` y `POST /api/sucursales` y `PUT /api/sucursales/[id]`, los tres con `sucursales.administrar` (las demás pantallas sacan la
lista del alcance de la sesión), y:

```ts
// lib/pos-types.ts
export interface SucursalDetalle { id: number; nombre: string; activa: boolean; establecimiento: string | null; punto: string | null; usuarios: number; faltantes: string[] }
// lib/sucursales/sucursales.ts
export async function listarSucursales(): Promise<{ sucursales: SucursalDetalle[]; puedeCrear: boolean }>   // puedeCrear: ya no está sucursales_una_sola
export async function crearSucursal(datos: unknown, actor: ActorPos): Promise<SucursalDetalle>              // { nombre, establecimiento, punto }
export async function editarSucursal(id: number, datos: unknown, actor: ActorPos): Promise<SucursalDetalle> // { nombre?, activa?, confirmar? }
```

- `crearSucursal`, en una transacción: a la que tenga el establecimiento en NULL le escribe el de «Emisión por defecto» (si no está
  cargado, `ESTADO_NO_PERMITE`); crea la nueva **inactiva**, con «Caja 1» y sus lotes «S/L».
- **Para activarla**, `faltantes` tiene que estar vacío: establecimiento y punto activos, numeración de factura (1) y de nota de crédito
  (5) con un timbrado del ambiente actual, una caja activa y un usuario asignado.
- **Para cerrarla:** que quede otra activa, sin cajas abiertas ni anulaciones o devoluciones pendientes; si queda stock,
  `REQUIERE_CONFIRMACION`.
- El establecimiento no se cambia después de crearla. «Emisión por defecto» pasa a decir que vale para lo que se emite a mano.
- Hasta 0013, `puedeCrear` es falso y la pantalla no ofrece crear: solo cambiar el nombre.

- [x] Pruebas que fallan:
  - `I-SUC-51` (base de una sola) antes de 0013, `puedeCrear === false` y crear la segunda → `ESTADO_NO_PERMITE`, sin dejar nada a
    medias.
  - `I-SUC-52` después, con Centro en NULL: queda con `001-001` explícito y la nueva, inactiva y con sus faltantes; no se activa hasta
    completarlos.
  - `I-SUC-53` no se cierra la única activa ni una con la caja abierta; un establecimiento usado por una cerrada no se puede repetir.
  - `E2E-SUC-05` crear una, completar lo que falta, activarla, asignarle un cajero y vender en ella.
- [x] Implementar. Verificación estándar y `test:e2e`. Commit: «Administrar las sucursales».

#### M19 · Columnas, filtros y textos (grande)

Depende de: M17.

**Archivos:** `components/{pos-ventas-historial,pos-caja,pos-arqueos-anteriores,pos-arqueo,pos-cajas-admin,pos-kardex,pos-ajuste-stock,pos-ingreso-mercaderia,pos-alertas-vencimiento,pos-libro-controlados,pos-bitacora,billing-dashboard,pos-ajustes,pos-comprobantes-config,pos-identidad}.tsx`,
`docs/FARMACIA.md`.

- Quien ve más de una tiene en cada lista el filtro «Sucursal» (la actual, otra o todas) y la columna. Quien ve una sola no ve ninguno.
- Ingreso, ajuste y cierre de caja dicen en qué sucursal se está trabajando.
- Con más de una, Ajustes, identidad y comprobantes dicen que valen para todas.
- Lo de otra sucursal se ve sin botones de acción y con el motivo.

- [x] Pruebas que fallan:
  - `E2E-SUC-06` el auditor filtra ventas, kardex, arqueos y bitácora por Norte y por todas; el cajero de Norte no tiene el filtro.
  - `E2E-SUC-07` a 390 px y 125 %, nada se sale de la pantalla (E2E-APA-03, con dos sucursales).
- [x] Implementar con las clases y los tokens que ya existen. Verificación estándar, `test:e2e` y `capturas`. Commit: «Filtrar las
  pantallas por sucursal».

### Etapa 8 — Abrir la segunda

#### M20 · La segunda sucursal (grande)

Depende de: M18, M19 y la decisión 9.

**Archivos:** mover `db/pos/pendientes/0013_varias_sucursales.sql` a `db/pos/` (`deshacer_0013.sql` se queda: el migrador no acepta
ese nombre ahí); `scripts/{pos-migrar,pos-pruebas,pos-e2e}.mjs` (sin `aplicarConPendientes`; las dos bases de prueba siguen, ahora
con las mismas migraciones: las pruebas de una sola no pueden correr donde ya existe Norte); las pruebas que insertan sin
sucursal: `lib/inventario/movimientos.test.ts`, `lib/pos/pruebas/migraciones.test.ts`,
`lib/ventas/{anular-venta,crear-venta,devoluciones}.test.ts`, `lib/caja/arqueos.test.ts`; `docs/{FARMACIA,SIFEN}.md`,
`DB-CONNECTION.md`, `DEPLOYMENT.md`, `CONTEXT.md` §9, `PLAN.md`, `CLAUDE.md`.

- [x] Mover la migración y decir la sucursal en esos `INSERT`. `I-SUC-01` y `I-SUC-02` se dan vuelta (sin sucursal, `23502`; la
  segunda se crea, en una transacción que se descarta). `I-SUC-06` también: deshacer 0013 y volver a aplicarla deja todo igual, que
  es la red para publicar. `I-SUC-51`, que era del candado, se retira.
- [x] En `docs/FARMACIA.md`, la lista para abrir una sucursal: trámite de la DNIT, respaldo, revisar quién es administrador o tiene
  `usuarios.administrar` (con una sola podía dar cualquier rol), establecimiento y numeración, crearla, usuarios, activarla, primer
  ingreso, factura de prueba. Corregir ahí mismo §6 («Todas facturan con el mismo punto de expedición»).
- [x] En `DEPLOYMENT.md`, el servidor para varias: VPN o dominio con HTTPS, su dirección en `SIFEN_HOSTS_PERMITIDOS` (si no, la API
  rechaza a las otras sucursales) y el respaldo diario.
- [x] Verificación completa: estándar, `test:e2e`, `sifen:tipos`, `sifen:prueba`, `sifen:prueba:next`, `sifen:verificar-parches`, `build`.
- [x] Commit: «Permitir más de una sucursal».
- [x] Publicar, con el visto bueno del usuario: respaldo con `pg_dump`, `pos:migrar`, código, y comprobar una venta **antes** de crear la
  segunda. Hasta ahí se deshace con `deshacer_0013.sql`.

**Está terminado cuando** un usuario de Norte con todos los permisos menos los de sucursales recorre todas las rutas con datos de
Centro sin obtener ninguno; con «ver todas» los ve y no puede cambiar nada; y una farmacia con una sola sucursal sigue como hoy.

## 15. Riesgos

| Riesgo | Qué se hace |
|---|---|
| Aplicar 0012 a una base con años de movimientos: agregar la columna es inmediato, pero los índices y las claves foráneas leen las tablas enteras y frenan las ventas mientras tanto | Con la farmacia cerrada, y antes medirlo en una copia restaurada del respaldo |
| Dos sucursales venden el mismo producto a la vez y se esperan | El bloqueo del artículo sigue siendo de la empresa y dura lo que la venta. Con pocas sucursales no se nota; si pesa, se pasa a un bloqueo por sucursal y artículo |
| Facturas de un establecimiento que no es de ninguna sucursal | Las ve solo quien ve todas |
| La migración 0013 se aplica antes de tiempo, con código que todavía no escribe la sucursal | No se vende: por eso queda en `pendientes/`, que el migrador no lee, hasta M20 |

## 16. Para después

Cada uno es un plan propio y ninguno obliga a rehacer lo anterior.

- **Traspasos:** enviar en una y recibir en la otra, con mercadería en camino, dos asientos en el libro si es controlado y nota de
  remisión electrónica (tipo 7: la base la admite, falta que el motor la emita).
- Precios y stock mínimo por sucursal.
- Ver la cantidad que hay en otras sucursales, con su propio permiso.
- Devolver en otra sucursal.
- Retirar un lote en todas las sucursales de una vez, cuando DINAVISA ordena un retiro del mercado.
- Comparar ventas entre sucursales en «Facturación».
- Rol distinto en cada sucursal; punto de expedición por caja.

---

## Anexo A · SQL probado

### A.1 `db/pos/0012_sucursales.sql`

```sql
CREATE TABLE pos.sucursales (
    id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre           text NOT NULL,
    establecimiento  text,                    -- con qué factura · NULL = el de «Emisión por defecto»
    punto            text,
    activa           boolean NOT NULL DEFAULT true,
    creada_por       integer REFERENCES sifen.usuarios (id),
    creada_en        timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT sucursales_nombre_largo CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 60),
    CONSTRAINT sucursales_emision_completa CHECK ((establecimiento IS NULL) = (punto IS NULL)),
    CONSTRAINT sucursales_emision FOREIGN KEY (establecimiento, punto) REFERENCES sifen.puntos_expedicion (establecimiento, codigo)
);
CREATE UNIQUE INDEX sucursales_nombre_unico ON pos.sucursales (pos.normalizar(btrim(nombre)));
CREATE UNIQUE INDEX sucursales_establecimiento_unico ON pos.sucursales (establecimiento) WHERE establecimiento IS NOT NULL;
-- Hasta 0013 hay una sola: los índices de antes todavía impiden repetir en otra un lote, un folio o una caja.
CREATE UNIQUE INDEX sucursales_una_sola ON pos.sucursales ((true));
INSERT INTO pos.sucursales (nombre) VALUES ('Casa central');

CREATE TABLE pos.usuario_sucursales (
    usuario_id   integer NOT NULL REFERENCES sifen.usuarios (id) ON DELETE CASCADE,
    sucursal_id  integer NOT NULL REFERENCES pos.sucursales (id),
    PRIMARY KEY (usuario_id, sucursal_id)
);
CREATE INDEX usuario_sucursales_sucursal_idx ON pos.usuario_sucursales (sucursal_id);
INSERT INTO pos.usuario_sucursales (usuario_id, sucursal_id) SELECT id, 1 FROM sifen.usuarios;

-- Esta línea, igual, en: lotes, ingresos, movimientos_stock, libro_controlados, ventas, devoluciones, cajas,
-- movimientos_caja y autorizaciones. No reescribe la tabla ni dispara los triggers de solo agregar.
ALTER TABLE pos.lotes ADD COLUMN sucursal_id integer NOT NULL DEFAULT 1 REFERENCES pos.sucursales (id);
-- La bitácora admite NULL = de la empresa (usuarios, catálogo, ajustes). Lo que no lo diga, hasta 0013, es de la 1.
ALTER TABLE pos.bitacora ADD COLUMN sucursal_id integer DEFAULT 1 REFERENCES pos.sucursales (id);

-- Un movimiento es de la sucursal de su lote, de su venta, de su ingreso, de su devolución y de su caja.
ALTER TABLE pos.lotes        ADD CONSTRAINT lotes_id_y_sucursal        UNIQUE (id, sucursal_id);
ALTER TABLE pos.ingresos     ADD CONSTRAINT ingresos_id_y_sucursal     UNIQUE (id, sucursal_id);
ALTER TABLE pos.ventas       ADD CONSTRAINT ventas_id_y_sucursal       UNIQUE (id, sucursal_id);
ALTER TABLE pos.devoluciones ADD CONSTRAINT devoluciones_id_y_sucursal UNIQUE (id, sucursal_id);
ALTER TABLE pos.cajas        ADD CONSTRAINT cajas_id_y_sucursal        UNIQUE (id, sucursal_id);
ALTER TABLE pos.movimientos_stock
    ADD CONSTRAINT movimientos_lote_sucursal FOREIGN KEY (lote_id, sucursal_id) REFERENCES pos.lotes (id, sucursal_id),
    ADD CONSTRAINT movimientos_venta_sucursal FOREIGN KEY (venta_id, sucursal_id) REFERENCES pos.ventas (id, sucursal_id),
    ADD CONSTRAINT movimientos_ingreso_sucursal FOREIGN KEY (ingreso_id, sucursal_id) REFERENCES pos.ingresos (id, sucursal_id),
    ADD CONSTRAINT movimientos_devolucion_sucursal FOREIGN KEY (devolucion_id, sucursal_id) REFERENCES pos.devoluciones (id, sucursal_id);
ALTER TABLE pos.libro_controlados
    ADD CONSTRAINT libro_lote_sucursal FOREIGN KEY (lote_id, sucursal_id) REFERENCES pos.lotes (id, sucursal_id);
ALTER TABLE pos.ventas
    ADD CONSTRAINT ventas_anulacion_caja_sucursal FOREIGN KEY (anulacion_caja_id, sucursal_id) REFERENCES pos.cajas (id, sucursal_id);
ALTER TABLE pos.devoluciones
    ADD CONSTRAINT devoluciones_venta_sucursal FOREIGN KEY (venta_id, sucursal_id) REFERENCES pos.ventas (id, sucursal_id),
    ADD CONSTRAINT devoluciones_caja_sucursal FOREIGN KEY (caja_id, sucursal_id) REFERENCES pos.cajas (id, sucursal_id);
ALTER TABLE pos.movimientos_caja
    ADD CONSTRAINT movimientos_caja_caja_sucursal FOREIGN KEY (caja_id, sucursal_id) REFERENCES pos.cajas (id, sucursal_id),
    ADD CONSTRAINT movimientos_caja_venta_sucursal FOREIGN KEY (venta_id, sucursal_id) REFERENCES pos.ventas (id, sucursal_id);

-- Lo que no se repite en la empresa no se repite en la sucursal. Los índices de antes conviven hasta 0013.
CREATE UNIQUE INDEX lotes_numero_por_sucursal ON pos.lotes (sucursal_id, articulo_id, numero);
CREATE UNIQUE INDEX lotes_generico_por_sucursal ON pos.lotes (sucursal_id, articulo_id) WHERE es_generico;
CREATE UNIQUE INDEX libro_folio_por_sucursal ON pos.libro_controlados (sucursal_id, articulo_id, folio);
CREATE UNIQUE INDEX cajas_nombre_por_sucursal ON pos.cajas (sucursal_id, pos.normalizar(btrim(nombre)));
CREATE INDEX ventas_sucursal_idx ON pos.ventas (sucursal_id, id DESC);
CREATE INDEX movimientos_sucursal_idx ON pos.movimientos_stock (sucursal_id, id DESC);

-- Como pos.v_stock_articulos (que sigue siendo el total de la empresa), con una fila por sucursal y artículo.
CREATE VIEW pos.v_stock_sucursales AS
SELECT s.id AS sucursal_id, a.id AS articulo_id,
       coalesce(sum(l.saldo), 0)::integer AS saldo_total,
       coalesce(sum(l.saldo) FILTER (WHERE l.estado = 'disponible'
           AND (l.vencimiento IS NULL OR l.vencimiento >= pos.hoy())), 0)::integer AS saldo_vendible,
       min(l.vencimiento) FILTER (WHERE l.saldo > 0 AND l.estado = 'disponible'
           AND l.vencimiento >= pos.hoy()) AS proximo_vencimiento
FROM pos.sucursales s
CROSS JOIN pos.articulos a
LEFT JOIN pos.lotes l ON l.articulo_id = a.id AND l.sucursal_id = s.id
GROUP BY s.id, a.id;

INSERT INTO pos.permisos (codigo, modulo, descripcion) VALUES
    ('sucursales.ver_todas', 'sucursales', 'Ver los datos de todas las sucursales, no solo de las asignadas'),
    ('sucursales.administrar', 'sucursales', 'Crear y editar sucursales y elegir en cuáles trabaja cada usuario');
INSERT INTO pos.rol_permisos (rol_id, permiso) SELECT id, 'sucursales.ver_todas' FROM pos.roles WHERE codigo = 'auditor';
```

Y las funciones de `0005_inventario.sql`, copiadas enteras con `CREATE OR REPLACE` y este único cambio. `pos.hash_libro` no cambia.

```diff
 pos.lotes_proteger(), después de los controles de hoy al actualizar:
+    IF NEW.sucursal_id <> OLD.sucursal_id THEN
+        RAISE EXCEPTION 'Un lote no cambia de sucursal' USING ERRCODE = 'check_violation';
+    END IF;

 pos.registrar_movimiento(…), con la misma firma:
-    SELECT coalesce(sum(saldo), 0)::integer INTO v_saldo_art FROM pos.lotes WHERE articulo_id = v_articulo_id;
+    SELECT coalesce(sum(saldo), 0)::integer INTO v_saldo_art
+      FROM pos.lotes WHERE articulo_id = v_articulo_id AND sucursal_id = v_lote.sucursal_id;
-          FROM pos.libro_controlados WHERE articulo_id = v_articulo_id ORDER BY folio DESC LIMIT 1;
+          FROM pos.libro_controlados WHERE articulo_id = v_articulo_id AND sucursal_id = v_lote.sucursal_id
+         ORDER BY folio DESC LIMIT 1;
 y en sus dos INSERT (movimientos_stock y libro_controlados), la columna sucursal_id con v_lote.sucursal_id.

 pos.verificar_libro(p_sucursal_id integer, p_articulo_id integer): nueva, la de hoy con sus dos consultas por sucursal:
-    FOR r IN SELECT * FROM pos.libro_controlados l WHERE l.articulo_id = p_articulo_id ORDER BY l.folio LOOP
+    FOR r IN SELECT * FROM pos.libro_controlados l
+              WHERE l.sucursal_id = p_sucursal_id AND l.articulo_id = p_articulo_id ORDER BY l.folio LOOP
-    IF v_saldo <> (SELECT coalesce(sum(saldo), 0) FROM pos.lotes WHERE articulo_id = p_articulo_id) THEN
+    IF v_saldo <> (SELECT coalesce(sum(saldo), 0) FROM pos.lotes WHERE sucursal_id = p_sucursal_id AND articulo_id = p_articulo_id) THEN

 pos.verificar_libro(p_articulo_id integer): queda para el código ya publicado y recorre la nueva en todas:
+    RETURN QUERY SELECT v.folio_con_problema, v.problema
+                   FROM pos.sucursales s CROSS JOIN LATERAL pos.verificar_libro(s.id, p_articulo_id) v ORDER BY s.id;
```

### A.2 `db/pos/pendientes/0013_varias_sucursales.sql`

```sql
DROP INDEX pos.sucursales_una_sola;
ALTER TABLE pos.lotes DROP CONSTRAINT lotes_numero_unico;
DROP INDEX pos.lotes_un_generico;
ALTER TABLE pos.libro_controlados DROP CONSTRAINT libro_folio_unico;
DROP INDEX pos.cajas_nombre_unico;
-- Esta línea, igual, en las diez tablas de A.1: olvidarse de la sucursal pasa a ser un error (en la bitácora, NULL).
ALTER TABLE pos.lotes ALTER COLUMN sucursal_id DROP DEFAULT;
-- Con una sola nadie necesita tenerla asignada; con dos, sí.
INSERT INTO pos.usuario_sucursales (usuario_id, sucursal_id)
SELECT u.id, 1 FROM sifen.usuarios u WHERE NOT EXISTS (SELECT 1 FROM pos.usuario_sucursales x WHERE x.usuario_id = u.id);
```

`deshacer_0013.sql` hace lo inverso (los cinco índices, los diez `SET DEFAULT 1` y borrar la fila `0013` de
`pos.schema_migraciones`), y antes corta con «Ya hay más de una sucursal: para volver atrás hace falta el respaldo» si
`(SELECT count(*) FROM pos.sucursales) > 1`.

## Anexo B · Qué se probó y qué no

Probado el 2026-12-31 sobre el código de `d2ac8eb`, en una copia fuera del proyecto y con bases temporales.

| Qué | Resultado |
|---|---|
| Código de hoy, sin cambios, sobre 0012: pruebas de datos | 373 de 374. Falla solo I-MIG-02, que compara la lista de permisos |
| Código de hoy, sin cambios, sobre 0012: E2E | 85 de 85 |
| Lo que deja M01 (0012 y las dos constantes en `catalogo-permisos.ts`) | 374 de 374; `tsc` sin errores; E2E 85 de 85 |
| 0012 sobre una base con ventas, un controlado, una anulación, una devolución y un arqueo | Menos de 1 segundo. Las 15 tablas quedan iguales salvo la columna nueva; el libro, íntegro; se sigue vendiendo |
| Crear la segunda sucursal antes de 0013 | La base lo rechaza |
| 0013 y después `deshacer_0013.sql`, con una sola | El esquema queda idéntico al de 0012 y el código de hoy vuelve a vender |
| Código de hoy con 0013 aplicada, una sola sucursal | No puede vender, anular, ingresar, ni crear cajas o productos sin control de lote |
| Dos sucursales después de 0013 | Mismo lote y misma «Caja 1» en las dos; stock, folios y libros separados e íntegros |
| Mezclar dos sucursales en una operación, u olvidarse de decir cuál (cinco casos) | La base rechaza los cinco |
| `deshacer_0013.sql` con dos sucursales | Se niega |
| Factura con el establecimiento 002, en el simulador | Sale `002-001-0000001`, con la dirección de Norte, aprobada |
| Su nota de crédito, con el código de hoy | Sale `001-001-0000002`: es lo que corrige M13 |
| Lista de 50 productos con 5.000 artículos, 60.000 lotes y 3 sucursales | 42 ms con la vista nueva; 116 ms con la de hoy |

Al terminar de programarlo, el 2027-01-01, sobre la rama y también con bases temporales:

| Qué | Resultado |
|---|---|
| Los mismos 182 pedidos contra el programa publicado y contra el nuevo, con una sola sucursal | Los mismos códigos, textos y números. El nuevo manda algunos campos más y los dos permisos nuevos |
| Ensayo de la publicación: programa publicado, respaldo, 0012 y 0013, programa nuevo, `deshacer_0013.sql`, programa publicado y migrar de nuevo | Se vendió en cada paso |
| Copia de la base de la demo: el programa publicado con 0012, el nuevo solo con 0012 y el nuevo con 0013, aplicadas con el servidor andando | Un turno de caja entero en cada paso, sin errores. 0012 agrega filas en tres tablas y crea dos; 0013 no toca datos |
| Un día dejado a medias con el programa publicado (caja abierta, factura sin contestar, una anulación y una devolución pendientes) y migrado | 98 consultas comparadas antes y después: lo mismo, con esos campos de más. Lo pendiente se terminó y las sesiones abiertas siguieron |
| 0012 y 0013 sobre una base inventada de cinco años: 550.000 ventas, 1.160.000 movimientos de stock, 600.000 renglones de bitácora | 4 segundos las dos |
| Las listas sobre esa base, con una sola sucursal | Parecidas a las de hoy. La que más cambia es el Kardex: de 101 a 156 ms |
| La misma venta, el mismo ingreso o el mismo movimiento de caja mandado a la vez desde las dos sucursales (55 veces) | Queda uno solo, y el otro dice en cuál quedó |
| Lo que contesta cada ruta a alguien de Norte con los datos de Centro y sin ellos | Cambiaban dos números, ya corregidos: los usuarios de cada rol y los documentos en error de la salud del sistema. Ahora lo compara una prueba (I-SUC-59) |
| 50 comprobaciones del programa rotas a propósito, de a una | Las pruebas atraparon 48. Para las otras dos (quién puede firmar y el saldo inicial del libro) se agregó la suya |

Lo que encontró la revisión final de toda la rama, ya corregido:

- Un encargado de Norte podía cambiarle la clave a alguien que también trabaja en Centro, y entrar a Centro con su cuenta (I-SUC-55).
- La lista de roles y la salud del sistema contaban lo de todas las sucursales (I-SUC-57 e I-SUC-58).
- La bitácora de una receta repetida daba el número de la venta de la otra sucursal (I-SUC-56).
- Se podía cerrar una sucursal con facturas que SIFEN todavía no había contestado (I-SUC-53).
- Si a alguien le sacaban la sucursal con la pantalla abierta, la pantalla repetía los mismos pedidos sin parar (E2E-SUC-04).
- Un ingreso, un ajuste o una caja nueva que se guardaba justo mientras se cerraba su sucursal quedaba en la cerrada, sin aviso
  (I-SUC-60).
- `DEPLOYMENT.md` dejaba el respaldo de la base en una carpeta que se sube al repositorio, no decía parar el servidor y compilaba
  después de migrar.
- Con los comandos enteros fallaban una prueba de datos (I-SUC-48) y dos de pantalla (E2E-COMP-01 y E2E-FEFO-02), que se chocaban con
  otras. Se corrían repartidas en varias bases y no se veía. El programa estaba bien.

**No se probó:** SIFEN real, una base verdadera con años de movimientos, varias sucursales vendiendo a la vez contra un servidor remoto, ni
el ticket en papel de 80 mm.

## Anexo C · Decisiones tomadas al programarlo

Lo que el plan no decía, o decía de otra forma, y cómo se resolvió. La última columna es lo que cuesta si no convence; «—», nada.

| Tarea | Qué se decidió | Por qué | Si no convence |
|---|---|---|---|
| M02 | El 002 se carga con una función nueva en lib/sifen/pruebas/configurar.ts (no estaba en la lista de archivos) | Reusa los pedidos de configurarSifenPrueba en vez de copiarlos | — |
| M02 | fixtures suma ventaCargada() (venta por SQL) | La piden I-SUC-05 y I-SUC-30, y con 0013 no se puede vender hasta M11 | — |
| M04 | rutas-protegidas.test.ts no se tocó | No tiene lista de carpetas: descubre los módulos por las rutas | — |
| M04 | actorDeProceso sin sucursal elige primero una donde el usuario trabaja y recién después la primera activa | A un regente con «ver todas» asignado a Norte lo paraba en Centro, donde no puede operar | Solo guiones y pruebas |
| M04 | El ingreso y el cambio de clave también contestan en qué sucursal queda la sesión (lib/auth/rutas.ts, no estaba en la lista) | Si no, decían «falta elegir» aunque la terminal ya la tuviera | — |
| M05 | «salvo que sea administrador» se leyó como «salvo que vea todas» (ver_todas o administrar) | La sección 3 pide un auditor que ve todas y no trabaja en ninguna | Si está mal, a un auditor habría que asignarle alguna |
| M05 | Los límites (no dar lo que no tiene, no tocar a quien puede más) valen para todo el que no administra las sucursales, también si ve todas | Si no, un gerente con «ver todas» entra con la clave de un administrador y se saltea la regla | Un gerente no puede dar permisos que no tiene |
| M05 | Quien no administra las sucursales no agrega ni quita aquellas donde no trabaja (el plan decía «no quita las que no ve») | Cubre también una cerrada y a quien ve todas | — |
| M05 | Las reglas van en lib/auth/limites-usuarios.ts, archivo nuevo | usuarios.ts ya tiene 450 líneas | — |
| M07 | Las pruebas reciben quien pide en `u.actor` (crearUsuarioConRol) y la única sucursal en CASA_CENTRAL | El plan pedía cambiar las llamadas, no decía cómo | Solo pruebas |
| M07 | Crear o editar un producto pide tener elegida la sucursal, aunque el producto sea de la empresa | La respuesta trae su stock | Quien tiene varias la elige antes |
| M08 | El aviso de factura repetida nombra la otra sucursal, el ingreso, la fecha y quién la cargó solo si quien carga ve esa sucursal; si no, «en otra sucursal» | El plan pedía el texto corto para Norte y recibe el alcance | — |
| M08 | Si la factura está en la propia y en otra, el aviso es por la propia | Es la que se puede revisar | — |
| M09 | Una sucursal cerrada no avisa stock bajo | No repone | Si se la quiere ver igual, es una condición en la consulta |
| M09 | Con varias sucursales, el CSV del libro suma una primera columna «sucursal» y la nombra en el archivo | Un archivo suelto tiene que decir de cuál es | — |
| M09 | exportarLibro conserva usuarioId e ip además de la sucursal (el plan solo nombra la sucursal) | La bitácora los necesita | — |
| M10 | cajasPara acepta además qué sucursales listar (GET /api/cajas?sucursal=, como dice §10); sin decirlas, las de la actual | El filtro de los arqueos de M19 lo necesita | — |
| M10 | ArqueoDetalle también suma `sucursal` (el plan lo pide solo en ArqueoResumen) | El impreso y el detalle la nombran | — |
| M10 | La clave de un ingreso o retiro manual que ya quedó anotado en otra sucursal contesta CONFLICTO con `enCual`, igual que los ingresos de mercadería | El plan no lo decía | — |
| M11 | La firma de un regente que no trabaja ahí contesta «Quien autoriza no trabaja en esta sucursal» y queda en la bitácora con motivo otra_sucursal | El plan no daba el texto | — |
| M11 | El cobro repetido en otra sucursal da el número de la venta también a quien no la ve | El plan lo pide y es un número interno, sin datos | Si molesta, se saca del texto |
| M11 | La bitácora de una receta repetida guarda los números de las ventas anteriores aunque sean de otra sucursal. **Cambió en la revisión final:** los de otra sucursal ya no se guardan | Es para el auditor | — |
| M12 | En una venta de otra sucursal «Anular» y «Devolver» llegan negados siempre con el texto de la sucursal, también si la venta ya estaba anulada | El plan lo dice así y es lo que le importa a quien no puede tocarla | Se ve un motivo menos preciso en una venta ya anulada de otra sucursal |
| M13 | La nota de crédito del POS sale con la emisión de HOY de la sucursal que vendió (emisionDe), no con la de la factura como dice el plan | Regla 1: una farmacia con una sola sucursal que se mudó y dio de baja su establecimiento viejo puede seguir devolviendo facturas viejas, como hoy; con varias es lo mismo, porque sucursal y establecimiento van uno a uno | Si a una sucursal se le cambia el establecimiento, la nota sale con el nuevo |
| M13 | valoresEmisionDe (la nota de crédito de la API del motor) cae en la «Emisión por defecto» si el establecimiento o el punto de la factura ya no están activos | Lo mismo que hoy | — |
| M13 | servicios/documentos.ts pasa a ADAPTADO con el hash del original calculado deshaciendo el cambio de los imports (BackendApp no está en esta PC) | El método se verificó con las dos copias puras del historial (kude/kude.ts y rutas/documentos.ts) | Si el hash no fuera el del original, sifen:comparar-origen avisaría de más |
| M14 | La puerta toma la ruta del propio enrutador (req.ruta) y no de su lectura de req.path, como decía el plan | Así no puede clasificar un pedido distinto del que atiende la ruta | — |
| M14 | ?establecimiento= también se acepta con una sola sucursal (filtra) | La pantalla «Factura electrónica» pide siempre «todos»; antes era un 400 y ninguna pantalla lo mandaba | — |
| M14 | Con límite, GET /configuracion deja en blanco «Emisión por defecto» si es de otra sucursal | El plan solo pide que no nombre el 001 | Quien no ve todas ve esos campos vacíos |
| M14 | Numeraciones, huecos y configuración se filtran en la ruta, no en la consulta | Así servicios/configuracion.ts sigue siendo copia pura | Se calculan huecos de todas y se descartan |
| M14 | Quien ve todas recibe por defecto la configuración de la sucursal actual; «Factura electrónica» pide «todos» | Como en las demás pantallas, por defecto se ve donde se está | — |
| M14 | Los documentos de un establecimiento que no es de ninguna sucursal los ve solo quien ve todas y nadie los toca por la API | Es lo que dice el plan (opera = el único donde puede cancelar) | Con varias sucursales, una factura vieja de un establecimiento sin sucursal no se cancela por la API; la venta se anula desde el Historial |
| M14 | El usuario «todos los permisos menos los de sucursales» de las pruebas es un regente con excepciones | Al administrador no se le puede sacar nada | — |
| M15 | Lo que es de toda la empresa sale en la bitácora solo cuando quien ve todas pide «todas»; por defecto se ve la sucursal actual, como en las demás listas | El plan no dice cuándo | Para ver quién cambió un permiso hay que elegir «Todas las sucursales» |
| M15 | El aviso aceptado al ingresar mercadería (comprobante repetido) se guarda sin nombrar la otra sucursal (soloLaActual) | La bitácora la lee quien quizás no la ve | Quien ve todas lee «en otra sucursal» y no cuál; una consulta más, solo cuando hay avisos |
| M16 | matriz-acceso.test.ts y consultas-sucursal.test.ts no se tocaron | La matriz ya pasa `alcance` desde M14 y PENDIENTES ya estaba vacío | — |
| M16 | Quien ve todas recibe 200 al editar cuentas de usuario (no 403) | Las cuentas son de la empresa (M05) | Alguien con usuarios.administrar + ver_todas edita cuentas de otra sucursal que puedan igual o menos que él |
| M16 | Tres listas sin control positivo en esta prueba (farmacia/verificar, documentos/resumen, numeracion/huecos) | Lo tienen I-SUC-26 y I-SUC-43 | — |
| M17 | leerCarrito devuelve la sucursal de la venta guardada en lugar de recibirla como tercer parámetro | La pantalla necesita saber en cuál quedó para ofrecer volver | — |
| M17 | useSesion().sucursal nunca es null (sin sucursal la pantalla no se dibuja) y queda fija mientras la página está abierta | router.refresh() la cambiaba por la que eligió otra pestaña | — |
| M17 | La pregunta por la venta sin cobrar está adentro del diálogo y no es un window.confirm; al cambiar, la venta queda guardada en su sucursal | El plan no dice cómo preguntar | — |
| M17 | Con un cobro en duda y el carrito VACÍO sí se puede cambiar de sucursal (el plan decía «no deja») | Ahí ya no hay nada para confirmar, y en la otra se sigue avisando | Alguien puede descartar el aviso sin mirar «Ventas» |
| M17 | Se quitó fetchPos de lib/api-cliente.ts | No lo usaba nadie desde T56 y habría que haberle agregado la cabecera | — |
| M17 | app/page.tsx no se tocó, aunque el plan lo nombra | Ya le llega el alcance por la sesión (M04) | — |
| M18 | La administración va en lib/sucursales/administrar.ts y no en sucursales.ts como dice el plan | Ese lo carga cada pedido y arrastraría el motor SIFEN a todas las rutas | — |
| M18 | GET /api/sucursales devuelve también los puntos de expedición libres | Quien administra sucursales puede no tener facturacion_electronica.ver | Esa persona ve códigos y nombres de establecimientos |
| M18 | La «Caja 1» de una sucursal nueva no va aparte en la bitácora | Nace con ella y la entrada de la sucursal alcanza | Quien busque caja.crear no la encuentra |
| M18 | Para cerrar una sucursal tampoco puede quedar plata esperando el próximo arqueo | Cerrada no se abre más su caja y no entraría en ninguno | Hay que abrir y cerrar la caja una vez más antes de cerrarla |
| M18 | Los faltantes son oraciones completas, se calculan también para las activas y «alguien trabaje ahí» se pide solo mientras está cerrada | A una activa se le puede ir el último usuario sin que deje de servir | Una activa sin usuarios no avisa |
| M18 | Se exige numeración de factura y de nota de crédito aunque se venda con comprobante interno (literal del plan) | Se puede pasar a facturar en cualquier momento | Quien no factura igual tiene que cargarla para abrir otra |
| M18 | abrirCaja vuelve a mirar, con la caja trabada, que la sucursal siga activa | Entre que se cierra y que alguien abre podía quedar una caja abierta en una cerrada | — |
| M18 | Activar también completa los «S/L» de los productos que no controlan lote | Los creados mientras estaba cerrada no lo tenían | — |
| M18 | «Activar» queda habilitado aunque falte algo (contesta el servidor y la lista se refresca) y «Cerrar» no se ofrece en la única activa | Lo que falta pudo completarse en otra pantalla | Un clic de más |
| M18 | En «Usuarios» solo se toca la excepción sucursales.ver_todas y no se guarda lo que ya da el rol | Si después cambia el rol, la excepción guardada taparía el cambio | — |
| M19 | La columna «Sucursal» sale solo con «Todas» (el plan la pide siempre que se vea más de una) | Con una elegida, el nombre se repetiría en cada renglón y el filtro ya lo dice | — |
| M19 | A quien trabaja en varias pero no ve todas, la última opción del filtro le dice «Todas las tuyas» | «Todas» le diría algo que no es | — |
| M19 | Los diálogos de abrir la caja, ingreso y retiro de efectivo no nombran la sucursal; sí el ingreso de mercadería, el ajuste y el cierre | Son los que pide el plan, y el encabezado la dice siempre | — |
| M19 | El filtro por caja se oculta con «Todas» | Los nombres de las cajas se repiten entre sucursales | Para buscar los arqueos de una caja hay que elegir antes su sucursal |
| M19 | El aviso de solo lectura va sin botón «Cambiar de sucursal» cuando cambiar no serviría | Llevaría a otra donde tampoco trabaja | — |
| M19 | A quien no ve todas las sucursales se le quita el botón de la seguridad del motor y el de la identidad del negocio, con el motivo | El servidor ya se lo negaba (M14) y el botón fallaba | — |
| M19 | «Ajustes del POS», el logo y «Ticket y KuDE» siguen el permiso de siempre y solo dicen que valen para todas | Es lo que pide el plan | Alguien de una sola sucursal con ajustes.editar o comprobantes.configurar cambia lo de todas |
| M19 | La campana cuenta las alertas de la sucursal en la que se está, aunque la lista muestre otra | Es donde se puede hacer algo | Quien ve todas mira las demás con el filtro |
| M19 | El selector del filtro mide 190 px como mucho | Con un nombre largo empujaba los demás filtros a otro renglón | El nombre se lee entero recién al desplegarlo |
| M20 | Se quitó del programa la pregunta de si la base admite varias sucursales (admiteVarias/puedeCrear) | El tope ya no existe después de 0013 | El programa nuevo sobre una base que quedó en 0012 contestaría un conflicto genérico al crear la segunda |
| M20 | I-SUC-51 se retira, como dice el plan, y su segunda mitad (con una sola nada cambia al administrarla) queda como I-SUC-54 | La primera era del tope | — |
| M20 | docs/SIFEN.md no se tocó aunque el plan lo nombra | Ya hablaba de las sucursales desde M13 y M14 | — |
| M20 | Además de lo que pide el plan se hizo un ensayo de la publicación en una base propia (programa publicado → respaldo → 0012 y 0013 → programa nuevo → deshacer → programa publicado → migrar de nuevo) | Es lo que se va a hacer en la base del usuario | — |
| M20 | El paso «Publicar» se hizo aparte, el 2027-01-01: 0012 antes de subir el programa y 0013 cuando el nuevo ya contestaba | Pedía el visto bueno del usuario (decisión 9). 0012 sirve para los dos programas, así que la demo no deja de vender mientras Amplify compila, y si no compila sigue la versión anterior | `pos:migrar` aplica las dos juntas: para separarlas se le pasó a `aplicarMigraciones` una carpeta sin la 0013 |
| Final | En «Usuarios», de alguien que también trabaja en otra sucursal se dice eso, sin decir en cuál | Explica por qué no se lo puede editar desde ahí | Quien administra los usuarios de una se entera de que esa persona trabaja además en otra |
| Final | Quien administra usuarios y ve todas las sucursales puede cambiarle la clave a alguien de cualquiera que pueda lo mismo o menos que él | Las cuentas son de la empresa, alguien tiene que poder devolverle la entrada a un cajero y queda en la bitácora | Con esa clave podría vender, a nombre de otro, en una sucursal donde no trabaja |
| Final | Las facturas que SIFEN rechazó o que no se pudieron enviar no frenan el cierre de una sucursal; las que todavía no contestó, sí | Las primeras ya tienen respuesta y se ven en «Facturación», y una vieja que nadie va a corregir la dejaría sin poder cerrarse | Para corregirlas hay que volver a abrirla |
| Final | Los dos permisos nuevos y la sección «Sucursales» se ven también con una sola | Lo anuncia el plan (§4) y hacen falta para abrir la segunda | Quien administra ve dos casillas que todavía no cambian nada |
| Final | El número interno de la venta es uno solo para toda la empresa | Lo dice el plan (§8) | Por los saltos se puede calcular cuánto venden las demás |
| Final | Los permisos son de la persona y valen igual en todas las sucursales donde trabaja | Es la decisión 5 del plan | Para ser regente en una y cajero en otra hacen falta dos usuarios |
| Final | Un producto o un precio que se cambia desde una sucursal cambia en todas, y el stock mínimo es uno por producto | El catálogo es de la empresa (plan) | Una sucursal nueva arranca con todo en «stock bajo» hasta que se carga la mercadería |
| Final | Los ajustes, el logo, el ticket y el KuDE los cambia quien tiene ese permiso, aunque trabaje en una sola | Son de la empresa, como hoy (plan §10 y M19) | Para que no los cambie hay que sacarle el permiso |
| Final | La receta ya usada y el comprobante de proveedor repetido se avisan aunque hayan sido en otra sucursal | Son las dos excepciones del plan (§3) | Quien trabaja en una se entera de que pasó en otra, sin saber en cuál |
| Final | «Ya existe el usuario X» sale también si es de otra sucursal, y «Quien autoriza no trabaja en esta sucursal», recién con su clave bien escrita | El nombre de usuario es único en la empresa, y quien escribió la clave ya la tenía | Se sabe que ese nombre está tomado |
| Final | Al cambiar el control de lote de un producto se avisa que hay stock «en todas las sucursales» | Sin eso no se entiende por qué no se puede (M07) | Quien trabaja en una sabe que en alguna hay stock |
| Final | Con una sola sucursal, quien administra usuarios sigue pudiendo cambiarle la clave al administrador | Ya era así, y con una sola no cambia nada | Ese permiso conviene darlo solo a alguien de confianza |
| Final | Consultar un RUC o un CDC en la DNIT no mira la sucursal | La pregunta va afuera y no muestra nada de la base | — |
| Final | Al recargar la página se abre la última sucursal elegida, que puede ser la de otra pestaña | Previsto en M17, y el encabezado dice en cuál se está | Hay que mirar el encabezado después de recargar |
| Final | A una sucursal no se le cambia el establecimiento ni se la borra, aunque nunca se haya abierto | De ahí sale de quién es cada factura, y la pantalla lo avisa antes de crearla | Si se elige mal, queda una cerrada de más en la lista y hay que cambiarle el nombre |
| Final | Las entradas y salidas de la gente de una sucursal las ve en la bitácora solo quien ve todas | La sesión es de la empresa, no de un local (M15) | Un auditor de una sola no ve a qué hora entró cada uno |
| Final | Mientras se guarda un cobro, los productos del carrito quedan tomados para toda la empresa | Es lo que evita que dos ventas se traben entre sí (plan) | Dos sucursales que cobran lo mismo a la vez se esperan un instante |
| Final | El límite de 30 ingresos al sistema cada 15 minutos sigue siendo por dirección de internet | Ya era así y alcanza para un cambio de turno | Una sucursal entera que sale a internet con una sola dirección lo comparte |
| Final | El programa publicado no puede migrar una base que ya tiene 0012 | Para volver atrás no hace falta: se corre el guion y se arranca | — |

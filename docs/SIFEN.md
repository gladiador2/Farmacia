# Facturación electrónica SIFEN — guía de Farmacia POS

Esta guía explica cómo está integrada la facturación electrónica de Paraguay (SIFEN, de la SET) en el POS, cómo se
configura, cómo emite la venta y cómo se protege. Para el detalle interno del motor y cómo mantenerlo, ver
[lib/sifen/LEEME.md](../lib/sifen/LEEME.md).

## 1. Qué hay

- **Motor:** `lib/sifen/`, copiado del sistema de facturación `BackendApp` (commit `0dc913c`). Genera el XML del
  documento electrónico (DE), lo firma con el certificado del emisor, agrega el QR con el CSC, lo envía a SIFEN (o al
  simulador), guarda la respuesta y genera el KuDE (PDF A4 o ticket). También hace cancelaciones, inutilizaciones,
  nominaciones y notas de crédito, y lleva la numeración por timbrado, establecimiento y punto de expedición.
- **API:** `/api/sifen/*`, atendida por `app/api/sifen/[...ruta]/route.ts`. Son las mismas rutas que BackendApp sirve
  en `/api/v1`, sin las de usuarios, tokens, auditoría ni el asistente. Cada ruta exige la sesión del POS y un permiso
  (sección 9).
- **Base de datos:** esquema `sifen` dentro de la base `farmacia` (20 tablas: `emisor`, `establecimientos`,
  `puntos_expedicion`, `timbrados`, `numeraciones`, `certificados`, `csc`, `documentos`, `eventos`, `lotes`,
  `configuracion`, etc.). Las migraciones están en `db/sifen/` y se aplican con `corepack pnpm sifen:migrar`.
  Las tablas del POS están en el esquema `pos` (ver [DB-CONNECTION.md](../DB-CONNECTION.md)). La tabla demo
  `public.sifen_document` se retiró en la T56.
- **Puente con el POS:** `lib/sifen/pos-puente.ts` es el único punto de contacto entre la venta (`lib/ventas`) y el
  motor: emite la factura dentro de la transacción de la venta, cancela, inutiliza, nomina y emite notas de crédito.
- **Cola de envío:** `instrumentation.ts` la arranca al iniciar el servidor de Next.js, junto con la consulta de lotes
  y la recuperación de eventos. Los documentos se guardan como `pendiente` y los trabajadores los envían.
- **Cliente para la interfaz:** `lib/sifen-api.ts` (funciones tipadas que llaman a `/api/sifen` con `fetch`). Lo usan
  la pantalla «Factura electrónica» (`components/pos-sifen-settings.tsx`) y el tablero «Facturación».
- **Pruebas:** `corepack pnpm sifen:prueba` (flujo completo con el simulador sobre una base temporal) y
  `corepack pnpm sifen:prueba:next` (lo mismo contra un servidor Next.js real).

Flujo de una venta:

```
POS (POST /api/ventas) ──pos-puente──▶ validar y completar ──▶ XML (xmlgen) ──▶ firma + QR
                                                                                        │
             KuDE (PDF) ◀── aprobado / rechazado ◀── envío a SIFEN (o simulador) ◀── cola (estado «pendiente»)
```

## 2. Puesta en marcha en desarrollo

1. Instalar dependencias (también aplica los parches de `patches/` a las librerías SIFEN):
   `corepack pnpm install`
2. En `.env` (no se versiona), además de `DATABASE_URL`:
   - `SIFEN_CLAVE_CIFRADO`: 32 bytes en base64. Generar con `corepack pnpm sifen:generar-clave`. Cifra el CSC y la
     clave del certificado guardados en la base. **No perderla ni cambiarla**: sin ella hay que volver a cargar el
     certificado y el CSC.
   - `SIFEN_SIMULADO=true`: ningún documento sale de la PC; el simulador aprueba todo.
3. Crear las tablas, en este orden: `corepack pnpm sifen:migrar` y después `corepack pnpm pos:migrar` (el esquema
   `pos` usa `sifen.usuarios`). Con `--verificar`, ninguno cambia nada.
4. Crear el primer administrador: `corepack pnpm pos:crear-admin --usuario admin --nombre "Nombre Apellido"`.
   Imprime una clave temporal una sola vez; al entrar se pide cambiarla.
5. Levantar el POS: `corepack pnpm dev` y comprobar `http://localhost:3000/api/sifen/salud` (es pública).
6. Entrar como administrador y cargar la configuración del emisor en «Factura electrónica» (sección 3).
7. Verificar todo junto: `corepack pnpm sifen:prueba`.

## 3. Configuración (en este orden)

Lo habitual es hacerlo desde la pantalla «Factura electrónica» del POS, con un usuario que tenga
`facturacion_electronica.configurar` (pestañas General, Empresa, Timbrados y numeración, Certificado). Quien solo
tiene `facturacion_electronica.ver` la ve en solo lectura. Por la API, cada pedido lleva la cookie de sesión.

Todas las respuestas tienen la forma `{ "ok": true, "data": ... }` o
`{ "ok": false, "error": { "codigo", "mensaje", "detalles": [{ "ruta", "mensaje" }] } }`.
Cada cambio de configuración responde con la configuración completa (igual que `GET /api/sifen/configuracion`).

| Paso | Ruta | Cuerpo de ejemplo |
|---|---|---|
| 1. Emisor y actividades económicas | `PUT /api/sifen/configuracion/emisor` | `{ "ruc": "80069563-1", "razonSocial": "FARMACIA EJEMPLO S.A.", "nombreFantasia": null, "tipoContribuyente": 2, "tipoRegimen": null, "actividades": [{ "codigo": "47721", "descripcion": "Comercio al por menor de productos farmacéuticos" }] }` |
| 2. Establecimiento | `POST /api/sifen/configuracion/establecimientos` | `{ "codigo": "001", "denominacion": "Casa central", "direccion": "Avda. Mcal. López", "numeroCasa": 123, "ciudad": 1, "telefono": "0981000000", "email": "ventas@farmacia.com.py" }` |
| 3. Punto de expedición | `POST /api/sifen/configuracion/establecimientos/001/puntos` | `{ "codigo": "001", "descripcion": "Caja 1" }` |
| 4. Timbrado | `POST /api/sifen/configuracion/timbrados` | `{ "numero": "80069563", "fechaInicio": "2026-01-01", "fechaFin": null, "ambiente": "test", "observacion": null }` |
| 5. Numeraciones | `POST /api/sifen/configuracion/numeraciones` | `{ "timbradoId": 1, "tipoDocumento": 1, "establecimiento": "001", "punto": "001" }` (repetir con `"tipoDocumento": 5` para notas de crédito; `"ultimoNumero": 1234` continúa una numeración existente) |
| 6. Certificado (.p12) | `POST /api/sifen/configuracion/certificados` | `{ "nombreArchivo": "firma.p12", "archivoBase64": "<contenido del .p12 en base64>", "clave": "<clave del .p12>", "activar": true }` |
| 7. CSC (solo producción) | `PUT /api/sifen/configuracion/timbrados/{id}/csc` o `PUT /api/sifen/configuracion/csc/prod` | `{ "idCsc": "0001", "csc": "<CSC entregado por la SET>" }` |
| 8. Ajustes | `PUT /api/sifen/configuracion/sifen`, `/emision`, `/kude`, `/lotes`, `/correo`, `/seguridad` | p. ej. `{ "ambiente": "test", "modoEnvio": "sincrono" }` |

Notas:

- **Ciudad:** códigos del catálogo de SIFEN: `GET /api/sifen/catalogos/ciudades?q=asuncion` (también `departamentos`,
  `distritos?departamento=1`, `unidades-medida`, `motivos-nota-credito`, `formas-pago`, etc.). Departamento y distrito
  se deducen de la ciudad.
- **Ambiente de pruebas de SIFEN (`test`):** el timbrado debe ser el RUC del emisor sin dígito verificador, completado
  con ceros hasta 8 dígitos (RUC `80069563-1` → timbrado `80069563`). El CSC es el genérico de pruebas (id `0001`) y
  no hace falta cargarlo. En `test`, el motor pone como razón social del emisor el texto que exige SIFEN
  («DE generado en ambiente de prueba - sin valor comercial ni fiscal»).
- **Numeración:** cada documento toma el siguiente número de su numeración dentro de una transacción
  (`SELECT ... FOR UPDATE`): no hay saltos ni repetidos aunque se emita desde varias cajas. Los números que no se usen
  (por ejemplo, un documento en `error` que no se va a reenviar) se inutilizan con `POST /api/sifen/inutilizaciones`.
  `GET /api/sifen/numeracion/huecos` muestra los huecos.
- **Sucursales:** cada una factura con su propio establecimiento y su punto, así que los pasos 2, 3 y 5 se repiten para cada
  una (el 5, una vez para facturas y otra para notas de crédito). Recién con eso se la puede activar en «Sucursales»
  ([docs/FARMACIA.md](./FARMACIA.md) §13). Con una sola se usa «Emisión por defecto»; al agregar la segunda, la primera se queda con
  ese establecimiento y ese punto, y «Emisión por defecto» vale solo para lo que se emite a mano. La configuración es de toda la
  empresa: la cambia quien ve todas las sucursales.
- **Dejar de usar un establecimiento o un punto:** en la pestaña «Empresa», «Desactivar»; se vuelve a activar desde el mismo lugar. Con uno
  inactivo no se factura: la venta se rechaza antes de cobrar y el aviso dice cuál es. Lo ya emitido no cambia. Por la API es
  `PUT /api/sifen/configuracion/establecimientos/{codigo}` con `"activo": false`, y reemplaza todos sus datos: hay que mandar también los
  que no cambian.
- **Producción:** `PUT /api/sifen/configuracion/sifen` con `{ "ambiente": "prod", "modoEnvio": "sincrono",
  "confirmarProduccion": true }`. El sistema rechaza el cambio (código `CONFLICTO`, con la lista de faltantes) si no
  hay certificado activo y vigente del mismo RUC que el emisor, CSC de producción, o una numeración de factura con un
  timbrado de producción vigente, o si `SIFEN_SIMULADO=true`.

## 4. Emitir desde el POS

Cobrar una venta (`POST /api/ventas`, `lib/ventas/crear-venta.ts`) emite la factura **dentro de la misma transacción**
cuando el ajuste `ventas.emitirFactura` está activo (por defecto, sí): la venta y su documento se confirman juntos.
Con el ajuste apagado sale un comprobante interno «SIN VALOR FISCAL», útil durante la puesta en marcha. La pantalla de
venta no llama a `/api/sifen`: arma el pedido de venta y el servidor decide precios, impuestos, lotes y permisos.

### 4.1 JSON mínimo de una venta

El puente (`lib/ventas/documento-sifen.ts`, `ventaADocumentoMinimo`) traduce cada venta a este JSON, el mismo que
acepta `POST /api/sifen/documentos`:

```json
{
  "referencia": "V-123",
  "cliente": { "ruc": "80069563", "nombre": "CLIENTE EJEMPLO S.A." },
  "pagos": [{ "tipo": "efectivo", "monto": 113000 }],
  "items": [
    { "codigo": "PARA-500-CJ20", "descripcion": "Paracetamol 500 mg Caja x 20", "cantidad": 1, "precioUnitario": 18000,
      "iva": 10, "ivaTipo": 1, "unidadMedida": 77, "lote": "PA-2029", "vencimiento": "2029-12-31" },
    { "codigo": "INSU-100-FR", "descripcion": "Insulina humana NPH 100 UI/ml Frasco 10 ml", "cantidad": 1,
      "precioUnitario": 95000, "iva": 5, "ivaTipo": 1, "lote": "IN-2027", "vencimiento": "2027-04-30" }
  ]
}
```

- `referencia`: identificador único de la venta (letras, números, `.`, `_`, `-`, `/`; hasta 64). La venta usa
  `V-<id>` y la devolución `D-<id>`. Hace el pedido **idempotente**: si se repite, devuelve el mismo documento con
  `yaExistia: true` en lugar de emitir otro.
- `cliente`: opcional. Sin cliente, la factura es **innominada** («Sin Nombre»). Con `ruc` (el dígito verificador se
  calcula solo) o con `documento` (cédula: `{ "documento": "1234567", "nombre": "JUAN PEREZ" }`).
- `items[].precioUnitario`: precio **con IVA incluido**, en guaraníes. `iva`: 10, 5 o 0 (exento). El motor calcula
  bases imponibles, IVA y totales con las reglas de SIFEN. Con `emision.redondeoSedeco` (activo por defecto) el total baja
  al múltiplo de 50 Gs. y la diferencia va en `dRedon`; la venta cobra ese mismo total (`lib/ventas/redondeo.ts`).
- `items[].lote` y `items[].vencimiento` (agregados para farmacia): número de lote (1 a 80 caracteres) y fecha
  `AAAA-MM-DD`. Van al grupo de rastreo de mercadería del XML (`dNumLote`, `dVencMerc`) y al KuDE. La venta los manda
  siempre, salvo para el lote genérico de un artículo sin control de lote.
- `items[].ivaTipo` (agregado para farmacia), afectación del IVA:

  | `ivaTipo` | Significado | `iva` | `ivaBase` |
  |---|---|---|---|
  | `1` | Gravado | 5 o 10 | no va |
  | `2` | Exonerado | 0 | no va |
  | `3` | Exento | 0 | no va |
  | `4` | Gravado parcial | 5 o 10 | obligatorio: porcentaje gravado, de 1 a 99 |

  Sin `ivaTipo` el motor se comporta como en BackendApp (gravado si `iva` es 5 o 10, exento si es 0). Los valores
  salen del artículo (`pos.articulos.iva_tipo`, `iva_tasa`, `iva_base`).
- `pagos`: opcional (por defecto, todo en efectivo). Tipos: `efectivo`, `tarjeta_debito`, `tarjeta_credito`,
  `transferencia`, `cheque`, `giro`, `billetera`, `pago_electronico`, `otro`. Para tarjetas se puede agregar
  `"tarjeta": { "marca": "visa", "codigoAutorizacion": "482913" }`. La venta manda el monto aplicado, no lo
  entregado: el vuelto queda en el POS.
- Venta a crédito: `"condicion": "credito", "credito": { "tipo": "plazo", "plazo": "30 días" }` (sin `pagos`).

Correspondencia con la venta (`pos.venta_items`):

| Venta | SIFEN |
|---|---|
| `V-<id de la venta>` | `referencia` |
| `codigo_item` de la presentación (p. ej. `PARA-500-CJ20`) | `items[].codigo` |
| nombre del artículo + nombre de la presentación | `items[].descripcion` |
| cantidad en la presentación vendida | `items[].cantidad` |
| precio de la presentación (con IVA) | `items[].precioUnitario` |
| `iva_tasa`, `iva_tipo`, `iva_base` del artículo | `items[].iva`, `ivaTipo`, `ivaBase` (solo tipo 4) |
| unidad de medida SIFEN de la presentación | `items[].unidadMedida` |
| número y vencimiento del lote de la línea | `items[].lote`, `items[].vencimiento` |
| medios de pago del cobro | `pagos[]` |

### 4.2 Emitir a mano (fuera de la venta)

Para un documento que no sale de una venta (por ejemplo, una prueba), `lib/sifen-api.ts` tiene `emitirFactura`.
Exige el permiso `facturacion_electronica.emitir`, que de los roles iniciales solo tiene el administrador.

```tsx
'use client'
import { emitirFactura, ErrorSifen, urlKude } from '@/lib/sifen-api'

async function facturar(venta: Parameters<typeof emitirFactura>[0]): Promise<void> {
  try {
    const { documento, yaExistia } = await emitirFactura(venta, 10) // espera hasta 10 s el veredicto
    if (documento.estado === 'aprobado' || documento.estado === 'aprobado_observacion') {
      window.open(urlKude(documento.id, 'Ticket'), '_blank') // KuDE para imprimir
    }
    // documento.cdc, documento.numero (001-001-0000001), documento.estado
  } catch (e) {
    if (e instanceof ErrorSifen) {
      // e.codigo: VALIDACION, CONFIGURACION_INCOMPLETA, SIFEN_NO_DISPONIBLE...; e.detalles: [{ ruta, mensaje }]
    }
  }
}
```

### 4.3 Estados de un documento

| Estado | Significado | Qué hacer en el POS |
|---|---|---|
| `pendiente` | Guardado y en la cola de envío | Entregar el KuDE solo cuando se apruebe; consultar luego |
| `enviando` | Un trabajador lo está enviando | Esperar |
| `en_lote` | Enviado en lote, esperando la respuesta | Esperar (la consulta de lotes corre sola) |
| `aprobado` / `aprobado_observacion` | Aprobado por SIFEN | Imprimir el KuDE |
| `rechazado` | SIFEN lo rechazó (`codigoRespuesta`, `mensajeRespuesta`) | Anular la venta (inutiliza el número) o corregir (`POST /documentos/{id}/corregir`) |
| `error` | No se pudo enviar tras los reintentos | Revisar `GET /api/sifen/sistema/salud` y reenviar (`/reenviar`) |
| `cancelado` / `inutilizado` | Anulado ante SIFEN | — |

Con `esperarSegundos` (0 a 60) la API espera el veredicto; si no llega a tiempo responde igual (201) con el estado
del momento y el documento sigue su curso en la cola. `GET /api/sifen/documentos/{id}` o
`GET /api/sifen/documentos/por-referencia/{referencia}` dan el estado actual. En el POS, el historial «Ventas» muestra
el estado de la factura de cada venta y el tablero «Facturación» cuenta los documentos del período elegido, agrupados en
aprobados, en proceso, rechazados y anulados.

## 5. Anulaciones y devoluciones

En el POS se hacen desde el historial «Ventas»: «Anular» cancela la factura (o inutiliza su número si no fue aprobada)
y devuelve el stock a cada lote; «Devolver» emite la nota de crédito y devuelve cada unidad al mismo lote del que
salió. Si SIFEN registra la cancelación más tarde, la venta queda «Anulación pendiente» y la termina el conciliador
(`lib/ventas/conciliar.ts`, cada 60 s). Por debajo se usan estas rutas del motor:

- **Cancelar** (evento de cancelación): `POST /api/sifen/documentos/{id}/cancelar` con `{ "motivo": "..." }`
  (5 a 500 caracteres). Plazo: 48 horas desde la aprobación para facturas y 168 horas para notas de crédito.
- **Nota de crédito** (devolución, descuento, ajuste): `POST /api/sifen/documentos/{id}/notas-credito` con
  `{ "referencia": "DEV-000045", "motivo": 2, "items": [{ "codigo": "7840001000017", "cantidad": 1 }] }`.
  Motivos: 1 devolución y ajuste de precios, 2 devolución, 3 descuento, 4 bonificación, 5 crédito incobrable,
  6 recupero de costo, 7 recupero de gasto, 8 ajuste de precio. Los ítems se buscan por `codigo` en la factura;
  `precioUnitario` es opcional. Desde el historial sale con el establecimiento de la sucursal que vendió (o con «Emisión por
  defecto», si no tiene uno propio); por esta ruta, con el de la factura.
- **SIFEN no admite notas de crédito a un receptor innominado.** Para devolver parte de una venta «sin nombre»,
  primero nominar la factura con los datos del cliente:
  `POST /api/sifen/documentos/{id}/nominar` con `{ "cliente": { "documento": "1234567", "nombre": "JUAN PEREZ" }, "motivo": "..." }`.
- **Inutilizar** números que no se van a usar: `POST /api/sifen/inutilizaciones`.

## 6. Referencia de rutas

| Método y ruta | Para qué |
|---|---|
| `GET /salud` | Estado mínimo (base y migraciones) |
| `GET /sistema/salud` | Estado completo: cola, certificado, parches, advertencias |
| `GET /sistema/logs?archivo=app&lineas=200`, `GET /sistema/llamadas-sifen` | Diagnóstico |
| `GET /catalogos/{nombre}` | Catálogos de SIFEN |
| `GET /configuracion` y `PUT/POST/DELETE /configuracion/...` | Configuración (sección 3) |
| `POST /documentos` | Emitir con el JSON mínimo |
| `POST /documentos/completo` | Emitir con el JSON completo de xmlgen (`data`/`params`) |
| `POST /documentos/vista-previa` | Calcular totales sin emitir |
| `GET /documentos`, `GET /documentos/{id}`, `GET /documentos/por-referencia/{ref}` | Consultar |
| `GET /documentos/resumen?desde=2026-12-01&hasta=2026-12-31[&por=mes]` | Cantidad y total por día (o por mes), tipo y estado, con los dos días incluidos |
| `GET /documentos/{id}/kude?formato=A4\|Ticket[&descarga=1]` | KuDE en PDF |
| `GET /documentos/{id}/xml` | XML firmado |
| `POST /documentos/{id}/consultar`, `/reenviar`, `/corregir`, `/correo` | Acciones sobre un documento |
| `POST /documentos/{id}/cancelar`, `/nominar`, `/notas-credito` | Eventos y notas de crédito |
| `GET /numeracion`, `GET /numeracion/huecos`, `POST /inutilizaciones`, `GET /eventos` | Numeración y eventos |
| `POST /sifen/consulta-ruc`, `/consulta-cdc`, `/consulta-lote`, `GET /sifen/semaforo` | Consultas a SIFEN |
| `GET/POST/PUT/DELETE /plantillas` | Plantillas de documentos |

Con varias sucursales, los listados (`/documentos`, `/documentos/resumen`, `/numeracion`, `/numeracion/huecos`, `/eventos` y
`/configuracion`) muestran el establecimiento de la sucursal donde está quien pide. Se elige otro con `?establecimiento=002`, y
`?establecimiento=todos` trae todos los que puede ver (sección 9).

Todas cuelgan de `/api/sifen` y exigen sesión y permiso (sección 9), salvo `GET /salud`. Los cuerpos se validan con los esquemas de `lib/sifen/domain/esquemas.ts` y los tipos
de las respuestas están en `lib/sifen/domain/contratos.ts`.

## 7. Variables de entorno

| Variable | Por defecto | Uso |
|---|---|---|
| `DATABASE_URL` | — | Base `farmacia` (la misma del POS); el motor usa el esquema `sifen` |
| `SIFEN_CLAVE_CIFRADO` | — (obligatoria al cargar certificado o CSC) | 32 bytes en base64 |
| `SIFEN_SIMULADO` | `false` | `true`: simulador, nada sale de la PC |
| `SIFEN_SIMULADO_RESULTADO` | `aprobado` | `rechazado`, `error_red`, `lote_en_proceso`, `duplicado` (para probar) |
| `SIFEN_DATA_DIR` / `SIFEN_LOG_DIR` | `datos/sifen` / `datos/sifen/logs` | Certificado materializado, caché, temporales y logs (en `.gitignore`) |
| `SIFEN_LOG_LEVEL` | `info` | `error`, `warn`, `info`, `debug` |
| `SIFEN_HOSTS_PERMITIDOS` | vacío | Hosts extra (nombre o IP de la PC servidor) desde los que se acepta el POS y la API: hace falta para usar el POS desde otras PC de la red (sección 9) |
| `SIFEN_PROXIES_CONFIABLES` | vacío | Cuántos proxies de otras máquinas hay delante del servidor (un nginx aparte; en Amplify la pone `amplify.yml`): con ese número la bitácora anota la dirección de cada usuario y no la del proxy (sección 9) |
| `SIFEN_DESACTIVADO` | `false` | `true`: no arranca la cola ni los temporizadores |
| `SIFEN_TIMEOUT_MS`, `SIFEN_MAX_REINTENTOS`, `SIFEN_REINTENTO_BASE_MS`, `SIFEN_REINTENTO_MAX_MS`, `SIFEN_TRABAJADORES` | 90000, 30, 2000, 300000, 2 | Llamadas a SIFEN y cola |
| `RESEND_API_KEY`, `RESEND_FROM` | — | Correo automático del KuDE (opcional) |

## 8. Pruebas, ambientes y despliegue

- `corepack pnpm sifen:prueba`: crea `farmacia_sifen_test` (copia de `farmacia`, o vacía si `farmacia` tiene
  conexiones abiertas), aplica las migraciones, recorre configuración → factura → KuDE → nominación → nota de
  crédito → cancelación con el simulador y borra la base al terminar.
- `corepack pnpm sifen:prueba:next`: igual, pero compila (`next build`), levanta `next start` en `127.0.0.1:3100` y
  prueba por HTTP (empaquetado, `instrumentation.ts`, rutas). `node scripts/sifen-prueba.mjs --dev` hace lo mismo con
  `next dev` (no correrlo con otro `next dev` abierto en el proyecto).
- `corepack pnpm sifen:tipos`: revisión de tipos estricta de `lib/sifen` (las reglas de BackendApp).
- `corepack pnpm sifen:verificar-parches`: comprueba que los parches de las librerías SIFEN estén aplicados.
- `corepack pnpm test` incluye las pruebas del puente (`lib/sifen/pos-puente.test.ts`) y de la venta con factura;
  `corepack pnpm test:e2e` cobra, anula y devuelve desde el navegador con el simulador.
- **Tres modos:** simulador (`SIFEN_SIMULADO=true`, desarrollo), SIFEN de pruebas (`SIFEN_SIMULADO=false` y ambiente
  `test`: documentos sin valor fiscal, necesita certificado real) y producción (ambiente `prod`).
- **Despliegue:** la cola y los temporizadores necesitan un proceso de Node.js que quede corriendo (`next build` +
  `next start`, como servicio de Windows o con PM2) y disco para `datos/sifen`. No funcionan en un hosting
  serverless (por ejemplo, el SSR de AWS Amplify del `amplify.yml` actual).

## 9. Seguridad

- **Usuarios y sesión.** Todo pedido a `/api/sifen/*` (salvo `GET /salud`) necesita la sesión del POS: la cookie
  `farmacia_sesion` que se obtiene al entrar en `/login`. `app/api/sifen/[...ruta]/route.ts` la lee y se la pasa al
  motor. Sin sesión, la API responde 401.
- **Permisos.** Cada ruta del motor exige una capacidad, y `lib/sifen/seguridad/requerirCapacidad.ts` la traduce a un
  permiso del POS. Sin el permiso, la API responde 403.

  | Capacidad | Permiso | Roles iniciales que lo tienen |
  |---|---|---|
  | `documentos:ver`, `configuracion:ver` | `facturacion_electronica.ver` | administrador, regente, cajero, auditor |
  | `documentos:emitir` | `facturacion_electronica.emitir` | administrador |
  | `documentos:anular`, `numeracion:inutilizar` | `facturacion_electronica.anular` | administrador |
  | `configuracion:editar` | `facturacion_electronica.configurar` | administrador |
  | `sistema:ver` | `facturacion_electronica.sistema` | administrador |

  Cobrar, anular y devolver una venta no pasan por estas rutas: usan los permisos de venta (`ventas.crear`,
  `ventas.anular`, `devoluciones.crear`) y el puente. Los roles y permisos se administran en «Usuarios»
  (detalle en [docs/FARMACIA.md](./FARMACIA.md)).
- **Varias sucursales.** Además del permiso, cada uno alcanza solo los comprobantes de las sucursales donde trabaja (con «Ver
  todas las sucursales», los de todas). La cuenta es por establecimiento, que es lo que va escrito en cada documento:

  | Qué | Quien no ve todas | Quien ve todas |
  |---|---|---|
  | Listados, KuDE, XML y detalle | Solo los de sus sucursales; los demás se contestan como si no existieran (404) | Todos |
  | Cancelar, corregir, reenviar, inutilizar… | Solo los de la sucursal donde está trabajando (403 en las otras) | Igual: tiene que estar en esa sucursal |
  | Emitir por la API, cambiar la configuración, los registros del sistema | No (403) | Sí, con su permiso |

  Un documento de un establecimiento que no es de ninguna sucursal lo ve solo quien ve todas. Con una sola sucursal no cambia
  nada. Lo resuelve `lib/sifen/seguridad/establecimientos.ts`, antes que cualquier ruta.
- **Quién hizo qué.** El motor guarda el usuario de la sesión en el historial y la auditoría de cada documento; el POS
  anota en `pos.bitacora` las ventas, anulaciones, devoluciones, accesos y cambios de configuración.
- **Pedidos de otros sitios.** Además de la sesión, la API (y todas las rutas del POS) acepta solo pedidos cuyo `Host`
  sea `localhost`, `127.0.0.1`, `[::1]` o uno de `SIFEN_HOSTS_PERMITIDOS`, y rechaza los que un navegador manda desde
  otra página (`Origin` distinto, `Sec-Fetch-Site: cross-site`). Eso protege contra CSRF y DNS rebinding. Para usar el
  POS desde otras PC de la red, agregar el nombre o la IP de la PC servidor a `SIFEN_HOSTS_PERMITIDOS`.
- **De qué dirección viene cada pedido.** La bitácora la guarda y con ella se limitan los intentos de ingreso
  (`lib/sifen/seguridad/ip.ts`). Sale de la conexión, no de lo que diga el navegador: en la red de la farmacia no hay
  que configurar nada, tampoco con un proxy en la misma PC. Con proxies en otras máquinas hay que decir cuántos son en
  `SIFEN_PROXIES_CONFIABLES`; si no, todos los usuarios figuran con la dirección del proxy y comparten el límite. No
  ponerla si se puede llegar al servidor sin pasar por ellos, ni poner más de los que hay: en esos casos el navegador
  podría inventar su dirección.
- **Reloj del servidor.** La hora de la firma de cada documento sale del reloj de la PC donde corre el POS: tiene que estar
  en hora. La zona horaria configurada no importa (un servidor en la nube suele estar en UTC): la hora va siempre en la de
  Paraguay (Asunción, UTC−3).
- **Antes de un certificado real:** cambiar la clave temporal del administrador, crear un usuario por persona (nada de
  usuarios compartidos), dar `facturacion_electronica.configurar` solo a quien corresponde y servir el POS por https si
  se usa desde la red (la cookie lleva `Secure` cuando el pedido llega por https).
- `SIFEN_CLAVE_CIFRADO`, el `.p12` y su clave son secretos: nunca al repositorio. `datos/` y `.env*` están en
  `.gitignore`.
- Los logs ocultan claves, CSC y certificados (`lib/sifen/utils/logger.ts`).

## 10. Problemas comunes

| Mensaje o código | Causa y solución |
|---|---|
| `CONFIGURACION_INCOMPLETA` «No hay numeración activa ...» | Falta timbrado vigente del ambiente, numeración del tipo o el punto de expedición: ver sección 3 |
| `CONFIGURACION_INCOMPLETA` «Falta cargar y activar un certificado» | Cargar el `.p12` con `activar: true` |
| `CONFIGURACION_INCOMPLETA` sobre `SIFEN_CLAVE_CIFRADO` | Falta la variable o no son 32 bytes en base64 |
| «Hay migraciones SIFEN pendientes» | `corepack pnpm sifen:migrar` (el motor reintenta arrancar solo con el próximo pedido) |
| `PARCHES_FALTANTES` | `corepack pnpm install`; si cambió la versión de una librería, ver lib/sifen/LEEME.md |
| `SIN_PERMISO` «solo acepta pedidos locales» u `ORIGEN_NO_PERMITIDO` | Se entró por IP o nombre de red: agregar ese host a `SIFEN_HOSTS_PERMITIDOS` y reiniciar el servidor |
| 401 `NO_AUTENTICADO` o `SESION_EXPIRADA` | Falta la sesión o venció: entrar de nuevo en `/login` |
| 403 `SIN_PERMISO` «No tiene permiso para esta acción» | El usuario no tiene el permiso de la tabla de la sección 9: asignarlo en «Usuarios» |
| `VALIDACION_SIFEN` «receptor innominado» en una nota de crédito | Nominar antes la factura (sección 5) |
| Documento en `error` | `GET /api/sifen/sistema/salud`, `GET /api/sifen/sistema/logs` y reenviar |

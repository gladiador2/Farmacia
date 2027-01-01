# Operación de la farmacia — guía de Farmacia POS

Esta guía explica cómo se trabaja con el POS en la farmacia: usuarios y roles, lotes y vencimientos, venta con FEFO,
recetas, arqueo de caja, medicamentos controlados, anulaciones y devoluciones. Está pensada para el administrador del sistema y el
farmacéutico regente. La facturación electrónica tiene su propia guía: [docs/SIFEN.md](./SIFEN.md).

> Las reglas de recetas y controlados de esta guía están en el código (`lib/farmacia/recetas.ts`). **Antes de usar el
> sistema en producción, el regente debe revisarlas contra la normativa vigente de la DNVS.**

## 1. Puesta en marcha

La primera vez, en la PC servidor (lo hace el técnico):

```bash
corepack pnpm install
corepack pnpm sifen:migrar
corepack pnpm pos:migrar
corepack pnpm pos:crear-admin --usuario admin --nombre "Nombre Apellido"
corepack pnpm build
corepack pnpm start            # dejarlo corriendo como servicio: la cola de facturas y el conciliador lo necesitan
```

1. `pos:crear-admin` imprime **una sola vez** una clave temporal. Al entrar en `http://localhost:3000/login`, el
   sistema pide cambiarla (de 10 a 128 caracteres, distinta del usuario).
2. El administrador crea un usuario por persona en «Usuarios». Nada de usuarios compartidos: la bitácora y el libro
   de controlados registran quién hizo cada cosa.
3. Configurar la factura electrónica en «Factura electrónica» ([docs/SIFEN.md](./SIFEN.md) §3) y el ticket en
   «Ticket y KuDE».
4. Cargar el catálogo en «Productos» y el stock en «Compras» (ingreso de mercadería con sus lotes). Para no empezar de
   cero, `corepack pnpm pos:catalogo-paraguay` da de alta 45 medicamentos que se venden en el país (sección 3).
5. **Otras PC de la red:** agregar el nombre o la IP de la PC servidor a `SIFEN_HOSTS_PERMITIDOS` en `.env` (por
   ejemplo `SIFEN_HOSTS_PERMITIDOS=192.168.1.10,farmacia-pc`) y reiniciar. Sin eso, el POS rechaza los pedidos que no
   llegan por `localhost`.
6. **Reloj de la PC servidor:** en hora. De ahí sale la hora de la firma de cada factura. La zona horaria configurada en
   la PC no importa: el sistema usa siempre la de Paraguay. En las demás PC la hora también conviene tenerla bien, porque de ahí sale
   qué día es «hoy» en la venta, en «Facturación» y en el libro; pero con la hora corrida se entra y se trabaja igual.
7. **Caja:** antes de la primera venta hay que abrirla, con el efectivo que ya tenga (sección 6). Viene una, «Caja 1»; si en
   el mostrador hay más, se agregan en «Caja» > «Cajas».

Al instalar una versión nueva: con el POS cerrado, respaldar la base (sección 12), repetir `corepack pnpm install`, `sifen:migrar`,
`pos:migrar` y `build`, reiniciar y comprobar una venta antes de volver a atender.

## 2. Usuarios, roles y permisos

Cada persona entra con su usuario y su clave. Lo que puede hacer depende de su rol. En «Usuarios», el administrador elige el
rol de cada uno y, más abajo, en «Roles y permisos», marca qué permite cada rol: el cambio vale para todos los que lo tienen.
El menú muestra solo las pantallas permitidas (en el celular, la barra de abajo lleva las cuatro principales y «Menú» abre
todas), y el servidor rechaza (403) cualquier acción sin permiso aunque alguien la intente por fuera de la pantalla.

| Rol | Para quién | Qué puede hacer |
|---|---|---|
| **Administrador** | Dueño o encargado del sistema | Todo, incluidos los permisos que se agreguen en el futuro |
| **Regente** | Farmacéutico responsable | Vender, anular, devolver, abrir y cerrar la caja, ver los arqueos de todos, cambiar de lote, dispensar controlados (y autorizar a otros), ver y verificar el libro, cargar y ajustar stock, cuarentena de lotes, editar artículos y precios |
| **Cajero** | Mostrador | Vender, abrir y cerrar la caja, ver el historial de ventas y reimprimir, ver el catálogo y la factura electrónica (sin editar) |
| **Auxiliar** | Depósito | Ingresar mercadería, ver catálogo, stock y ventas |
| **Auditor** | Control interno | Solo lectura: ventas, arqueos de caja, libro de controlados y bitácora |

Los 27 permisos tienen su descripción en «Usuarios». Los que más se usan:

| Permiso | Qué habilita |
|---|---|
| `ventas.crear` | Cobrar. Quien lo tiene entra directo al punto de venta |
| `ventas.anular`, `devoluciones.crear` | Anular ventas y registrar devoluciones |
| `caja.operar` | Abrir la caja, anotar ingresos y retiros, y cerrarla con su arqueo |
| `caja.ver` | Ver cuánto tiene que haber en la caja antes de cerrarla, y los arqueos de todos |
| `ventas.cambiar_lote` | Vender un lote que no es el que vence primero, sin pedir autorización |
| `farmacia.controlados.dispensar` | Dispensar controlados sin autorización, y autorizar a un cajero |
| `farmacia.controlados.auditar` | Ver, exportar y verificar el libro de controlados (incluye datos de pacientes) |
| `stock.recibir`, `stock.ajustar`, `lotes.cambiar_estado` | Ingresos, bajas y ajustes, cuarentena |
| `farmacia.controlados.ajustar` | Bajas y ajustes de controlados (además de `stock.ajustar`) |
| `usuarios.administrar`, `auditoria.ver` | Usuarios y roles; bitácora |
| `sucursales.ver_todas`, `sucursales.administrar` | Ver los datos de todas las sucursales; crearlas y elegir dónde trabaja cada uno. Con una sola sucursal no cambian nada |

Reglas: no se puede desactivar ni quitarle el rol al último administrador activo, y nadie puede quitarse a sí mismo
el permiso de administrar usuarios. Un cambio de permisos vale desde la siguiente acción del usuario. Con varias sucursales, en
la misma pantalla se elige dónde trabaja cada uno (sección 13).

### Sesión

- La sesión se cierra sola tras **30 minutos sin actividad** (un minuto antes aparece «Seguir conectado») y, en todo
  caso, a las **8 horas**. Al cerrarse se vacía el carrito.
- **5 claves mal seguidas bloquean el usuario 15 minutos.** El administrador puede restablecer la clave en
  «Usuarios»; el usuario la cambia al entrar.
- Cambiar la clave cierra las demás sesiones de ese usuario.

### Autorización del regente en el mostrador

Cuando un cajero necesita algo que no tiene permitido (cambiar de lote o dispensar un controlado), el sistema abre
«Autorización de supervisor»: el regente escribe **su** usuario y **su** clave en esa misma pantalla. La autorización
vale para esa venta sola y vence a los 5 minutos. Queda registrado quién autorizó. Una clave mal del regente cuenta
para el bloqueo del regente, no cierra la sesión del cajero. Si la receta de un controlado ya se usó, esa pantalla lo
dice arriba de todo, con las ventas anteriores: hay que leerlo antes de firmar (sección 5).

## 3. Catálogo

- **Unidad base y presentaciones.** El stock se cuenta en la unidad base del artículo (comprimido, cápsula, ml,
  frasco). Cada presentación tiene un factor: «Caja x 20» descuenta 20 comprimidos y «Blíster x 10», 10, del mismo
  lote. Todo artículo tiene una presentación base de factor 1, y cada presentación puede tener sus códigos de barra.
- **Condición de venta:** venta libre, bajo receta, receta archivada, psicotrópico o estupefaciente (sección 5). Los
  dos últimos son **controlados** y siempre llevan control de lote.
- **Cadena de frío:** se marca en el artículo con sus temperaturas. Aparece en el catálogo, en el carrito y en el
  ticket («Conservar refrigerado»).
- **IVA por artículo:** 10 %, 5 % o exento (también exonerado y gravado parcial; ver [docs/SIFEN.md](./SIFEN.md) §4.1).
- Un artículo sin control de lote (por ejemplo, artículos de higiene) tiene un único lote «S/L» sin vencimiento.
- Que un artículo sea controlado o lleve lote no se cambia mientras tenga stock: primero un ajuste a cero, después el
  cambio y después la carga de nuevo.

### Catálogo inicial de Paraguay

`corepack pnpm pos:catalogo-paraguay` carga 10 principios activos comunes, con cuatro marcas y presentaciones de cada uno, y
5 controlados. Entran **sin stock**. Se puede repetir: agrega los que faltan y no toca los que ya están.

- **De dónde salen:** nombre, laboratorio, contenido de la caja y precio, de la lista oficial de precios de DINAVISA; el
  registro sanitario, vigente al 30/12/2026, y la condición de venta, de sus consultas públicas. La lista está en
  `lib/catalogo/catalogo-paraguay.ts`, con el número de cada fuente.
- **Precios:** el de la caja es el **máximo de venta al público** de ese día, y no se actualiza solo. El de la unidad suelta
  es su parte de la caja, redondeada para abajo a 50 Gs.
- **Lo que hay que completar:** los códigos de barras, el stock mínimo y el máximo de unidades por receta.
- **El regente revisa la condición de venta y la lista** de cada uno antes de vender. La de Noglucet 850 y Diaformina LP 1000
  no figura en el listado: llevan «bajo receta», como las demás metforminas.

## 4. Lotes y vencimientos

- **Ingreso** («Compras»): cada lote con su número, vencimiento, cantidad y costo. El vencimiento es el último día
  válido: si el envase dice «VTO 12/2027», se carga `31/12/2027`.
- **Avisos al ingresar.** Antes de sumar el stock, el sistema avisa si ese comprobante del proveedor ya está cargado
  (dice en qué ingreso, qué día y por quién) y si un lote está vencido o vence dentro de las franjas de alerta. No lo
  impide: con «Registrar igual» se carga, y en la bitácora queda qué se confirmó.
- **Estados de un lote:** disponible, en cuarentena, bloqueado o retirado. Solo se vende un lote **disponible, con
  saldo y no vencido**. Opcionalmente, se puede bloquear la venta N días antes del vencimiento (ajuste
  `farmacia.bloqueoVentaDiasAntesVencimiento`, sección 10).
- **Alertas de stock:** lotes con saldo agrupados en vencidos y en franjas de 30, 60 y 90 días, más los artículos bajo
  su stock mínimo. La columna «Estado» dice si un lote no se puede vender y por qué. Desde ahí: «Cuarentena»
  (`lotes.cambiar_estado`) y la baja (`stock.ajustar`; en controlados, también `farmacia.controlados.ajustar`). Un lote
  vencido sale con «Baja por vencimiento»; uno que todavía no venció, con «Baja por retiro», que pide el motivo. La
  campana de la barra de arriba abre esta pantalla, y lleva un punto rojo solo si hay algo vencido, crítico o con stock
  bajo.
- **Apartados de la venta:** en la misma pantalla, los lotes en cuarentena, bloqueados o retirados que tienen saldo,
  aunque falte mucho para que venzan, con el motivo. «Habilitar» (`lotes.cambiar_estado`) los devuelve a la venta: pide
  cómo se resolvió, y en la bitácora queda quién lo hizo. Un lote que ya no se puede vender por su vencimiento no se
  habilita: se da de baja.
- **Kardex:** todos los movimientos de stock, los últimos primero y de a 50 por página. Cada renglón dice si es un
  **Ingreso** (verde, con «+») o una **Salida** (rojo, con «−»), cada uno en su columna, de dónde viene (la compra con su
  comprobante, la venta o el motivo que se escribió) y con cuánto quedaron el lote y el artículo. Se puede ver solo lo que
  ingresó o solo lo que salió, elegir las fechas y buscar por producto, código o número de lote. Ningún movimiento se borra
  ni se edita: un error se corrige con otro movimiento, desde «Ajustar stock».

### Ajustar el stock

Para cuando lo que hay en el estante no es lo que dice el sistema: botón «Ajustar stock» del Kardex (permiso
`stock.ajustar`; en controlados, también `farmacia.controlados.ajustar`, y queda en el libro). Se elige el producto, o se
escanea, después el lote y el motivo:

| Motivo | Qué se escribe | En el kardex |
|---|---|---|
| Conteo de inventario | Cuántas **hay**; la diferencia la saca el sistema | Ingreso o salida, «Ajuste de stock» |
| Rotura o daño | Cuántas salen | Salida, «Baja por retiro» |
| Faltante o pérdida, Otra salida | Cuántas salen | Salida, «Ajuste de stock» |
| Sobrante, Otro ingreso | Cuántas entran | Ingreso, «Ajuste de stock» |

- La cantidad va en la unidad en que se cuenta el producto (comprimidos, ml…), no en cajas. Antes de registrar, la pantalla
  dice con cuánto queda el lote.
- Si alguien vendió de ese lote mientras se contaba, el ajuste no entra y avisa cuántas quedan: hay que volver a contar. Si
  se corta la conexión, volver a apretar «Registrar ajuste» no lo hace dos veces.
- Lo que sale porque venció se da de baja en «Alertas de stock», para que quede anotado como vencimiento. El stock nuevo
  entra por «Compras».

## 5. La venta

### Táctil o Clásico

En el punto de venta se elige cómo se ve en esa terminal, que lo recuerda. Las demás secciones no cambian. La venta es la
misma: se puede pasar de uno a otro sin perder lo cargado.

- **Táctil:** los productos en tarjetas y la venta al costado, para tocar la pantalla.
- **Clásico:** los productos y la venta en dos grillas, para teclado, mouse y lector. Cada presentación es una fila, y el
  total queda siempre a la vista.

En Clásico el buscador está siempre listo para escribir o para el lector:

| Tecla | Qué hace |
|---|---|
| ↑ y ↓ | Eligen un producto de la grilla |
| Enter | Agrega el elegido. Si no hay ninguno, busca el código de barras escrito o leído |
| F2 | Vuelve al buscador, también desde otra sección |
| F8 | Abre el cobro |
| Esc | Cierra el diálogo. En una cantidad a medio escribir, deja la que estaba |

La cantidad se escribe en su celda y se confirma con Enter, con F8 o al salir de ella; 0 quita la línea. Si no alcanza el
stock, queda la cantidad anterior y la línea en rojo dice hasta cuánto puede llevar: no se cobra hasta corregirla.

### FEFO: primero el que vence primero

Al agregar un producto, el sistema elige el lote que vence primero **y que alcanza para esa presentación**: una caja
de 20 sale entera de un lote, así que un lote con 15 comprimidos no da una caja (pero sí un blíster de 10).

- Cada línea del carrito muestra su lote en un selector. Arriba, los lotes vendibles en orden de vencimiento, con lo
  disponible y la marca «FEFO» en el sugerido; abajo, los no vendibles, deshabilitados y con el motivo (vencido, en
  cuarentena, bloqueado, retirado).
- Si se suman unidades y el lote se termina, la línea se parte: el resto sale del siguiente lote, con aviso.
- El lector de códigos de barra agrega la presentación escaneada con su lote FEFO (código + Enter en el buscador).

**Cambio de lote.** Elegir un lote que no es el que vence primero exige un motivo (de 5 a 200 caracteres) y el
permiso `ventas.cambiar_lote` o la autorización del regente. Quedan guardados el lote sugerido, el elegido, el motivo
y quién autorizó; el detalle de la venta los muestra. Dos lotes con el mismo vencimiento son intercambiables.

### Recetas

| Condición | Receta | Tipos | Documento del paciente | Matrícula del prescriptor | Queda retenida | Libro |
|---|---|---|---|---|---|---|
| Venta libre | no | — | — | — | — | no |
| Bajo receta | sí | simple, archivada, oficial | no | no | no | no |
| Receta archivada | sí | archivada, oficial | sí | sí | sí | no |
| Psicotrópico | sí | archivada, oficial | sí | sí | sí | **sí** |
| Estupefaciente | sí | oficial | sí | sí | sí | **sí** |

- La receta no puede ser de una fecha futura ni tener más de 30 días (ajuste `farmacia.recetaValidezDias`), y se
  respeta el máximo de unidades por receta del artículo.
- Una receta cubre todas las líneas del carrito que la necesitan. Sin receta válida, el cobro no avanza.
- Los datos del paciente se guardan con la venta, pero el navegador no los conserva.

### Controlados

- Para vender un psicotrópico o estupefaciente hace falta el permiso `farmacia.controlados.dispensar` (el regente lo
  tiene). Un cajero, al cobrar, ve el pedido de autorización: el regente la da en el mostrador (sección 2).
- Cada entrada y salida de un controlado escribe automáticamente un folio en el **libro de controlados**, con lote,
  saldos, receta, prescriptor, paciente, usuario y quién autorizó.

**Si la receta ya se usó**, el cobro se detiene y muestra en qué ventas: número, fecha y qué se llevó. No se bloquea,
porque puede ser el resto de una entrega parcial, pero alguien tiene que decidirlo:

- Si vende un cajero, el regente ve esas ventas en la pantalla de autorización y firma. Una firma dada antes de saberlo
  no sirve: el sistema pide otra.
- Si vende el regente (o el administrador), las ve en el cobro y sigue con «Autorizar y cobrar».

En la bitácora queda como `receta.repetida`: la receta, las ventas anteriores y quién lo autorizó. De las ventas de otra
sucursal (§13) queda solo la fecha. Se toma por la misma receta la que tiene el mismo número, sin mirar letras, guiones ni
ceros adelante, y además la misma matrícula del prescriptor o el mismo documento del paciente; sin número («S/N»), también
tiene que coincidir la fecha. No cuentan las ventas anuladas ni lo que se devolvió entero. Vale para psicotrópicos y
estupefacientes: con las demás recetas el sistema no avisa.

### Descuentos

**Precio de lista (descuento predeterminado).** En la ficha del producto, cada presentación tiene el precio de venta
(lo que se cobra) y, opcional, el precio de lista: el que recomienda el laboratorio y viene impreso en la caja. Si se
carga, la ficha muestra el porcentaje de descuento; no puede ser menor que el precio de venta. En la venta, el producto
muestra el precio de lista tachado y el de venta, y el carrito «Lista Gs. … · −N %» (en Clásico, las columnas «Precio» y
«Desc. c/u»), un subtotal a precio de lista y el total de descuentos. Siempre se cobra el precio de venta, sin pedir
permiso: lo puede vender el cajero. La factura lleva el precio de lista como precio unitario y la diferencia como descuento
del ítem, y el ticket imprime por ítem «Precio Gs. … - Desc. Gs. … c/u», el subtotal y el descuento. Una devolución
acredita lo que se cobró.

**Descuento manual.** Quien tiene el permiso de descuentos (regente y administrador) ve «Descuento» en cada línea del
carrito (en Clásico, la celda «Desc. c/u»): se carga un monto en guaraníes por unidad, hasta el tope del ajuste «Descuento
máximo por línea» (10 % del precio de venta por defecto). Si el producto tiene precio de lista, el manual se suma al
predeterminado. El cajero no puede aplicar descuentos manuales.

### Cobro

Para cobrar, la caja tiene que estar abierta: si no lo está, el punto de venta lo avisa y se abre ahí mismo (sección 6).

Medios: efectivo (con vuelto), débito, crédito y transferencia o QR. Si el cliente paga con más de uno, «Agregar otro
medio de pago»: se escribe el monto de cada uno y el medio principal paga el resto. Con una parte en efectivo, el efectivo
es el principal y el vuelto sale de esa parte. Cada pago queda por separado en la factura electrónica, en el ticket y en
el detalle de la venta.

El cliente es opcional: sin datos, la factura sale innominada. Si se carga, van los dos datos, el RUC o la cédula y el
nombre; con uno solo, el cobro pide el que falta. El servidor vuelve a validar precios, lotes, recetas y permisos; si
mientras tanto otra terminal vendió el último stock de un lote, el cobro se rechaza, el carrito se actualiza y la línea queda
marcada para revisar.

**Redondeo.** El total baja al múltiplo de 50 Gs. (Resolución SEDECO 347/2014) y se cobra ese mismo total, que es el de la
factura: por 1.030 Gs. se cobran 1.000. La diferencia figura como «Redondeo» en el carrito, en el ticket, en el KuDE y en
el detalle de la venta; el IVA no cambia. La nota de crédito se redondea igual: devolver la venta entera devuelve lo que se
cobró, y una devolución parcial puede ser hasta 49 Gs. menor que el precio de lo devuelto. Se apaga en «Factura
electrónica» > General (ahí se cobra y se factura el total exacto).

**Si se corta la conexión** al cobrar, puede que la venta ya esté registrada. Volver a apretar «Confirmar cobro» no
cobra dos veces: si ya estaba, muestra esa venta. Si antes de reintentar se cambió el carrito, avisa con qué número
quedó la anterior; recién al confirmar de nuevo se registra otra. Tampoco se duplican los ingresos de mercadería ni las
devoluciones.

**Si se recarga la página** (F5), la venta sin cobrar vuelve con sus lotes, cantidades y descuentos, y un cobro que quedó
sin respuesta se sigue reconociendo. La receta y los datos del cliente hay que cargarlos otra vez, porque el navegador no
los guarda. La venta se pierde al cerrar la pestaña o la sesión. Cada pestaña lleva su propia venta: para atender a otro
cliente sin perder la que está en curso, abrir el POS en otra pestaña.

Con la factura aprobada se imprime el KuDE en PDF (o el ticket con los datos de la factura, según «Ticket y KuDE»).
Con el ajuste «Emitir factura electrónica» apagado («Factura electrónica» > General), la venta sale con un
comprobante interno sin valor fiscal.

El tamaño del papel lo pone la impresora: en la ventana de impresión del navegador hay que elegir la impresora de
tickets y su papel de 80 mm. En una hoja A4 el ticket sale arriba a la izquierda. Antes de atender, probarlo con «Imprimir
prueba» en «Ticket y KuDE».

### Cuánto se facturó

En «Facturación» (permiso `facturacion_electronica.ver`) se elige el período: hoy, los últimos 7 o 30 días, este mes, el
mes pasado o este año. Cuenta todos los comprobantes electrónicos de esos días. «Total facturado» son las facturas
aprobadas menos las notas de crédito aprobadas; lo rechazado, lo anulado y lo que todavía espera a SIFEN no suma. El
gráfico muestra las facturas aprobadas de cada día (o de cada mes, si se elige el año). Las ventas con comprobante interno
no son facturas: están en «Ventas».

## 6. Arqueo de caja

En «Caja» se abre la caja, se ve todo lo que entró y salió, y se cierra con su arqueo: el sistema calcula cuánto tiene que
haber de cada medio de pago, se escribe cuánto hay y la diferencia queda anotada. Se cuentan los totales, sin separar
billetes ni monedas.

**Abrir.** Se escribe el fondo inicial, que es el efectivo que ya hay para dar vuelto (0 si no hay). Con la caja cerrada no
se puede cobrar, anular una venta ni recibir una devolución, sea cual sea el medio de pago.

**Qué entra en el arqueo.** Las ventas, las anulaciones y las notas de crédito se anotan solas:

| Renglón | Qué cuenta |
|---|---|
| Fondo inicial | El efectivo con el que se abrió |
| Ventas | Lo cobrado con cada medio de pago; del efectivo, sin el vuelto |
| Anulaciones | Lo que se devolvió por las ventas anuladas |
| Notas de crédito | Lo que se devolvió por las devoluciones, también las de una venta sin factura |
| Ingresos y retiros | El efectivo que entra o sale sin una venta: cambio, un depósito, un pago a un proveedor. Se anota con «Ingreso» o «Retiro» y su motivo |

Cada cosa cuenta en la caja donde se hizo y en el momento en que se hizo. Si hoy se anula una venta de ayer, resta en el
arqueo de hoy; el de ayer no cambia. Abajo de las cuentas están todas las operaciones, con su número de factura o de nota de
crédito, para ver de dónde sale cada importe.

**Cerrar.** «Cerrar caja» pide el total de cada medio: el efectivo, con el fondo inicial incluido, y la suma de los
comprobantes de las tarjetas y las transferencias, sin los anulados. Lo que quede en blanco vale 0. Si no coincide, dice en
qué medio. Se cuenta de nuevo y, si está bien, «Cerrar igual»: la diferencia queda en el arqueo, con la observación que se
escriba. Si mientras se contaba entró otra operación, hay que contar otra vez.

Un arqueo cerrado no se cambia ni se vuelve a abrir. Queda en «Arqueos anteriores», donde se busca por fecha y por caja, o
solo los que no coincidieron. Se imprime en el papel del ticket, con el detalle de las operaciones o sin él.

**Quién ve las cuentas.** El cajero (`caja.operar`) cuenta **sin ver cuánto tiene que haber**: al cerrar se entera de en qué
medio no coincide, y el arqueo completo lo ve recién cuando está cerrado. De los anteriores ve los que abrió o cerró. El
regente y el auditor (`caja.ver`) ven las cuentas en todo momento y los arqueos de todos. Para que los cajeros también las
vean, se marca ese permiso en el rol Cajero, en «Usuarios» > «Roles y permisos»: «Ver lo que tiene que haber con la caja
abierta y los arqueos de todos».

**Si SIFEN responde después.** Una anulación o una nota de crédito que espera la respuesta de SIFEN todavía no está en las
cuentas, y la pantalla lo avisa. Si la respuesta llega con la caja cerrada, entra en su próximo arqueo. Al abrirla, el
sistema dice cuánto resta en efectivo: si esa plata ya había salido de la caja, hay que sumarla al fondo inicial.

**Más de una caja.** Se agregan en «Caja» > «Cajas» (`ajustes.editar`). Cada una tiene su fondo y su arqueo. Cada terminal
elige la suya la primera vez que cobra, y la recuerda; se cambia con el botón que lleva el nombre de la caja, en el punto de
venta. Una caja no se borra: se desactiva, y para eso tiene que estar cerrada. Todas facturan con el mismo punto de
expedición, el que está por defecto en «Factura electrónica»; con varias sucursales, las de cada una, con el suyo (sección 13).

Las ventas de antes de que hubiera cajas (diciembre de 2026) no entran en ningún arqueo. Si una se anula o se devuelve, eso
sí resta en el arqueo de ese momento.

## 7. Libro de controlados

En «Libro de controlados» (permiso `farmacia.controlados.auditar`):

- Por artículo y período: saldo inicial, entradas, salidas, saldo final y cada folio.
- **Exportar CSV** (abre en Excel; separado por «;»). Cada exportación queda en la bitácora.
- **Verificar:** comprueba que no falten folios, que ninguno se haya alterado (cadena de hash) y que los saldos
  coincidan con el stock. «Libro íntegro» es el resultado esperado. Si aparece un problema, avisar al técnico: **el
  libro no se corrige a mano** (la base lo impide).
- Los datos de pacientes son datos de salud: solo los ven quienes tienen ese permiso.

## 8. Anular y devolver

Desde «Ventas» (el historial), en el detalle de cada venta. Se busca por número de venta o de factura, nombre, RUC o
cédula del cliente, o CDC. Los botones se habilitan según lo que permite cada venta, y si no se puede, dicen por qué.

| Situación | Anular | Devolver |
|---|---|---|
| Venta sin factura | Sí: el stock vuelve a cada lote | Sí |
| Factura aprobada, dentro de las 48 h | Sí: se cancela ante SIFEN; si SIFEN tarda, queda «Anulación pendiente» | Sí, con nota de crédito |
| Factura aprobada, pasadas las 48 h | No: hacer una devolución total | Sí, con nota de crédito |
| Factura esperando a SIFEN | No: esperar la respuesta | No |
| Factura rechazada | Sí: se inutiliza el número | No |

- **Devolución:** parcial o total, hasta lo que queda por devolver de cada línea. Cada unidad vuelve **al mismo lote
  del que salió**, aunque hoy esté vencido o en cuarentena (sigue sin poder venderse; el regente puede darla de baja).
- **La plata** sale de la caja de esa terminal, que tiene que estar abierta (sección 6). Si el cliente pagó con algo más que
  efectivo, se elige cómo se le devuelve: «Como pagó», primero el efectivo, o «Todo en efectivo».
- Una factura sin nombre se nomina primero: para la nota de crédito, el sistema pide el documento y el nombre del
  cliente.
- Si la nota de crédito no se pudo emitir, la devolución queda «En curso» con un botón «Reintentar».
- «Reimprimir ticket» saca una copia fiel: la venta se reimprime como salió, aunque después hayan cambiado la
  plantilla, el logo, el precio o el IVA. La única diferencia es la de una venta anulada: el ticket y el KuDE salen con
  «ANULADA» (o «ANULACIÓN EN TRÁMITE» mientras responde SIFEN).

## 9. Bitácora

En «Bitácora» (permiso `auditoria.ver`): entradas y salidas, intentos fallidos, ventas, anulaciones, devoluciones, aperturas
y cierres de caja (también los intentos que no coincidieron, con lo que se había contado), ingresos y retiros,
autorizaciones, recetas de controlados usadas otra vez, exportaciones del libro y cambios de artículos, usuarios,
permisos y ajustes, con filtros por acción, usuario, fecha y «solo fallidas». Al editar un artículo o un ajuste queda
cada dato con el valor anterior y el nuevo (por ejemplo, «presentación Caja x 20: precio: 18.500 → **19.900**»). La
columna IP es la dirección de la terminal. No guarda claves ni datos de pacientes, y no se puede borrar.

Con varias sucursales, cada renglón es de la sucursal donde pasó, y se filtra por ella (§13). Lo que es de toda la empresa
(entradas y salidas, usuarios, permisos, productos y ajustes) no es de ninguna: lo ve solo quien tiene «Ver todas las
sucursales», cuando elige «Todas».

## 10. Ajustes

| Ajuste | Por defecto | Qué hace |
|---|---|---|
| `ventas.emitirFactura` | sí | Factura electrónica en cada venta; apagado, comprobante interno |
| `comprobantes.impresionFactura` | KuDE en PDF | Qué se imprime en una venta con factura (KuDE o ticket con factura) |
| `farmacia.alertasVencimientoDias` | 90, 60, 30 | Franjas de las alertas de vencimiento |
| `farmacia.bloqueoVentaDiasAntesVencimiento` | 0 | Un lote deja de venderse N días antes de vencer |
| `farmacia.recetaValidezDias` | 30 | Antigüedad máxima de una receta |
| `farmacia.autorizacionMinutos` | 5 | Vigencia de una autorización del regente |
| `sesion.inactividadMinutos` | 30 | Cierre de sesión por inactividad |
| `ventas.descuentoMaximoPorcentaje`, `ventas.esperarSifenSegundos` | 10, 5 | Tope de descuento por línea; espera del veredicto de SIFEN al cobrar |
| `apariencia.*` | Bosque, claro, cómoda, 100 % | Apariencia con la que arranca una terminal nueva (§11) |

Se cambian en «Ajustes del POS» (permiso `ajustes.editar`), salvo «Emitir factura electrónica» («Factura
electrónica» > General) y la impresión de la factura («Ticket y KuDE»). Si un valor está fuera de rango no se guarda
ninguno, y cada cambio queda en la bitácora con el valor anterior y el nuevo. En la misma pantalla, quien puede
configurar la facturación ajusta también la duración máxima de la sesión, los intentos de clave antes de bloquear y
los minutos de bloqueo.

## 11. Apariencia

Cada terminal elige cómo se ve el sistema, en **Configuración › Apariencia y negocio**. El cambio se ve al instante
y queda guardado en esa computadora (también vale para la pantalla de ingreso).

| Opción | Para qué sirve |
|---|---|
| **Tema de color** | Seis paletas (Bosque, Océano, Índigo, Violeta, Arcilla, Pizarra). Cambia toda la aplicación |
| **Modo** | Claro, oscuro o automático (sigue a Windows). El turno de noche se trabaja mejor en oscuro |
| **Densidad** | Compacta, cómoda o amplia: qué tan juntas van las filas, las tarjetas y los botones |
| **Tamaño** | 90 %, 100 %, 110 % o 125 %: agranda *todo* el sistema, no solo la letra (pantalla de mostrador) |
| **Bordes** | Esquinas redondeadas, suaves o rectas |
| **Tipografía** | La del sistema, clásica (Arial) o letra grande (Verdana, más legible de lejos) |
| **Contraste alto** | Letras más oscuras y bordes más marcados |

En la barra de arriba, el botón de sol/luna cambia entre claro y oscuro sin entrar a Configuración. En la pantalla
de ingreso están los mismos atajos (modo y tamaño), por si la terminal se usa con poca luz. «Táctil» y «Clásico» se eligen
en el punto de venta (sección 5).

Quien tiene el permiso `ajustes.editar` puede **«Guardar para la farmacia»**: esa apariencia pasa a ser la
predeterminada, la que usa una terminal nueva (o una donde nadie eligió nada) y la pantalla de ingreso. Quien ya
eligió la suya la conserva, y con **«Volver a la de la farmacia»** la olvida y vuelve a la predeterminada.

**Identidad del negocio** (en la misma pantalla): el nombre comercial y el logo, iguales en todas las terminales. El nombre
es el de fantasía de la factura (permiso `facturacion_electronica.configurar`) y se ve en el sistema, en la pantalla de
ingreso y en los comprobantes nuevos. El logo es el del ticket y el KuDE (`comprobantes.configurar`): se cambia acá o en
«Ticket y KuDE». El RUC y la razón social, en «Factura electrónica». Lo ya vendido se reimprime como salió.

> Lo que se imprime no cambia: el ticket y el KuDE salen siempre en negro sobre blanco y en el ancho del papel,
> esté la terminal en modo oscuro o en 125 %.

## 12. Respaldo

- Respaldo diario de la base `farmacia` (incluye ventas, stock, libro y facturas, de todas las sucursales), guardado en otro equipo.
  Cada tanto, restaurarlo en una base de prueba: un respaldo que nunca se restauró no se sabe si sirve.
- Guardar aparte, en lugar seguro, el valor de `SIFEN_CLAVE_CIFRADO` del `.env`: sin él hay que volver a cargar el
  certificado y el CSC.

## 13. Varias sucursales

Todas son de la misma empresa (un solo RUC) y trabajan contra el mismo servidor. Mientras hay una sola, el sistema no la nombra
en ninguna pantalla: solo quien administra las sucursales ve la sección «Sucursales» en el menú.

| Es de toda la empresa | Es de cada sucursal |
|---|---|
| Productos, precios y códigos de barra | Stock, lotes, ingresos y ajustes |
| Usuarios, roles y permisos | Cajas, con sus arqueos y su plata |
| Ajustes, ticket, nombre y logo | Ventas, anulaciones y devoluciones |
| Emisor, timbrado y certificado | Establecimiento y punto con los que factura, y su numeración |
| | Libro de controlados, con sus folios y su saldo |

### Antes de abrir otra

Lo que no depende del sistema, conviene empezarlo con tiempo:

1. **DNIT.** El local nuevo tiene que estar habilitado como establecimiento, con su punto de expedición. Un mismo timbrado admite
   varios; cómo se da de alta el nuevo lo confirma el contador.
2. **Controlados.** Cada sucursal lleva su propio libro. Que corresponda así, y si el local necesita su propio regente, lo confirma
   el regente con DINAVISA.
3. **Servidor.** Es uno solo para todas y tiene que estar siempre encendido ([DEPLOYMENT.md](../DEPLOYMENT.md) §4). Una sucursal sin
   internet no vende hasta que vuelva: conviene una segunda conexión.
4. **Respaldo** (sección 12). Con una sola sucursal todavía se puede volver a la versión anterior del sistema; creada la segunda, solo
   con el respaldo.
5. **Quién puede qué.** Un administrador ve todas las sucursales y trabaja en cualquiera. Con una sola, quien tiene el permiso
   `usuarios.administrar` puede dar cualquier rol, también el de administrador: revisar en «Usuarios» quiénes lo son y quiénes lo
   tienen antes de crear la segunda.

### Abrir una sucursal

1. En «Factura electrónica», cargar su establecimiento (con su dirección, que es la que sale en el ticket), su punto de expedición
   y dos numeraciones, una de facturas y otra de notas de crédito ([docs/SIFEN.md](./SIFEN.md) §3). Cada sucursal usa un
   establecimiento propio.
2. En «Sucursales», escribir el nombre, elegir con qué punto factura y «Agregar sucursal». Empieza **cerrada**, sin stock y con una
   caja. Con qué establecimiento factura no se puede cambiar después.
3. En «Usuarios», elegir quién trabaja ahí.
4. En «Sucursales», «Activar». Mientras falte algo, la lista «Para activarla» dice qué es.
5. Con la nueva elegida en el encabezado, cargar su stock en «Compras».
6. Abrir su caja, hacer una venta de prueba y mirar la factura: el número empieza con su establecimiento y la dirección es la suya.
   Después, anularla.

Al agregar la segunda, la primera queda facturando con el establecimiento y el punto que tenía en «Emisión por defecto». Desde ese
momento cambiar «Emisión por defecto» solo vale para lo que se emite a mano.

### Cerrar una sucursal

«Cerrar» no borra nada: sus ventas, sus facturas y su libro se siguen viendo, y se puede volver a activar. En una cerrada no se
vende, no se ingresa ni se ajusta stock y no se abre ninguna caja. Para cerrarla no puede quedar nada a medias: sus cajas van
cerradas con su arqueo, sus anulaciones y devoluciones, confirmadas, y sus comprobantes, con la respuesta de SIFEN. Si todavía tiene
stock, el sistema avisa y pide confirmar.
Siempre queda una activa por lo menos, y el establecimiento de una cerrada no se puede usar en otra.

### Pasar mercadería de una a otra

El sistema todavía no hace traspasos. Se saca de una con «Ajustar stock», motivo «Otra salida», diciendo a dónde va, y se ingresa en la
otra por «Compras», con la primera como proveedor. Si es un controlado, la salida y la entrada quedan en el libro de cada una.
Trasladar mercadería puede necesitar una nota de remisión, que el sistema no emite: preguntarle al contador antes de moverla.

### En qué sucursal se está

El encabezado lo dice siempre. Quien puede ver más de una la elige al entrar, la cambia tocando su nombre, y la terminal la
recuerda. Se vende, se ingresa mercadería, se ajusta el stock y se maneja la caja solo en esa; el ingreso, el ajuste y el cierre
de caja la nombran. Dos pestañas del navegador pueden estar en sucursales distintas.

Una venta sin cobrar es de la sucursal donde se empezó. Al cambiar a otra, el sistema la guarda y pregunta si volver a ella o
descartarla.

### Mirar las demás

Quien ve más de una tiene el filtro «Sucursal» en «Ventas», «Kardex», «Alertas de stock», «Libro de controlados», «Bitácora»,
«Facturación» y «Caja» > «Arqueos anteriores». Empieza en la del encabezado. Con «Todas», una columna dice de cuál es cada renglón;
a quien trabaja en varias pero no ve las demás le dice «Todas las tuyas». El libro de controlados se consulta de a una, porque cada
sucursal lleva el suyo.

Lo de otra sucursal se mira, se imprime y se exporta, pero no se toca: para anular, devolver, ajustar o dar de baja hay que cambiar a
ella. Donde irían los botones, la pantalla dice por qué no están.

### Quién trabaja en cada una

En «Usuarios», la columna «Sucursales» dice dónde trabaja cada uno; se cambia con «Cambiar», y puede ser más de una.

- **Trabajar** en una sucursal es poder hacer ahí lo que permite el rol. **Ver** otra es mirar sus datos sin cambiar nada: lo da
  «Puede ver todas, sin trabajar en ellas» (permiso `sucursales.ver_todas`), por ejemplo para un auditor o un contador.
- Quien no trabaja en una sucursal y no ve todas no encuentra nada de ella: ni sus ventas, ni su stock, ni sus usuarios.
- Quien administra las sucursales (`sucursales.administrar`) ve todas y puede trabajar en cualquiera.
- Un encargado que administra usuarios pero no sucursales asigna solo donde él trabaja, no puede dar un permiso que no tiene y no
  toca a quien puede más que él. A quien también trabaja en otra sucursal solo lo pone o lo saca de la suya: su rol, su clave y si
  está activo valen en las dos, y los cambia quien ve todas. Los roles también, porque son de toda la empresa.

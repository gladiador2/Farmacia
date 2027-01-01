// Ninguna ruta muestra ni deja tocar lo de otra sucursal. En Centro hay de todo, y lo que una persona podría reconocer dice
// MARCA-CENTRO: el cliente, el lote, la caja, el proveedor, quien vendió, los motivos y la propia sucursal. Alguien de Norte, que puede
// hacer de todo pero solo en Norte, recorre todas las rutas; y como una cuenta no lleva marca, también se compara lo que le contestan
// antes y después de que en Centro pasen cosas (I-SUC-59). Una ruta nueva tiene que entrar en esta tabla (I-SUC-50).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { conSucursalDelPedido } from '../../auth/guardas.ts'
import * as auth from '../../auth/rutas.ts'
import { entrar, leerSesion } from '../../auth/sesiones.ts'
import { crearUsuario } from '../../auth/usuarios.ts'
import { abrirCaja, anotarManual, cerrarArqueo, verArqueo } from '../../caja/arqueos.ts'
import { cajasPara, crearCaja, editarCaja } from '../../caja/cajas.ts'
import * as caja from '../../caja/rutas.ts'
import { crearArticulo } from '../../catalogo/articulos.ts'
import * as catalogo from '../../catalogo/rutas.ts'
import * as comprobantes from '../../comprobantes/rutas.ts'
import * as farmacia from '../../farmacia/rutas.ts'
import { cambiarEstadoLote } from '../../inventario/lotes.ts'
import { ajustar, ingresarMercaderia } from '../../inventario/movimientos.ts'
import * as inventario from '../../inventario/rutas.ts'
import { arrancarSifen } from '../../sifen/arranque.ts'
import { detenerCola } from '../../sifen/nucleo/cola.ts'
import { detenerRecuperacionEventos } from '../../sifen/nucleo/eventos.ts'
import { detenerConsultaLotes } from '../../sifen/nucleo/lotes.ts'
import { atenderPedidoSifen } from '../../sifen/rutas/index.ts'
import { CLASE_DE_RUTA } from '../../sifen/seguridad/establecimientos.ts'
import { alcanceSifen } from '../../sucursales/alcance.ts'
import type { ActorPos } from '../../sucursales/alcance.ts'
import * as sucursales from '../../sucursales/rutas.ts'
import { actorDeProceso } from '../../sucursales/sucursales.ts'
import { anularVenta } from '../../ventas/anular-venta.ts'
import { crearVenta } from '../../ventas/crear-venta.ts'
import type { PedidoVentaEntrada, RecetaPedido } from '../../ventas/esquemas.ts'
import * as ventas from '../../ventas/rutas.ts'
import { escribirAjuste } from '../ajustes.ts'
import { consultar } from '../db.ts'
import { hoyParaguay } from '../fechas.ts'
import * as pos from '../rutas.ts'
import { TODO_MENOS_SUCURSALES, crearUsuarioConRol, datosArticulo, dosSucursales } from './fixtures.ts'
import type { SucursalDePrueba, UsuarioDePrueba } from './fixtures.ts'
import { RAIZ } from './literales-sql.ts'

const MARCA = 'MARCA-CENTRO'
/** Los comprobantes que emitió Centro: el de un proveedor también puede empezar con 001. */
let facturasDeCentro: ReadonlySet<string> = new Set()
/** Lo primero de Centro que aparece en una respuesta: una marca, uno de sus comprobantes o su dirección. */
const deCentro = (texto: string): string | null =>
    /MARCA-CENTRO[^"\\]{0,30}|"establecimiento(PorDefecto)?":"001"|Casa central|Avda\. de Prueba/.exec(texto)?.[0]
    ?? texto.match(/\b001-\d{3}-\d{7}\b/g)?.find((n) => facturasDeCentro.has(n)) ?? null

/** Lo que no es de ninguna sucursal, y por qué. */
const SIN_DATOS_DE_SUCURSAL: Record<string, string> = {
    'auth/login': 'devuelve la sesión de quien entra, igual que auth/sesion',
    'auth/logout': 'cierra la sesión propia',
    'auth/cambiarClave': 'cambia la clave propia',
    'auth/listarRolesRuta': 'los roles son de la empresa; cuántos los tienen, I-SUC-57',
    'auth/crearRolRuta': 'los roles son de la empresa: los crea quien ve todas (I-SUC-14)',
    'auth/editarRolRuta': 'los roles son de la empresa: los cambia quien ve todas (I-SUC-14)',
    'caja/nuevaCaja': 'crea una caja en la sucursal actual y devuelve esa',
    'catalogo/crear': 'el producto es de la empresa y todavía no tiene lotes',
    'comprobantes/obtener': 'la plantilla del ticket es de la empresa',
    'comprobantes/guardar': 'la plantilla del ticket es de la empresa',
    'comprobantes/kude': 'el formato del KuDE es de la empresa',
    'comprobantes/subirLogo': 'el logo es de la empresa',
    'comprobantes/borrarLogo': 'el logo es de la empresa',
    'comprobantes/verLogo': 'el logo es de la empresa',
    'pos/obtenerAjustes': 'los ajustes son de la empresa',
    'pos/guardarAjustes': 'los ajustes son de la empresa',
    'GET /salud': 'dice si el motor anda',
    'GET /catalogos/:nombre': 'tablas de SIFEN',
    'GET /plantillas': 'las plantillas de factura son de la empresa',
    'GET /configuracion/kude/logo': 'el logo es de la empresa',
    'GET /sistema/salud': 'el certificado, la base y la cola son de la empresa; los documentos que cuenta, I-SUC-58',
    'GET /sifen/semaforo': 'el estado del servicio de la DNIT',
    'POST /sifen/consulta-ruc': 'pregunta a la DNIT por un contribuyente',
    'POST /sifen/consulta-cdc': 'pregunta a la DNIT por un CDC',
}

type Tipo =
    | 'leer' // algo de Centro por su id: no existe para quien no la ve
    | 'cambiar' // lo mismo, y quien la ve sin trabajar ahí tampoco lo cambia
    | 'cuenta' // un usuario de Centro: tampoco existe, pero las cuentas son de la empresa y las cambia quien ve todas
    | 'lista' // muestra lo propio, sin nada de Centro
    | 'mezcla' // hace algo en Norte nombrando algo de Centro: se rechaza sin contar qué es
    | 'empresa' // lo hace quien ve todas

interface Caso {
    /** `<módulo>/<manejador>`, o la clave de CLASE_DE_RUTA. */
    clave: string
    tipo: Tipo
    id?: number | string
    consulta?: string
    cuerpo?: unknown
    /** Las listas que se pueden pedir de otra sucursal. */
    filtro?: 'sucursal' | 'establecimiento'
    /** Lo que contesta una mezcla. */
    estado?: number
    /** Por qué quien ve todas no encuentra ninguna marca. Sin esto, la tiene que encontrar: es el control de que la lista la mostraría. */
    sinControl?: string
}

let admin: UsuarioDePrueba
let centro: SucursalDePrueba
let norte: SucursalDePrueba
/** Las sesiones. Las dos pueden hacer de todo y trabajan solo en Norte; la segunda, además, ve todas. */
let deNorte: string
let veTodas: string
let casos: Caso[]

type Manejador = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>
const MODULOS: Record<string, Record<string, unknown>> = { auth, caja, catalogo, comprobantes, farmacia, inventario, pos, sucursales, ventas }

interface Respuesta {
    estado: number
    texto: string
}

/** Lo que haría Next con ese pedido, hecho desde una pantalla que muestra esa sucursal. */
async function pedir(token: string, c: Caso, pantalla: number, consulta = c.consulta ?? ''): Promise<Respuesta> {
    const delMotor = c.clave.includes(' ')
    const [metodo, ruta] = delMotor ? c.clave.split(' ') : [c.cuerpo === undefined ? 'GET' : 'POST', `/${c.clave}`]
    const conCuerpo = metodo !== 'GET'
    const req = new Request(`http://localhost:3000/api${delMotor ? '/sifen' : ''}${ruta.replace(/:\w+/g, String(c.id ?? 1))}?${consulta}`, {
        method: metodo,
        headers: { host: 'localhost:3000', cookie: `farmacia_sesion=${token}`, 'x-sucursal': String(pantalla), ...(conCuerpo ? { 'content-type': 'application/json' } : {}) },
        body: conCuerpo ? JSON.stringify(c.cuerpo ?? {}) : undefined,
    })
    let r: Response
    if (delMotor) {
        const s = conSucursalDelPedido(await leerSesion(token), req)
        r = await atenderPedidoSifen(req, { usuarioId: s.usuarioId, permisos: s.permisos, debeCambiarClave: s.soloCambioClave, alcance: alcanceSifen(s.alcance) })
    } else {
        const [modulo, nombre] = c.clave.split('/')
        r = await (MODULOS[modulo][nombre] as Manejador)(req, { params: Promise.resolve({ id: String(c.id ?? 1) }) })
    }
    return { estado: r.status, texto: await r.text() }
}

const deTipo = (...tipos: Tipo[]): Caso[] => casos.filter((c) => tipos.includes(c.tipo))
const con = (c: Caso, valor: string): string => [c.consulta, `${c.filtro}=${valor}`].filter(Boolean).join('&')
const breve = (r: Respuesta): string => `${r.estado} ${r.texto.slice(0, 300)}`

/** Todo lo de Centro que hay en la base, menos su bitácora: ahí queda anotado, por ejemplo, que alguien exportó el libro. */
async function foto(): Promise<Record<string, unknown>> {
    const tablas = await consultar<{ tabla: string }>(
        `SELECT c.table_name AS tabla FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
         WHERE c.table_schema = 'pos' AND c.column_name = 'sucursal_id' AND t.table_type = 'BASE TABLE' AND c.table_name <> 'bitacora' ORDER BY 1`
    )
    assert.ok(tablas.length >= 10, `solo ${tablas.length} tablas tienen sucursal`)
    const origenes = [
        ...tablas.map(({ tabla }) => [tabla, `SELECT * FROM pos.${tabla} WHERE sucursal_id = $1`]),
        ['arqueos', 'SELECT * FROM pos.arqueos WHERE caja_id IN (SELECT id FROM pos.cajas WHERE sucursal_id = $1)'],
        ['documentos', 'SELECT * FROM sifen.documentos WHERE establecimiento = (SELECT establecimiento FROM pos.sucursales WHERE id = $1)'],
        ['numeraciones', 'SELECT * FROM sifen.numeraciones WHERE establecimiento = (SELECT establecimiento FROM pos.sucursales WHERE id = $1)'],
    ]
    const r: Record<string, unknown> = {}
    for (const [nombre, consulta] of origenes) {
        const [f] = await consultar<{ filas: number; huella: string | null }>(`SELECT count(*)::int AS filas, md5(string_agg(t::text, '|' ORDER BY t::text)) AS huella FROM (${consulta}) AS t`, [centro.id])
        r[nombre] = f
    }
    return r
}

/** Más movimiento en Centro: un usuario, un ingreso, una venta cuya factura queda en error y un retiro. */
let seguirEnCentro: () => Promise<void>

const PRECIO = 1100
const unico = randomBytes(3).toString('hex')

/** Llena Centro por donde se llena de verdad, y arma los casos con lo que quedó. */
async function cargarCentro(): Promise<void> {
    const clave = `clave-${randomBytes(8).toString('hex')}`
    const cuenta = async (usuario: string, nombre: string) =>
        (await crearUsuario({ usuario, nombre, clave, roles: ['regente'], excepciones: TODO_MENOS_SUCURSALES, sucursales: [centro.id] })).id
    const regente = `centro_${unico}`
    const s = await actorDeProceso(await cuenta(regente, `${MARCA} regente`), centro.id)
    const otraCuenta = await cuenta(`centro_otra_${unico}`, `${MARCA} cajero`)
    const enNorte = await actorDeProceso(admin.id, norte.id)

    // Dos cajas: una abierta con un retiro y otra con un arqueo cerrado.
    const cajaAbierta = (await crearCaja({ nombre: `${MARCA} abierta ${unico}` }, s)).id
    const cajaCerrada = (await crearCaja({ nombre: `${MARCA} cerrada ${unico}` }, s)).id
    cajas.push(cajaAbierta, cajaCerrada)
    const arqueoAbierto = (await abrirCaja(cajaAbierta, { fondoInicial: 5000 }, s)).id
    await anotarManual(cajaAbierta, { idempotencia: randomUUID(), tipo: 'retiro', monto: 1000, motivo: `${MARCA} al banco` }, s)
    const arqueoCerrado = (await abrirCaja(cajaCerrada, { fondoInicial: 5000 }, s)).id
    await cerrarArqueo(arqueoCerrado, { contado: { efectivo: 5000 }, ultimoMovimientoId: 0, observacion: `${MARCA} sin novedad` }, s)

    // Un controlado y otro producto con la misma droga. En Centro entran con una factura; el controlado también está en Norte.
    const principios = [{ nombre: `Droga ${unico}`, concentracion: '2 mg' }]
    const datosControlado = datosArticulo({ controlaLote: true, condicionVenta: 'controlado_psicotropico', principios })
    const controlado = await crearArticulo(datosControlado, enNorte)
    const parecido = await crearArticulo(datosArticulo({ controlaLote: true, condicionVenta: 'controlado_psicotropico', principios }), enNorte)
    const unidad = (a: typeof controlado) => a.presentaciones.find((p) => p.factor === 1)?.id ?? 0
    const renglon = (a: typeof controlado, lote: string, vencimiento = '2098-06-30') => ({ articuloId: a.id, presentacionId: unidad(a), cantidad: 20, lote, vencimiento })
    const ingreso = {
        idempotencia: randomUUID(), proveedor: `${MARCA} droguería ${unico}`, comprobante: `F-${randomInt(100_000, 999_999)}`, observacion: `${MARCA} con faltantes`,
        items: [renglon(controlado, `${MARCA}-L1`), renglon(parecido, `${MARCA}-L2`, hoyParaguay(new Date(Date.now() + 20 * 86_400_000))), renglon(parecido, `${MARCA}-L3`)],
    }
    const { movimientos } = await ingresarMercaderia({ ...ingreso, confirmar: ['lote_por_vencer'] }, s)
    const [loteId, , golpeado] = movimientos.map((m) => m.loteId)
    await cambiarEstadoLote(golpeado, { estado: 'cuarentena', motivo: `${MARCA} golpeado` }, s)
    await ajustar({ loteId, tipo: 'ajuste_negativo', cantidad: 1, motivo: `${MARCA} conteo` }, s)
    const [{ loteId: loteNorte }] = (await ingresarMercaderia({ proveedor: 'Droguería', items: [renglon(controlado, 'DE-NORTE')] }, enNorte)).movimientos

    // Cuatro ventas: una facturada, una anulada en SIFEN, una sin factura y una con la devolución a medias.
    const receta: RecetaPedido = {
        ref: 'r', tipo: 'oficial', numero: `RX-${randomInt(1_000_000, 9_999_999)}`, fechaEmision: hoyParaguay(), prescriptor: { nombre: `${MARCA} doctora`, registro: `MP ${randomInt(1_000_000, 9_999_999)}` },
        paciente: { nombre: `${MARCA} paciente`, documentoTipo: 1, documento: '1234567', domicilio: `${MARCA} calle` }, retenida: true,
    }
    const pedido = (lote: number, r: RecetaPedido, mas: Partial<PedidoVentaEntrada> = {}): PedidoVentaEntrada => ({
        idempotencia: randomUUID(), items: [{ presentacionId: unidad(controlado), cantidad: 2, loteId: lote, recetaRef: 'r' }], recetas: [r], pagos: [{ tipo: 'efectivo', monto: 2 * PRECIO }], ...mas,
    })
    const cliente = { documento: '3456789', documentoTipo: 1 as const, nombre: `${MARCA} cliente` }
    const vender = async (conFactura: boolean, p = pedido(loteId, receta, { cliente, cajaId: cajaAbierta, recetasRepetidas: [receta.numero] })) => {
        await escribirAjuste('ventas.emitirFactura', conFactura, admin.id)
        const { venta } = await crearVenta(p, s, { esperarSegundos: 30 })
        const [item] = await consultar<{ id: number }>('SELECT id FROM pos.venta_items WHERE venta_id = $1', [venta.id])
        return { id: venta.id, itemId: item.id, documentoId: venta.documentoId ?? 0 }
    }
    const cobro = pedido(loteId, receta, { cliente, cajaId: cajaAbierta })
    const facturada = await vender(true, cobro)
    const anulada = await vender(true)
    await anularVenta(anulada.id, { motivo: `${MARCA} se cobró dos veces`, cajaId: cajaAbierta }, s)
    const simple = await vender(false)
    const conDevolucion = await vender(false)
    await escribirAjuste('ventas.emitirFactura', true, admin.id)
    const [{ id: devolucionId }] = await consultar<{ id: number }>(
        'INSERT INTO pos.devoluciones (sucursal_id, venta_id, motivo_sifen, motivo, total, usuario_id, caja_id) VALUES ($1, $2, 2, $3, $4, $5, $6) RETURNING id',
        [centro.id, conDevolucion.id, `${MARCA} a medias`, PRECIO, s.usuarioId, cajaAbierta]
    )
    await consultar('INSERT INTO pos.devolucion_items (devolucion_id, venta_item_id, cantidad, cantidad_base) VALUES ($1, $2, 1, 1)', [devolucionId, conDevolucion.itemId])
    const [{ referencia, estado }] = await consultar<{ referencia: string; estado: string }>('SELECT referencia, estado FROM sifen.documentos WHERE id = $1', [facturada.documentoId])
    assert.equal(estado, 'aprobado')
    const [{ id: numeracionId }] = await consultar<{ id: number }>('SELECT id FROM sifen.numeraciones WHERE establecimiento = $1 AND tipo_documento = 1 ORDER BY id LIMIT 1', [centro.establecimiento])
    const [{ ultimo }] = await consultar<{ ultimo: number }>('SELECT coalesce(max(id), 0)::int AS ultimo FROM pos.movimientos_caja WHERE arqueo_id = $1', [arqueoAbierto])
    const emitidos = await consultar<{ numero: string }>('SELECT numero_completo AS numero FROM sifen.documentos WHERE establecimiento = $1', [centro.establecimiento])
    facturasDeCentro = new Set(emitidos.map((d) => d.numero))

    seguirEnCentro = async () => {
        await cuenta(`centro_nueva_${unico}`, `${MARCA} auxiliar`)
        await ingresarMercaderia({ ...ingreso, idempotencia: randomUUID(), comprobante: `G-${randomInt(100_000, 999_999)}`, confirmar: ['lote_por_vencer'] }, s)
        await consultar("UPDATE sifen.documentos SET estado = 'error' WHERE id = $1", [(await vender(true)).documentoId])
        await anotarManual(cajaAbierta, { idempotencia: randomUUID(), tipo: 'retiro', monto: 500, motivo: `${MARCA} otra vez al banco` }, s)
    }

    // Los pedidos valen: si la sucursal no se mirara, harían lo que dicen.
    const motivo = 'Desde otra sucursal'
    const delMotor = { referencia: `AJENA-${unico}`, establecimiento: '002', cliente: { documento: '3456789', documentoTipo: 1, nombre: 'De Norte' }, items: [{ codigo: 'P-1', descripcion: 'Producto', cantidad: 1, precioUnitario: 1100, iva: 10 }] }
    const hoy = hoyParaguay()
    const leer = (clave: string, id: number | string, mas: Partial<Caso> = {}): Caso => ({ clave, tipo: 'leer', id, ...mas })
    const cambiar = (clave: string, id: number, cuerpo: unknown = {}): Caso => ({ clave, tipo: 'cambiar', id, cuerpo })
    const lista = (clave: string, mas: Partial<Caso> = {}): Caso => ({ clave, tipo: 'lista', ...mas })
    const mezcla = (clave: string, estadoEsperado: number, cuerpo: unknown): Caso => ({ clave, tipo: 'mezcla', estado: estadoEsperado, cuerpo })
    const deSucursal = (clave: string, mas: Partial<Caso> = {}) => lista(clave, { filtro: 'sucursal', ...mas })
    const deEstablecimiento = (clave: string, mas: Partial<Caso> = {}) => lista(clave, { filtro: 'establecimiento', ...mas })
    /** Escrito por quien está en Norte: lo que diga MARCA-CENTRO en la respuesta salió de la base. */
    const sinMarca = <T>(dato: T): T => JSON.parse(JSON.stringify(dato).replaceAll(MARCA, MARCA.toLowerCase())) as T

    casos = [
        lista('auth/sesion'),
        lista('auth/renovar', { cuerpo: {} }),
        lista('auth/listarUsuariosRuta'),
        { clave: 'auth/editarUsuarioRuta', tipo: 'cuenta', id: otraCuenta, cuerpo: { nombre: `${MARCA} cajero` } },
        { clave: 'auth/restablecerClaveRuta', tipo: 'cuenta', id: otraCuenta, cuerpo: {} },
        mezcla('auth/crearUsuarioRuta', 403, { usuario: `norte_${unico}`, nombre: 'De Norte', roles: ['cajero'], sucursales: [centro.id] }),
        mezcla('auth/crearUsuarioRuta', 409, { usuario: regente, nombre: 'De Norte', roles: ['cajero'], sucursales: [norte.id] }),
        mezcla('auth/crearAutorizacionRuta', 403, { usuario: regente, clave, permiso: 'farmacia.controlados.dispensar', contexto: { articuloIds: [controlado.id] } }),

        deSucursal('caja/cajas'),
        deSucursal('caja/arqueos'),
        cambiar('caja/cambiarCaja', cajaAbierta, { nombre: `Otra ${unico}` }),
        cambiar('caja/abrir', cajaCerrada, { fondoInicial: 0 }),
        cambiar('caja/anotar', cajaAbierta, { idempotencia: randomUUID(), tipo: 'ingreso', monto: 1000, motivo }),
        cambiar('caja/cerrar', arqueoAbierto, { contado: { efectivo: 0 }, ultimoMovimientoId: ultimo, confirmar: true }),
        leer('caja/arqueo', arqueoCerrado),
        leer('caja/operaciones', arqueoAbierto),
        leer('caja/ticket', arqueoCerrado, { consulta: 'detalle=1' }),

        lista('catalogo/listar', { consulta: `q=${controlado.sku}` }),
        lista('catalogo/buscar', { consulta: `q=${controlado.sku}` }),
        lista('catalogo/obtener', { id: controlado.id }),
        lista('catalogo/listarAlternativas', { id: controlado.id }),
        lista('catalogo/editar', { id: controlado.id, cuerpo: datosControlado }),

        deSucursal('farmacia/alertas'),
        deSucursal('farmacia/libro', { consulta: `articuloId=${controlado.id}` }),
        deSucursal('farmacia/exportar', { consulta: `articuloId=${controlado.id}` }),
        deSucursal('farmacia/verificar', { consulta: `articuloId=${controlado.id}`, sinControl: 'un libro íntegro no nombra a nadie; con uno roto, I-SUC-26' }),

        lista('inventario/lotesDeUnArticulo', { consulta: `articuloId=${controlado.id}` }),
        deSucursal('inventario/movimientos'),
        cambiar('inventario/estadoLote', loteId, { estado: 'cuarentena', motivo }),
        cambiar('inventario/ajuste', loteId, { loteId, tipo: 'ajuste_negativo', cantidad: 1, motivo }),
        mezcla('inventario/ingresar', 409, sinMarca(ingreso)),
        mezcla('inventario/ingresar', 409, { ...sinMarca(ingreso), idempotencia: randomUUID(), items: [renglon(controlado, 'OTRO')] }),

        deSucursal('pos/bitacora'),

        deSucursal('ventas/listar'),
        leer('ventas/obtener', facturada.id),
        leer('ventas/ticket', facturada.id),
        leer('ventas/kude', facturada.id),
        cambiar('ventas/anular', simple.id, { motivo, cajaId: cajaAbierta }),
        cambiar('ventas/devolver', simple.id, { idempotencia: randomUUID(), items: [{ ventaItemId: simple.itemId, cantidad: 1 }], motivoSifen: 2, motivo, cajaId: cajaAbierta }),
        cambiar('ventas/reintentar', devolucionId),
        mezcla('ventas/crear', 400, sinMarca(pedido(loteId, { ...receta, numero: 'RX-1' }))),
        mezcla('ventas/crear', 409, sinMarca(cobro)),
        mezcla('ventas/crear', 409, sinMarca(pedido(loteNorte, receta))),

        deEstablecimiento('GET /documentos'),
        deEstablecimiento('GET /documentos/resumen', { consulta: `desde=${hoy}&hasta=${hoy}`, sinControl: 'no dice de cuál es cada importe: I-SUC-43 compara las cantidades' }),
        deEstablecimiento('GET /numeracion'),
        deEstablecimiento('GET /numeracion/huecos', { sinControl: 'no hay huecos; con ellos, I-SUC-43' }),
        deEstablecimiento('GET /eventos'),
        deEstablecimiento('GET /configuracion'),
        leer('GET /documentos/:id', facturada.documentoId),
        leer('GET /documentos/:id/kude', facturada.documentoId),
        leer('GET /documentos/:id/xml', facturada.documentoId),
        leer('GET /documentos/por-referencia/:referencia', referencia),
        cambiar('POST /documentos/:id/consultar', facturada.documentoId),
        cambiar('POST /documentos/:id/reenviar', facturada.documentoId),
        cambiar('POST /documentos/:id/corregir', facturada.documentoId, { tipo: 'minimo', documento: delMotor }),
        cambiar('POST /documentos/:id/correo', facturada.documentoId),
        cambiar('POST /documentos/:id/cancelar', facturada.documentoId, { motivo }),
        cambiar('POST /documentos/:id/nominar', facturada.documentoId, { cliente: delMotor.cliente, motivo }),
        cambiar('POST /documentos/:id/notas-credito', facturada.documentoId, { referencia: `NC-${unico}`, motivo: 2, items: [{ codigo: 'P-1', cantidad: 1 }] }),
        cambiar('POST /inutilizaciones', numeracionId, { numeracionId, desde: 1, hasta: 1, motivo }),
        ...['listar', 'crear', 'editar'].map((ruta): Caso => ({ clave: `sucursales/${ruta}`, tipo: 'empresa' })),
        ...Object.keys(CLASE_DE_RUTA).filter((r) => CLASE_DE_RUTA[r] === 'empresa').map((clave): Caso => ({ clave, tipo: 'empresa' })),
    ]
}

/** Las cajas que se crean acá: con más de una activa, los demás archivos de esta base tendrían que elegir en cuál cobran. */
const cajas: number[] = []
const llamarCentro = (nombre: string) => consultar('UPDATE pos.sucursales SET nombre = $2 WHERE id = $1', [centro.id, nombre])

before(async () => {
    admin = await crearUsuarioConRol('administrador')
    ;({ centro, norte } = await dosSucursales(admin.id))
    assert.equal(await arrancarSifen(), true)
    await llamarCentro(MARCA)
    await cargarCentro()
    const sesionDe = async (u: UsuarioDePrueba) => (await entrar(u, { ip: `aislamiento-${u.id}` })).token
    deNorte = await sesionDe(await crearUsuarioConRol('regente', TODO_MENOS_SUCURSALES, [norte.id]))
    veTodas = await sesionDe(await crearUsuarioConRol('regente', [...TODO_MENOS_SUCURSALES, { permiso: 'sucursales.ver_todas', concedido: true }], [norte.id]))
})

after(async () => {
    const enCentro: ActorPos = await actorDeProceso(admin.id, centro.id)
    for (const c of (await cajasPara(enCentro)).filter((x) => cajas.includes(x.id))) {
        if (c.arqueo) await cerrarArqueo(c.arqueo.id, { contado: { efectivo: 0 }, ultimoMovimientoId: (await verArqueo(c.arqueo.id, enCentro)).ultimoMovimientoId, confirmar: true }, enCentro)
        await editarCaja(c.id, { activa: false }, enCentro)
    }
    await llamarCentro('Centro')
    detenerConsultaLotes()
    await detenerRecuperacionEventos()
    await detenerCola(5000)
})

test('I-SUC-48: lo de Centro no existe para quien trabaja en Norte, ni para mirarlo ni para cambiarlo', async () => {
    const antes = await foto()
    for (const c of deTipo('leer', 'cambiar', 'cuenta')) {
        // También si la pantalla dice que está en Centro: la cabecera la escribe el navegador.
        for (const pantalla of [norte.id, centro.id]) {
            const r = await pedir(deNorte, c, pantalla)
            assert.equal(r.estado, 404, `${c.clave}: ${breve(r)}`)
            assert.equal(deCentro(r.texto), null, c.clave)
        }
    }
    assert.deepEqual(await foto(), antes)
})

test('I-SUC-48: las listas de quien trabaja en Norte no nombran nada de Centro, tampoco si las pide de otra manera', async () => {
    for (const c of deTipo('lista')) {
        const suya = await pedir(deNorte, c, norte.id)
        assert.equal(suya.estado, 200, `${c.clave}: ${breve(suya)}`)
        assert.equal(deCentro(suya.texto), null, c.clave)
        const forzada = await pedir(deNorte, c, centro.id)
        assert.equal(deCentro(forzada.texto), null, `${c.clave}, con la pantalla en Centro`)
        if (!c.filtro) continue
        const todas = await pedir(deNorte, c, norte.id, con(c, c.filtro === 'sucursal' ? 'todas' : 'todos'))
        assert.deepEqual([todas.estado, deCentro(todas.texto)], [200, null], `${c.clave}, todas`)
        const ajena = await pedir(deNorte, c, norte.id, con(c, c.filtro === 'sucursal' ? String(centro.id) : centro.establecimiento))
        assert.deepEqual([ajena.estado, deCentro(ajena.texto)], [403, null], `${c.clave}, la de Centro`)
    }
})

test('I-SUC-48: lo que se hace en Norte nombrando algo de Centro se rechaza sin contar qué es', async () => {
    const antes = await foto()
    for (const c of deTipo('mezcla')) {
        const r = await pedir(deNorte, c, norte.id)
        assert.equal(r.estado, c.estado, `${c.clave}: ${breve(r)}`)
        assert.equal(deCentro(r.texto), null, c.clave)
    }
    for (const c of deTipo('empresa')) {
        const r = await pedir(deNorte, c, norte.id)
        assert.equal(r.estado, 403, `${c.clave}: ${breve(r)}`)
    }
    assert.deepEqual(await foto(), antes)
})

test('I-SUC-49: quien ve todas mira lo de Centro, y no cambia nada', async () => {
    const antes = await foto()
    for (const c of deTipo('leer', 'cambiar')) {
        for (const pantalla of [norte.id, centro.id]) {
            const r = await pedir(veTodas, c, pantalla)
            assert.equal(r.estado, c.tipo === 'leer' ? 200 : 403, `${c.clave}: ${breve(r)}`)
        }
    }
    // El control de las listas: con permiso, la marca está. Si no, la prueba de arriba pasaría sin mirar nada.
    for (const c of deTipo('lista')) {
        const r = c.filtro ? await pedir(veTodas, c, norte.id, con(c, c.filtro === 'sucursal' ? String(centro.id) : centro.establecimiento)) : await pedir(veTodas, c, centro.id)
        assert.equal(r.estado, 200, `${c.clave}: ${breve(r)}`)
        if (c.sinControl === undefined) assert.ok(deCentro(r.texto) !== null, `${c.clave}: el control no encuentra nada de Centro en ${breve(r)}`)
    }
    assert.deepEqual(await foto(), antes)
    // Las cuentas de usuario son de la empresa.
    for (const c of deTipo('cuenta')) assert.equal((await pedir(veTodas, c, norte.id)).estado, 200, c.clave)
})

test('I-SUC-59: lo que pasa en Centro no le cambia nada, ni un número, a quien trabaja en Norte', async () => {
    const sueltas = ['auth/listarRolesRuta', 'pos/obtenerAjustes', 'comprobantes/obtener', ...Object.keys(SIN_DATOS_DE_SUCURSAL).filter((r) => r.startsWith('GET '))]
    // Exportar el libro deja su propio renglón en la bitácora; dice lo mismo que farmacia/libro.
    const pedidos = [...deTipo('lista').filter((c) => c.cuerpo === undefined && c.clave !== 'farmacia/exportar'), ...sueltas.map((clave): Caso => ({ clave, tipo: 'lista' }))]
    const contestar = async (token: string, todas: boolean) => {
        const r: Record<string, string> = {}
        for (const c of pedidos) {
            const { estado, texto } = await pedir(token, c, norte.id, todas && c.filtro ? con(c, c.filtro === 'sucursal' ? 'todas' : 'todos') : undefined)
            // Lo que cambia solo entre dos pedidos iguales: qué hora es y cuándo vence la sesión, cuánto tardó la base y a qué hora se verificó el libro.
            r[c.clave] = `${estado} ${texto.replace(/"(ahora|\w*[eE]xpiraEn|latenciaMs|verificadoEn)":[^,}]*/g, '"$1"')}`
        }
        return r
    }
    const [suyas, todas] = [await contestar(deNorte, false), await contestar(veTodas, true)]
    await seguirEnCentro()
    assert.deepEqual(await contestar(deNorte, false), suyas)
    // El control: a quien ve todas sí le cambian. Si no, arriba se compararía algo que no se mueve.
    const despues = await contestar(veTodas, true)
    for (const c of ['auth/listarRolesRuta', 'farmacia/alertas', 'inventario/movimientos', 'ventas/listar', 'GET /documentos/resumen', 'GET /sistema/salud']) assert.notEqual(despues[c], todas[c], c)
})

test('I-SUC-50: cada ruta tiene su caso, o dice por qué no hace falta', () => {
    const manejadores = readdirSync(join(RAIZ, 'lib')).filter((m) => existsSync(join(RAIZ, 'lib', m, 'rutas.ts')))
        .flatMap((m) => [...readFileSync(join(RAIZ, 'lib', m, 'rutas.ts'), 'utf8').matchAll(/^export const (\w+)/gm)].map((x) => `${m}/${x[1]}`))
    assert.ok(manejadores.length >= 55, `solo se encontraron ${manejadores.length} manejadores`)
    const rutas = [...manejadores, ...Object.keys(CLASE_DE_RUTA)]
    const conCaso = new Set(casos.map((c) => c.clave))
    assert.deepEqual(rutas.filter((r) => !conCaso.has(r) && !(r in SIN_DATOS_DE_SUCURSAL)), [], 'sin caso ni motivo')
    assert.deepEqual(rutas.filter((r) => conCaso.has(r) && r in SIN_DATOS_DE_SUCURSAL), [], 'con caso y con motivo')
    assert.deepEqual([...conCaso, ...Object.keys(SIN_DATOS_DE_SUCURSAL)].filter((r) => !rutas.includes(r)), [], 'ya no existen')
})

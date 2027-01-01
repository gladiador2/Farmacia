// Cada sucursal vende su stock y cobra en su caja; la firma del regente, las recetas usadas y el reintento de un cobro miran
// en cuál se está.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { crearAutorizacion } from '../auth/autorizaciones.ts'
import type { ContextoAutorizacion } from '../auth/autorizaciones.ts'
import { ingresarMercaderia } from '../inventario/movimientos.ts'
import { escribirAjuste } from '../pos/ajustes.ts'
import { consultar } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { hoyParaguay } from '../pos/fechas.ts'
import { articuloConLote, crearUsuarioConRol, dosSucursales } from '../pos/pruebas/fixtures.ts'
import type { SucursalDePrueba, UsuarioDePrueba } from '../pos/pruebas/fixtures.ts'
import type { ActorPos } from '../sucursales/alcance.ts'
import { actorDeProceso } from '../sucursales/sucursales.ts'
import { crearVenta } from './crear-venta.ts'
import type { PedidoVentaEntrada, RecetaPedido } from './esquemas.ts'

const PRECIO = 1100
const DISPENSAR = 'farmacia.controlados.dispensar'
const HOY = hoyParaguay().split('-').reverse().join('/')

let admin: UsuarioDePrueba
let centro: SucursalDePrueba
let norte: SucursalDePrueba
/** El administrador, parado en cada una. */
let enCentro: ActorPos
let enNorte: ActorPos
/** Trabajan solo en una. */
let cajeroNorte: UsuarioDePrueba
let regenteCentro: UsuarioDePrueba
let regenteNorte: UsuarioDePrueba
let ip = 0

before(async () => {
    admin = await crearUsuarioConRol('administrador')
    ;({ centro, norte } = await dosSucursales(admin.id))
    enCentro = await actorDeProceso(admin.id, centro.id)
    enNorte = await actorDeProceso(admin.id, norte.id)
    cajeroNorte = await crearUsuarioConRol('cajero', [], [norte.id])
    regenteCentro = await crearUsuarioConRol('regente', [], [centro.id])
    regenteNorte = await crearUsuarioConRol('regente', [], [norte.id])
    await escribirAjuste('ventas.emitirFactura', false, admin.id)
})

after(async () => {
    await escribirAjuste('ventas.emitirFactura', true, admin.id)
})

const falla = (codigo: string, mensaje: string | RegExp, detalles?: unknown) => (e: unknown) => {
    assert.ok(e instanceof ErrorPos, String(e))
    assert.equal(e.codigo, codigo, e.message)
    if (typeof mensaje === 'string') assert.equal(e.message, mensaje)
    else assert.match(e.message, mensaje)
    if (detalles !== undefined) assert.deepEqual(e.detalles, detalles)
    return true
}

interface Producto {
    id: number
    nombre: string
    unidad: number
    /** Vence antes que el de Norte. */
    enCentro: number
    enNorte: number
}

/** Un producto con 10 unidades en cada sucursal. */
async function producto(extra: Record<string, unknown> = {}): Promise<Producto> {
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, extra, vencimiento: '2095-01-31', cantidad: 10, sucursalId: centro.id })
    const unidad = articulo.presentaciones.find((p) => p.factor === 1)?.id ?? 0
    const ingreso = await ingresarMercaderia({ proveedor: 'Droguería', items: [{ articuloId: articulo.id, presentacionId: unidad, cantidad: 10, lote: 'DE-NORTE', vencimiento: '2098-06-30' }] }, enNorte)
    return { id: articulo.id, nombre: articulo.nombreComercial, unidad, enCentro: loteId, enNorte: ingreso.movimientos[0].loteId }
}

const pedido = (p: Producto, loteId: number, mas: Partial<PedidoVentaEntrada> = {}, receta?: RecetaPedido): PedidoVentaEntrada => ({
    idempotencia: randomUUID(),
    items: [{ presentacionId: p.unidad, cantidad: 1, loteId, ...(receta ? { recetaRef: receta.ref } : {}) }],
    ...(receta ? { recetas: [receta] } : {}),
    pagos: [{ tipo: 'efectivo', monto: PRECIO }],
    ...mas,
})

const saldos = async (p: Producto) => (await consultar<{ saldo: number }>('SELECT saldo FROM pos.lotes WHERE id = ANY($1::int[]) ORDER BY array_position($1::int[], id)', [[p.enCentro, p.enNorte]])).map((l) => l.saldo)

const recetaNueva = (): RecetaPedido => ({
    ref: 'r', tipo: 'oficial', numero: `RX-${++ip}${Date.now()}`, fechaEmision: hoyParaguay(), prescriptor: { nombre: 'Dra. Receta', registro: `MP ${Date.now()}` },
    paciente: { nombre: 'Paciente', documentoTipo: 1, documento: '1234567' }, retenida: true,
})

const firmar = (quien: UsuarioDePrueba, s: ActorPos, contexto: ContextoAutorizacion) =>
    crearAutorizacion({ usuario: quien.usuario, clave: quien.clave, permiso: DISPENSAR, contexto }, s, { ip: `suc-${++ip}` })

test('I-SUC-31: se vende el stock de la sucursal, aunque en otra haya un lote que vence antes, y se cobra en su caja', async () => {
    const p = await producto()
    // Sin permiso para cambiar de lote: si el de Centro contara, pediría la firma de un supervisor.
    const { venta } = await crearVenta(pedido(p, p.enNorte), cajeroNorte.actor)
    assert.deepEqual(await saldos(p), [10, 9])
    const [fila] = await consultar(
        `SELECT v.sucursal_id, m.sucursal_id AS caja_sucursal, m.caja_id, k.sucursal_id AS kardex_sucursal
         FROM pos.ventas v JOIN pos.movimientos_caja m ON m.venta_id = v.id JOIN pos.movimientos_stock k ON k.venta_id = v.id WHERE v.id = $1`,
        [venta.id]
    )
    assert.deepEqual(fila, { sucursal_id: norte.id, caja_sucursal: norte.id, caja_id: norte.cajaId, kardex_sucursal: norte.id })

    // El de Centro no es de acá: se contesta igual que con el lote de otro producto.
    const ajeno = falla('VALIDACION', `Ítem 1: el lote no corresponde a ${p.nombre}`)
    await assert.rejects(crearVenta(pedido(p, p.enCentro), cajeroNorte.actor), ajeno)
    await assert.rejects(crearVenta(pedido(p, p.enCentro), enNorte), ajeno)
    await assert.rejects(crearVenta(pedido(p, (await producto()).enNorte), cajeroNorte.actor), ajeno)
    assert.deepEqual(await saldos(p), [10, 9])
})

test('I-SUC-31: quien ve una sucursal sin trabajar en ella no vende ahí, y sin elegir ninguna tampoco', async () => {
    const p = await producto()
    const mira = await actorDeProceso((await crearUsuarioConRol('cajero', [{ permiso: 'sucursales.ver_todas', concedido: true }], [norte.id])).id, centro.id)
    await assert.rejects(crearVenta(pedido(p, p.enCentro), mira), falla('SIN_PERMISO', 'No trabajás en «Centro»: solo podés ver sus datos'))
    const sinElegir = { ...enNorte, alcance: { ...enNorte.alcance, actual: null } }
    await assert.rejects(crearVenta(pedido(p, p.enNorte), sinElegir), falla('REQUIERE_SUCURSAL', 'Elegí en qué sucursal estás trabajando'))
    assert.deepEqual(await saldos(p), [10, 10])
})

test('I-SUC-32: un cobro que ya quedó registrado en una sucursal no se cobra otra vez en otra', async () => {
    const p = await producto()
    const cobro = pedido(p, p.enCentro)
    const { venta } = await crearVenta(cobro, enCentro)
    const ya = (donde: string) => falla('CONFLICTO', `El cobro ya quedó registrado ${donde}: es la venta N° ${venta.id}. Acá no se cobró nada.`, [{ ventaId: venta.id }])
    await assert.rejects(crearVenta(cobro, enNorte), ya('en «Centro»'))
    // Aunque en la otra haya cambiado el carrito.
    await assert.rejects(crearVenta({ ...cobro, items: pedido(p, p.enNorte).items }, enNorte), ya('en «Centro»'))
    await assert.rejects(crearVenta(cobro, cajeroNorte.actor), ya('en otra sucursal'))
    // En la suya sigue siendo el mismo cobro.
    const otraVez = await crearVenta(cobro, enCentro)
    assert.deepEqual([otraVez.yaExistia, otraVez.venta.id], [true, venta.id])
    assert.deepEqual(await consultar('SELECT id, sucursal_id FROM pos.ventas WHERE idempotencia = $1', [cobro.idempotencia]), [{ id: venta.id, sucursal_id: centro.id }])
    assert.deepEqual(await saldos(p), [9, 10])
})

test('I-SUC-33: firma quien trabaja en la sucursal, y la firma vale solo en ella', async () => {
    const p = await producto({ condicionVenta: 'controlado_psicotropico' })
    const contexto = { articuloIds: [p.id] }
    await assert.rejects(firmar(regenteCentro, cajeroNorte.actor, contexto), falla('SIN_PERMISO', 'Quien autoriza no trabaja en esta sucursal'))
    const fallidas = await consultar("SELECT detalle FROM pos.bitacora WHERE accion = 'autorizacion.fallida' AND usuario_id = $1", [regenteCentro.id])
    assert.deepEqual(fallidas, [{ detalle: { motivo: 'otra_sucursal', permiso: DISPENSAR } }])
    // Verla no alcanza: hay que trabajar en ella.
    const laMira = await crearUsuarioConRol('regente', [{ permiso: 'sucursales.ver_todas', concedido: true }], [centro.id])
    await assert.rejects(firmar(laMira, cajeroNorte.actor, contexto), falla('SIN_PERMISO', 'Quien autoriza no trabaja en esta sucursal'))

    const deAca = await firmar(regenteNorte, cajeroNorte.actor, contexto)
    assert.deepEqual(await consultar('SELECT sucursal_id FROM pos.autorizaciones WHERE id = $1', [deAca.id]), [{ sucursal_id: norte.id }])
    await crearVenta(pedido(p, p.enNorte, { autorizaciones: [deAca.id] }, recetaNueva()), cajeroNorte.actor)

    // Quien trabaja en las dos la pidió en Centro y se cambió a Norte.
    const enLasDos = await crearUsuarioConRol('cajero', [], [centro.id, norte.id])
    const deCentro = await firmar(regenteCentro, await actorDeProceso(enLasDos.id, centro.id), contexto)
    const cambiado = await actorDeProceso(enLasDos.id, norte.id)
    await assert.rejects(crearVenta(pedido(p, p.enNorte, { autorizaciones: [deCentro.id] }, recetaNueva()), cambiado), falla('AUTORIZACION_INVALIDA', /no es válida/))
    assert.deepEqual(await consultar('SELECT usada_en FROM pos.autorizaciones WHERE id = $1', [deCentro.id]), [{ usada_en: null }])
    assert.deepEqual(await saldos(p), [10, 9])
})

test('I-SUC-34: una receta que ya se usó en otra sucursal avisa; a quien no la ve no le dice la venta ni qué se llevó', async () => {
    const p = await producto({ condicionVenta: 'controlado_psicotropico' })
    const receta = recetaNueva()
    const { venta } = await crearVenta(pedido(p, p.enCentro, {}, receta), enCentro)

    const aviso = (uso: string) => falla('REQUIERE_CONFIRMACION', `La receta N° ${receta.numero} ya se usó. ${uso}.`, [{ receta: receta.numero, usos: [uso] }])
    await assert.rejects(crearVenta(pedido(p, p.enNorte, {}, receta), regenteNorte.actor), aviso(`En otra sucursal, el ${HOY}`))
    await assert.rejects(crearVenta(pedido(p, p.enNorte, {}, receta), enNorte), aviso(`Venta N° ${venta.id} en «Centro» del ${HOY}: 1× ${p.nombre} (Unidad)`))
    await assert.rejects(crearVenta(pedido(p, p.enCentro, {}, receta), enCentro), aviso(`Venta N° ${venta.id} del ${HOY}: 1× ${p.nombre} (Unidad)`))

    await crearVenta(pedido(p, p.enNorte, { recetasRepetidas: [receta.numero] }, receta), regenteNorte.actor)
    assert.deepEqual(await saldos(p), [9, 9])
})

test('I-SUC-56: la bitácora de una receta repetida da los números de las ventas de su sucursal y, de las demás, solo cuándo fueron', async () => {
    const p = await producto({ condicionVenta: 'controlado_psicotropico' })
    const receta = recetaNueva()
    const vender = async (lote: number, actor: ActorPos) =>
        (await crearVenta(pedido(p, lote, { recetasRepetidas: [receta.numero] }, receta), actor)).venta.id
    const anotado = async (ventaId: number) =>
        (await consultar("SELECT detalle FROM pos.bitacora WHERE accion = 'receta.repetida' AND entidad_id = $1", [String(ventaId)])).map((f) => f.detalle)

    await vender(p.enCentro, enCentro)
    // Da lo mismo que quien vende vea las dos: la lee después quien trabaja solo en esta.
    const primera = await vender(p.enNorte, enNorte)
    assert.deepEqual(await anotado(primera), [{ receta: receta.numero, ventasAnteriores: [], enOtrasSucursales: [HOY] }])
    const segunda = await vender(p.enNorte, regenteNorte.actor)
    assert.deepEqual(await anotado(segunda), [{ receta: receta.numero, ventasAnteriores: [primera], enOtrasSucursales: [HOY] }])
})

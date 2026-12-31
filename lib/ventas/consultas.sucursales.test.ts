// El historial es el de la sucursal: una venta de otra no existe para quien no la ve, y quien la ve sin estar en ella solo la mira.
// Se anula y se devuelve en la que vendió, aunque lo confirme SIFEN después de cerrarla.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { consultar } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { escribirAjuste } from '../pos/ajustes.ts'
import { articuloConLote, crearUsuarioConRol, dosSucursales, usuarioConSesion } from '../pos/pruebas/fixtures.ts'
import type { SucursalDePrueba, UsuarioDePrueba } from '../pos/pruebas/fixtures.ts'
import type { VentaDetalle } from '../pos-types.ts'
import { arrancarSifen } from '../sifen/arranque.ts'
import { calcularDv } from '../sifen/domain/ruc.ts'
import { detenerCola } from '../sifen/nucleo/cola.ts'
import { detenerRecuperacionEventos } from '../sifen/nucleo/eventos.ts'
import { detenerConsultaLotes } from '../sifen/nucleo/lotes.ts'
import { cancelarFactura } from '../sifen/pos-puente.ts'
import type { ActorPos } from '../sucursales/alcance.ts'
import { actorDeProceso } from '../sucursales/sucursales.ts'
import { anularVenta } from './anular-venta.ts'
import { conciliarVentas } from './conciliar.ts'
import { kudeDeVenta, listarVentas, obtenerVenta, ticketDeVenta } from './consultas.ts'
import type { ListadoVentas } from './consultas.ts'
import { crearVenta } from './crear-venta.ts'
import { crearDevolucion, reintentarDevolucion } from './devoluciones.ts'
import type { PedidoVentaEntrada } from './esquemas.ts'
import * as rutas from './rutas.ts'

const PRECIO = 1100

let admin: UsuarioDePrueba
let centro: SucursalDePrueba
let norte: SucursalDePrueba
/** El administrador, parado en cada una. */
let enCentro: ActorPos
let enNorte: ActorPos
/** Trabaja solo en Norte. */
let regenteNorte: UsuarioDePrueba
/** Trabaja en Norte, ve todas y está mirando Centro. */
let mira: ActorPos

before(async () => {
    admin = await crearUsuarioConRol('administrador')
    ;({ centro, norte } = await dosSucursales(admin.id))
    assert.equal(await arrancarSifen(), true)
    enCentro = await actorDeProceso(admin.id, centro.id)
    enNorte = await actorDeProceso(admin.id, norte.id)
    regenteNorte = await crearUsuarioConRol('regente', [], [norte.id])
    mira = await actorDeProceso((await crearUsuarioConRol('regente', [{ permiso: 'sucursales.ver_todas', concedido: true }], [norte.id])).id, centro.id)
})

after(async () => {
    await escribirAjuste('ventas.emitirFactura', true, admin.id)
    detenerConsultaLotes()
    await detenerRecuperacionEventos()
    await detenerCola(5000)
})

const falla = (codigo: string, mensaje: string) => (e: unknown) => {
    assert.ok(e instanceof ErrorPos, String(e))
    assert.deepEqual([e.codigo, e.message], [codigo, mensaje])
    return true
}

interface Vendida {
    id: number
    loteId: number
    itemId: number
    documentoId: number
}

/** Dos unidades de un producto nuevo, con 10 en la sucursal que vende. `documentoId` 0: sin factura. */
async function vender(donde: SucursalDePrueba, opciones: { conFactura?: boolean; cliente?: PedidoVentaEntrada['cliente'] } = {}): Promise<Vendida> {
    await escribirAjuste('ventas.emitirFactura', opciones.conFactura ?? false, admin.id)
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, cantidad: 10, sucursalId: donde.id })
    const { venta } = await crearVenta(
        {
            idempotencia: randomUUID(),
            ...(opciones.cliente ? { cliente: opciones.cliente } : {}),
            items: [{ presentacionId: articulo.presentaciones.find((p) => p.factor === 1)?.id ?? 0, cantidad: 2, loteId }],
            pagos: [{ tipo: 'efectivo', monto: 2 * PRECIO }],
        },
        donde.id === centro.id ? enCentro : enNorte,
        { esperarSegundos: 30 }
    )
    const [item] = await consultar<{ id: number }>('SELECT id FROM pos.venta_items WHERE venta_id = $1', [venta.id])
    return { id: venta.id, loteId, itemId: item.id, documentoId: venta.documentoId ?? 0 }
}

const estadoDe = async (id: number) => (await consultar<{ estado: string }>('SELECT estado FROM pos.ventas WHERE id = $1', [id]))[0].estado
const saldo = async (loteId: number) => (await consultar<{ saldo: number }>('SELECT saldo FROM pos.lotes WHERE id = $1', [loteId]))[0].saldo
const devolverUna = (v: Vendida) => ({ items: [{ ventaItemId: v.itemId, cantidad: 1 }], motivoSifen: 2, motivo: 'Envase dañado' })

/** Una devolución que quedó a medias: se registró y falta la nota de crédito. */
async function devolucionEnCurso(v: Vendida, donde: SucursalDePrueba): Promise<number> {
    const [d] = await consultar<{ id: number }>(
        "INSERT INTO pos.devoluciones (sucursal_id, venta_id, motivo_sifen, motivo, total, usuario_id, caja_id) VALUES ($1, $2, 2, 'A medias', $3, $4, $5) RETURNING id",
        [donde.id, v.id, PRECIO, admin.id, donde.cajaId]
    )
    await consultar('INSERT INTO pos.devolucion_items (devolucion_id, venta_item_id, cantidad, cantidad_base) VALUES ($1, $2, 1, 1)', [d.id, v.itemId])
    return d.id
}

const pedir = (ruta: string, token: string) => new Request(`http://localhost:3000${ruta}`, { headers: { host: 'localhost:3000', cookie: `farmacia_sesion=${token}` } })
const conId = (id: number) => ({ params: Promise.resolve({ id: String(id) }) })

test('I-SUC-35: desde Norte, una venta de Centro no existe: ni verla, ni sus comprobantes, ni anularla, ni devolverla', async () => {
    // Sin cliente: si se mirara la factura antes que la sucursal, contestaría que es innominada.
    const v = await vender(centro, { conFactura: true })
    const noExiste = falla('NO_ENCONTRADO', 'No existe la venta')
    await assert.rejects(obtenerVenta(v.id, regenteNorte.actor), noExiste)
    await assert.rejects(ticketDeVenta(v.id, regenteNorte.actor), noExiste)
    await assert.rejects(kudeDeVenta(v.id, regenteNorte.actor), noExiste)
    await assert.rejects(anularVenta(v.id, { motivo: 'Desde otra sucursal' }, regenteNorte.actor), noExiste)
    await assert.rejects(crearDevolucion(v.id, devolverUna(v), regenteNorte.actor), noExiste)
    const enCurso = await devolucionEnCurso(await vender(centro), centro)
    await assert.rejects(reintentarDevolucion(enCurso, regenteNorte.actor), falla('NO_ENCONTRADO', 'No existe la devolución'))
    assert.deepEqual([await estadoDe(v.id), await saldo(v.loteId)], ['confirmada', 8])
})

test('I-SUC-35: por la API, pedir una venta de otra sucursal contesta 404 sin conciliarla antes', async () => {
    const v = await vender(centro, { conFactura: true })
    await cancelarFactura(v.documentoId, 'Cancelada desde Facturación', { usuarioId: admin.id, tokenId: null })
    const { token } = await usuarioConSesion('regente', undefined, [norte.id])
    const r = await rutas.obtener(pedir(`/api/ventas/${v.id}`, token), conId(v.id))
    assert.equal(r.status, 404, await r.clone().text())
    assert.equal(await estadoDe(v.id), 'confirmada')
    // Quien la ve la encuentra ya al día.
    const deCentro = await usuarioConSesion('regente', undefined, [centro.id])
    const visto = await rutas.obtener(pedir(`/api/ventas/${v.id}`, deCentro.token), conId(v.id))
    assert.equal(((await visto.json()) as { data: VentaDetalle }).data.estado, 'anulada')
})

test('I-SUC-36: quien ve Centro sin trabajar ahí mira la venta y sus comprobantes, y no la anula ni la devuelve', async () => {
    const v = await vender(centro, { conFactura: true })
    const d = await obtenerVenta(v.id, mira)
    assert.deepEqual(d.sucursal, { id: centro.id, nombre: 'Centro' })
    const motivo = 'No trabajás en «Centro»: solo podés ver sus datos'
    assert.deepEqual([d.acciones.anular, d.acciones.devolver], [{ permitido: false, motivo }, { permitido: false, motivo }])
    assert.deepEqual([d.acciones.reimprimir.permitido, d.acciones.kude.permitido], [true, true])
    assert.ok((await ticketDeVenta(v.id, mira)).renglones.length > 0)
    assert.equal((await kudeDeVenta(v.id, mira)).subarray(0, 4).toString(), '%PDF')
    await assert.rejects(anularVenta(v.id, { motivo: 'Solo mira' }, mira), falla('SIN_PERMISO', motivo))
    await assert.rejects(crearDevolucion(v.id, devolverUna(v), mira), falla('SIN_PERMISO', motivo))
    await assert.rejects(reintentarDevolucion(await devolucionEnCurso(await vender(centro), centro), mira), falla('SIN_PERMISO', motivo))
    assert.deepEqual([await estadoDe(v.id), await saldo(v.loteId)], ['confirmada', 8])
})

test('I-SUC-36: quien trabaja en las dos tiene que pasarse a la que vendió para anular o devolver', async () => {
    const v = await vender(centro)
    const motivo = 'Es de «Centro»: cambiá a esa sucursal para seguir'
    assert.deepEqual((await obtenerVenta(v.id, enNorte)).acciones.anular, { permitido: false, motivo })
    await assert.rejects(anularVenta(v.id, { motivo: 'Parado en Norte' }, enNorte), falla('REQUIERE_SUCURSAL', motivo))
    await assert.rejects(crearDevolucion(v.id, devolverUna(v), enNorte), falla('REQUIERE_SUCURSAL', motivo))
    assert.deepEqual((await obtenerVenta(v.id, enCentro)).acciones.anular, { permitido: true, motivo: null })
    assert.equal(await anularVenta(v.id, { motivo: 'Parado en Centro' }, enCentro), 'anulada')
    assert.equal(await saldo(v.loteId), 10)
})

test('I-SUC-36: en la sucursal que vendió se devuelve al mismo lote y con la plata de su caja', async () => {
    const v = await vender(norte)
    const d = await crearDevolucion(v.id, devolverUna(v), regenteNorte.actor)
    assert.equal(d.estado, 'confirmada')
    assert.equal(await saldo(v.loteId), 9)
    const [fila] = await consultar(
        `SELECT d.sucursal_id, m.sucursal_id AS caja_sucursal, m.caja_id, m.monto::int AS monto, k.sucursal_id AS kardex_sucursal
         FROM pos.devoluciones d JOIN pos.movimientos_caja m ON m.devolucion_id = d.id JOIN pos.movimientos_stock k ON k.devolucion_id = d.id WHERE d.id = $1`,
        [d.id]
    )
    assert.deepEqual(fila, { sucursal_id: norte.id, caja_sucursal: norte.id, caja_id: norte.cajaId, monto: -PRECIO, kardex_sucursal: norte.id })
})

test('I-SUC-37: SIFEN confirma una anulación de una sucursal que ya cerró: el stock y la plata vuelven a ella', async () => {
    const v = await vender(norte, { conFactura: true })
    const queda = await vender(norte)
    // Se pidió anularla, el servidor se cortó antes de que SIFEN contestara y después cerraron la sucursal.
    await consultar(
        "UPDATE pos.ventas SET estado = 'anulacion_pendiente', motivo_anulacion = 'Se arrepintió', anulada_por = $2, anulacion_caja_id = $3, anulacion_reintegro = 'mismo' WHERE id = $1",
        [v.id, regenteNorte.id, norte.cajaId]
    )
    await cancelarFactura(v.documentoId, 'Se arrepintió', { usuarioId: regenteNorte.id, tokenId: null })
    await consultar('UPDATE pos.sucursales SET activa = false WHERE id = $1', [norte.id])
    try {
        await conciliarVentas()
        assert.deepEqual([await estadoDe(v.id), await saldo(v.loteId)], ['anulada', 10])
        const [fila] = await consultar(
            `SELECT m.sucursal_id AS caja_sucursal, m.caja_id, m.monto::int AS monto, k.sucursal_id AS kardex_sucursal
             FROM pos.movimientos_caja m JOIN pos.movimientos_stock k ON k.venta_id = m.venta_id AND k.tipo = 'anulacion_venta' WHERE m.venta_id = $1 AND m.tipo = 'anulacion'`,
            [v.id]
        )
        assert.deepEqual(fila, { caja_sucursal: norte.id, caja_id: norte.cajaId, monto: -2 * PRECIO, kardex_sucursal: norte.id })
        // Lo demás de la sucursal cerrada se sigue viendo, y no se toca.
        const { acciones } = await obtenerVenta(queda.id, await actorDeProceso(admin.id, norte.id))
        assert.deepEqual(acciones.anular, { permitido: false, motivo: '«Norte» está cerrada: solo podés ver sus datos' })
    } finally {
        await consultar('UPDATE pos.sucursales SET activa = true WHERE id = $1', [norte.id])
    }
})

test('I-SUC-38: buscar por número de factura, RUC, CDC, nombre o número no trae las ventas de otra sucursal', async () => {
    const base = String(80_000_000 + Math.floor(Math.random() * 9_000_000))
    const v = await vender(centro, { conFactura: true, cliente: { ruc: `${base}-${calcularDv(base)}`, nombre: `Comercial ${base} SA` } })
    const { documento, referencia } = await obtenerVenta(v.id, enCentro)
    for (const q of [documento?.numero, base, documento?.cdc, `Comercial ${base}`, referencia]) {
        assert.ok(q)
        assert.deepEqual(await listarVentas({ sucursales: [norte.id], q }), { items: [], total: 0, pagina: 1, porPagina: 50 }, q)
        assert.deepEqual((await listarVentas({ sucursales: [centro.id], q })).items.map((x) => [x.id, x.sucursal]), [[v.id, { id: centro.id, nombre: 'Centro' }]], q)
        assert.equal((await listarVentas({ sucursales: [norte.id, centro.id], q })).total, 1, q)
    }
    assert.deepEqual((await listarVentas({ sucursales: [norte.id], q: String(v.id) })).items.filter((x) => x.id === v.id), [])
})

test('I-SUC-38: la lista es la de la sucursal en la que se está; las otras, solo si se ven', async () => {
    const [deCentro, deNorte] = [await vender(centro), await vender(norte)]
    const { token } = await usuarioConSesion('cajero', undefined, [norte.id])
    const lista = async (t: string, filtro = '') => {
        const r = await rutas.listar(pedir(`/api/ventas${filtro}`, t), {})
        return { status: r.status, ids: r.status === 200 ? ((await r.json()) as { data: ListadoVentas }).data.items.map((x) => x.id) : [] }
    }
    const suya = await lista(token)
    assert.ok(suya.ids.includes(deNorte.id) && !suya.ids.includes(deCentro.id), JSON.stringify(suya))
    assert.equal((await lista(token, `?sucursal=${centro.id}`)).status, 403)
    assert.ok(!(await lista(token, '?sucursal=todas')).ids.includes(deCentro.id))
    const auditor = await usuarioConSesion('administrador')
    const todas = await lista(auditor.token, '?sucursal=todas')
    assert.ok(todas.ids.includes(deNorte.id) && todas.ids.includes(deCentro.id), JSON.stringify(todas))
})

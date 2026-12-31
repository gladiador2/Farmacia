// I-DEV-01/02 e I-CON-06 (SPEC 10.3): devoluciones con nota de crédito al mismo lote.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cambiarEstadoLote } from '../inventario/lotes.ts'
import { abrirStock } from '../inventario/movimientos.ts'
import { escribirAjuste } from '../pos/ajustes.ts'
import { consultar } from '../pos/db.ts'
import { abrirCajaDePrueba, articuloConLote, CASA_CENTRAL, crearUsuarioConRol } from '../pos/pruebas/fixtures.ts'
import type { UsuarioDePrueba } from '../pos/pruebas/fixtures.ts'
import type { ArticuloCatalogo } from '../pos-types.ts'
import { arrancarSifen } from '../sifen/arranque.ts'
import { detenerCola } from '../sifen/nucleo/cola.ts'
import { detenerRecuperacionEventos } from '../sifen/nucleo/eventos.ts'
import { detenerConsultaLotes } from '../sifen/nucleo/lotes.ts'
import { configurarSifenPrueba } from '../sifen/pruebas/configurar.ts'
import { detalleDocumento } from '../sifen/pos-puente.ts'
import { actorDeProceso } from '../sucursales/sucursales.ts'
import { anularVenta } from './anular-venta.ts'
import { obtenerVenta } from './consultas.ts'
import { crearVenta } from './crear-venta.ts'
import { crearDevolucion, reintentarDevolucion } from './devoluciones.ts'

const esCodigo = (codigo: string) => (e: unknown) => {
    const c = (e as { codigo?: string }).codigo
    if (c !== codigo) throw new Error(`Se esperaba ${codigo} y vino ${c ?? String(e)}: ${(e as Error).message}`)
    return true
}

let admin: UsuarioDePrueba
let regente: UsuarioDePrueba

before(async () => {
    admin = await crearUsuarioConRol('administrador')
    regente = await crearUsuarioConRol('regente')
    await configurarSifenPrueba(admin.id)
    assert.equal(await arrancarSifen(), true)
    await abrirCajaDePrueba(admin.id)
})

after(async () => {
    await escribirAjuste('ventas.emitirFactura', true, admin.id)
    detenerConsultaLotes()
    await detenerRecuperacionEventos()
    await detenerCola(5000)
})

const sesion = (u: UsuarioDePrueba) => actorDeProceso(u.id)
const unidad = (a: ArticuloCatalogo) => a.presentaciones.find((p) => p.factor === 1)?.id ?? 0
const saldo = async (loteId: number) => (await consultar<{ saldo: number }>('SELECT saldo FROM pos.lotes WHERE id = $1', [loteId]))[0].saldo

async function venta(conFactura: boolean, cantidad = 3) {
    await escribirAjuste('ventas.emitirFactura', conFactura, admin.id)
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 20 })
    const r = await crearVenta(
        { idempotencia: randomUUID(), items: [{ presentacionId: unidad(articulo), cantidad, loteId }], pagos: [{ tipo: 'efectivo', monto: 1100 * cantidad }] },
        await sesion(regente),
        { esperarSegundos: 30 }
    )
    const d = await obtenerVenta(r.venta.id, regente.actor)
    return { loteId, ventaId: r.venta.id, item: d.items[0].id, documentoId: r.venta.documentoId }
}

test('I-DEV-01: factura innominada: sin cliente → VALIDACION; con cliente → nominada, NC y 1 unidad al mismo lote (aunque esté en cuarentena)', async () => {
    const v = await venta(true)
    assert.equal(await saldo(v.loteId), 17)
    const datos = { items: [{ ventaItemId: v.item, cantidad: 1 }], motivoSifen: 2, motivo: 'Envase dañado' }
    await assert.rejects(crearDevolucion(v.ventaId, datos, regente.actor), esCodigo('VALIDACION'))
    assert.equal((await consultar('SELECT id FROM pos.devoluciones WHERE venta_id = $1', [v.ventaId])).length, 0)
    await cambiarEstadoLote(v.loteId, { estado: 'cuarentena', motivo: 'Revisión por devolución' }, admin.actor)
    const dev = await crearDevolucion(v.ventaId, { ...datos, cliente: { documento: '3456789', documentoTipo: 1, nombre: 'Cliente Que Devuelve' } }, regente.actor)
    assert.equal(dev.estado, 'confirmada')
    assert.ok(dev.documentoNcId)
    assert.equal(dev.total, 1100)
    assert.equal(await saldo(v.loteId), 18)
    const factura = await detalleDocumento(v.documentoId ?? 0)
    assert.notEqual(factura.receptorTipo, 'innominado')
    const nc = await detalleDocumento(dev.documentoNcId ?? 0)
    assert.equal(nc.referencia, `D-${dev.id}`)
    const [m] = await consultar<{ tipo: string; cantidad: number; revierte_id: number | null }>('SELECT tipo, cantidad, revierte_id FROM pos.movimientos_stock WHERE devolucion_id = $1', [dev.id])
    assert.deepEqual([m.tipo, m.cantidad, m.revierte_id !== null], ['devolucion_venta', 1, true])
    const d = await obtenerVenta(v.ventaId, regente.actor)
    assert.equal(d.items[0].devuelto, 1)
    assert.equal(d.devoluciones.length, 1)
})

test('I-DEV-02: devolver más de lo vendido (sumando devoluciones previas) → VALIDACION; reintentar es idempotente', async () => {
    const v = await venta(false)
    await crearDevolucion(v.ventaId, { items: [{ ventaItemId: v.item, cantidad: 2 }], motivoSifen: 2, motivo: 'Devuelve dos' }, regente.actor)
    assert.equal(await saldo(v.loteId), 19)
    await assert.rejects(crearDevolucion(v.ventaId, { items: [{ ventaItemId: v.item, cantidad: 2 }], motivoSifen: 2, motivo: 'Devuelve dos más' }, regente.actor), esCodigo('VALIDACION'))
    // Un borrador que quedó a medias (se arma a mano en la base de prueba) se confirma una sola vez.
    const [b] = await consultar<{ id: number }>("INSERT INTO pos.devoluciones (sucursal_id, venta_id, motivo_sifen, motivo, total, usuario_id) VALUES ($1, $2, 2, 'Borrador colgado', 1100, $3) RETURNING id", [CASA_CENTRAL, v.ventaId, regente.id])
    await consultar('INSERT INTO pos.devolucion_items (devolucion_id, venta_item_id, cantidad, cantidad_base) VALUES ($1, $2, 1, 1)', [b.id, v.item])
    const d = await obtenerVenta(v.ventaId, regente.actor)
    assert.equal(d.acciones.devolver.permitido, false)
    assert.equal((await reintentarDevolucion(b.id, regente.actor)).estado, 'confirmada')
    assert.equal((await reintentarDevolucion(b.id, regente.actor)).estado, 'confirmada')
    assert.equal(await saldo(v.loteId), 20)
    assert.equal((await obtenerVenta(v.ventaId, regente.actor)).acciones.devolver.permitido, false)
})

/** Segundo lote del mismo artículo, con stock: el carrito parte la cantidad en dos líneas cuando un lote no alcanza. */
async function otroLote(articuloId: number, vencimiento: string, cantidad: number): Promise<number> {
    const [l] = await consultar<{ id: number }>('INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento) VALUES ($1, $2, $3, $4) RETURNING id', [CASA_CENTRAL, articuloId, `B${articuloId}`, vencimiento])
    await abrirStock(l.id, cantidad, admin.actor)
    return l.id
}

const CLIENTE = { documento: '3456789', documentoTipo: 1 as const, nombre: 'Cliente Que Devuelve' }

test('I-DEV-03: mismo producto en dos líneas y descuento en una sola → la nota de crédito vale lo que se cobró', async () => {
    await escribirAjuste('ventas.emitirFactura', true, admin.id)
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 3 })
    const segundo = await otroLote(articulo.id, '2029-06-30', 10)
    const { venta: v } = await crearVenta(
        {
            idempotencia: randomUUID(),
            cliente: CLIENTE,
            items: [
                { presentacionId: unidad(articulo), cantidad: 3, loteId },
                { presentacionId: unidad(articulo), cantidad: 2, loteId: segundo, descuento: 100 },
            ],
            pagos: [{ tipo: 'efectivo', monto: 3 * 1100 + 2 * 1000 }],
        },
        await sesion(admin),
        { esperarSegundos: 30 }
    )
    const [entera, rebajada] = (await obtenerVenta(v.id, regente.actor)).items

    // Una sola unidad de la línea con descuento: se acredita a 1.000, no a los 1.100 de la otra línea.
    const una = await crearDevolucion(v.id, { items: [{ ventaItemId: rebajada.id, cantidad: 1 }], motivoSifen: 2, motivo: 'Devuelve la rebajada' }, regente.actor)
    assert.equal(una.total, 1000)
    assert.equal((await detalleDocumento(una.documentoNcId ?? 0)).total, 1000)

    // Lo que queda, con las dos líneas en la misma nota: entre las dos notas se acredita lo facturado, ni más ni menos.
    const resto = await crearDevolucion(v.id, { items: [{ ventaItemId: entera.id, cantidad: 3 }, { ventaItemId: rebajada.id, cantidad: 1 }], motivoSifen: 2, motivo: 'Devuelve el resto' }, regente.actor)
    assert.equal(resto.total, 4300)
    assert.equal((await detalleDocumento(resto.documentoNcId ?? 0)).total, 4300)
    assert.equal(una.total + resto.total, v.total)
    assert.deepEqual([await saldo(loteId), await saldo(segundo)], [3, 10])
})

test('I-DEV-04: repetir la devolución con la misma clave (se cortó la respuesta) no devuelve dos veces', async () => {
    const v = await venta(true)
    const clave = randomUUID()
    const datos = { idempotencia: clave, items: [{ ventaItemId: v.item, cantidad: 1 }], motivoSifen: 2, motivo: 'Envase dañado', cliente: CLIENTE }
    const primera = await crearDevolucion(v.ventaId, datos, regente.actor)
    assert.deepEqual([primera.estado, primera.yaExistia], ['confirmada', false])
    const repetida = await crearDevolucion(v.ventaId, datos, regente.actor)
    assert.deepEqual([repetida.id, repetida.documentoNcId, repetida.estado, repetida.yaExistia], [primera.id, primera.documentoNcId, 'confirmada', true])
    assert.equal(await saldo(v.loteId), 18)
    assert.equal((await consultar('SELECT id FROM pos.devoluciones WHERE venta_id = $1', [v.ventaId])).length, 1)
    // La misma clave con otros datos no es un reintento: avisa cuál quedó registrada y no toca nada.
    await assert.rejects(crearDevolucion(v.ventaId, { ...datos, items: [{ ventaItemId: v.item, cantidad: 2 }] }, regente.actor), (e: unknown) => {
        esCodigo('CONFLICTO')(e)
        assert.match((e as Error).message, new RegExp(`N° ${primera.id}\\b`))
        return true
    })
    assert.equal(await saldo(v.loteId), 18)
    // Otra clave es otra devolución: devolver de a una sigue funcionando.
    const otra = await crearDevolucion(v.ventaId, { ...datos, idempotencia: randomUUID() }, regente.actor)
    assert.notEqual(otra.id, primera.id)
    assert.equal(await saldo(v.loteId), 19)
})

test('I-DEV-05: dos pedidos iguales a la vez → una sola devolución', async () => {
    const v = await venta(false)
    const datos = { idempotencia: randomUUID(), items: [{ ventaItemId: v.item, cantidad: 1 }], motivoSifen: 2, motivo: 'Doble clic' }
    const [a, b] = await Promise.all([crearDevolucion(v.ventaId, datos, regente.actor), crearDevolucion(v.ventaId, datos, regente.actor)])
    assert.equal(a.id, b.id)
    assert.deepEqual([a.yaExistia, b.yaExistia].sort(), [false, true])
    assert.equal(await saldo(v.loteId), 18)
})

test('I-DEV-06: si la nota de crédito no salió, repetir con la misma clave completa la misma devolución; si falló, permite otra', async () => {
    const v = await venta(true)
    const datos = { idempotencia: randomUUID(), items: [{ ventaItemId: v.item, cantidad: 1 }], motivoSifen: 2, motivo: 'Envase dañado', cliente: CLIENTE }
    // Sin numeración de notas de crédito la devolución queda en curso (borrador) con el error.
    await consultar('UPDATE sifen.numeraciones SET activo = false WHERE tipo_documento = 5')
    try {
        await assert.rejects(crearDevolucion(v.ventaId, datos, regente.actor))
    } finally {
        await consultar('UPDATE sifen.numeraciones SET activo = true WHERE tipo_documento = 5')
    }
    const [borrador] = await consultar<{ id: number; estado: string }>('SELECT id, estado FROM pos.devoluciones WHERE venta_id = $1', [v.ventaId])
    assert.equal(borrador.estado, 'borrador')
    assert.equal(await saldo(v.loteId), 17)
    const hecha = await crearDevolucion(v.ventaId, datos, regente.actor)
    assert.deepEqual([hecha.id, hecha.estado, hecha.yaExistia], [borrador.id, 'confirmada', true])
    assert.equal(await saldo(v.loteId), 18)

    // Una devolución fallida no bloquea su clave: sus unidades quedaron libres y se puede volver a intentar.
    const clave = randomUUID()
    const [fallida] = await consultar<{ id: number }>(
        `INSERT INTO pos.devoluciones (sucursal_id, venta_id, motivo_sifen, motivo, total, usuario_id, estado, idempotencia, hash_pedido)
         VALUES ($1, $2, 2, 'Falló en SIFEN', 1100, $3, 'fallida', $4, repeat('0', 64)) RETURNING id`,
        [CASA_CENTRAL, v.ventaId, regente.id, clave]
    )
    const nueva = await crearDevolucion(v.ventaId, { ...datos, idempotencia: clave }, regente.actor)
    assert.notEqual(nueva.id, fallida.id)
    assert.deepEqual([nueva.estado, nueva.yaExistia], ['confirmada', false])
})

test('I-DEV-07: con devoluciones, «Anular» dice lo que se puede hacer de verdad, tenga o no factura', async () => {
    for (const conFactura of [true, false]) {
        const v = await venta(conFactura)
        const devolver = (cantidad: number) =>
            crearDevolucion(v.ventaId, { items: [{ ventaItemId: v.item, cantidad }], motivoSifen: 2, motivo: 'Envase dañado', ...(conFactura ? { cliente: CLIENTE } : {}) }, regente.actor)
        const acciones = async () => (await obtenerVenta(v.ventaId, regente.actor)).acciones
        assert.deepEqual((await acciones()).anular, { permitido: true, motivo: null })

        await devolver(1)
        const parcial = await acciones()
        assert.deepEqual(parcial.anular, { permitido: false, motivo: 'La venta tiene devoluciones: devolvé lo que queda' }, `con factura: ${conFactura}`)
        assert.equal(parcial.devolver.permitido, true)

        await devolver(2)
        const total = await acciones()
        assert.deepEqual(total.anular, { permitido: false, motivo: 'Ya se devolvió todo: no queda nada por anular' }, `con factura: ${conFactura}`)
        assert.deepEqual(total.devolver, { permitido: false, motivo: 'Ya se devolvió todo' })
    }
})

test('I-DEV-08: se devuelve lo que dice la nota de crédito, con el mismo redondeo que la venta (tenga o no factura)', async () => {
    for (const conFactura of [true, false]) {
        await escribirAjuste('ventas.emitirFactura', conFactura, admin.id)
        const { articulo, loteId } = await articuloConLote({
            usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 5,
            extra: { presentaciones: [{ nombre: 'Unidad', factor: 1, precio: 1030, codigoItem: `DEV${randomUUID().slice(0, 6)}`, esBase: true }] },
        })
        // 3 × 1.030 = 3.090: se cobran 3.050.
        const { venta: v } = await crearVenta(
            { idempotencia: randomUUID(), cliente: CLIENTE, items: [{ presentacionId: unidad(articulo), cantidad: 3, loteId }], pagos: [{ tipo: 'efectivo', monto: 3050 }] },
            await sesion(regente),
            { esperarSegundos: 30 }
        )
        const linea = (await obtenerVenta(v.id, regente.actor)).items[0].id
        let devuelto = 0
        for (const [cantidad, importe] of [[1, 1000], [2, 2050]]) {
            const d = await crearDevolucion(v.id, { items: [{ ventaItemId: linea, cantidad }], motivoSifen: 2, motivo: 'Envase dañado' }, regente.actor)
            assert.deepEqual([d.estado, d.total], ['confirmada', importe], `con factura: ${conFactura}`)
            if (conFactura) assert.equal((await detalleDocumento(d.documentoNcId ?? 0)).total, importe)
            devuelto += d.total
        }
        assert.equal(devuelto, v.total)
    }
})

test('I-DEV-09: el motivo de una devolución queda en la bitácora', async () => {
    const v = await venta(false)
    const d = await crearDevolucion(v.ventaId, { items: [{ ventaItemId: v.item, cantidad: 1 }], motivoSifen: 2, motivo: 'Envase dañado' }, regente.actor)
    const [b] = await consultar<{ detalle: unknown }>("SELECT detalle FROM pos.bitacora WHERE accion = 'devolucion.crear' AND entidad_id = $1", [String(d.id)])
    assert.deepEqual(b.detalle, { ventaId: v.ventaId, total: 1100, motivo: 'Envase dañado' })
})

test('I-CON-06: anulación y devolución en paralelo → una gana y la otra ESTADO_NO_PERMITE; stock coherente', async () => {
    for (let i = 0; i < 5; i++) {
        const v = await venta(false)
        const r = await Promise.allSettled([
            anularVenta(v.ventaId, { motivo: 'Anulación concurrente' }, regente.actor),
            crearDevolucion(v.ventaId, { items: [{ ventaItemId: v.item, cantidad: 1 }], motivoSifen: 2, motivo: 'Devolución concurrente' }, regente.actor),
        ])
        const codigos = r.map((x) => (x.status === 'fulfilled' ? 'OK' : (x.reason as { codigo?: string }).codigo))
        assert.deepEqual([...codigos].sort(), ['ESTADO_NO_PERMITE', 'OK'], codigos.join(','))
        assert.equal(await saldo(v.loteId), codigos[0] === 'OK' ? 20 : 18)
    }
})

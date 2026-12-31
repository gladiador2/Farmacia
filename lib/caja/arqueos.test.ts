// I-CAJ-01..12: el arqueo tiene en cuenta todo lo que pasó en su caja (ventas, anulaciones, notas de crédito, ingresos y
// retiros), una sola vez, y una vez cerrado no cambia más.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { escribirAjuste } from '../pos/ajustes.ts'
import { cambiosDeDetalle } from '../pos/bitacora-texto.ts'
import { consultar } from '../pos/db.ts'
import { articuloConLote, CASA_CENTRAL, crearUsuarioConRol } from '../pos/pruebas/fixtures.ts'
import type { UsuarioDePrueba } from '../pos/pruebas/fixtures.ts'
import type { ArqueoDetalle, FilaArqueo, MedioCaja } from '../pos-types.ts'
import { arrancarSifen } from '../sifen/arranque.ts'
import { detenerCola } from '../sifen/nucleo/cola.ts'
import { detenerRecuperacionEventos } from '../sifen/nucleo/eventos.ts'
import { detenerConsultaLotes } from '../sifen/nucleo/lotes.ts'
import { cancelarFactura } from '../sifen/pos-puente.ts'
import { configurarSifenPrueba } from '../sifen/pruebas/configurar.ts'
import type { ActorPos } from '../sucursales/alcance.ts'
import { actorDeProceso } from '../sucursales/sucursales.ts'
import { anularVenta } from '../ventas/anular-venta.ts'
import { conciliarVentas } from '../ventas/conciliar.ts'
import { obtenerVenta } from '../ventas/consultas.ts'
import { crearVenta } from '../ventas/crear-venta.ts'
import { crearDevolucion, reintentarDevolucion } from '../ventas/devoluciones.ts'
import type { PedidoVentaEntrada } from '../ventas/esquemas.ts'
import { abrirCaja, anotarManual, cerrarArqueo, listarArqueos, obtenerArqueo, operacionesDelArqueo, ticketDeArqueo, verArqueo } from './arqueos.ts'
import { crearCaja, editarCaja, listarCajas } from './cajas.ts'

const PRECIO = 1100
const CLIENTE = { documento: '3456789', documentoTipo: 1 as const, nombre: 'Cliente De Caja' }

let cajero: ActorPos
let regente: ActorPos
let otroCajero: ActorPos
let producto: { presentacionId: number; loteId: number }

const esCodigo = (codigo: string, texto?: RegExp) => (e: unknown) => {
    const { codigo: c, message } = e as { codigo?: string; message: string }
    if (c !== codigo) throw new Error(`Se esperaba ${codigo} y vino ${c ?? String(e)}: ${message}`)
    if (texto) assert.match(message, texto)
    return true
}

const sesionDe = (u: UsuarioDePrueba) => actorDeProceso(u.id)

before(async () => {
    const admin = await crearUsuarioConRol('administrador')
    cajero = await sesionDe(await crearUsuarioConRol('cajero'))
    otroCajero = await sesionDe(await crearUsuarioConRol('cajero'))
    regente = await sesionDe(await crearUsuarioConRol('regente'))
    await configurarSifenPrueba(admin.id)
    assert.equal(await arrancarSifen(), true)
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 5000 })
    producto = { presentacionId: articulo.presentaciones.find((p) => p.factor === 1)?.id ?? 0, loteId }
})

after(async () => {
    // Las demás pruebas venden en «Caja 1», que tiene que quedar como la única activa.
    await consultar("UPDATE pos.arqueos SET cerrado_en = now(), cerrado_por = abierto_por WHERE cerrado_en IS NULL AND caja_id <> (SELECT id FROM pos.cajas WHERE nombre = 'Caja 1')")
    await consultar("UPDATE pos.cajas SET activa = (nombre = 'Caja 1')")
    await escribirAjuste('ventas.emitirFactura', true, regente.usuarioId)
    detenerConsultaLotes()
    await detenerRecuperacionEventos()
    await detenerCola(5000)
})

/** Una caja propia de la prueba, abierta con ese fondo. */
async function cajaAbierta(fondoInicial = 0, quien = cajero): Promise<{ cajaId: number; arqueoId: number }> {
    const caja = await crearCaja({ nombre: `Caja ${randomUUID().slice(0, 8)}` }, regente)
    return { cajaId: caja.id, arqueoId: (await abrirCaja(caja.id, { fondoInicial }, quien)).id }
}

async function vender(cajaId: number, cantidad: number, medios: Partial<Record<MedioCaja, number>> = { efectivo: cantidad * PRECIO }, opciones: { factura?: boolean; extra?: Partial<PedidoVentaEntrada> } = {}) {
    await escribirAjuste('ventas.emitirFactura', opciones.factura === true, regente.usuarioId)
    const pagos = Object.entries(medios).map(([tipo, monto]) => ({ tipo: tipo as MedioCaja, monto, ...(tipo === 'otro' ? { descripcion: 'Vale' } : {}) }))
    const pedido = { idempotencia: randomUUID(), cajaId, items: [{ ...producto, cantidad }], pagos, ...opciones.extra }
    const r = await crearVenta(pedido, cajero, { esperarSegundos: 30 })
    return { pedido, ventaId: r.venta.id, documentoId: r.venta.documentoId, item: (await obtenerVenta(r.venta.id, regente)).items[0].id }
}

const devolucion = (item: number, cantidad: number, extra: Record<string, unknown> = {}) => ({ items: [{ ventaItemId: item, cantidad }], motivoSifen: 2, motivo: 'Envase dañado', ...extra })

const fila = (a: ArqueoDetalle, tipo: FilaArqueo['tipo']) => {
    const f = a.cuentas?.filas.find((x) => x.tipo === tipo)
    assert.ok(f, `sin fila ${tipo}`)
    return { cantidad: f.cantidad, montos: f.montos }
}
const esperado = (a: ArqueoDetalle) => Object.fromEntries((a.cuentas?.medios ?? []).filter((m) => m.esperado !== 0).map((m) => [m.medio, m.esperado]))
const ver = (arqueoId: number) => obtenerArqueo(arqueoId, regente)
/** Cierra contando exactamente lo que tiene que haber. */
async function cerrarJusto(arqueoId: number, quien = regente) {
    const a = await ver(arqueoId)
    const contado = Object.fromEntries((a.cuentas?.medios ?? []).map((m) => [m.medio, m.esperado]))
    return cerrarArqueo(arqueoId, { contado: { efectivo: 0, ...contado }, ultimoMovimientoId: a.ultimoMovimientoId }, quien)
}

test('I-CAJ-01: se abre con su fondo, una sola vez', async () => {
    const caja = await crearCaja({ nombre: '  Caja de prueba  ' }, regente)
    assert.deepEqual([caja.nombre, caja.activa, caja.arqueo], ['Caja de prueba', true, null])
    for (const fondoInicial of [-1, 1.5, '200000', undefined]) await assert.rejects(abrirCaja(caja.id, { fondoInicial }, cajero), esCodigo('VALIDACION'))
    const a = await abrirCaja(caja.id, { fondoInicial: 200000 }, cajero)
    assert.deepEqual([a.cajaId, a.caja, a.fondoInicial, a.cerradoEn, a.ultimoMovimientoId], [caja.id, 'Caja de prueba', 200000, null, 0])
    await assert.rejects(abrirCaja(caja.id, { fondoInicial: 0 }, regente), esCodigo('CONFLICTO', /ya está abierta/))
    await assert.rejects(abrirCaja(999999, { fondoInicial: 0 }, cajero), esCodigo('NO_ENCONTRADO'))
    assert.equal((await listarCajas([CASA_CENTRAL])).find((c) => c.id === caja.id)?.arqueo?.id, a.id)
    assert.deepEqual(esperado(await ver(a.id)), { efectivo: 200000 })
})

test('I-CAJ-02: sin la caja abierta no se vende; abierta, la venta entra una vez y con cada medio de pago', async () => {
    const caja = await crearCaja({ nombre: `Caja ${randomUUID().slice(0, 8)}` }, regente)
    const contar = async () => (await consultar<{ ventas: number; saldo: number }>('SELECT (SELECT count(*)::int FROM pos.ventas) AS ventas, saldo FROM pos.lotes WHERE id = $1', [producto.loteId]))[0]
    const antes = await contar()
    await assert.rejects(vender(caja.id, 2), esCodigo('CAJA_CERRADA', /cerrada/))
    assert.deepEqual(await contar(), antes)

    const { id: arqueoId } = await abrirCaja(caja.id, { fondoInicial: 10000 }, cajero)
    const v = await vender(caja.id, 10, { efectivo: 4000, tarjeta_debito: 5000, transferencia: 2000 })
    await vender(caja.id, 1, { otro: 1100 })
    // El reintento del mismo cobro no suma otra vez.
    assert.equal((await crearVenta(v.pedido, cajero)).yaExistia, true)
    const a = await ver(arqueoId)
    assert.deepEqual(fila(a, 'venta'), { cantidad: 2, montos: { efectivo: 4000, tarjeta_debito: 5000, transferencia: 2000, otro: 1100 } })
    assert.deepEqual(esperado(a), { efectivo: 14000, tarjeta_debito: 5000, transferencia: 2000, otro: 1100 })
    assert.deepEqual((await obtenerVenta(v.ventaId, regente)).caja, { nombre: caja.nombre, arqueoId })
})

test('I-CAJ-03: una anulación sale de la caja abierta ahora, por los medios en que se pagó o en efectivo', async () => {
    const { cajaId, arqueoId } = await cajaAbierta(50000)
    const comoSePago = await vender(cajaId, 10, { efectivo: 4000, tarjeta_debito: 7000 })
    const enEfectivo = await vender(cajaId, 5, { tarjeta_credito: 5500 })
    const deAyer = await vender(cajaId, 3)
    assert.deepEqual((await obtenerVenta(comoSePago.ventaId, regente)).porDevolver, [{ medio: 'efectivo', monto: 4000 }, { medio: 'tarjeta_debito', monto: 7000 }])
    await anularVenta(comoSePago.ventaId, { motivo: 'Error del cajero', cajaId }, regente)
    await anularVenta(enEfectivo.ventaId, { motivo: 'Error del cajero', cajaId, reintegro: 'efectivo' }, regente)
    const a = await ver(arqueoId)
    assert.deepEqual(fila(a, 'anulacion'), { cantidad: 2, montos: { efectivo: -9500, tarjeta_debito: -7000 } })
    // 50.000 de fondo + 4.000 + 3.300 en efectivo − 9.500; la de crédito se devolvió en efectivo: el cobro sigue en la tarjeta.
    assert.deepEqual(esperado(a), { efectivo: 47800, tarjeta_credito: 5500 })
    // Anular otra vez no vuelve a sacar la plata.
    await anularVenta(comoSePago.ventaId, { motivo: 'Otra vez', cajaId }, regente)
    assert.deepEqual(esperado(await ver(arqueoId)), { efectivo: 47800, tarjeta_credito: 5500 })

    // Al día siguiente: la caja cerrada no anula, y la anulación entra en el arqueo nuevo sin tocar el de la venta.
    await cerrarJusto(arqueoId)
    const cerrado = await ver(arqueoId)
    await assert.rejects(anularVenta(deAyer.ventaId, { motivo: 'Vino a devolver', cajaId }, regente), esCodigo('CAJA_CERRADA'))
    assert.equal((await obtenerVenta(deAyer.ventaId, regente)).estado, 'confirmada')
    const hoy = await abrirCaja(cajaId, { fondoInicial: 20000 }, cajero)
    await anularVenta(deAyer.ventaId, { motivo: 'Vino a devolver', cajaId }, regente)
    assert.deepEqual(esperado(await ver(hoy.id)), { efectivo: 16700 })
    assert.deepEqual(await ver(arqueoId), cerrado)
})

test('I-CAJ-04: una nota de crédito resta lo devuelto, y la siguiente sabe cuánto queda de cada medio', async () => {
    const { cajaId, arqueoId } = await cajaAbierta(100000)
    const v = await vender(cajaId, 10, { tarjeta_debito: 11000 }, { factura: true, extra: { cliente: CLIENTE } })
    // Tres unidades en efectivo, aunque pagó con tarjeta, y el resto a la tarjeta.
    const una = await crearDevolucion(v.ventaId, devolucion(v.item, 3, { cajaId, reintegro: 'efectivo' }), regente)
    assert.equal(una.estado, 'confirmada')
    assert.ok(una.documentoNcId)
    assert.deepEqual((await obtenerVenta(v.ventaId, regente)).porDevolver, [{ medio: 'tarjeta_debito', monto: 7700 }])
    await crearDevolucion(v.ventaId, devolucion(v.item, 7, { cajaId }), regente)
    const a = await ver(arqueoId)
    assert.deepEqual(fila(a, 'devolucion'), { cantidad: 2, montos: { efectivo: -3300, tarjeta_debito: -7700 } })
    assert.deepEqual(esperado(a), { efectivo: 96700, tarjeta_debito: 3300 })
    const { items } = await operacionesDelArqueo(arqueoId, { tipo: 'devolucion' }, regente)
    assert.equal(items.length, 2)
    for (const o of items) {
        assert.match(o.notaCredito ?? '', /^\d{3}-\d{3}-\d{7}$/)
        assert.match(o.factura ?? '', /^\d{3}-\d{3}-\d{7}$/)
        assert.deepEqual([o.ventaId, o.cliente, o.motivo], [v.ventaId, CLIENTE.nombre, 'Envase dañado'])
    }

    await cerrarJusto(arqueoId)
    const w = await vender((await cajaAbierta()).cajaId, 1)
    await assert.rejects(crearDevolucion(w.ventaId, devolucion(w.item, 1, { cajaId }), regente), esCodigo('CAJA_CERRADA'))
    assert.equal((await obtenerVenta(w.ventaId, regente)).devoluciones.length, 0)
})

test('I-CAJ-05: lo que SIFEN confirma con la caja cerrada espera, y entra en el próximo arqueo', async () => {
    const { cajaId, arqueoId } = await cajaAbierta(0)
    const cancelada = await vender(cajaId, 4, undefined, { factura: true, extra: { cliente: CLIENTE } })
    const conDevolucion = await vender(cajaId, 2)
    // Una devolución que quedó a medias, pedida con la caja abierta (se arma a mano en la base de prueba).
    const [b] = await consultar<{ id: number }>("INSERT INTO pos.devoluciones (sucursal_id, venta_id, motivo_sifen, motivo, total, usuario_id, caja_id) VALUES ($1, $2, 2, 'Borrador colgado', 1100, $3, $4) RETURNING id", [CASA_CENTRAL, conDevolucion.ventaId, regente.usuarioId, cajaId])
    await consultar('INSERT INTO pos.devolucion_items (devolucion_id, venta_item_id, cantidad, cantidad_base) VALUES ($1, $2, 1, 1)', [b.id, conDevolucion.item])
    assert.deepEqual((await ver(arqueoId)).porConfirmar, { anulaciones: 0, devoluciones: 1 })
    await cerrarJusto(arqueoId)
    const cerrado = await ver(arqueoId)

    // La factura se cancela desde «Facturación», y la devolución se completa después.
    await cancelarFactura(cancelada.documentoId ?? 0, 'Cancelada desde Facturación', { usuarioId: regente.usuarioId, tokenId: null })
    await conciliarVentas()
    await reintentarDevolucion(b.id, regente)
    assert.equal((await obtenerVenta(cancelada.ventaId, regente)).estado, 'anulada')
    assert.deepEqual((await listarCajas([CASA_CENTRAL])).find((c) => c.id === cajaId)?.enEspera, { cantidad: 2, efectivo: -5500 })
    assert.deepEqual(await ver(arqueoId), cerrado)

    const siguiente = await abrirCaja(cajaId, { fondoInicial: 30000 }, cajero)
    const a = await ver(siguiente.id)
    assert.deepEqual([fila(a, 'anulacion').montos, fila(a, 'devolucion').montos], [{ efectivo: -4400 }, { efectivo: -1100 }])
    assert.deepEqual(esperado(a), { efectivo: 24500 })
    assert.equal((await listarCajas([CASA_CENTRAL])).find((c) => c.id === cajaId)?.enEspera, null)
})

test('I-CAJ-05: lo que SIFEN ya canceló entra antes de ver o de cerrar, sin esperar al conciliador', async () => {
    const { cajaId, arqueoId } = await cajaAbierta(0)
    const facturada = () => vender(cajaId, 4, undefined, { factura: true, extra: { cliente: CLIENTE } })
    const cancelar = async (v: { documentoId: number | null }) => cancelarFactura(v.documentoId ?? 0, 'Cancelada desde Facturación', { usuarioId: regente.usuarioId, tokenId: null })
    const [una, otra] = [await facturada(), await facturada()]
    await cancelar(una)
    const visto = await verArqueo(arqueoId, regente)
    assert.deepEqual(esperado(visto), { efectivo: 4400 })
    await cancelar(otra)
    await assert.rejects(cerrarArqueo(arqueoId, { contado: { efectivo: 4400 }, ultimoMovimientoId: visto.ultimoMovimientoId }, regente), esCodigo('CONFLICTO', /mientras contabas/))
    assert.deepEqual(esperado(await ver(arqueoId)), {})
})

test('I-CAJ-06: al cerrar se compara lo contado; si no coincide hay que confirmarlo, y después no cambia', async () => {
    const { cajaId, arqueoId } = await cajaAbierta(20000)
    await vender(cajaId, 10, { efectivo: 6000, tarjeta_debito: 5000 })
    const { ultimoMovimientoId } = await ver(arqueoId)
    const cierre = (contado: Record<string, number>, extra: Record<string, unknown> = {}) => ({ contado, ultimoMovimientoId, ...extra })
    for (const mal of [{}, { efectivo: -1 }, { efectivo: 1.5 }, { efectivo: 1, cheque: 5 }]) {
        await assert.rejects(cerrarArqueo(arqueoId, cierre(mal as Record<string, number>), regente), esCodigo('VALIDACION'), JSON.stringify(mal))
    }
    await assert.rejects(cerrarArqueo(arqueoId, cierre({ efectivo: 25000 }), regente), esCodigo('REQUIERE_CONFIRMACION', /Faltan Gs\. 1\.000 en efectivo.*Faltan Gs\. 5\.000 en tarjeta de débito/))
    assert.equal((await ver(arqueoId)).cerradoEn, null)
    // El intento queda en la bitácora con lo que declaró.
    const [intento] = await consultar<{ exito: boolean; detalle: { contado: unknown } }>("SELECT exito, detalle FROM pos.bitacora WHERE accion = 'caja.cerrar' AND entidad_id = $1", [String(arqueoId)])
    assert.deepEqual([intento.exito, intento.detalle.contado], [false, { efectivo: 25000 }])

    const pedido = cierre({ efectivo: 25000, tarjeta_debito: 5000 }, { confirmar: true, observacion: '  Faltó dar un vuelto  ' })
    const cerrado = await cerrarArqueo(arqueoId, pedido, regente)
    assert.ok(cerrado.cerradoEn)
    assert.equal(cerrado.observacion, 'Faltó dar un vuelto')
    assert.deepEqual(cerrado.cuentas?.medios.map((m) => [m.medio, m.esperado, m.contado, m.diferencia]), [
        ['efectivo', 26000, 25000, -1000], ['tarjeta_debito', 5000, 5000, 0], ['tarjeta_credito', 0, 0, 0], ['transferencia', 0, 0, 0],
    ])
    assert.equal(cerrado.cuentas?.diferencia, -1000)
    // El mismo pedido otra vez (se cortó la respuesta) devuelve lo que ya quedó; con otros números, no.
    assert.deepEqual(await cerrarArqueo(arqueoId, pedido, regente), cerrado)
    await assert.rejects(cerrarArqueo(arqueoId, cierre({ efectivo: 26000, tarjeta_debito: 5000 }), regente), esCodigo('ESTADO_NO_PERMITE', /ya está cerrado/))
    await assert.rejects(vender(cajaId, 1), esCodigo('CAJA_CERRADA'))
    const guardado = await consultar('SELECT medio, esperado::int, contado::int FROM pos.arqueo_medios WHERE arqueo_id = $1 ORDER BY medio', [arqueoId])
    assert.deepEqual(guardado, [{ medio: 'efectivo', esperado: 26000, contado: 25000 }, { medio: 'tarjeta_debito', esperado: 5000, contado: 5000 }])
})

test('I-CAJ-07: si entró otra operación mientras se contaba, hay que contar de nuevo', async () => {
    const { cajaId, arqueoId } = await cajaAbierta(0)
    await vender(cajaId, 1)
    const { ultimoMovimientoId } = await ver(arqueoId)
    await vender(cajaId, 2)
    // Aunque el número contado sea justo el nuevo total.
    await assert.rejects(cerrarArqueo(arqueoId, { contado: { efectivo: 3300 }, ultimoMovimientoId }, cajero), esCodigo('CONFLICTO', /mientras contabas/))
    const ahora = await ver(arqueoId)
    assert.ok((await cerrarArqueo(arqueoId, { contado: { efectivo: 3300 }, ultimoMovimientoId: ahora.ultimoMovimientoId }, cajero)).cerradoEn)
})

test('I-CAJ-08: ingresos y retiros de efectivo, con motivo, una sola vez y sin sacar más de lo que hay', async () => {
    const { cajaId, arqueoId } = await cajaAbierta(10000)
    await vender(cajaId, 10, { tarjeta_debito: 11000 })
    const manual = (tipo: string, monto: number, extra: Record<string, unknown> = {}) => ({ idempotencia: randomUUID(), tipo, monto, motivo: 'Cambio para la caja', ...extra })
    for (const mal of [manual('ingreso', 0), manual('ingreso', -5), manual('venta', 5), manual('retiro', 5, { motivo: ' a ' }), manual('retiro', 5, { idempotencia: 'x' })]) {
        await assert.rejects(anotarManual(cajaId, mal, regente), esCodigo('VALIDACION'))
    }
    await anotarManual(cajaId, manual('ingreso', 5000), regente)
    const retiro = manual('retiro', 12000, { motivo: 'Pago al proveedor' })
    assert.equal((await anotarManual(cajaId, retiro, regente)).yaExistia, false)
    assert.equal((await anotarManual(cajaId, retiro, regente)).yaExistia, true)
    // Dice dónde quedó lo anterior: así la pantalla sabe que lo que se anote ahora es otro.
    await assert.rejects(anotarManual(cajaId, { ...retiro, monto: 2000 }, regente), { codigo: 'CONFLICTO', detalles: [{ arqueoId }] })
    const a = await ver(arqueoId)
    assert.deepEqual([fila(a, 'ingreso'), fila(a, 'retiro')], [{ cantidad: 1, montos: { efectivo: 5000 } }, { cantidad: 1, montos: { efectivo: -12000 } }])
    assert.deepEqual(esperado(a), { efectivo: 3000, tarjeta_debito: 11000 })
    // Quedan 3.000 en efectivo: lo cobrado con tarjeta no está en la caja.
    await assert.rejects(anotarManual(cajaId, manual('retiro', 3001), regente), esCodigo('ESTADO_NO_PERMITE', /Gs\. 3\.000/))
    await anotarManual(cajaId, manual('retiro', 3000), regente)
    await cerrarJusto(arqueoId)
    await assert.rejects(anotarManual(cajaId, manual('ingreso', 5000), regente), esCodigo('CAJA_CERRADA'))
})

test('I-CAJ-09: el cajero cuenta sin ver lo que tiene que haber, y al cerrar ve el resultado de su arqueo', async () => {
    const { cajaId, arqueoId } = await cajaAbierta(10000)
    await vender(cajaId, 5)
    await anotarManual(cajaId, { idempotencia: randomUUID(), tipo: 'ingreso', monto: 1000, motivo: 'Cambio' }, cajero)
    const abierta = await obtenerArqueo(arqueoId, cajero)
    assert.deepEqual([abierta.cuentas, abierta.fondoInicial], [null, 10000])
    // Ve lo que anotó a mano, no las ventas; y ni el error ni el retiro le dicen cuánto tiene que haber.
    assert.deepEqual((await operacionesDelArqueo(arqueoId, {}, cajero)).items.map((o) => o.tipo), ['ingreso'])
    assert.deepEqual((await operacionesDelArqueo(arqueoId, { tipo: 'venta' }, cajero)).items, [])
    assert.equal((await operacionesDelArqueo(arqueoId, {}, regente)).total, 2)
    const { ultimoMovimientoId } = abierta
    for (const [pedir, codigo] of [
        [() => cerrarArqueo(arqueoId, { contado: { efectivo: 16000 }, ultimoMovimientoId }, cajero), 'REQUIERE_CONFIRMACION'],
        [() => anotarManual(cajaId, { idempotencia: randomUUID(), tipo: 'retiro', monto: 900000, motivo: 'Banco' }, cajero), 'ESTADO_NO_PERMITE'],
    ] as const) {
        await assert.rejects(pedir, (e: unknown) => {
            esCodigo(codigo)(e)
            assert.doesNotMatch(JSON.stringify([(e as Error).message, (e as { detalles: unknown }).detalles]), /16[.]?500|500/)
            return true
        })
    }
    await assert.rejects(ticketDeArqueo(arqueoId, false, cajero), esCodigo('ESTADO_NO_PERMITE'))
    const cerrada = await cerrarArqueo(arqueoId, { contado: { efectivo: 16000 }, ultimoMovimientoId, confirmar: true }, cajero)
    assert.equal(cerrada.cuentas?.diferencia, -500)
    assert.equal((await operacionesDelArqueo(arqueoId, {}, cajero)).total, 2)

    // Los arqueos de otros no los ve; quien tiene el permiso, todos.
    await assert.rejects(obtenerArqueo(arqueoId, otroCajero), esCodigo('SIN_PERMISO'))
    await assert.rejects(operacionesDelArqueo(arqueoId, {}, otroCajero), esCodigo('SIN_PERMISO'))
    const lista = async (s: ActorPos) => (await listarArqueos({ sucursales: [CASA_CENTRAL], cajaId }, s)).items.map((a) => a.id)
    assert.deepEqual([await lista(cajero), await lista(otroCajero), await lista(regente)], [[arqueoId], [], [arqueoId]])
    assert.equal((await ver(arqueoId)).cuentas?.diferencia, -500)
    const sinPermisos: ActorPos = { ...cajero, permisos: new Set() }
    await assert.rejects(obtenerArqueo(arqueoId, sinPermisos), esCodigo('SIN_PERMISO'))
    await assert.rejects(listarArqueos({ sucursales: [CASA_CENTRAL] }, sinPermisos), esCodigo('SIN_PERMISO'))
})

test('I-CAJ-09: el historial muestra cada arqueo cerrado y encuentra los que no coincidieron', async () => {
    const { cajaId, arqueoId: justo } = await cajaAbierta(5000)
    await cerrarJusto(justo)
    const otro = await abrirCaja(cajaId, { fondoInicial: 5000 }, cajero)
    await vender(cajaId, 1, { transferencia: 1100 })
    // Los totales coinciden, pero sobra en efectivo lo que falta en transferencias.
    const { ultimoMovimientoId } = await ver(otro.id)
    await cerrarArqueo(otro.id, { contado: { efectivo: 6100 }, ultimoMovimientoId, confirmar: true }, cajero)
    const abierto = await abrirCaja(cajaId, { fondoInicial: 0 }, cajero)
    const todos = await listarArqueos({ sucursales: [CASA_CENTRAL], cajaId }, regente)
    assert.deepEqual(todos.items.map((a) => a.id), [otro.id, justo])
    assert.ok(!todos.items.some((a) => a.id === abierto.id))
    assert.deepEqual([todos.items[0].esperado, todos.items[0].contado], [6100, 6100])
    assert.deepEqual(todos.items[0].diferencias, [{ medio: 'efectivo', monto: 1100 }, { medio: 'transferencia', monto: -1100 }])
    assert.deepEqual((await listarArqueos({ sucursales: [CASA_CENTRAL], cajaId, conDiferencia: true }, regente)).items.map((a) => a.id), [otro.id])
    assert.deepEqual((await listarArqueos({ sucursales: [CASA_CENTRAL], cajaId, hasta: '2020-01-01' }, regente)).items, [])
})

test('I-CAJ-10: con más de una caja hay que decir cuál, y una no se desactiva con cuentas pendientes', async () => {
    const { cajaId, arqueoId } = await cajaAbierta(0)
    await assert.rejects(vender(undefined as unknown as number, 1), esCodigo('VALIDACION', /más de una caja/))
    await assert.rejects(vender(999999, 1), esCodigo('VALIDACION', /no existe o está desactivada/))
    const nombre = (await listarCajas([CASA_CENTRAL])).find((c) => c.id === cajaId)?.nombre ?? ''
    await assert.rejects(crearCaja({ nombre: nombre.toUpperCase() }, regente), esCodigo('CONFLICTO', /ya hay una caja/i))
    await assert.rejects(crearCaja({ nombre: '   ' }, regente), esCodigo('VALIDACION'))
    assert.equal((await editarCaja(cajaId, { nombre: `${nombre} bis` }, regente)).nombre, `${nombre} bis`)
    const [{ detalle }] = await consultar<{ detalle: unknown }>("SELECT detalle FROM pos.bitacora WHERE accion = 'caja.editar' AND entidad_id = $1 ORDER BY id DESC LIMIT 1", [String(cajaId)])
    assert.deepEqual(cambiosDeDetalle(detalle), [{ dato: 'nombre', antes: nombre, despues: `${nombre} bis` }], 'la bitácora dice qué cambió')
    await assert.rejects(editarCaja(cajaId, { activa: false }, regente), esCodigo('ESTADO_NO_PERMITE', /cerrala/))
    await cerrarJusto(arqueoId)
    // Una operación que espera el próximo arqueo se perdería de vista.
    await consultar("INSERT INTO pos.movimientos_caja (sucursal_id, caja_id, tipo, medio, monto, venta_id, usuario_id) SELECT $1, $2, 'anulacion', 'efectivo', -100, max(id), $3 FROM pos.ventas", [CASA_CENTRAL, cajaId, regente.usuarioId])
    await assert.rejects(editarCaja(cajaId, { activa: false }, regente), esCodigo('ESTADO_NO_PERMITE', /próximo arqueo/))
    await cerrarJusto((await abrirCaja(cajaId, { fondoInicial: 100 }, cajero)).id)
    assert.equal((await editarCaja(cajaId, { activa: false }, regente)).activa, false)
    await assert.rejects(abrirCaja(cajaId, { fondoInicial: 0 }, cajero), esCodigo('ESTADO_NO_PERMITE', /desactivada/))
    assert.equal((await editarCaja(cajaId, { activa: true }, regente)).activa, true)
})

test('I-CAJ-11: cerrar mientras se vende: cada venta queda en el arqueo o no se registra', async () => {
    const { cajaId, arqueoId } = await cajaAbierta(0)
    await escribirAjuste('ventas.emitirFactura', false, regente.usuarioId)
    const cobro = () => crearVenta({ idempotencia: randomUUID(), cajaId, items: [{ ...producto, cantidad: 1 }], pagos: [{ tipo: 'efectivo', monto: PRECIO }] }, cajero)
    const cerrar = () => cerrarArqueo(arqueoId, { contado: { efectivo: 0 }, ultimoMovimientoId: Number.MAX_SAFE_INTEGER, confirmar: true }, regente)
    const [cierre, ...ventas] = await Promise.allSettled([new Promise((r) => setTimeout(r, 60)).then(cerrar), ...Array.from({ length: 24 }, cobro)])
    assert.equal(cierre.status, 'fulfilled', String((cierre as PromiseRejectedResult).reason))
    const codigos = ventas.map((v) => (v.status === 'fulfilled' ? 'OK' : (v.reason as { codigo?: string }).codigo))
    assert.ok(codigos.every((c) => c === 'OK' || c === 'CAJA_CERRADA'), codigos.join(','))
    const registradas = codigos.filter((c) => c === 'OK').length
    const a = await ver(arqueoId)
    assert.deepEqual([fila(a, 'venta').cantidad, a.cuentas?.esperado], [registradas, registradas * PRECIO])
    const [guardado] = await consultar<{ esperado: number }>("SELECT esperado::int FROM pos.arqueo_medios WHERE arqueo_id = $1 AND medio = 'efectivo'", [arqueoId])
    assert.equal(guardado.esperado, registradas * PRECIO)
})

test('I-CAJ-12: el arqueo impreso lleva las cuentas, y con detalle cada operación', async () => {
    const { cajaId, arqueoId } = await cajaAbierta(10000)
    const v = await vender(cajaId, 10, { efectivo: 6000, tarjeta_debito: 5000 }, { factura: true, extra: { cliente: CLIENTE } })
    await anularVenta(v.ventaId, { motivo: 'Error del cajero', cajaId }, regente)
    await cerrarJusto(arqueoId)
    const texto = async (conDetalle: boolean) => (await ticketDeArqueo(arqueoId, conDetalle, regente)).renglones.map((r) => (r.t === 'par' ? `${r.izq} | ${r.der}` : r.t === 'texto' ? r.texto : r.t)).join('\n')
    const corto = await texto(false)
    assert.match(corto, new RegExp(`ARQUEO DE CAJA N° ${arqueoId}`))
    assert.match(corto, /Fondo inicial \| Gs\. 10\.000/)
    assert.match(corto, /Ventas \(1\) \| Gs\. 11\.000/)
    assert.match(corto, /Anulaciones \(1\) \| -Gs\. 11\.000/)
    assert.match(corto, /Coincide/)
    assert.ok(!/sucursal/i.test(corto), 'con una sola no se la nombra')
    const factura = (await obtenerVenta(v.ventaId, regente)).documento?.numero ?? '-'
    assert.ok(!corto.includes(factura))
    const largo = await texto(true)
    // La venta y su anulación, una vez cada una aunque se pagó con dos medios.
    assert.equal(largo.split(factura).length - 1, 2, largo)
    assert.equal(largo.split('Tarjeta de débito | ').length - 1, 2, largo)
})

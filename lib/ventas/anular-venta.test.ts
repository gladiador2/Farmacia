// I-ANU-01..04 (SPEC 10.3): reversión exacta, cancelación en SIFEN y conciliador.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { abrirStock } from '../inventario/movimientos.ts'
import { escribirAjuste } from '../pos/ajustes.ts'
import { consultar } from '../pos/db.ts'
import { hoyParaguay } from '../pos/fechas.ts'
import { abrirCajaDePrueba, articuloConLote, CASA_CENTRAL, crearUsuarioConRol } from '../pos/pruebas/fixtures.ts'
import type { UsuarioDePrueba } from '../pos/pruebas/fixtures.ts'
import type { ArticuloCatalogo } from '../pos-types.ts'
import { arrancarSifen } from '../sifen/arranque.ts'
import { detenerCola } from '../sifen/nucleo/cola.ts'
import { detenerRecuperacionEventos } from '../sifen/nucleo/eventos.ts'
import { detenerConsultaLotes } from '../sifen/nucleo/lotes.ts'
import { configurarSifenPrueba } from '../sifen/pruebas/configurar.ts'
import { cancelarFactura } from '../sifen/pos-puente.ts'
import { actorDeProceso } from '../sucursales/sucursales.ts'
import { anularVenta } from './anular-venta.ts'
import { MOTIVO_CANCELADA_EN_SIFEN, conciliarVentas } from './conciliar.ts'
import { obtenerVenta } from './consultas.ts'
import { crearVenta } from './crear-venta.ts'
import { crearDevolucion } from './devoluciones.ts'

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

async function ventaSimple(conFactura: boolean, cantidad = 3) {
    await escribirAjuste('ventas.emitirFactura', conFactura, admin.id)
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 20 })
    const r = await crearVenta(
        { idempotencia: randomUUID(), items: [{ presentacionId: unidad(articulo), cantidad, loteId }], pagos: [{ tipo: 'efectivo', monto: 1100 * cantidad }] },
        await sesion(regente),
        { esperarSegundos: 30 }
    )
    return { articulo, loteId, venta: r.venta, documento: r.documento }
}

test('I-ANU-01: venta sin factura con 2 lotes de un controlado → cada lote vuelve a su saldo exacto; segunda anulación sin cambios', async () => {
    await escribirAjuste('ventas.emitirFactura', false, admin.id)
    const { articulo, loteId: loteA } = await articuloConLote({ usuarioId: admin.id, vencimiento: '2028-01-31', cantidad: 3, extra: { condicionVenta: 'controlado_psicotropico' } })
    const [b] = await consultar<{ id: number }>("INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento) VALUES ($1, $2, 'ANU-B', '2029-01-31') RETURNING id", [CASA_CENTRAL, articulo.id])
    await abrirStock(b.id, 10, admin.actor)
    const receta = {
        ref: 'r', tipo: 'oficial' as const, numero: 'RX-ANU', fechaEmision: hoyParaguay(), prescriptor: { nombre: 'Dr. Anula', registro: 'MP 7' },
        paciente: { nombre: 'Paciente', documentoTipo: 1 as const, documento: '999' }, retenida: true,
    }
    const r = await crearVenta(
        {
            idempotencia: randomUUID(),
            items: [{ presentacionId: unidad(articulo), cantidad: 3, loteId: loteA, recetaRef: 'r' }, { presentacionId: unidad(articulo), cantidad: 2, loteId: b.id, recetaRef: 'r' }],
            recetas: [receta],
            pagos: [{ tipo: 'efectivo', monto: 5500 }],
        },
        await sesion(regente)
    )
    assert.deepEqual([await saldo(loteA), await saldo(b.id)], [0, 8])
    assert.equal(await anularVenta(r.venta.id, { motivo: 'Error del cajero' }, regente.actor), 'anulada')
    assert.deepEqual([await saldo(loteA), await saldo(b.id)], [3, 10])
    const movs = await consultar<{ tipo: string; cantidad: number; revierte_id: number | null }>(
        "SELECT tipo, cantidad, revierte_id FROM pos.movimientos_stock WHERE venta_id = $1 AND tipo = 'anulacion_venta' ORDER BY lote_id",
        [r.venta.id]
    )
    assert.deepEqual(movs.map((m) => [m.tipo, m.cantidad]), [['anulacion_venta', 3], ['anulacion_venta', 2]])
    assert.ok(movs.every((m) => m.revierte_id !== null))
    const libro = await consultar<{ tipo: string }>("SELECT tipo FROM pos.libro_controlados WHERE articulo_id = $1 AND tipo = 'anulacion_dispensacion'", [articulo.id])
    assert.equal(libro.length, 2)
    assert.deepEqual(await consultar('SELECT * FROM pos.verificar_libro($1)', [articulo.id]), [])
    const d = await obtenerVenta(r.venta.id, regente.actor)
    assert.deepEqual([d.estado, d.motivoAnulacion, d.acciones.anular.permitido], ['anulada', 'Error del cajero', false])
    assert.equal(await anularVenta(r.venta.id, { motivo: 'Otra vez' }, regente.actor), 'anulada')
    assert.deepEqual([await saldo(loteA), await saldo(b.id)], [3, 10])
    await assert.rejects(anularVenta(r.venta.id, { motivo: 'x' }, regente.actor), esCodigo('VALIDACION'))
})

test('I-ANU-02: con factura aprobada → cancelación registrada (simulador) → anulada y stock repuesto', async () => {
    const v = await ventaSimple(true)
    assert.equal(v.documento?.estado, 'aprobado')
    assert.equal(await saldo(v.loteId), 17)
    const estado = await anularVenta(v.venta.id, { motivo: 'El cliente desistió de la compra' }, regente.actor)
    if (estado === 'anulacion_pendiente') await conciliarVentas()
    const d = await obtenerVenta(v.venta.id, regente.actor)
    assert.equal(d.estado, 'anulada')
    assert.equal(d.documento?.estado, 'cancelado')
    assert.equal(await saldo(v.loteId), 20)
})

test('I-ANU-03: documento cancelado directo en SIFEN → el conciliador revierte la venta (anulada_por NULL)', async () => {
    const v = await ventaSimple(true)
    assert.equal(await cancelarFactura(v.venta.documentoId ?? 0, 'Cancelada desde la pantalla de SIFEN', { usuarioId: admin.id, tokenId: null }), 'cancelado')
    assert.ok((await conciliarVentas()) >= 1)
    const [f] = await consultar<{ estado: string; anulada_por: number | null; motivo_anulacion: string }>('SELECT estado, anulada_por, motivo_anulacion FROM pos.ventas WHERE id = $1', [v.venta.id])
    assert.deepEqual([f.estado, f.anulada_por, f.motivo_anulacion], ['anulada', null, MOTIVO_CANCELADA_EN_SIFEN])
    assert.equal(await saldo(v.loteId), 20)
})

test('I-ANU-04: factura con más de 48 h → PLAZO_VENCIDO; la devolución total funciona', async () => {
    const v = await ventaSimple(true)
    await consultar("UPDATE sifen.documentos SET aprobado_en = now() - interval '49 hours' WHERE id = $1", [v.venta.documentoId])
    await assert.rejects(anularVenta(v.venta.id, { motivo: 'Fuera de plazo' }, regente.actor), esCodigo('PLAZO_VENCIDO'))
    const d = await obtenerVenta(v.venta.id, regente.actor)
    assert.equal(d.estado, 'confirmada')
    assert.match(d.anulacionError ?? '', /horas/)
    assert.deepEqual(d.acciones.anular, { permitido: false, motivo: 'Pasó el plazo de cancelación (48 horas): hacé una devolución total' })
    assert.equal(d.acciones.devolver.permitido, true)
    const dev = await crearDevolucion(v.venta.id, { items: [{ ventaItemId: d.items[0].id, cantidad: 3 }], motivoSifen: 2, motivo: 'Devolución total', cliente: { documento: '1234567', documentoTipo: 1, nombre: 'Cliente Devolución' } }, regente.actor)
    assert.equal(dev.estado, 'confirmada')
    assert.equal(await saldo(v.loteId), 20)
})

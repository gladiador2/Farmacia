// I-DEV-01/02 e I-CON-06 (SPEC 10.3): devoluciones con nota de crédito al mismo lote.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { permisosDeUsuario } from '../auth/usuarios.ts'
import { cambiarEstadoLote } from '../inventario/lotes.ts'
import { escribirAjuste } from '../pos/ajustes.ts'
import { consultar } from '../pos/db.ts'
import { articuloConLote, crearUsuarioConRol } from '../pos/pruebas/fixtures.ts'
import type { UsuarioDePrueba } from '../pos/pruebas/fixtures.ts'
import type { ArticuloCatalogo } from '../pos-types.ts'
import { arrancarSifen } from '../sifen/arranque.ts'
import { detenerCola } from '../sifen/nucleo/cola.ts'
import { detenerRecuperacionEventos } from '../sifen/nucleo/eventos.ts'
import { detenerConsultaLotes } from '../sifen/nucleo/lotes.ts'
import { configurarSifenPrueba } from '../sifen/pruebas/configurar.ts'
import { detalleDocumento } from '../sifen/pos-puente.ts'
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
})

after(async () => {
    await escribirAjuste('ventas.emitirFactura', true, admin.id)
    detenerConsultaLotes()
    await detenerRecuperacionEventos()
    await detenerCola(5000)
})

const sesion = async (u: UsuarioDePrueba) => ({ usuarioId: u.id, permisos: await permisosDeUsuario(u.id) })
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
    const d = await obtenerVenta(r.venta.id)
    return { loteId, ventaId: r.venta.id, item: d.items[0].id, documentoId: r.venta.documentoId }
}

test('I-DEV-01: factura innominada: sin cliente → VALIDACION; con cliente → nominada, NC y 1 unidad al mismo lote (aunque esté en cuarentena)', async () => {
    const v = await venta(true)
    assert.equal(await saldo(v.loteId), 17)
    const datos = { items: [{ ventaItemId: v.item, cantidad: 1 }], motivoSifen: 2, motivo: 'Envase dañado' }
    await assert.rejects(crearDevolucion(v.ventaId, datos, regente.id), esCodigo('VALIDACION'))
    assert.equal((await consultar('SELECT id FROM pos.devoluciones WHERE venta_id = $1', [v.ventaId])).length, 0)
    await cambiarEstadoLote(v.loteId, { estado: 'cuarentena', motivo: 'Revisión por devolución' }, admin.id)
    const dev = await crearDevolucion(v.ventaId, { ...datos, cliente: { documento: '3456789', documentoTipo: 1, nombre: 'Cliente Que Devuelve' } }, regente.id)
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
    const d = await obtenerVenta(v.ventaId)
    assert.equal(d.items[0].devuelto, 1)
    assert.equal(d.devoluciones.length, 1)
})

test('I-DEV-02: devolver más de lo vendido (sumando devoluciones previas) → VALIDACION; reintentar es idempotente', async () => {
    const v = await venta(false)
    await crearDevolucion(v.ventaId, { items: [{ ventaItemId: v.item, cantidad: 2 }], motivoSifen: 2, motivo: 'Devuelve dos' }, regente.id)
    assert.equal(await saldo(v.loteId), 19)
    await assert.rejects(crearDevolucion(v.ventaId, { items: [{ ventaItemId: v.item, cantidad: 2 }], motivoSifen: 2, motivo: 'Devuelve dos más' }, regente.id), esCodigo('VALIDACION'))
    // Un borrador que quedó a medias (se arma a mano en la base de prueba) se confirma una sola vez.
    const [b] = await consultar<{ id: number }>("INSERT INTO pos.devoluciones (venta_id, motivo_sifen, motivo, total, usuario_id) VALUES ($1, 2, 'Borrador colgado', 1100, $2) RETURNING id", [v.ventaId, regente.id])
    await consultar('INSERT INTO pos.devolucion_items (devolucion_id, venta_item_id, cantidad, cantidad_base) VALUES ($1, $2, 1, 1)', [b.id, v.item])
    const d = await obtenerVenta(v.ventaId)
    assert.equal(d.acciones.devolver.permitido, false)
    assert.equal((await reintentarDevolucion(b.id, regente.id)).estado, 'confirmada')
    assert.equal((await reintentarDevolucion(b.id, regente.id)).estado, 'confirmada')
    assert.equal(await saldo(v.loteId), 20)
    assert.equal((await obtenerVenta(v.ventaId)).acciones.devolver.permitido, false)
})

test('I-CON-06: anulación y devolución en paralelo → una gana y la otra ESTADO_NO_PERMITE; stock coherente', async () => {
    for (let i = 0; i < 5; i++) {
        const v = await venta(false)
        const r = await Promise.allSettled([
            anularVenta(v.ventaId, { motivo: 'Anulación concurrente' }, regente.id),
            crearDevolucion(v.ventaId, { items: [{ ventaItemId: v.item, cantidad: 1 }], motivoSifen: 2, motivo: 'Devolución concurrente' }, regente.id),
        ])
        const codigos = r.map((x) => (x.status === 'fulfilled' ? 'OK' : (x.reason as { codigo?: string }).codigo))
        assert.deepEqual([...codigos].sort(), ['ESTADO_NO_PERMITE', 'OK'], codigos.join(','))
        assert.equal(await saldo(v.loteId), codigos[0] === 'OK' ? 20 : 18)
    }
})

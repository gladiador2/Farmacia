// I-CON-01..05 (SPEC 10.3): varias cajas a la vez sobre el mismo stock. Sin factura (más rápido): el bloqueo de la
// numeración del motor ya lo cubre sifen:prueba; acá importa el orden de bloqueo de artículos, lotes y autorizaciones.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { crearAutorizacion } from '../auth/autorizaciones.ts'
import { permisosDeUsuario } from '../auth/usuarios.ts'
import { escribirAjuste } from '../pos/ajustes.ts'
import { consultar } from '../pos/db.ts'
import { hoyParaguay } from '../pos/fechas.ts'
import { abrirCajaDePrueba, articuloConLote, crearUsuarioConRol } from '../pos/pruebas/fixtures.ts'
import type { UsuarioDePrueba } from '../pos/pruebas/fixtures.ts'
import type { ArticuloCatalogo } from '../pos-types.ts'
import { crearVenta } from './crear-venta.ts'
import type { PedidoVentaEntrada } from './esquemas.ts'

let admin: UsuarioDePrueba
let cajero: UsuarioDePrueba
let regente: UsuarioDePrueba

before(async () => {
    admin = await crearUsuarioConRol('administrador')
    cajero = await crearUsuarioConRol('cajero')
    regente = await crearUsuarioConRol('regente')
    await escribirAjuste('ventas.emitirFactura', false, admin.id)
    await abrirCajaDePrueba(admin.id)
})

after(async () => {
    await escribirAjuste('ventas.emitirFactura', true, admin.id)
})

const sesion = async (u: UsuarioDePrueba) => ({ usuarioId: u.id, permisos: await permisosDeUsuario(u.id) })
const unidad = (a: ArticuloCatalogo) => a.presentaciones.find((p) => p.factor === 1)?.id ?? 0
const saldo = async (loteId: number) => (await consultar<{ saldo: number }>('SELECT saldo FROM pos.lotes WHERE id = $1', [loteId]))[0].saldo
const codigo = (r: PromiseSettledResult<unknown>) => (r.status === 'fulfilled' ? 'OK' : ((r.reason as { codigo?: string }).codigo ?? String(r.reason)))

function pedido(items: PedidoVentaEntrada['items'], total: number, extra: Partial<PedidoVentaEntrada> = {}): PedidoVentaEntrada {
    return { idempotencia: randomUUID(), items, pagos: [{ tipo: 'efectivo', monto: total }], ...extra }
}

test('I-CON-01: lote con 5, dos ventas simultáneas de 5 → una sola gana; saldo 0', async () => {
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, cantidad: 5 })
    const s = await sesion(cajero)
    const r = await Promise.allSettled([1, 2].map(() => crearVenta(pedido([{ presentacionId: unidad(articulo), cantidad: 5, loteId }], 5500), s)))
    assert.deepEqual(r.map(codigo).sort(), ['OK', 'STOCK_INSUFICIENTE'])
    assert.equal(await saldo(loteId), 0)
    const [m] = await consultar<{ suma: number }>("SELECT sum(cantidad)::int AS suma FROM pos.movimientos_stock WHERE lote_id = $1 AND tipo = 'venta'", [loteId])
    assert.equal(m.suma, -5)
})

test('I-CON-02: controlado con 10, 20 ventas simultáneas de 1 → exactamente 10; libro contiguo e íntegro', async () => {
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, cantidad: 10, extra: { condicionVenta: 'controlado_psicotropico' } })
    const s = await sesion(regente)
    const receta = (n: number) => ({
        ref: 'r', tipo: 'oficial' as const, numero: `RC-${n}`, fechaEmision: hoyParaguay(), prescriptor: { nombre: 'Dr. Concurrente', registro: 'MP 9' },
        paciente: { nombre: 'Paciente', documentoTipo: 1 as const, documento: `10${n}` }, retenida: true,
    })
    const r = await Promise.allSettled(
        Array.from({ length: 20 }, (_, n) => crearVenta(pedido([{ presentacionId: unidad(articulo), cantidad: 1, loteId, recetaRef: 'r' }], 1100, { recetas: [receta(n)] }), s))
    )
    const codigos = r.map(codigo)
    assert.equal(codigos.filter((c) => c === 'OK').length, 10, codigos.join(','))
    assert.ok(codigos.every((c) => c === 'OK' || c === 'STOCK_INSUFICIENTE'), codigos.join(','))
    assert.equal(await saldo(loteId), 0)
    const folios = await consultar<{ folio: number }>('SELECT folio FROM pos.libro_controlados WHERE articulo_id = $1 ORDER BY folio', [articulo.id])
    assert.deepEqual(folios.map((f) => f.folio), Array.from({ length: 11 }, (_, i) => i + 1))
    assert.deepEqual(await consultar('SELECT * FROM pos.verificar_libro($1)', [articulo.id]), [])
})

test('I-CON-03: 20 pares de ventas cruzadas (artículos en orden inverso) → sin interbloqueos sin traducir', async () => {
    const uno = await articuloConLote({ usuarioId: admin.id, cantidad: 100 })
    const dos = await articuloConLote({ usuarioId: admin.id, cantidad: 100 })
    const s = await sesion(cajero)
    const a = { presentacionId: unidad(uno.articulo), cantidad: 1, loteId: uno.loteId }
    const b = { presentacionId: unidad(dos.articulo), cantidad: 1, loteId: dos.loteId }
    const r = await Promise.allSettled(Array.from({ length: 40 }, (_, n) => crearVenta(pedido(n % 2 === 0 ? [a, b] : [b, a], 2200), s)))
    const codigos = r.map(codigo)
    assert.ok(codigos.every((c) => c === 'OK' || c === 'CONFLICTO'), codigos.join(','))
    const ok = codigos.filter((c) => c === 'OK').length
    assert.equal(await saldo(uno.loteId), 100 - ok)
    assert.equal(await saldo(dos.loteId), 100 - ok)
})

test('I-CON-04: misma idempotencia en paralelo → una venta, las dos respuestas con el mismo id', async () => {
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, cantidad: 10 })
    const s = await sesion(cajero)
    const p = pedido([{ presentacionId: unidad(articulo), cantidad: 1, loteId }], 1100)
    const [x, y] = await Promise.all([crearVenta(p, s), crearVenta(p, s)])
    assert.equal(x.venta.id, y.venta.id)
    assert.deepEqual([x.yaExistia, y.yaExistia].sort(), [false, true])
    assert.equal(await saldo(loteId), 9)
})

test('I-CON-05: la misma autorización en dos ventas paralelas → solo una la usa', async () => {
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, cantidad: 10, extra: { condicionVenta: 'controlado_psicotropico' } })
    const aut = await crearAutorizacion(
        { usuario: regente.usuario, clave: regente.clave, permiso: 'farmacia.controlados.dispensar', contexto: { articuloIds: [articulo.id] } },
        cajero.id,
        { ip: 'con-05' }
    )
    const s = await sesion(cajero)
    const receta = (n: number) => ({
        ref: 'r', tipo: 'oficial' as const, numero: `RA-${n}`, fechaEmision: hoyParaguay(), prescriptor: { nombre: 'Dr. Uno Solo', registro: 'MP 1' },
        paciente: { nombre: 'Paciente', documentoTipo: 1 as const, documento: `20${n}` }, retenida: true,
    })
    const r = await Promise.allSettled(
        [1, 2].map((n) => crearVenta(pedido([{ presentacionId: unidad(articulo), cantidad: 1, loteId, recetaRef: 'r' }], 1100, { recetas: [receta(n)], autorizaciones: [aut.id] }), s))
    )
    assert.deepEqual(r.map(codigo).sort(), ['AUTORIZACION_INVALIDA', 'OK'])
    assert.equal(await saldo(loteId), 9)
})

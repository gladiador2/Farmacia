// I-REC-01..06: vender un controlado con una receta que ya se usó no se bloquea (puede completar una entrega parcial),
// pero el regente tiene que saberlo y autorizarlo. Quien tiene su permiso lo acepta; los demás le piden la firma.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { crearAutorizacion } from '../auth/autorizaciones.ts'
import type { ContextoAutorizacion } from '../auth/autorizaciones.ts'
import { permisosDeUsuario } from '../auth/usuarios.ts'
import { escribirAjuste } from '../pos/ajustes.ts'
import { consultar } from '../pos/db.ts'
import { hoyParaguay } from '../pos/fechas.ts'
import { abrirCajaDePrueba, articuloConLote, crearUsuarioConRol } from '../pos/pruebas/fixtures.ts'
import type { UsuarioDePrueba } from '../pos/pruebas/fixtures.ts'
import type { ResultadoVenta } from '../pos-types.ts'
import { anularVenta } from './anular-venta.ts'
import { obtenerVenta } from './consultas.ts'
import { crearVenta } from './crear-venta.ts'
import { crearDevolucion } from './devoluciones.ts'
import type { PedidoVentaEntrada, RecetaPedido } from './esquemas.ts'

const PERMISO = 'farmacia.controlados.dispensar'
const HOY = hoyParaguay().split('-').reverse().join('/')
const AYER = hoyParaguay(new Date(Date.now() - 86_400_000))

let admin: UsuarioDePrueba
let cajero: UsuarioDePrueba
let regente: UsuarioDePrueba
let ip = 0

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

interface Producto {
    id: number
    nombre: string
    unidad: number
    loteId: number
}

async function producto(condicionVenta = 'controlado_psicotropico'): Promise<Producto> {
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, extra: { condicionVenta } })
    return { id: articulo.id, nombre: articulo.nombreComercial, unidad: articulo.presentaciones.find((p) => p.factor === 1)?.id ?? 0, loteId }
}

/** Receta de `matricula` para `documento`, los dos escritos como los escribiría cada cajero. */
const receta = (numero: string, matricula = 'MP 4521', documento = '1234567', fechaEmision = hoyParaguay()): RecetaPedido => ({
    ref: 'r', tipo: 'oficial', numero, fechaEmision, prescriptor: { nombre: 'Dra. Receta', registro: matricula },
    paciente: { nombre: 'Paciente', documentoTipo: 1, documento }, retenida: true,
})

async function vender(quien: UsuarioDePrueba, p: Producto, r: RecetaPedido, extra: Partial<PedidoVentaEntrada> = {}, cantidad = 1): Promise<ResultadoVenta> {
    const pedido: PedidoVentaEntrada = {
        idempotencia: randomUUID(),
        items: [{ presentacionId: p.unidad, cantidad, loteId: p.loteId, recetaRef: r.ref }],
        recetas: [r],
        pagos: [{ tipo: 'efectivo', monto: 1100 * cantidad }],
        ...extra,
    }
    return crearVenta(pedido, { usuarioId: quien.id, permisos: await permisosDeUsuario(quien.id) })
}

/** El regente firma en el mostrador para el cajero. */
async function firma(contexto: ContextoAutorizacion): Promise<string> {
    const a = await crearAutorizacion({ usuario: regente.usuario, clave: regente.clave, permiso: PERMISO, contexto }, cajero.id, { ip: `rec-${++ip}` })
    return a.id
}

type Rechazo = { codigo?: string; message: string; detalles: { permiso?: string; receta: string; usos: string[] }[] }

async function rechazo(venta: Promise<unknown>, codigo: string): Promise<Rechazo> {
    const e = await venta.then(() => null, (x: unknown) => x as Rechazo)
    assert.ok(e, `se esperaba ${codigo} y la venta se hizo`)
    assert.equal(e.codigo, codigo, e.message)
    return e
}

const uso = (v: ResultadoVenta, p: Producto, cantidad = 1) => `Venta N° ${v.venta.id} del ${HOY}: ${cantidad}× ${p.nombre} (Unidad)`
const saldo = async (loteId: number) => (await consultar<{ saldo: number }>('SELECT saldo FROM pos.lotes WHERE id = $1', [loteId]))[0].saldo
const enBitacora = (v: ResultadoVenta) =>
    consultar("SELECT usuario_id AS autorizo, detalle FROM pos.bitacora WHERE accion = 'receta.repetida' AND entidad = 'venta' AND entidad_id = $1", [String(v.venta.id)])

test('I-REC-01: el cajero no repite una receta sin la firma de un regente que sepa que ya se usó', async () => {
    const p = await producto()
    const primera = await vender(cajero, p, receta('RX-007101'), { autorizaciones: [await firma({ articuloIds: [p.id] })] })
    assert.deepEqual(await enBitacora(primera), [])

    // La misma receta escrita de otra forma. La firma de siempre no alcanza: el regente no se enteró. Y no se gasta.
    const sinSaberlo = await firma({ articuloIds: [p.id] })
    const e = await rechazo(vender(cajero, p, receta('7101'), { autorizaciones: [sinSaberlo] }), 'REQUIERE_AUTORIZACION')
    assert.deepEqual(e.detalles, [{ permiso: PERMISO, receta: '7101', usos: [uso(primera, p)] }])
    assert.match(e.message, /receta N° 7101 ya se usó/)
    await rechazo(vender(cajero, p, receta('7101')), 'REQUIERE_AUTORIZACION')
    // Aceptarlo por su cuenta tampoco sirve.
    await rechazo(vender(cajero, p, receta('7101'), { autorizaciones: [sinSaberlo], recetasRepetidas: ['7101'] }), 'REQUIERE_AUTORIZACION')
    assert.equal(await saldo(p.loteId), 99)
    assert.deepEqual(await consultar('SELECT usada_en FROM pos.autorizaciones WHERE id = $1', [sinSaberlo]), [{ usada_en: null }])

    const segunda = await vender(cajero, p, receta('7101'), { autorizaciones: [await firma({ articuloIds: [p.id], recetasRepetidas: ['7101'] })] })
    assert.equal(await saldo(p.loteId), 98)
    assert.deepEqual(await enBitacora(segunda), [{ autorizo: regente.id, detalle: { receta: '7101', ventasAnteriores: [primera.venta.id] } }])
})

test('I-REC-02: si vende el regente, el aviso le pide que lo acepte y queda registrado quién lo aceptó', async () => {
    const p = await producto()
    const primera = await vender(regente, p, receta('7102'))
    const e = await rechazo(vender(regente, p, receta('7102')), 'REQUIERE_CONFIRMACION')
    assert.deepEqual(e.detalles, [{ receta: '7102', usos: [uso(primera, p)] }])
    // Aceptar otra receta no vale para esta.
    await rechazo(vender(regente, p, receta('7102'), { recetasRepetidas: ['7103'] }), 'REQUIERE_CONFIRMACION')

    const segunda = await vender(regente, p, receta('7102'), { recetasRepetidas: ['7102'] })
    assert.deepEqual(await enBitacora(segunda), [{ autorizo: regente.id, detalle: { receta: '7102', ventasAnteriores: [primera.venta.id] } }])
    // La tercera vez se ven las dos, la más nueva primero.
    const otra = await rechazo(vender(regente, p, receta('7102')), 'REQUIERE_CONFIRMACION')
    assert.deepEqual(otra.detalles[0].usos, [uso(segunda, p), uso(primera, p)])
})

test('I-REC-03: es la misma receta si coincide el número y además la matrícula o el paciente, sin mirar cómo se escribieron', async () => {
    const p = await producto()
    await vender(regente, p, receta('A-007301', 'MP 731', '7.310.001'))
    const repetidas: [string, RecetaPedido][] = [
        ['otro paciente, la misma matrícula', receta('7301', '731', '7310002')],
        ['otra matrícula, el mismo paciente', receta('N° 7301', 'MP 732', '7310001')],
    ]
    for (const [caso, r] of repetidas) await assert.rejects(vender(regente, p, r), { codigo: 'REQUIERE_CONFIRMACION' }, caso)
    await vender(regente, p, receta('7301', 'MP 733', '7310003')) // el mismo número de otro médico y otro paciente
    await vender(regente, p, receta('7302', 'MP 731', '7310001')) // otra receta del mismo médico al mismo paciente

    // Sin número no se sabe cuál es salvo por la fecha: el mismo paciente puede volver con otra receta «S/N».
    await vender(regente, p, receta('S/N', 'MP 734', '7310004', AYER))
    await rechazo(vender(regente, p, receta('s/n', 'MP 734', '7310004', AYER)), 'REQUIERE_CONFIRMACION')
    await vender(regente, p, receta('S/N', 'MP 734', '7310004'))
})

test('I-REC-04: una venta anulada o devuelta entera no gasta la receta; una devolución parcial, sí', async () => {
    const p = await producto()
    const anulada = await vender(regente, p, receta('7104'))
    await anularVenta(anulada.venta.id, { motivo: 'Error del cajero' }, regente.id)

    const v = await vender(regente, p, receta('7104'), {}, 3)
    const devolver = async (cantidad: number) => {
        const { items } = await obtenerVenta(v.venta.id)
        return crearDevolucion(v.venta.id, { items: [{ ventaItemId: items[0].id, cantidad }], motivoSifen: 2, motivo: 'El paciente la devuelve' }, regente.id)
    }
    await devolver(1)
    const e = await rechazo(vender(regente, p, receta('7104')), 'REQUIERE_CONFIRMACION')
    assert.deepEqual(e.detalles[0].usos, [uso(v, p, 3)])
    await devolver(2)
    await vender(regente, p, receta('7104'))
})

test('I-REC-05: dos cajas a la vez con la misma receta y productos distintos: una sola pasa sin aviso', async () => {
    const [a, b] = [await producto(), await producto()]
    for (let n = 0; n < 8; n++) {
        const r = await Promise.allSettled([a, b].map((p) => vender(regente, p, receta(`75${n}`))))
        const codigos = r.map((x) => (x.status === 'fulfilled' ? 'OK' : ((x.reason as Rechazo).codigo ?? String(x.reason))))
        assert.deepEqual(codigos.sort(), ['OK', 'REQUIERE_CONFIRMACION'], `vuelta ${n}`)
    }
})

test('I-REC-06: vale para los controlados; un medicamento común se vende las veces que haga falta', async () => {
    const [comun, controlado] = [await producto('bajo_receta'), await producto()]
    const primera = await vender(cajero, comun, receta('7106'))
    const segunda = await vender(cajero, comun, receta('7106'))
    // Para un controlado cuenta cualquier uso anterior, también el de un medicamento común.
    const e = await rechazo(vender(regente, controlado, receta('7106')), 'REQUIERE_CONFIRMACION')
    assert.deepEqual(e.detalles[0].usos, [uso(segunda, comun), uso(primera, comun)])
})

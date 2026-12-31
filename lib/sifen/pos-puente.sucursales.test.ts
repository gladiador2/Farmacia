// NUEVO en farmacia: cada sucursal factura y acredita con su establecimiento: su numeración y su dirección en la factura y en el
// ticket. La que no tiene uno propio, con «Emisión por defecto», como cuando hay una sola.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { escribirAjuste } from '../pos/ajustes.ts'
import { consultar } from '../pos/db.ts'
import { articuloConLote, crearUsuarioConRol, dosSucursales } from '../pos/pruebas/fixtures.ts'
import type { SucursalDePrueba, UsuarioDePrueba } from '../pos/pruebas/fixtures.ts'
import type { DocumentoVenta } from '../pos-types.ts'
import type { ActorPos } from '../sucursales/alcance.ts'
import { actorDeProceso } from '../sucursales/sucursales.ts'
import { ticketDeVenta } from '../ventas/consultas.ts'
import { crearVenta } from '../ventas/crear-venta.ts'
import { crearDevolucion } from '../ventas/devoluciones.ts'
import { arrancarSifen } from './arranque.ts'
import { escribirConfig } from './config/configuracion.ts'
import { detenerCola } from './nucleo/cola.ts'
import { detenerRecuperacionEventos } from './nucleo/eventos.ts'
import { detenerConsultaLotes } from './nucleo/lotes.ts'
import { detalleDocumento, resumenDocumento, xmlFirmadoDe } from './pos-puente.ts'
import { emitirNotaCreditoApi } from './servicios/documentos.ts'

const FACTURA = 1
const NOTA_CREDITO = 5
const CLIENTE = { documento: '3456789', documentoTipo: 1 as const, nombre: 'Cliente de Prueba' }

let admin: UsuarioDePrueba
let centro: SucursalDePrueba
let norte: SucursalDePrueba

before(async () => {
    admin = await crearUsuarioConRol('administrador')
    ;({ centro, norte } = await dosSucursales(admin.id))
    assert.equal(await arrancarSifen(), true)
})

after(async () => {
    await escribirAjuste('ventas.emitirFactura', true, admin.id)
    detenerConsultaLotes()
    await detenerRecuperacionEventos()
    await detenerCola(5000)
})

const ultimo = async (establecimiento: string, tipo: number) =>
    (await consultar<{ n: number }>('SELECT ultimo_numero AS n FROM sifen.numeraciones WHERE establecimiento = $1 AND tipo_documento = $2', [establecimiento, tipo]))[0].n
const numero = (establecimiento: string, n: number) => `${establecimiento}-001-${String(n).padStart(7, '0')}`

interface Vendida {
    id: number
    itemId: number
    codigo: string
    actor: ActorPos
    documento: DocumentoVenta | null
}

async function vender(donde: SucursalDePrueba, conFactura = true): Promise<Vendida> {
    await escribirAjuste('ventas.emitirFactura', conFactura, admin.id)
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, cantidad: 10, sucursalId: donde.id })
    const unidad = articulo.presentaciones.find((p) => p.factor === 1)
    const actor = await actorDeProceso(admin.id, donde.id)
    const { venta, documento } = await crearVenta(
        { idempotencia: randomUUID(), cliente: CLIENTE, items: [{ presentacionId: unidad?.id ?? 0, cantidad: 2, loteId }], pagos: [{ tipo: 'efectivo', monto: 2200 }] },
        actor,
        { esperarSegundos: 30 }
    )
    const [item] = await consultar<{ id: number }>('SELECT id FROM pos.venta_items WHERE venta_id = $1', [venta.id])
    return { id: venta.id, itemId: item.id, codigo: unidad?.codigoItem ?? '', actor, documento }
}

/** El número de la nota de crédito con la que se devuelve una unidad. */
async function acreditar(v: Vendida): Promise<string> {
    const d = await crearDevolucion(v.id, { items: [{ ventaItemId: v.itemId, cantidad: 1 }], motivoSifen: 2, motivo: 'Envase dañado' }, v.actor)
    assert.equal(d.estado, 'confirmada')
    return (await resumenDocumento(d.documentoNcId ?? 0)).numero
}

/** La nota de crédito que se emite sobre la factura, sin pasar por la venta. */
const acreditarPorApi = async (v: Vendida) =>
    (await emitirNotaCreditoApi(v.documento?.id ?? 0, { referencia: `API-${v.id}`, motivo: 2, items: [{ codigo: v.codigo, cantidad: 1 }] }, { usuarioId: admin.id, tokenId: null }, 'interfaz', 30)).documento

const impreso = async (v: Vendida) => JSON.stringify((await ticketDeVenta(v.id, v.actor)).renglones)

test('I-SUC-39: la venta de Norte se factura con su establecimiento, y su dirección va en la factura y en el ticket', async () => {
    const [enNorte, enCentro] = [await ultimo('002', FACTURA), await ultimo('001', FACTURA)]
    const v = await vender(norte)
    assert.deepEqual([v.documento?.numero, v.documento?.estado], [numero('002', enNorte + 1), 'aprobado'])
    const xml = (await xmlFirmadoDe(v.documento?.id ?? 0)) ?? ''
    assert.match(xml, /<dEst>002<\/dEst><dPunExp>001<\/dPunExp>/)
    assert.match(xml, /<dDirEmi>Ruta Norte<\/dDirEmi>/)
    const ticket = await impreso(v)
    assert.ok(ticket.includes('Ruta Norte') && !ticket.includes('Avda. de Prueba'), ticket)
    // Sin factura, el ticket también es el de Norte.
    assert.ok((await impreso(await vender(norte, false))).includes('Ruta Norte'))
    // La numeración de Centro no se movió, y su venta sigue con ella.
    assert.equal(await ultimo('001', FACTURA), enCentro)
    const otra = await vender(centro)
    assert.equal(otra.documento?.numero, numero('001', enCentro + 1))
    assert.ok((await impreso(otra)).includes('Avda. de Prueba'))
})

test('I-SUC-40: la nota de crédito sale con el establecimiento de la sucursal que vendió', async () => {
    const [enNorte, enCentro] = [await ultimo('002', NOTA_CREDITO), await ultimo('001', NOTA_CREDITO)]
    const v = await vender(norte)
    assert.equal(await acreditar(v), numero('002', enNorte + 1))
    // También la que se emite sobre la factura por la API del motor.
    const porApi = await acreditarPorApi(v)
    assert.deepEqual([porApi.numero, porApi.estado], [numero('002', enNorte + 2), 'aprobado'])
    assert.equal(await ultimo('001', NOTA_CREDITO), enCentro)
    assert.equal(await acreditar(await vender(centro)), numero('001', enCentro + 1))
})

test('I-SUC-41: la sucursal sin establecimiento propio factura y acredita con «Emisión por defecto», aunque la cambien entre medio', async () => {
    const porDefecto = (codigo: string) => escribirConfig('emision.establecimientoPorDefecto', codigo, { usuarioId: admin.id, tokenId: null })
    await consultar('UPDATE pos.sucursales SET establecimiento = NULL, punto = NULL WHERE id = $1', [centro.id])
    try {
        const v = await vender(centro)
        assert.match(v.documento?.numero ?? '', /^001-001-/)
        // El motor recibe lo mismo que siempre: no se le dice con cuál.
        const entrada = (await detalleDocumento(v.documento?.id ?? 0)).jsonEntrada as Record<string, unknown>
        assert.deepEqual(['establecimiento' in entrada, 'punto' in entrada], [false, false])
        await porDefecto('002')
        assert.match(await acreditar(v), /^002-001-/)
        // Por la API del motor, si el establecimiento de la factura ya no se usa.
        await consultar("UPDATE sifen.establecimientos SET activo = false WHERE codigo = '001'")
        assert.match((await acreditarPorApi(v)).numero, /^002-001-/)
    } finally {
        await consultar("UPDATE sifen.establecimientos SET activo = true WHERE codigo = '001'")
        await porDefecto('001')
        await consultar("UPDATE pos.sucursales SET establecimiento = '001', punto = '001' WHERE id = $1", [centro.id])
    }
})

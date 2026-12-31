// I-HIS: el historial encuentra la venta con lo que trae el cliente.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { escribirAjuste } from '../pos/ajustes.ts'
import { CASA_CENTRAL, abrirCajaDePrueba, articuloConLote, crearUsuarioConRol } from '../pos/pruebas/fixtures.ts'
import type { UsuarioDePrueba } from '../pos/pruebas/fixtures.ts'
import type { ArticuloCatalogo } from '../pos-types.ts'
import { arrancarSifen } from '../sifen/arranque.ts'
import { calcularDv } from '../sifen/domain/ruc.ts'
import { detenerCola } from '../sifen/nucleo/cola.ts'
import { detenerRecuperacionEventos } from '../sifen/nucleo/eventos.ts'
import { detenerConsultaLotes } from '../sifen/nucleo/lotes.ts'
import { configurarSifenPrueba } from '../sifen/pruebas/configurar.ts'
import { encimados, paginasDePdf, textoDePagina } from '../pos/pruebas/textos-pdf.ts'
import { actorDeProceso } from '../sucursales/sucursales.ts'
import { anularVenta } from './anular-venta.ts'
import { kudeDeVenta, listarVentas, obtenerVenta, ticketDeVenta } from './consultas.ts'
import { crearVenta } from './crear-venta.ts'
import { crearDevolucion } from './devoluciones.ts'
import type { PedidoVentaEntrada } from './esquemas.ts'

let regente: UsuarioDePrueba
let articulo: ArticuloCatalogo
let loteId: number

before(async () => {
    const admin = await crearUsuarioConRol('administrador')
    regente = await crearUsuarioConRol('regente')
    await configurarSifenPrueba(admin.id)
    assert.equal(await arrancarSifen(), true)
    await abrirCajaDePrueba(admin.id)
    ;({ articulo, loteId } = await articuloConLote({ usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 50 }))
})

after(async () => {
    await escribirAjuste('ventas.emitirFactura', true, regente.id)
    detenerConsultaLotes()
    await detenerRecuperacionEventos()
    await detenerCola(5000)
})

async function vender(cliente?: PedidoVentaEntrada['cliente'], conFactura = true) {
    await escribirAjuste('ventas.emitirFactura', conFactura, regente.id)
    const presentacionId = articulo.presentaciones.find((p) => p.factor === 1)?.id ?? 0
    const r = await crearVenta(
        { idempotencia: randomUUID(), ...(cliente ? { cliente } : {}), items: [{ presentacionId, cantidad: 1, loteId }], pagos: [{ tipo: 'efectivo', monto: 1100 }] },
        await actorDeProceso(regente.id),
        { esperarSegundos: 30 }
    )
    return obtenerVenta(r.venta.id, regente.actor)
}

const numeroAlAzar = (desde: number, hasta: number) => String(desde + Math.floor(Math.random() * (hasta - desde)))
const encontradas = (q: string) => listarVentas({ sucursales: [CASA_CENTRAL], q })
const buscar = async (q: string) => (await encontradas(q)).items.map((v) => v.id)

test('I-HIS-01: por número de factura, entero, sin guiones, los últimos siete o sin ceros', async () => {
    const [a, b] = [await vender(), await vender()]
    const numero = a.documento?.numero ?? ''
    assert.match(numero, /^\d{3}-\d{3}-\d{7}$/)
    for (const q of [numero, numero.replaceAll('-', ''), numero.slice(-7), ` ${numero} `]) assert.deepEqual(await buscar(q), [a.id], q)
    assert.equal((await encontradas(numero)).total, 1)
    // Sin ceros también puede ser el número de otra venta o parte de una referencia: alcanza con que esté.
    assert.ok((await buscar(String(Number(numero.slice(-7))))).includes(a.id))
    assert.ok(!(await buscar(numero)).includes(b.id))
})

test('I-HIS-02: por RUC o cédula, con o sin puntos y dígito verificador, tenga o no factura', async () => {
    const base = numeroAlAzar(80_000_000, 89_000_000)
    const ruc = `${base}-${calcularDv(base)}`
    const conRuc = await vender({ ruc, nombre: 'Comercial Historial SA' })
    for (const q of [ruc, base, ruc.replace('-', ''), base.replace(/(\d{2})(\d{3})(\d{3})/, '$1.$2.$3')]) assert.deepEqual(await buscar(q), [conRuc.id], q)
    const ci = numeroAlAzar(3_000_000, 6_999_999)
    const interna = await vender({ documento: ci, documentoTipo: 1, nombre: 'Clienta Historial' }, false)
    assert.equal(interna.documento, null)
    for (const q of [ci, ci.replace(/(\d)(\d{3})(\d{3})/, '$1.$2.$3')]) assert.deepEqual(await buscar(q), [interna.id], q)
    // Un número corto no es un documento: no trae a todos los que empiezan con él.
    assert.ok(!(await buscar(ci.slice(0, 3))).includes(interna.id))
})

test('I-HIS-04: el ticket y el KuDE de una venta anulada lo dicen; los de una venta que vale, no', async () => {
    const v = await vender()
    const impresos = async () => {
        const { renglones } = await ticketDeVenta(v.id, regente.actor)
        const paginas = paginasDePdf(await kudeDeVenta(v.id, regente.actor))
        assert.deepEqual(paginas.flatMap(encimados), [])
        return { primero: renglones[0], ticket: JSON.stringify(renglones), kude: paginas.map(textoDePagina).join(' ') }
    }
    const antes = await impresos()
    assert.ok(!/ANULA/.test(antes.ticket + antes.kude))
    await anularVenta(v.id, { motivo: 'El cliente se arrepintió' }, regente.actor)
    const { estado, anuladaEn } = await obtenerVenta(v.id, regente.actor)
    assert.equal(estado, 'anulada')
    assert.ok(anuladaEn)
    const despues = await impresos()
    assert.deepEqual(despues.primero, { t: 'texto', texto: '*** ANULADA ***', alinear: 'centro', negrita: true, grande: true })
    assert.match(despues.ticket, /Venta anulada el \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}: este comprobante no tiene validez/)
    assert.match(despues.kude, /\*\*\* ANULADA \*\*\*/)
})

test('I-HIS-03: por CDC, como sale impreso (de a cuatro) o de corrido; y por el cliente que se puso después, al devolver', async () => {
    const v = await vender()
    const cdc = v.documento?.cdc ?? ''
    assert.match(cdc, /^\d{44}$/)
    for (const q of [cdc, cdc.replace(/(.{4})/g, '$1 ').trim()]) assert.deepEqual(await buscar(q), [v.id], q)
    // Un tramo corto del CDC (el RUC del emisor, la fecha) está en todos: no busca por ahí.
    assert.ok(!(await buscar(cdc.slice(2, 10))).includes(v.id))

    const ci = numeroAlAzar(3_000_000, 6_999_999)
    await crearDevolucion(v.id, { items: [{ ventaItemId: v.items[0].id, cantidad: 1 }], motivoSifen: 2, motivo: 'Envase dañado', cliente: { documento: ci, documentoTipo: 1, nombre: 'Cliente Nominado' } }, regente.actor)
    assert.deepEqual(await buscar(ci), [v.id])
})

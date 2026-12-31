import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ArticuloCatalogo, LoteCatalogo } from '../pos-types.ts'
import { agregarPresentacion, aplicarDescuento, descuentoLinea, descuentosCarrito, precioListaLinea, aplicarLote, cambiarCantidad, elegirLote, itemsPedido, liquidacionCarrito, ponerCantidad, refrescarArticulos, totalCarrito } from './carrito.ts'
import type { LineaCarrito } from './carrito.ts'

const CTX = { hoy: '2026-06-15', diasBloqueo: 0 }

function lote(id: number, extra: Partial<LoteCatalogo> = {}): LoteCatalogo {
    return { id, numero: `L-${id}`, vencimiento: '2027-12-31', saldo: 100, estado: 'disponible', motivoEstado: null, esGenerico: false, recibidoEn: '2026-01-01T00:00:00.000Z', costoUnitario: 0, ...extra }
}

function articulo(lotes: LoteCatalogo[], extra: Partial<ArticuloCatalogo> = {}): ArticuloCatalogo {
    return {
        id: 1, sku: 'PARA', nombreComercial: 'Paracetamol', categoria: 'General', rubro: 'farmacia', laboratorio: null, unidadBase: 'comprimido',
        controlaLote: true, condicionVenta: 'venta_libre', esControlado: false, listaControl: null, maxUnidadesPorReceta: null, requiereCadenaFrio: false,
        temperaturaMin: null, temperaturaMax: null, ivaTipo: 1, ivaTasa: 10, ivaBase: 100, stockMinimo: 0, color: 'mint', icono: '◈', activo: true, principios: [],
        presentaciones: [
            { id: 10, nombre: 'Caja x 20', factor: 20, precio: 20000, precioLista: null, codigoItem: 'PARA-CJ20', unidadMedidaSifen: 77, esBase: false, vendible: true, activo: true, orden: 1, codigosBarra: [] },
            { id: 11, nombre: 'Unidad', factor: 1, precio: 1100, precioLista: null, codigoItem: 'PARA-UN', unidadMedidaSifen: 77, esBase: true, vendible: true, activo: true, orden: 2, codigosBarra: [] },
        ],
        saldoTotal: 0, saldoVendible: 0, proximoVencimiento: null, lotes, ...extra,
    }
}

test('carrito: agregar usa el lote FEFO; sin stock vendible avisa con los motivos', () => {
    const a = articulo([lote(1, { vencimiento: '2026-09-30', saldo: 30 }), lote(2, { vencimiento: '2026-07-31', saldo: 10 }), lote(3, { vencimiento: '2026-01-31' })])
    let r = agregarPresentacion([], a, 11, CTX)
    assert.deepEqual(r.lineas.map((l) => [l.loteId, l.cantidad]), [[2, 1]])
    r = agregarPresentacion(r.lineas, a, 11, CTX)
    assert.deepEqual(r.lineas.map((l) => [l.loteId, l.cantidad]), [[2, 2]])
    // La caja x20 no sale del lote 2 (10 unidades): va al lote 1.
    r = agregarPresentacion(r.lineas, a, 10, CTX)
    assert.deepEqual(r.lineas.map((l) => [l.presentacionId, l.loteId]), [[11, 2], [10, 1]])
    const sinStock = articulo([lote(5, { vencimiento: '2026-01-31' }), lote(6, { estado: 'cuarentena', motivoEstado: 'x' })])
    const r2 = agregarPresentacion([], sinStock, 11, CTX)
    assert.equal(r2.lineas.length, 0)
    assert.match(r2.aviso ?? '', /L-5 vencido, L-6 en cuarentena/)
})

test('carrito: aumentar parte la línea con el siguiente lote FEFO; un lote elegido a mano solo avisa', () => {
    const a = articulo([lote(1, { vencimiento: '2026-07-31', saldo: 2 }), lote(2, { vencimiento: '2027-07-31', saldo: 5 })])
    let r = agregarPresentacion([], a, 11, CTX)
    r = cambiarCantidad(r.lineas, r.lineas[0].idLinea, 1, CTX)
    assert.equal(r.lineas[0].cantidad, 2)
    r = cambiarCantidad(r.lineas, r.lineas[0].idLinea, 1, CTX)
    assert.equal(r.aviso, 'Se completó con el lote L-2')
    assert.deepEqual(r.lineas.map((l) => [l.loteId, l.cantidad]), [[1, 2], [2, 1]])
    const manual = aplicarLote(r.lineas, r.lineas[1].idLinea, 2, { loteSugeridoId: 1, motivo: 'Pedido del cliente' })
    const lleno = cambiarCantidad(manual.map((l) => (l.loteId === 2 ? { ...l, cantidad: 5 } : l)), manual[1].idLinea, 1, CTX)
    assert.equal(lleno.aviso, 'El lote L-2 no tiene más saldo')
    // −1 hasta 0 quita la línea.
    assert.equal(cambiarCantidad(r.lineas, r.lineas[1].idLinea, -1, CTX).lineas.length, 1)
})

test('carrito: una cantidad escrita a mano reparte entre los lotes que vencen primero; 0 quita la línea', () => {
    const a = articulo([lote(1, { vencimiento: '2026-07-31', saldo: 20 }), lote(2, { vencimiento: '2026-09-30', saldo: 5 }), lote(3, { vencimiento: '2027-07-31', saldo: 10 })])
    const inicio = agregarPresentacion([], a, 11, CTX).lineas
    const id = inicio[0].idLinea
    const poner = (cantidad: number) => ponerCantidad(inicio, id, cantidad, CTX)
    const porLote = (lineas: LineaCarrito[]) => lineas.map((l) => [l.loteId, l.cantidad])

    assert.deepEqual([porLote(poner(12).lineas), poner(12).aviso], [[[1, 12]], undefined])
    assert.deepEqual([porLote(poner(22).lineas), poner(22).aviso], [[[1, 20], [2, 2]], 'Se completó con el lote L-2'])
    assert.deepEqual([porLote(poner(28).lineas), poner(28).aviso], [[[1, 20], [2, 5], [3, 3]], 'Se completó con los lotes L-2 y L-3'])
    assert.deepEqual(porLote(poner(35).lineas), [[1, 20], [2, 5], [3, 10]])
    assert.deepEqual(poner(0).lineas, [])
    // Bajar no toca las otras líneas.
    const repartida = poner(28).lineas
    assert.deepEqual(porLote(ponerCantidad(repartida, repartida[0].idLinea, 4, CTX).lineas), [[1, 4], [2, 5], [3, 3]])
    // Una caja sale entera de un lote: de 20, 5 y 10 comprimidos sale una sola.
    const caja = agregarPresentacion([], a, 10, CTX).lineas
    assert.match(ponerCantidad(caja, caja[0].idLinea, 2, CTX).lineas[0].revisar ?? '', /hasta 1$/)
})

test('carrito: si la cantidad escrita no alcanza queda la que había y la línea marcada, para no cobrar otra sin que se note', () => {
    const a = articulo([lote(1, { vencimiento: '2026-07-31', saldo: 20 }), lote(2, { vencimiento: '2027-07-31', saldo: 5 })])
    const inicio = agregarPresentacion([], a, 11, CTX).lineas
    const id = inicio[0].idLinea
    // El segundo es un código de barras escaneado con la cantidad seleccionada.
    for (const cantidad of [26, 7840001000017]) {
        const r = ponerCantidad(inicio, id, cantidad, CTX)
        assert.deepEqual(r.lineas.map((l) => [l.loteId, l.cantidad, l.revisar]), [[1, 1, 'No alcanza el stock: esta línea puede llevar hasta 25']])
        // Se destraba al escribir una que alcanza, aunque sea la misma que había.
        for (const buena of [1, 25]) assert.equal(ponerCantidad(r.lineas, id, buena, CTX).lineas[0].revisar, undefined)
    }
    // Un lote elegido a mano no se completa con otro.
    const manual = aplicarLote(inicio, id, 2, { loteSugeridoId: 1, motivo: 'Pedido del cliente' })
    assert.equal(ponerCantidad(manual, id, 6, CTX).lineas[0].revisar, 'El lote L-2 alcanza para 5')
    assert.deepEqual(ponerCantidad(manual, id, 5, CTX).lineas.map((l) => [l.loteId, l.cantidad]), [[2, 5]])
})

test('carrito: bajar la cantidad hasta lo que hay destraba la línea marcada; un lote que no se vende, no', () => {
    const linea: LineaCarrito = { idLinea: 'x', articulo: articulo([lote(1, { saldo: 50 })]), presentacionId: 11, cantidad: 5, loteId: 1, loteSugeridoId: null }
    const conOtroLote = (extra: Partial<LoteCatalogo>) => refrescarArticulos([linea], [articulo([lote(1, extra)])], CTX)
    const cuatro = cambiarCantidad(conOtroLote({ saldo: 3 }), 'x', -1, CTX).lineas
    assert.equal(cuatro[0].revisar, 'El lote L-1 ya no alcanza')
    assert.equal(cambiarCantidad(cuatro, 'x', -1, CTX).lineas[0].revisar, undefined)
    assert.equal(cambiarCantidad(conOtroLote({ vencimiento: '2026-01-31' }), 'x', -1, CTX).lineas[0].revisar, 'Lote L-1 vencido')
})

test('carrito: elegir lote → no alcanza, cambio de lote o aplicado (mismo vencimiento)', () => {
    const a = articulo([lote(1, { vencimiento: '2026-07-31', saldo: 10 }), lote(2, { vencimiento: '2027-07-31', saldo: 1 }), lote(3, { vencimiento: '2027-07-31', saldo: 50 }), lote(4, { vencimiento: '2026-02-01' })])
    const base: LineaCarrito[] = [{ idLinea: 'x', articulo: a, presentacionId: 11, cantidad: 3, loteId: 1, loteSugeridoId: null }]
    assert.equal(elegirLote(base, 'x', 2, CTX).tipo, 'no_alcanza')
    assert.equal(elegirLote(base, 'x', 4, CTX).tipo, 'no_alcanza')
    assert.deepEqual(elegirLote(base, 'x', 3, CTX), { tipo: 'cambio', loteSugeridoId: 1 })
    // Con el lote 1 agotado por otra línea, pasar al 3 no es cambio.
    const otra: LineaCarrito = { idLinea: 'y', articulo: a, presentacionId: 11, cantidad: 10, loteId: 1, loteSugeridoId: null }
    const r = elegirLote([{ ...base[0], loteId: 2, cantidad: 1 }, otra], 'x', 3, CTX)
    assert.equal(r.tipo, 'aplicado')
})

test('carrito: totales, IVA, ítems del pedido y refresco tras un conflicto', () => {
    const a = articulo([lote(1, { saldo: 50 })])
    const lineas: LineaCarrito[] = [
        { idLinea: 'x', articulo: a, presentacionId: 10, cantidad: 1, loteId: 1, loteSugeridoId: null },
        { idLinea: 'y', articulo: a, presentacionId: 11, cantidad: 2, loteId: 1, loteSugeridoId: 9, motivoCambioLote: 'Motivo de prueba' },
    ]
    assert.equal(totalCarrito(lineas), 22200)
    assert.equal(liquidacionCarrito(lineas).iva10, 2018)
    assert.deepEqual(itemsPedido(lineas, () => 'r1'), [
        { presentacionId: 10, cantidad: 1, loteId: 1, recetaRef: 'r1' },
        { presentacionId: 11, cantidad: 2, loteId: 1, motivoCambioLote: 'Motivo de prueba', recetaRef: 'r1' },
    ])
    const refrescado = refrescarArticulos(lineas, [articulo([lote(1, { saldo: 15 })])], CTX)
    assert.equal(refrescado[0].revisar, 'El lote L-1 ya no alcanza')
    assert.equal(refrescarArticulos(lineas, [articulo([lote(1, { saldo: 0, estado: 'bloqueado', motivoEstado: 'x' })])], CTX)[1].revisar, 'Lote L-1 bloqueado')
    // El lote agotado ya no viene en el artículo recargado: el aviso conserva su número.
    assert.equal(refrescarArticulos(lineas, [articulo([lote(2)])], CTX)[0].revisar, 'Lote L-1 sin saldo')
})

test('carrito: descuento por unidad dentro del tope; cambia el total, el IVA y el pedido', () => {
    const a = articulo([lote(1)])
    let r = agregarPresentacion([], a, 11, CTX)
    r = cambiarCantidad(r.lineas, r.lineas[0].idLinea, 2, CTX)
    const id = r.lineas[0].idLinea
    // Unidad a Gs. 1100, tope 10 % → hasta Gs. 110 por unidad.
    assert.equal(aplicarDescuento(r.lineas, id, 111, 10).aviso, 'El descuento máximo es el 10 % del precio (Gs. 110 por unidad)')
    assert.equal(aplicarDescuento(r.lineas, id, -5, 10).aviso, 'El descuento es un monto entero en guaraníes')
    assert.equal(aplicarDescuento(r.lineas, id, 10.5, 10).aviso, 'El descuento es un monto entero en guaraníes')
    const con = aplicarDescuento(r.lineas, id, 100, 10)
    assert.equal(con.aviso, undefined)
    assert.equal(totalCarrito(con.lineas), 3000)
    const liq = liquidacionCarrito(con.lineas)
    assert.equal(liq.gravada10 + liq.iva10, 3000)
    assert.deepEqual(itemsPedido(con.lineas, () => undefined), [{ presentacionId: 11, cantidad: 3, loteId: 1, descuento: 100 }])
    // 0 quita el descuento y el pedido ya no lo manda.
    const sin = aplicarDescuento(con.lineas, id, 0, 10)
    assert.equal(sin.lineas[0].descuento, undefined)
    assert.deepEqual(itemsPedido(sin.lineas, () => undefined), [{ presentacionId: 11, cantidad: 3, loteId: 1 }])
})

test('carrito: precio de lista → se cobra el de venta; el descuento predeterminado se suma al manual', () => {
    const a = articulo([lote(1, { saldo: 50 })])
    a.presentaciones[1] = { ...a.presentaciones[1], precioLista: 1300 }
    const linea: LineaCarrito = { idLinea: 'x', articulo: a, presentacionId: 11, cantidad: 2, loteId: 1, loteSugeridoId: null }
    assert.deepEqual([precioListaLinea(linea), descuentoLinea(linea), totalCarrito([linea]), descuentosCarrito([linea])], [1300, 200, 2200, 400])
    // El tope manual (10 %) es sobre el precio de venta: 110, no 130.
    assert.match(aplicarDescuento([linea], 'x', 111, 10).aviso ?? '', /Gs\. 110/)
    const conManual = aplicarDescuento([linea], 'x', 100, 10).lineas
    assert.deepEqual([descuentoLinea(conManual[0]), totalCarrito(conManual), descuentosCarrito(conManual)], [300, 2000, 600])
    // El pedido solo lleva el manual: el predeterminado lo pone el servidor.
    assert.equal(itemsPedido(conManual, () => undefined)[0].descuento, 100)
    const sinLista: LineaCarrito = { ...linea, presentacionId: 10, cantidad: 1 }
    assert.deepEqual([precioListaLinea(sinLista), descuentoLinea(sinLista)], [20000, 0])
})

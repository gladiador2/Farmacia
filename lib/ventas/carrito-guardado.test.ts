import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ArticuloCatalogo } from '../pos-types.ts'
import { escribirCarrito, leerCarrito, reponerCarrito } from './carrito-guardado.ts'
import type { AutorizacionVenta } from './carrito-guardado.ts'
import type { LineaCarrito } from './carrito.ts'

const CLAVE = '0b0f8a4e-5d1c-4a86-9f55-0d2f4c1f7a10'
const FIRMA_LOTE = '1b0f8a4e-5d1c-4a86-9f55-0d2f4c1f7a11'
const FIRMA_DISPENSA = '2b0f8a4e-5d1c-4a86-9f55-0d2f4c1f7a12'
const ctx = { hoy: '2026-08-01', diasBloqueo: 0 }

const articulo = (id: number, saldo: number, extra: Partial<ArticuloCatalogo> = {}) =>
    ({
        id, nombreComercial: `Producto ${id}`, activo: true, controlaLote: true, condicionVenta: 'venta_libre',
        presentaciones: [{ id: id * 10, nombre: 'Caja', factor: 10, precio: 5000, precioLista: null, activo: true, vendible: true }],
        lotes: [{ id: id * 100, numero: `L-${id}`, vencimiento: '2027-01-31', saldo, estado: 'disponible', recibidoEn: '2026-01-01', esGenerico: false }],
        ...extra,
    }) as unknown as ArticuloCatalogo

const linea = (a: ArticuloCatalogo, extra: Partial<LineaCarrito> = {}): LineaCarrito => ({
    idLinea: `l${a.id}`, articulo: a, presentacionId: a.id * 10, cantidad: 2, loteId: a.id * 100, loteSugeridoId: null, ...extra,
})

const autorizaciones: AutorizacionVenta[] = [
    { id: FIRMA_LOTE, permiso: 'ventas.cambiar_lote', articuloIds: [1] },
    { id: FIRMA_DISPENSA, permiso: 'farmacia.controlados.dispensar', articuloIds: [1] },
]
const guardar = (lineas: LineaCarrito[]) => escribirCarrito(7, 2, { idempotencia: CLAVE, lineas, autorizaciones })

test('U-CGU-01: el carrito vuelve igual después de recargar, con la clave del cobro', () => {
    const a = articulo(1, 100)
    const original = linea(a, { descuento: 500, loteSugeridoId: 99, motivoCambioLote: 'Lo pidió el cliente', autorizacionCambioLote: FIRMA_LOTE })
    const g = leerCarrito(guardar([original]), 7)
    assert.ok(g)
    assert.equal(g.idempotencia, CLAVE)
    const r = reponerCarrito(g, [a], ctx)
    assert.equal(r.perdidas, 0)
    assert.deepEqual({ ...r.lineas[0], idLinea: '', revisar: undefined }, { ...original, idLinea: '', revisar: undefined })
})

test('U-CGU-02: en el navegador no quedan precios, la dispensa del controlado ni nada de la receta', () => {
    const texto = guardar([linea(articulo(1, 100), { recetaRef: 'r1' })])
    assert.doesNotMatch(texto, /receta|precio|Producto|dispensar/i)
    assert.ok(!texto.includes(FIRMA_DISPENSA))
    assert.deepEqual(leerCarrito(texto, 7)?.autorizaciones, [autorizaciones[0]])
})

test('U-CGU-03: otra persona, otra versión o un dato roto: no se recupera nada', () => {
    const texto = guardar([linea(articulo(1, 100))])
    assert.equal(leerCarrito(texto, 8), null)
    assert.equal(leerCarrito(null, 7), null)
    assert.equal(leerCarrito('{no es json', 7), null)
    assert.equal(leerCarrito('null', 7), null)
    assert.equal(leerCarrito(texto.replace(CLAVE, 'x'), 7), null)
    assert.equal(leerCarrito(texto.replace('"cantidad":2', '"cantidad":-2'), 7), null)
    assert.equal(leerCarrito(texto.replace('"version":1', '"version":99'), 7), null)
})

test('U-CGU-04: lo que cambió mientras tanto se marca o se saca, no se cobra en silencio', () => {
    const g = leerCarrito(guardar([linea(articulo(1, 100)), linea(articulo(2, 100)), linea(articulo(3, 100)), linea(articulo(4, 100))]), 7)
    assert.ok(g)
    // El 1 tiene menos saldo, el 2 se quedó sin el lote, el 3 se desactivó y el 4 ya no existe.
    const r = reponerCarrito(g, [articulo(1, 10), articulo(2, 0, { lotes: [] }), articulo(3, 100, { activo: false })], ctx)
    assert.deepEqual(r.lineas.map((l) => [l.articulo.id, l.revisar]), [[1, 'El lote L-1 ya no alcanza'], [2, 'Lote L-2 sin saldo']])
    assert.equal(r.perdidas, 2)
})

test('U-CGU-05: sin un cobro en duda no hay clave que guardar, y la venta vuelve igual', () => {
    const g = leerCarrito(escribirCarrito(7, 2, { idempotencia: null, lineas: [linea(articulo(1, 100))], autorizaciones: [] }), 7)
    assert.ok(g)
    assert.equal(g.idempotencia, null)
    assert.equal(g.lineas.length, 1)
})

test('U-CGU-06: lo guardado dice en qué sucursal quedó; lo de antes de que hubiera varias es de la 1', () => {
    const texto = guardar([linea(articulo(1, 100))])
    assert.equal(leerCarrito(texto, 7)?.sucursalId, 2)
    assert.equal(leerCarrito(texto.replace('"sucursalId":2,', ''), 7)?.sucursalId, 1)
    assert.equal(leerCarrito(texto.replace('"sucursalId":2', '"sucursalId":"2"'), 7), null)
})

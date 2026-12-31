// Catálogo de medicamentos de Paraguay: lo que se pidió cargar (U-CPY) y cómo se carga (I-CPY).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { consultar } from '../pos/db.ts'
import { CASA_CENTRAL, crearUsuarioConRol } from '../pos/pruebas/fixtures.ts'
import { crearArticulo, editarArticulo, obtenerArticulo } from './articulos.ts'
import { alternativas, buscarArticulos } from './busqueda.ts'
import { articulosDelCatalogo, cargarCatalogoParaguay, COMUNES, CONTROLADOS } from './catalogo-paraguay.ts'
import { esquemaArticulo } from './esquemas.ts'

const medicamentos = [...COMUNES, ...CONTROLADOS].flatMap((g) => g.medicamentos)

function sinRepetir(valores: readonly (string | number)[], que: string): void {
    const claves = valores.map((v) => String(v).toLowerCase())
    assert.deepEqual(claves.filter((v, i) => claves.indexOf(v) !== i), [], `${que}: repetidos`)
}

test('U-CPY-01: 10 principios activos comunes, cada uno con 3 o 4 medicamentos de distinto laboratorio y distinta presentación', () => {
    assert.equal(COMUNES.length, 10)
    sinRepetir(COMUNES.map((g) => g.principio), 'principios activos')
    for (const g of COMUNES) {
        const n = g.medicamentos.length
        assert.ok(n === 3 || n === 4, `${g.principio}: ${n} medicamentos`)
        sinRepetir(g.medicamentos.map((m) => m.laboratorio), `${g.principio}, laboratorio`)
        sinRepetir(g.medicamentos.map((m) => [m.concentracion, m.unidad, m.porCaja ?? m.envase].join(' ')), `${g.principio}, presentación`)
    }
})

test('U-CPY-02: 5 medicamentos controlados, cada uno con su condición y su lista', () => {
    const controlados = articulosDelCatalogo().filter((a) => a.condicionVenta?.startsWith('controlado'))
    assert.deepEqual(
        controlados.map((a) => [a.principios?.[0].nombre, a.condicionVenta, a.listaControl]),
        [
            ['Clonazepam', 'controlado_psicotropico', 'Lista IV'],
            ['Alprazolam', 'controlado_psicotropico', 'Lista IV'],
            ['Diazepam', 'controlado_psicotropico', 'Lista IV'],
            ['Metilfenidato', 'controlado_psicotropico', 'Lista II'],
            ['Morfina', 'controlado_estupefaciente', 'Lista I'],
        ]
    )
    assert.equal(CONTROLADOS.flatMap((g) => g.medicamentos).length, 5)
})

test('U-CPY-03: todos entran en el POS: datos válidos, IVA 5 %, con lote y códigos que no se repiten', () => {
    const articulos = articulosDelCatalogo().map((a) => esquemaArticulo.parse(a))
    assert.equal(articulos.length, medicamentos.length)
    sinRepetir(articulos.map((a) => a.sku), 'SKU')
    sinRepetir(articulos.map((a) => a.nombreComercial), 'nombre')
    const codigos = articulos.flatMap((a) => a.presentaciones.map((p) => p.codigoItem))
    sinRepetir(codigos, 'código de ítem')
    assert.deepEqual(codigos.filter((c) => c.length > 20), [], 'el código va en la factura: 20 caracteres como mucho')
    for (const a of articulos) assert.deepEqual([a.ivaTipo, a.ivaTasa, a.controlaLote, a.rubro, a.principios.length], [1, 5, true, 'farmacia', 1], a.sku)
})

test('U-CPY-04: la caja lleva el precio oficial y la unidad suelta nunca sale más cara que dentro de la caja', () => {
    const articulos = articulosDelCatalogo()
    medicamentos.forEach((m, i) => {
        const [entera, ...partes] = articulos[i].presentaciones
        assert.deepEqual([entera.factor, entera.precio], [m.porCaja ?? 1, m.precio], m.nombre)
        assert.equal(partes.length > 0, m.porCaja !== undefined, `${m.nombre}: se vende suelto solo lo que viene en caja`)
        for (const p of partes) {
            assert.ok(p.precio > 0 && p.precio % 50 === 0, `${m.nombre}, ${p.nombre}: ${p.precio}`)
            assert.ok(p.precio * entera.factor <= entera.precio * p.factor, `${m.nombre}, ${p.nombre}: ${p.precio}`)
        }
    })
})

test('U-CPY-05: cada medicamento dice de dónde salió, y no hay códigos de barras inventados', () => {
    sinRepetir(medicamentos.map((m) => m.idPrecio), 'fila de la lista de precios')
    sinRepetir(medicamentos.map((m) => m.registro), 'registro sanitario')
    for (const m of medicamentos) assert.match(m.registro, /^(MS-\d{4}-\d|\d{4}-\d-MS)$/, m.nombre)
    assert.deepEqual(articulosDelCatalogo().flatMap((a) => a.presentaciones.flatMap((p) => p.codigosBarra ?? [])), [])
})

const skus = articulosDelCatalogo().map((a) => a.sku)
async function cargados(): Promise<{ articulos: number; lotes: number }> {
    const [n] = await consultar<{ articulos: number; lotes: number }>(
        `SELECT count(DISTINCT a.id)::int AS articulos, count(l.id)::int AS lotes
         FROM pos.articulos a LEFT JOIN pos.lotes l ON l.articulo_id = a.id WHERE a.sku = ANY($1)`,
        [skus]
    )
    return n
}

test('I-CPY-01: se carga sin stock, con el principio activo que ya existía, y la venta los encuentra por él', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const propio = await crearArticulo({
        sku: 'CPY-LOSARTAN', nombreComercial: 'Losartán de la farmacia', principios: [{ nombre: 'losartan', concentracion: '50 mg' }],
        presentaciones: [{ nombre: 'Unidad', factor: 1, precio: 1000, codigoItem: 'CPY-LOSARTAN-UN', esBase: true }],
    }, admin.actor)

    const r = await cargarCatalogoParaguay(admin.actor)
    assert.deepEqual(r, { creados: skus, existentes: [] })
    assert.deepEqual(await cargados(), { articulos: skus.length, lotes: 0 })
    const [bitacora] = await consultar<{ n: number }>(
        `SELECT count(*)::int AS n FROM pos.bitacora WHERE accion = 'articulo.crear' AND usuario_id = $1 AND detalle->>'sku' = ANY($2)`,
        [admin.id, skus]
    )
    assert.equal(bitacora.n, skus.length)

    const esperados = COMUNES.filter((g) => g.principio === 'Losartán').flatMap((g) => g.medicamentos.map((m) => m.nombre)).sort()
    assert.deepEqual((await alternativas(propio.id, CASA_CENTRAL)).map((a) => a.nombreComercial).sort(), esperados)
    const { articulos } = await buscarArticulos('losartán', CASA_CENTRAL)
    assert.deepEqual(articulos.filter((a) => a.id !== propio.id).map((a) => a.nombreComercial).sort(), esperados)
})

test('I-CPY-02: cargarlo de nuevo no duplica ni pisa lo que cambió la farmacia', async () => {
    const admin = await crearUsuarioConRol('administrador')
    await cargarCatalogoParaguay(admin.actor)
    const [vantril] = (await buscarArticulos('Vantril', CASA_CENTRAL)).articulos
    await editarArticulo(vantril.id, {
        ...vantril, ivaTipo: 1, ivaTasa: 5,
        presentaciones: vantril.presentaciones.map((p) => ({ ...p, precio: p.esBase ? 900 : 8900 })),
    }, admin.actor)

    assert.deepEqual(await cargarCatalogoParaguay(admin.actor), { creados: [], existentes: skus })
    assert.deepEqual(await cargados(), { articulos: skus.length, lotes: 0 })
    assert.deepEqual((await obtenerArticulo(vantril.id, CASA_CENTRAL)).presentaciones.map((p) => p.precio), [8900, 900])
})

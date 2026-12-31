import { test } from 'node:test'
import assert from 'node:assert/strict'
import { consultar } from '../pos/db.ts'
import { CASA_CENTRAL, crearUsuarioConRol, datosArticulo } from '../pos/pruebas/fixtures.ts'
import { crearArticulo, listarArticulos } from './articulos.ts'
import { alternativas, buscarArticulos, escaparLike, LIMITE_BUSQUEDA, normalizar } from './busqueda.ts'

test('U-BUS-01: normalizar en JS = pos.normalizar', async () => {
    const casos = ['Ácido Acetilsalicílico', 'ÑANDUTÍ', 'pingüino', 'Ibuprofeno 400', 'CAFÉ con Ç', 'àèìòù äëïöü âêîôû ãõ']
    for (const c of casos) {
        const [{ n }] = await consultar<{ n: string }>('SELECT pos.normalizar($1) AS n', [c])
        assert.equal(normalizar(c), n, c)
    }
    assert.equal(escaparLike('50%_a\\b'), '50\\%\\_a\\\\b')
})

test('búsqueda: código de barras exacto, principio sin tildes y orden (empieza primero)', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const marca = `Q${Date.now().toString(36)}`.toLowerCase()
    const barras = `78${Date.now().toString().slice(-11)}`
    const d1 = datosArticulo({ nombreComercial: `Zeta ${marca}`, principios: [{ nombre: `Ácidoprueba${marca}` }] })
    d1.presentaciones[1].codigosBarra = [barras]
    const a1 = await crearArticulo(d1, admin.actor)
    const a2 = await crearArticulo(datosArticulo({ nombreComercial: `${marca} Alfa`, principios: [] }), admin.actor)

    const porCodigo = await buscarArticulos(barras, CASA_CENTRAL)
    assert.equal(porCodigo.coincidencia?.articulo.id, a1.id)
    assert.equal(porCodigo.coincidencia?.presentacionId, a1.presentaciones[1].id)

    const porPrincipio = await buscarArticulos(`acidoprueba${marca}`, CASA_CENTRAL)
    assert.deepEqual(porPrincipio.articulos.map((a) => a.id), [a1.id])

    // a2 empieza con la marca; a1 la contiene más adelante.
    const orden = await buscarArticulos(marca.toUpperCase(), CASA_CENTRAL)
    assert.deepEqual(orden.articulos.map((a) => a.id), [a2.id, a1.id])

    assert.deepEqual((await buscarArticulos('x', CASA_CENTRAL)).articulos, [])
    assert.deepEqual((await buscarArticulos('%%', CASA_CENTRAL)).articulos, [])
})

test('U-BUS-02: todo código de barras que se puede guardar se encuentra al escanearlo (con letras, corto, con guion)', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const n = Date.now().toString().slice(-8)
    const codigos = [`QA${n}`, `7-${n}`, n.slice(-4), n.repeat(4)]
    const d = datosArticulo({})
    d.presentaciones[1].codigosBarra = codigos
    const a = await crearArticulo(d, admin.actor)
    for (const codigo of codigos) {
        const r = await buscarArticulos(` ${codigo} `, CASA_CENTRAL)
        assert.equal(r.coincidencia?.presentacionId, a.presentaciones[1].id, codigo)
    }
    // Un nombre que además tiene forma de código sigue buscando por nombre.
    const porNombre = await buscarArticulos(a.nombreComercial, CASA_CENTRAL)
    assert.equal(porNombre.coincidencia, null)
    assert.ok(porNombre.articulos.some((x) => x.id === a.id))
})

test('U-BUS-03: la búsqueda muestra los primeros y dice cuántos hay en total', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const laboratorio = `Muchos ${Date.now().toString(36)}`
    const hay = LIMITE_BUSQUEDA + 2
    for (let i = 0; i < hay; i++) await crearArticulo(datosArticulo({ laboratorio }), admin.actor)
    const r = await buscarArticulos(laboratorio, CASA_CENTRAL)
    assert.deepEqual([r.articulos.length, r.total], [LIMITE_BUSQUEDA, hay])
    assert.equal((await buscarArticulos(r.articulos[0].sku, CASA_CENTRAL)).total, 1)
    assert.equal((await buscarArticulos('no existe este producto', CASA_CENTRAL)).total, 0)
    assert.equal((await buscarArticulos('x', CASA_CENTRAL)).total, 0)
})

test('U-BUS-04: el catálogo va en orden alfabético, también los nombres que empiezan con tilde o en minúscula', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const laboratorio = `Orden ${Date.now().toString(36)}`
    for (const nombreComercial of ['Zinc', 'Óvulos', 'Ácido fólico', 'ibuprofeno', 'Banes']) await crearArticulo(datosArticulo({ nombreComercial, laboratorio }), admin.actor)
    const orden = ['Ácido fólico', 'Banes', 'ibuprofeno', 'Óvulos', 'Zinc']
    assert.deepEqual((await listarArticulos({ q: laboratorio }, CASA_CENTRAL)).items.map((a) => a.nombreComercial), orden)
    assert.deepEqual((await buscarArticulos(laboratorio, CASA_CENTRAL)).articulos.map((a) => a.nombreComercial), orden)
})

test('alternativas con el mismo principio activo', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const principio = `Principioalt${Date.now().toString(36)}`
    const a = await crearArticulo(datosArticulo({ principios: [{ nombre: principio }] }), admin.actor)
    const b = await crearArticulo(datosArticulo({ principios: [{ nombre: principio }] }), admin.actor)
    assert.deepEqual((await alternativas(a.id, CASA_CENTRAL)).map((x) => x.id), [b.id])
})

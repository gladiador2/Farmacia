import { test } from 'node:test'
import assert from 'node:assert/strict'
import { consultar } from '../pos/db.ts'
import { crearUsuarioConRol, datosArticulo } from '../pos/pruebas/fixtures.ts'
import { crearArticulo } from './articulos.ts'
import { alternativas, buscarArticulos, escaparLike, normalizar } from './busqueda.ts'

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
    const a1 = await crearArticulo(d1, admin.id)
    const a2 = await crearArticulo(datosArticulo({ nombreComercial: `${marca} Alfa`, principios: [] }), admin.id)

    const porCodigo = await buscarArticulos(barras)
    assert.equal(porCodigo.coincidencia?.articulo.id, a1.id)
    assert.equal(porCodigo.coincidencia?.presentacionId, a1.presentaciones[1].id)

    const porPrincipio = await buscarArticulos(`acidoprueba${marca}`)
    assert.deepEqual(porPrincipio.articulos.map((a) => a.id), [a1.id])

    // a2 empieza con la marca; a1 la contiene más adelante.
    const orden = await buscarArticulos(marca.toUpperCase())
    assert.deepEqual(orden.articulos.map((a) => a.id), [a2.id, a1.id])

    assert.deepEqual((await buscarArticulos('x')).articulos, [])
    assert.deepEqual((await buscarArticulos('%%')).articulos, [])
})

test('U-BUS-02: todo código de barras que se puede guardar se encuentra al escanearlo (con letras, corto, con guion)', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const n = Date.now().toString().slice(-8)
    const codigos = [`QA${n}`, `7-${n}`, n.slice(-4), n.repeat(4)]
    const d = datosArticulo({})
    d.presentaciones[1].codigosBarra = codigos
    const a = await crearArticulo(d, admin.id)
    for (const codigo of codigos) {
        const r = await buscarArticulos(` ${codigo} `)
        assert.equal(r.coincidencia?.presentacionId, a.presentaciones[1].id, codigo)
    }
    // Un nombre que además tiene forma de código sigue buscando por nombre.
    const porNombre = await buscarArticulos(a.nombreComercial)
    assert.equal(porNombre.coincidencia, null)
    assert.ok(porNombre.articulos.some((x) => x.id === a.id))
})

test('alternativas con el mismo principio activo', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const principio = `Principioalt${Date.now().toString(36)}`
    const a = await crearArticulo(datosArticulo({ principios: [{ nombre: principio }] }), admin.id)
    const b = await crearArticulo(datosArticulo({ principios: [{ nombre: principio }] }), admin.id)
    assert.deepEqual((await alternativas(a.id)).map((x) => x.id), [b.id])
})

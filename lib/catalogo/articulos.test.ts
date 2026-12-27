import { test } from 'node:test'
import assert from 'node:assert/strict'
import { consultar } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { crearUsuarioConRol, datosArticulo } from '../pos/pruebas/fixtures.ts'
import { crearArticulo, editarArticulo, listarArticulos, obtenerArticulo } from './articulos.ts'

const esCodigo = (codigo: string) => (e: unknown) => e instanceof ErrorPos && e.codigo === codigo

test('crearArticulo: presentaciones, principios (alta implícita), códigos y lote genérico', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const d = datosArticulo()
    const barras = `77${Date.now().toString().slice(-11)}`
    d.presentaciones[0].codigosBarra = [barras]
    d.principios = [{ nombre: 'Ibuprofeno', concentracion: '400 mg' }, { nombre: 'Cafeína' }]
    const a = await crearArticulo(d, admin.id)
    assert.equal(a.presentaciones.length, 3)
    assert.equal(a.presentaciones.find((p) => p.esBase)?.nombre, 'Unidad')
    assert.deepEqual(a.presentaciones[0].codigosBarra, [barras])
    assert.deepEqual(a.principios.map((p) => p.nombre), ['Ibuprofeno', 'Cafeína'])
    assert.equal(a.esControlado, false)
    assert.equal(a.lotes.length, 1)
    assert.equal(a.lotes[0].esGenerico, true)
    assert.equal(a.lotes[0].numero, 'S/L')
    // «cafeina» sin tilde es el mismo principio.
    const otro = await crearArticulo(datosArticulo({ principios: [{ nombre: 'CAFEINA' }] }), admin.id)
    assert.equal(otro.principios[0].id, a.principios[1].id)
    const [b] = await consultar<{ accion: string }>("SELECT accion FROM pos.bitacora WHERE entidad = 'articulo' AND entidad_id = $1", [String(a.id)])
    assert.equal(b.accion, 'articulo.crear')
})

test('validaciones: base obligatoria, código de ítem duplicado, controlado sin lote, IVA', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const sinBase = datosArticulo()
    sinBase.presentaciones = sinBase.presentaciones.map((p) => ({ ...p, esBase: false }))
    await assert.rejects(() => crearArticulo(sinBase, admin.id), esCodigo('VALIDACION'))
    const baseFactor = datosArticulo()
    baseFactor.presentaciones[0].esBase = true
    baseFactor.presentaciones[2].esBase = false
    await assert.rejects(() => crearArticulo(baseFactor, admin.id), esCodigo('VALIDACION'))

    const a = await crearArticulo(datosArticulo(), admin.id)
    const dup = datosArticulo()
    dup.presentaciones[0].codigoItem = a.presentaciones[0].codigoItem
    await assert.rejects(() => crearArticulo(dup, admin.id), (e) => esCodigo('CONFLICTO')(e) && /código de ítem/.test((e as Error).message))
    await assert.rejects(() => crearArticulo(datosArticulo({ sku: a.sku }), admin.id), esCodigo('CONFLICTO'))

    await assert.rejects(() => crearArticulo(datosArticulo({ condicionVenta: 'controlado_psicotropico', controlaLote: false }), admin.id), esCodigo('VALIDACION'))
    await assert.rejects(() => crearArticulo(datosArticulo({ ivaTipo: 3, ivaTasa: 10 }), admin.id), esCodigo('VALIDACION'))
    await assert.rejects(() => crearArticulo(datosArticulo({ ivaTipo: 4, ivaTasa: 10 }), admin.id), esCodigo('VALIDACION'))
    const parcial = await crearArticulo(datosArticulo({ ivaTipo: 4, ivaTasa: 10, ivaBase: 30 }), admin.id)
    assert.equal(parcial.ivaBase, 30)
    const exento = await crearArticulo(datosArticulo({ ivaTipo: 3, ivaTasa: 0 }), admin.id)
    assert.equal(exento.ivaBase, 0)
})

test('controlado: controla lote, sin lote genérico', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const c = await crearArticulo(datosArticulo({ condicionVenta: 'controlado_psicotropico', controlaLote: true, listaControl: 'Lista IV', maxUnidadesPorReceta: 30 }), admin.id)
    assert.equal(c.esControlado, true)
    assert.equal(c.lotes.length, 0)
})

test('editarArticulo: cambia datos, reemplaza presentaciones (las quitadas quedan inactivas) y mueve la base', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const a = await crearArticulo(datosArticulo(), admin.id)
    const d = datosArticulo({ sku: a.sku, nombreComercial: 'Nombre nuevo' })
    d.presentaciones = [
        { id: a.presentaciones[0].id, nombre: 'Caja x 20', factor: 20, precio: 25000, codigoItem: a.presentaciones[0].codigoItem },
        { nombre: 'Unidad suelta', factor: 1, precio: 1300, codigoItem: `${a.sku}-U2`, esBase: true },
    ]
    const e = await editarArticulo(a.id, d, admin.id)
    assert.equal(e.nombreComercial, 'Nombre nuevo')
    const activas = e.presentaciones.filter((p) => p.activo)
    assert.deepEqual(activas.map((p) => p.nombre), ['Caja x 20', 'Unidad suelta'])
    assert.equal(activas[0].precio, 25000)
    assert.equal(e.presentaciones.filter((p) => !p.activo).length, 2)
    assert.equal(e.presentaciones.find((p) => p.esBase)?.nombre, 'Unidad suelta')
    await assert.rejects(() => editarArticulo(999999, d, admin.id), esCodigo('NO_ENCONTRADO'))
    await assert.rejects(() => obtenerArticulo(999999), esCodigo('NO_ENCONTRADO'))
})

test('listarArticulos pagina y filtra', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const a = await crearArticulo(datosArticulo({ nombreComercial: 'Zzzlistado Único' }), admin.id)
    const r = await listarArticulos({ q: 'zzzlistado unico' })
    assert.deepEqual(r.items.map((i) => i.id), [a.id])
    assert.equal(r.total, 1)
    const todo = await listarArticulos({ porPagina: 2 })
    assert.equal(todo.items.length, 2)
    assert.ok(todo.total >= 2)
})

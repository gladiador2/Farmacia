import { test } from 'node:test'
import assert from 'node:assert/strict'
import { consultar } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { CASA_CENTRAL, crearUsuarioConRol, datosArticulo } from '../pos/pruebas/fixtures.ts'
import { crearArticulo, editarArticulo, listarArticulos, obtenerArticulo } from './articulos.ts'

const esCodigo = (codigo: string) => (e: unknown) => e instanceof ErrorPos && e.codigo === codigo

test('crearArticulo: presentaciones, principios (alta implícita), códigos y lote genérico', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const d = datosArticulo()
    const barras = `77${Date.now().toString().slice(-11)}`
    d.presentaciones[0].codigosBarra = [barras]
    d.principios = [{ nombre: 'Ibuprofeno', concentracion: '400 mg' }, { nombre: 'Cafeína' }]
    const a = await crearArticulo(d, admin.actor)
    assert.equal(a.presentaciones.length, 3)
    assert.equal(a.presentaciones.find((p) => p.esBase)?.nombre, 'Unidad')
    assert.deepEqual(a.presentaciones[0].codigosBarra, [barras])
    assert.deepEqual(a.principios.map((p) => p.nombre), ['Ibuprofeno', 'Cafeína'])
    assert.equal(a.esControlado, false)
    assert.equal(a.lotes.length, 1)
    assert.equal(a.lotes[0].esGenerico, true)
    assert.equal(a.lotes[0].numero, 'S/L')
    // «cafeina» sin tilde es el mismo principio.
    const otro = await crearArticulo(datosArticulo({ principios: [{ nombre: 'CAFEINA' }] }), admin.actor)
    assert.equal(otro.principios[0].id, a.principios[1].id)
    const [b] = await consultar<{ accion: string }>("SELECT accion FROM pos.bitacora WHERE entidad = 'articulo' AND entidad_id = $1", [String(a.id)])
    assert.equal(b.accion, 'articulo.crear')
})

test('validaciones: base obligatoria, código de ítem duplicado, controlado sin lote, IVA', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const sinBase = datosArticulo()
    sinBase.presentaciones = sinBase.presentaciones.map((p) => ({ ...p, esBase: false }))
    await assert.rejects(() => crearArticulo(sinBase, admin.actor), esCodigo('VALIDACION'))
    const baseFactor = datosArticulo()
    baseFactor.presentaciones[0].esBase = true
    baseFactor.presentaciones[2].esBase = false
    await assert.rejects(() => crearArticulo(baseFactor, admin.actor), esCodigo('VALIDACION'))

    const a = await crearArticulo(datosArticulo(), admin.actor)
    const dup = datosArticulo()
    dup.presentaciones[0].codigoItem = a.presentaciones[0].codigoItem
    await assert.rejects(() => crearArticulo(dup, admin.actor), (e) => esCodigo('CONFLICTO')(e) && /código de ítem/.test((e as Error).message))
    await assert.rejects(() => crearArticulo(datosArticulo({ sku: a.sku }), admin.actor), esCodigo('CONFLICTO'))

    await assert.rejects(() => crearArticulo(datosArticulo({ condicionVenta: 'controlado_psicotropico', controlaLote: false }), admin.actor), esCodigo('VALIDACION'))
    await assert.rejects(() => crearArticulo(datosArticulo({ ivaTipo: 3, ivaTasa: 10 }), admin.actor), esCodigo('VALIDACION'))
    await assert.rejects(() => crearArticulo(datosArticulo({ ivaTipo: 4, ivaTasa: 10 }), admin.actor), esCodigo('VALIDACION'))
    const parcial = await crearArticulo(datosArticulo({ ivaTipo: 4, ivaTasa: 10, ivaBase: 30 }), admin.actor)
    assert.equal(parcial.ivaBase, 30)
    const exento = await crearArticulo(datosArticulo({ ivaTipo: 3, ivaTasa: 0 }), admin.actor)
    assert.equal(exento.ivaBase, 0)
})

test('controlado: controla lote, sin lote genérico', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const c = await crearArticulo(datosArticulo({ condicionVenta: 'controlado_psicotropico', controlaLote: true, listaControl: 'Lista IV', maxUnidadesPorReceta: 30 }), admin.actor)
    assert.equal(c.esControlado, true)
    assert.equal(c.lotes.length, 0)
})

test('editarArticulo: cambia datos, reemplaza presentaciones (las quitadas quedan inactivas) y mueve la base', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const a = await crearArticulo(datosArticulo(), admin.actor)
    const d = datosArticulo({ sku: a.sku, nombreComercial: 'Nombre nuevo' })
    d.presentaciones = [
        { id: a.presentaciones[0].id, nombre: 'Caja x 20', factor: 20, precio: 25000, codigoItem: a.presentaciones[0].codigoItem },
        { nombre: 'Unidad suelta', factor: 1, precio: 1300, codigoItem: `${a.sku}-U2`, esBase: true },
    ]
    const e = await editarArticulo(a.id, d, admin.actor)
    assert.equal(e.nombreComercial, 'Nombre nuevo')
    const activas = e.presentaciones.filter((p) => p.activo)
    assert.deepEqual(activas.map((p) => p.nombre), ['Caja x 20', 'Unidad suelta'])
    assert.equal(activas[0].precio, 25000)
    assert.equal(e.presentaciones.filter((p) => !p.activo).length, 2)
    assert.equal(e.presentaciones.find((p) => p.esBase)?.nombre, 'Unidad suelta')
    await assert.rejects(() => editarArticulo(999999, d, admin.actor), esCodigo('NO_ENCONTRADO'))
    await assert.rejects(() => obtenerArticulo(999999, CASA_CENTRAL), esCodigo('NO_ENCONTRADO'))
})

const ultimaEdicion = async (id: number): Promise<unknown> => {
    const [fila] = await consultar<{ detalle: unknown }>(
        "SELECT detalle FROM pos.bitacora WHERE accion = 'articulo.editar' AND entidad = 'articulo' AND entidad_id = $1 ORDER BY id DESC LIMIT 1",
        [String(id)]
    )
    return fila?.detalle
}

test('I-CAT-01: editar un artículo deja en la bitácora qué cambió, con el valor anterior y el nuevo', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const a = await crearArticulo(datosArticulo({ nombreComercial: 'Nombre viejo', stockMinimo: 5 }), admin.actor)
    const [caja, blister, unidad] = a.presentaciones
    const barras = `78${Date.now().toString().slice(-11)}`
    const d = datosArticulo({ sku: a.sku, nombreComercial: 'Nombre nuevo', stockMinimo: 5, principios: [{ nombre: 'Paracetamol', concentracion: '650 mg' }] })
    d.presentaciones = [
        { id: caja.id, nombre: caja.nombre, factor: 20, precio: 25000, precioLista: 27000, codigoItem: caja.codigoItem, codigosBarra: [barras] },
        // El blíster se quita (queda inactivo) y se agrega un sobre.
        { id: unidad.id, nombre: 'Comprimido', factor: 1, precio: unidad.precio, codigoItem: unidad.codigoItem, esBase: true },
        { nombre: 'Sobre x 2', factor: 2, precio: 2100, codigoItem: `${a.sku}-SB2` },
    ]
    await editarArticulo(a.id, d, admin.actor)
    assert.deepEqual(await ultimaEdicion(a.id), {
        sku: a.sku,
        cambios: {
            nombreComercial: { antes: 'Nombre viejo', despues: 'Nombre nuevo' },
            principios: { antes: ['Paracetamol 500 mg'], despues: ['Paracetamol 650 mg'] },
            [`presentación ${caja.nombre}: precio`]: { antes: 20000, despues: 25000 },
            [`presentación ${caja.nombre}: precioLista`]: { antes: null, despues: 27000 },
            [`presentación ${caja.nombre}: codigosBarra`]: { antes: [], despues: [barras] },
            [`presentación ${blister.nombre}: activo`]: { antes: true, despues: false },
            [`presentación ${blister.nombre}: vendible`]: { antes: true, despues: false },
            // Con el nombre que tenía: es como la busca quien revisa.
            [`presentación ${unidad.nombre}: nombre`]: { antes: 'Unidad', despues: 'Comprimido' },
            'presentación Sobre x 2': {
                antes: null,
                despues: {
                    nombre: 'Sobre x 2', factor: 2, precio: 2100, precioLista: null, codigoItem: `${a.sku}-SB2`, unidadMedidaSifen: 77,
                    esBase: false, vendible: true, activo: true, codigosBarra: [],
                },
            },
        },
    })
})

test('I-CAT-02: guardar un artículo sin tocar nada no inventa cambios; una edición rechazada no deja rastro', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const datos = datosArticulo({ ivaTipo: 4, ivaTasa: 10, ivaBase: 30, requiereCadenaFrio: true, temperaturaMin: 2, temperaturaMax: 8.5 })
    const a = await crearArticulo(datos, admin.actor)
    await editarArticulo(a.id, { ...datos, presentaciones: datos.presentaciones.map((p, i) => ({ ...p, id: a.presentaciones[i].id })) }, admin.actor)
    assert.deepEqual(await ultimaEdicion(a.id), { sku: a.sku, cambios: {} })

    const otro = await crearArticulo(datosArticulo(), admin.actor)
    await assert.rejects(() => editarArticulo(otro.id, datosArticulo({ sku: a.sku }), admin.actor), esCodigo('CONFLICTO'))
    assert.equal(await ultimaEdicion(otro.id), undefined)
})

test('listarArticulos pagina y filtra', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const a = await crearArticulo(datosArticulo({ nombreComercial: 'Zzzlistado Único' }), admin.actor)
    const r = await listarArticulos({ q: 'zzzlistado unico' }, CASA_CENTRAL)
    assert.deepEqual(r.items.map((i) => i.id), [a.id])
    assert.equal(r.total, 1)
    const todo = await listarArticulos({ porPagina: 2 }, CASA_CENTRAL)
    assert.equal(todo.items.length, 2)
    assert.ok(todo.total >= 2)
})

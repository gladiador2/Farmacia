// Consulta de la bitácora (T50): filtros por acción exacta o grupo, usuario, fechas y fallidas; paginación.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { listarBitacora, registrarBitacora } from './bitacora.ts'
import type { FiltroBitacora } from './bitacora.ts'
import { consultar, pool } from './db.ts'
import { hoyParaguay } from './fechas.ts'
import { CASA_CENTRAL, crearUsuarioConRol } from './pruebas/fixtures.ts'
import type { AlcanceSucursales } from '../sucursales/alcance.ts'

const esCodigo = (codigo: string) => (e: unknown) => {
    const c = (e as { codigo?: string }).codigo
    if (c !== codigo) throw new Error(`Se esperaba ${codigo} y vino ${c ?? String(e)}: ${(e as Error).message}`)
    return true
}

const UNA_SOLA: AlcanceSucursales = {
    actual: CASA_CENTRAL, ajena: false, todas: true, sucursales: [{ id: CASA_CENTRAL, nombre: 'Casa central', activa: true, propia: true, establecimiento: null }],
}
const listar = (f: Omit<FiltroBitacora, 'sucursales'> = {}) => listarBitacora({ ...f, sucursales: [CASA_CENTRAL] }, UNA_SOLA)

test('U-BIT-01: listar con filtros y paginación', async () => {
    const u = await crearUsuarioConRol('auditor')
    // Un grupo de acciones único para no depender de lo que escribieron otras pruebas.
    const grupo = `prueba_${randomBytes(4).toString('hex').replace(/\d/g, 'x')}`
    await registrarBitacora(pool, { accion: `${grupo}.crear`, exito: true, sucursalId: CASA_CENTRAL, usuarioId: u.id, entidad: 'cosa', entidadId: '1', detalle: { a: 1 }, ip: '10.0.0.1' })
    await registrarBitacora(pool, { accion: `${grupo}.crear`, exito: false, sucursalId: CASA_CENTRAL, usuarioId: u.id, detalle: { motivo: 'falló' } })
    await registrarBitacora(pool, { accion: `${grupo}.borrar`, exito: true, sucursalId: null })

    const todo = await listar({ accion: grupo })
    assert.equal(todo.total, 3)
    assert.deepEqual(todo.items.map((x) => x.accion), [`${grupo}.borrar`, `${grupo}.crear`, `${grupo}.crear`])
    assert.ok(todo.acciones.includes(`${grupo}.borrar`))
    assert.ok(todo.usuarios.some((x) => x.id === u.id))

    const exacta = await listar({ accion: `${grupo}.crear` })
    assert.equal(exacta.total, 2)
    assert.equal(exacta.items[1].usuario, `Usuario ${u.usuario}`)
    assert.deepEqual(exacta.items[1].detalle, { a: 1 })
    assert.equal(exacta.items[1].ip, '10.0.0.1')

    assert.equal((await listar({ accion: grupo, soloFallidas: true })).total, 1)
    assert.equal((await listar({ accion: grupo, usuarioId: u.id })).total, 2)
    const hoy = hoyParaguay()
    assert.equal((await listar({ accion: grupo, desde: hoy, hasta: hoy })).total, 3)
    assert.equal((await listar({ accion: grupo, hasta: '2020-01-01' })).total, 0)

    const p2 = await listar({ accion: grupo, porPagina: 2, pagina: 2 })
    assert.deepEqual([p2.total, p2.items.length, p2.pagina, p2.porPagina], [3, 1, 2, 2])
})

test('U-BIT-02: acción o fecha inválidas → VALIDACION', async () => {
    await assert.rejects(() => listar({ accion: "x'; DROP" }), esCodigo('VALIDACION'))
    await assert.rejects(() => listar({ desde: '2026-13-45' }), esCodigo('VALIDACION'))
    await assert.rejects(() => listar({ hasta: '2026-02-30' }), esCodigo('VALIDACION'))
})

test('I-SUC-47: con una sola sucursal se ve todo, también lo que es de toda la empresa', async () => {
    const u = await crearUsuarioConRol('auditor')
    const grupo = `prueba_${randomBytes(4).toString('hex').replace(/\d/g, 'x')}`
    await registrarBitacora(pool, { accion: `${grupo}.local`, exito: true, sucursalId: CASA_CENTRAL, usuarioId: u.id })
    await registrarBitacora(pool, { accion: `${grupo}.empresa`, exito: true, sucursalId: null, usuarioId: u.id })
    // Como lo pide la pantalla de un auditor, que no tiene ningún permiso de sucursales: en la actual, que es la única.
    const [{ nombre }] = await consultar<{ nombre: string }>('SELECT nombre FROM pos.sucursales WHERE id = $1', [CASA_CENTRAL])
    const { items, total } = await listarBitacora({ accion: grupo, sucursales: [CASA_CENTRAL] }, u.actor.alcance)
    assert.deepEqual([total, items.map((x) => [x.accion, x.sucursal])], [2, [[`${grupo}.empresa`, null], [`${grupo}.local`, { id: CASA_CENTRAL, nombre }]]])
    // Y en los filtros, todos los usuarios, aunque no hayan hecho nada.
    const nuevo = await crearUsuarioConRol('cajero')
    assert.ok((await listarBitacora({ sucursales: [CASA_CENTRAL] }, u.actor.alcance)).usuarios.some((x) => x.id === nuevo.id))
})

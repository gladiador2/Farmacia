// Consulta de la bitácora (T50): filtros por acción exacta o grupo, usuario, fechas y fallidas; paginación.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { listarBitacora, registrarBitacora } from './bitacora.ts'
import { pool } from './db.ts'
import { hoyParaguay } from './fechas.ts'
import { crearUsuarioConRol } from './pruebas/fixtures.ts'

const esCodigo = (codigo: string) => (e: unknown) => {
    const c = (e as { codigo?: string }).codigo
    if (c !== codigo) throw new Error(`Se esperaba ${codigo} y vino ${c ?? String(e)}: ${(e as Error).message}`)
    return true
}

test('U-BIT-01: listar con filtros y paginación', async () => {
    const u = await crearUsuarioConRol('auditor')
    // Un grupo de acciones único para no depender de lo que escribieron otras pruebas.
    const grupo = `prueba_${randomBytes(4).toString('hex').replace(/\d/g, 'x')}`
    await registrarBitacora(pool, { accion: `${grupo}.crear`, exito: true, usuarioId: u.id, entidad: 'cosa', entidadId: '1', detalle: { a: 1 }, ip: '10.0.0.1' })
    await registrarBitacora(pool, { accion: `${grupo}.crear`, exito: false, usuarioId: u.id, detalle: { motivo: 'falló' } })
    await registrarBitacora(pool, { accion: `${grupo}.borrar`, exito: true })

    const todo = await listarBitacora({ accion: grupo })
    assert.equal(todo.total, 3)
    assert.deepEqual(todo.items.map((x) => x.accion), [`${grupo}.borrar`, `${grupo}.crear`, `${grupo}.crear`])
    assert.ok(todo.acciones.includes(`${grupo}.borrar`))
    assert.ok(todo.usuarios.some((x) => x.id === u.id))

    const exacta = await listarBitacora({ accion: `${grupo}.crear` })
    assert.equal(exacta.total, 2)
    assert.equal(exacta.items[1].usuario, `Usuario ${u.usuario}`)
    assert.deepEqual(exacta.items[1].detalle, { a: 1 })
    assert.equal(exacta.items[1].ip, '10.0.0.1')

    assert.equal((await listarBitacora({ accion: grupo, soloFallidas: true })).total, 1)
    assert.equal((await listarBitacora({ accion: grupo, usuarioId: u.id })).total, 2)
    const hoy = hoyParaguay()
    assert.equal((await listarBitacora({ accion: grupo, desde: hoy, hasta: hoy })).total, 3)
    assert.equal((await listarBitacora({ accion: grupo, hasta: '2020-01-01' })).total, 0)

    const p2 = await listarBitacora({ accion: grupo, porPagina: 2, pagina: 2 })
    assert.deepEqual([p2.total, p2.items.length, p2.pagina, p2.porPagina], [3, 1, 2, 2])
})

test('U-BIT-02: acción o fecha inválidas → VALIDACION', async () => {
    await assert.rejects(() => listarBitacora({ accion: "x'; DROP" }), esCodigo('VALIDACION'))
    await assert.rejects(() => listarBitacora({ desde: '2026-13-45' }), esCodigo('VALIDACION'))
    await assert.rejects(() => listarBitacora({ hasta: '2026-02-30' }), esCodigo('VALIDACION'))
})

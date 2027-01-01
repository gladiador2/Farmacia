import { test } from 'node:test'
import assert from 'node:assert/strict'
import { consultar } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { crearUsuarioConRol } from '../pos/pruebas/fixtures.ts'
import { actorDeProceso } from '../sucursales/sucursales.ts'
import { verificarClave } from './claves.ts'
import { PERMISOS } from './catalogo-permisos.ts'
import { crearUsuario, editarUsuario, listarUsuarios, permisosDeUsuario, restablecerClave } from './usuarios.ts'

const esCodigo = (codigo: string) => (e: unknown) => e instanceof ErrorPos && e.codigo === codigo

async function filaUsuario(id: number) {
    const [u] = await consultar<{ rol: string; activo: boolean; version_sesion: number; debe_cambiar_clave: boolean; clave_hash: string }>(
        'SELECT rol, activo, version_sesion, debe_cambiar_clave, clave_hash FROM sifen.usuarios WHERE id = $1',
        [id]
    )
    return u
}

test('crearUsuario sin clave genera una temporal y obliga a cambiarla', async () => {
    const { id, claveTemporal } = await crearUsuario({ usuario: '  Temporal.Uno ', nombre: 'Temporal', roles: ['cajero'] })
    assert.ok(claveTemporal)
    const u = await filaUsuario(id)
    assert.equal(u.debe_cambiar_clave, true)
    assert.ok(await verificarClave(claveTemporal, u.clave_hash))
    const [{ usuario }] = await consultar<{ usuario: string }>('SELECT usuario FROM sifen.usuarios WHERE id = $1', [id])
    assert.equal(usuario, 'temporal.uno')
    await assert.rejects(() => crearUsuario({ usuario: 'temporal.uno', nombre: 'Otro', roles: ['cajero'] }), esCodigo('CONFLICTO'))
})

test('I-SUC-12: con una sola sucursal no hay nada que elegir: al usuario nuevo se le asigna esa', async () => {
    const actor = await actorDeProceso((await crearUsuarioConRol('administrador')).id)
    const trabajaEn = (id: number) => consultar('SELECT sucursal_id FROM pos.usuario_sucursales WHERE usuario_id = $1', [id])
    for (const [i, extra] of [{}, { sucursales: [] }, { sucursales: [1] }].entries()) {
        const { id } = await crearUsuario({ usuario: `unica_${i}`, nombre: 'X', roles: ['cajero'], ...extra }, i === 0 ? null : actor)
        assert.deepEqual(await trabajaEn(id), [{ sucursal_id: 1 }])
        await editarUsuario(id, { sucursales: [] }, actor)
        assert.deepEqual(await trabajaEn(id), [{ sucursal_id: 1 }])
        const [b] = await consultar<{ detalle: object }>("SELECT detalle FROM pos.bitacora WHERE accion = 'usuario.crear' AND entidad_id = $1", [String(id)])
        assert.deepEqual(b.detalle, { usuario: `unica_${i}`, roles: ['cajero'], excepciones: [] })
    }
    const lista = await listarUsuarios(actor)
    assert.ok(lista.every((u) => u.editable && u.sucursales.length === 1 && u.sucursales[0].nombre === 'Casa central'))
})

test('crearUsuario valida rol, clave y permisos', async () => {
    await assert.rejects(() => crearUsuario({ usuario: 'x_rol', nombre: 'X', roles: ['inexistente'] }), esCodigo('VALIDACION'))
    await assert.rejects(() => crearUsuario({ usuario: 'x_clave', nombre: 'X', clave: 'corta', roles: ['cajero'] }), esCodigo('VALIDACION'))
    await assert.rejects(
        () => crearUsuario({ usuario: 'x_perm', nombre: 'X', roles: ['cajero'], excepciones: [{ permiso: 'no.existe', concedido: true }] }),
        esCodigo('VALIDACION')
    )
})

test('permisos: rol + concedido − quitado; el quitado gana sobre el rol', async () => {
    const u = await crearUsuarioConRol('cajero', [
        { permiso: 'ventas.crear', concedido: false },
        { permiso: 'stock.recibir', concedido: true },
    ])
    const p = await permisosDeUsuario(u.id)
    assert.equal(p.has('ventas.crear'), false)
    assert.equal(p.has('ventas.ver'), true)
    assert.equal(p.has('stock.recibir'), true)
    const admin = await crearUsuarioConRol('administrador')
    assert.equal((await permisosDeUsuario(admin.id)).size, Object.keys(PERMISOS).length)
})

test('sifen.usuarios.rol se deriva de los permisos', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const cajero = await crearUsuarioConRol('cajero')
    const auditor = await crearUsuarioConRol('auditor')
    assert.equal((await filaUsuario(admin.id)).rol, 'administrador')
    assert.equal((await filaUsuario(cajero.id)).rol, 'operador')
    assert.equal((await filaUsuario(auditor.id)).rol, 'consulta')
    await editarUsuario(cajero.id, { excepciones: [{ permiso: 'ventas.crear', concedido: false }] }, await actorDeProceso(admin.id))
    assert.equal((await filaUsuario(cajero.id)).rol, 'consulta')
    const [b] = await consultar<{ accion: string }>(
        "SELECT accion FROM pos.bitacora WHERE entidad = 'usuario' AND entidad_id = $1 ORDER BY id DESC LIMIT 1",
        [String(cajero.id)]
    )
    assert.equal(b.accion, 'usuario.cambiar_permisos')
})

test('el último administrador activo no se desactiva ni pierde el rol', async () => {
    const admin = await crearUsuarioConRol('administrador')
    // Solo en la base de prueba: deja a este como único administrador activo.
    await consultar(
        `UPDATE sifen.usuarios SET activo = false WHERE id <> $1 AND id IN
         (SELECT ur.usuario_id FROM pos.usuario_roles ur JOIN pos.roles r ON r.id = ur.rol_id WHERE r.codigo = 'administrador')`,
        [admin.id]
    )
    const otro = await crearUsuarioConRol('regente', [{ permiso: 'usuarios.administrar', concedido: true }])
    const actor = await actorDeProceso(otro.id)
    await assert.rejects(() => editarUsuario(admin.id, { activo: false }, actor), esCodigo('ESTADO_NO_PERMITE'))
    await assert.rejects(() => editarUsuario(admin.id, { roles: ['regente'] }, actor), esCodigo('ESTADO_NO_PERMITE'))
    assert.equal((await filaUsuario(admin.id)).activo, true)

    const segundo = await crearUsuarioConRol('administrador')
    const antes = (await filaUsuario(segundo.id)).version_sesion
    await editarUsuario(segundo.id, { activo: false }, await actorDeProceso(admin.id))
    const u = await filaUsuario(segundo.id)
    assert.equal(u.activo, false)
    assert.equal(u.version_sesion, antes + 1)
})

test('nadie se quita a sí mismo usuarios.administrar', async () => {
    const a = await crearUsuarioConRol('administrador')
    const actor = await actorDeProceso(a.id)
    await crearUsuarioConRol('administrador')
    await assert.rejects(() => editarUsuario(a.id, { roles: ['cajero'] }, actor), esCodigo('ESTADO_NO_PERMITE'))
    await assert.rejects(() => editarUsuario(a.id, { activo: false }, actor), esCodigo('ESTADO_NO_PERMITE'))
})

test('restablecerClave: temporal, debe cambiarla y cierra sesiones', async () => {
    const admin = await crearUsuarioConRol('administrador')
    const actor = await actorDeProceso(admin.id)
    const u = await crearUsuarioConRol('cajero')
    const antes = await filaUsuario(u.id)
    const temporal = await restablecerClave(u.id, actor)
    const despues = await filaUsuario(u.id)
    assert.equal(despues.debe_cambiar_clave, true)
    assert.equal(despues.version_sesion, antes.version_sesion + 1)
    assert.ok(await verificarClave(temporal, despues.clave_hash))
    assert.equal(await verificarClave(u.clave, despues.clave_hash), false)
    await assert.rejects(() => restablecerClave(999999, actor), esCodigo('NO_ENCONTRADO'))
})

test('roles: crear, editar permisos (sincroniza sifen.usuarios.rol); los de fábrica no cambian de código', async () => {
    const { crearRol, editarRol, listarRoles } = await import('./usuarios.ts')
    const admin = await crearUsuarioConRol('administrador')
    const actor = await actorDeProceso(admin.id)
    const { id } = await crearRol({ codigo: 'consultor_prueba', nombre: 'Consultor', permisos: ['articulos.ver'] }, actor)
    const u = await crearUsuarioConRol('consultor_prueba')
    assert.equal((await filaUsuario(u.id)).rol, 'consulta')
    await editarRol(id, { permisos: ['articulos.ver', 'ventas.crear'] }, actor)
    assert.equal((await filaUsuario(u.id)).rol, 'operador')
    assert.ok((await permisosDeUsuario(u.id)).has('ventas.crear'))
    const cajero = (await listarRoles(actor)).find((r) => r.codigo === 'cajero')
    assert.ok(cajero)
    await assert.rejects(() => editarRol(cajero.id, { codigo: 'otro_codigo' }, actor), esCodigo('ESTADO_NO_PERMITE'))
    await assert.rejects(() => crearRol({ codigo: 'consultor_prueba', nombre: 'X', permisos: [] }, actor), esCodigo('CONFLICTO'))
    await assert.rejects(() => crearRol({ codigo: 'malo_rol', nombre: 'X', permisos: ['no.existe'] }, actor), esCodigo('VALIDACION'))
})

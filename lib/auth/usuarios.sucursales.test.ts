// Con varias sucursales, quien administra los usuarios de una llega hasta donde llega: no le abre las otras a nadie, ni a sí mismo,
// ni entrando con la cuenta de alguien que puede más.
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { consultar } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { crearUsuarioConRol, dosSucursales } from '../pos/pruebas/fixtures.ts'
import type { SucursalDePrueba, UsuarioDePrueba } from '../pos/pruebas/fixtures.ts'
import type { ActorPos } from '../sucursales/alcance.ts'
import { actorDeProceso } from '../sucursales/sucursales.ts'
import type { Permiso } from './catalogo-permisos.ts'
import { crearRol, crearUsuario, editarRol, editarUsuario, listarRoles, listarUsuarios, permisosDeUsuario, restablecerClave } from './usuarios.ts'

const esError = (codigo: string, texto: RegExp) => (e: unknown) => {
    assert.ok(e instanceof ErrorPos, String(e))
    assert.equal(e.codigo, codigo, e.message)
    assert.match(e.message, texto)
    return true
}
const SIN_ELEGIR = esError('VALIDACION', /^Elegí en qué sucursales trabaja$/)
const PUEDE_MAS = esError('SIN_PERMISO', /^Tiene permisos que vos no tenés/)
const NO_LO_TIENE = esError('SIN_PERMISO', /^No podés dar un permiso que no tenés: /)

let centro: SucursalDePrueba
let norte: SucursalDePrueba
let admin: ActorPos
/** Trabaja en Norte, con los permisos de un cajero y «Usuarios». */
let encargado: ActorPos
let cajeroDeCentro: UsuarioDePrueba

before(async () => {
    const u = await crearUsuarioConRol('administrador')
    ;({ centro, norte } = await dosSucursales(u.id))
    admin = await actorDeProceso(u.id)
    const deCajero = (await listarRoles(admin)).find((r) => r.codigo === 'cajero')?.permisos ?? []
    await crearRol({ codigo: 'encargado', nombre: 'Encargado', permisos: [...deCajero, 'usuarios.administrar'] }, admin)
    encargado = await actorDeProceso((await crearUsuarioConRol('encargado', [], [norte.id])).id)
    cajeroDeCentro = await crearUsuarioConRol('cajero', [], [centro.id])
})

let n = 0
const datos = (rol: string, sucursales?: number[]) => ({ usuario: `nuevo_${process.pid}_${++n}`, nombre: 'Nuevo', roles: [rol], ...(sucursales ? { sucursales } : {}) })
const trabajaEn = async (id: number) => (await consultar<{ s: number }>('SELECT sucursal_id AS s FROM pos.usuario_sucursales WHERE usuario_id = $1 ORDER BY 1', [id])).map((f) => f.s)

test('I-SUC-12: con dos hay que decir dónde trabaja, salvo que vea todas', async () => {
    for (const mal of [datos('cajero'), datos('cajero', [])]) {
        await assert.rejects(crearUsuario(mal, admin), SIN_ELEGIR)
        await assert.rejects(crearUsuario(mal), SIN_ELEGIR)
    }
    await assert.rejects(crearUsuario(datos('cajero', [999_999]), admin), esError('VALIDACION', /^Esa sucursal no existe$/))
    assert.deepEqual(await trabajaEn((await crearUsuario(datos('cajero', [norte.id, norte.id]), admin)).id), [norte.id])
    for (const rol of ['administrador', 'auditor']) assert.deepEqual(await trabajaEn((await crearUsuario(datos(rol), admin)).id), [], rol)

    // El que veía todas y deja de verlas también tiene que quedar en alguna.
    const { id } = await crearUsuario(datos('auditor'), admin)
    await assert.rejects(editarUsuario(id, { roles: ['cajero'] }, admin), SIN_ELEGIR)
    await editarUsuario(id, { roles: ['cajero'], sucursales: [centro.id, norte.id] }, admin)
    assert.deepEqual(await trabajaEn(id), [centro.id, norte.id])
    await assert.rejects(editarUsuario(id, { sucursales: [] }, admin), SIN_ELEGIR)
    assert.deepEqual(await trabajaEn(id), [centro.id, norte.id])
})

test('I-SUC-13: el encargado de Norte ve y edita solo a los de Norte; los de Centro no existen para él', async () => {
    const suyo = await crearUsuario(datos('cajero', [norte.id]), encargado)
    const lista = await listarUsuarios(encargado)
    assert.ok(lista.some((u) => u.id === suyo.id && u.editable))
    assert.ok(lista.some((u) => u.id === encargado.usuarioId && u.editable))
    assert.ok(!lista.some((u) => u.id === cajeroDeCentro.id))
    for (const u of lista) assert.deepEqual(u.sucursales, [{ id: norte.id, nombre: 'Norte' }], u.usuario)
    await editarUsuario(suyo.id, { nombre: 'Otro nombre', activo: false }, encargado)

    const noExiste = esError('NO_ENCONTRADO', /^No existe el usuario$/)
    await assert.rejects(editarUsuario(cajeroDeCentro.id, { nombre: 'X' }, encargado), noExiste)
    await assert.rejects(restablecerClave(cajeroDeCentro.id, encargado), noExiste)
    await assert.rejects(restablecerClave(999_999, encargado), noExiste)

    const todos = await listarUsuarios(admin)
    assert.deepEqual(todos.find((u) => u.id === cajeroDeCentro.id)?.sucursales, [{ id: centro.id, nombre: 'Centro' }])
    assert.ok(todos.every((u) => u.editable))
})

test('I-SUC-14: no toca a quien puede más, no da lo que no tiene y no cambia los roles', async () => {
    const jefe = await crearUsuarioConRol('administrador', [], [norte.id])
    const regente = await crearUsuarioConRol('regente', [], [norte.id])
    for (const { id } of [jefe, regente]) {
        assert.equal((await listarUsuarios(encargado)).find((u) => u.id === id)?.editable, false)
        await assert.rejects(restablecerClave(id, encargado), PUEDE_MAS)
        await assert.rejects(editarUsuario(id, { nombre: 'X' }, encargado), PUEDE_MAS)
    }
    const suyo = await crearUsuarioConRol('cajero', [], [norte.id])
    for (const [id, rol] of [[suyo.id, 'cajero'], [encargado.usuarioId, 'encargado']] as const) {
        await assert.rejects(editarUsuario(id, { roles: [rol, 'regente'] }, encargado), NO_LO_TIENE)
        await assert.rejects(editarUsuario(id, { excepciones: [{ permiso: 'sucursales.ver_todas', concedido: true }] }, encargado), NO_LO_TIENE)
    }
    await assert.rejects(crearUsuario(datos('regente', [norte.id]), encargado), NO_LO_TIENE)
    assert.deepEqual([...(await permisosDeUsuario(suyo.id))].filter((p) => !encargado.permisos.has(p)), [])

    const rol = (await listarRoles(encargado)).find((r) => r.codigo === 'encargado')
    const deLaEmpresa = esError('SIN_PERMISO', /^Los roles son de toda la empresa/)
    await assert.rejects(editarRol(rol?.id ?? 0, { permisos: rol?.permisos ?? [] }, encargado), deLaEmpresa)
    await assert.rejects(crearRol({ codigo: 'del_encargado', nombre: 'X', permisos: ['ventas.crear'] }, encargado), deLaEmpresa)
})

test('I-SUC-15: asigna solo donde trabaja, y a quien también trabaja en otra no se la quita ni sabe en cuál', async () => {
    const deLasDos = await crearUsuarioConRol('cajero', [], [centro.id, norte.id])
    assert.deepEqual((await listarUsuarios(encargado)).find((u) => u.id === deLasDos.id)?.sucursales, [{ id: norte.id, nombre: 'Norte' }])
    await editarUsuario(deLasDos.id, { sucursales: [norte.id] }, encargado)
    assert.deepEqual(await trabajaEn(deLasDos.id), [centro.id, norte.id])

    const soloLasSuyas = esError('SIN_PERMISO', /^Solo podés asignar las sucursales donde trabajás$/)
    for (const id of [encargado.usuarioId, deLasDos.id]) await assert.rejects(editarUsuario(id, { sucursales: [centro.id, norte.id] }, encargado), soloLasSuyas)
    await assert.rejects(crearUsuario(datos('cajero', [centro.id]), encargado), soloLasSuyas)

    await editarUsuario(deLasDos.id, { sucursales: [] }, encargado)
    assert.deepEqual(await trabajaEn(deLasDos.id), [centro.id])
    await editarUsuario(deLasDos.id, { sucursales: [norte.id] }, admin)
    assert.deepEqual(await trabajaEn(deLasDos.id), [norte.id])

    const [b] = await consultar<{ detalle: unknown }>("SELECT detalle FROM pos.bitacora WHERE accion = 'usuario.cambiar_permisos' AND entidad_id = $1 ORDER BY id DESC LIMIT 1", [String(deLasDos.id)])
    assert.deepEqual(b.detalle, { sucursales: ['Norte'] })
})

test('I-SUC-57: los roles son los mismos para todos, y de cada uno se cuentan solo los usuarios que ve quien pregunta', async () => {
    await crearUsuarioConRol('regente', [], [centro.id])
    const cuentas = async (actor: ActorPos) => {
        const usuarios = await listarUsuarios(actor)
        return (await listarRoles(actor)).map((r) => ({ rol: r.codigo, dice: r.usuarios, ve: usuarios.filter((u) => u.roles.includes(r.codigo)).length }))
    }
    const [deNorte, deTodas] = [await cuentas(encargado), await cuentas(admin)]
    for (const c of [...deNorte, ...deTodas]) assert.equal(c.dice, c.ve, c.rol)
    assert.deepEqual(deNorte.map((c) => c.rol), deTodas.map((c) => c.rol))
    assert.ok(deTodas.some((c, i) => c.dice > deNorte[i].dice))
})

test('I-SUC-55: la cuenta de quien también trabaja en una que no ve no la cambia: con su clave entraría a la otra', async () => {
    const TAMBIEN_EN_OTRA = esError('SIN_PERMISO', /^También trabaja en otra sucursal: /)
    const deLasDos = await crearUsuarioConRol('cajero', [], [centro.id, norte.id])
    const suyo = await crearUsuarioConRol('cajero', [], [norte.id])
    await assert.rejects(restablecerClave(deLasDos.id, encargado), TAMBIEN_EN_OTRA)
    // Lo que se le cambie vale también allá: un permiso de más, o dejarlo sin entrar.
    for (const cambios of [{ nombre: 'X' }, { perfil: { cargo: 'X' } }, { roles: ['cajero'] }, { excepciones: [] }, { activo: false }, { sucursales: [], activo: false }]) {
        await assert.rejects(editarUsuario(deLasDos.id, cambios, encargado), TAMBIEN_EN_OTRA, JSON.stringify(cambios))
    }
    assert.deepEqual(await trabajaEn(deLasDos.id), [centro.id, norte.id])

    const puede = async (actor: ActorPos, id: number) => {
        const u = (await listarUsuarios(actor)).find((x) => x.id === id)
        return u && { editable: u.editable, soloSucursales: u.soloSucursales }
    }
    assert.deepEqual(await puede(encargado, deLasDos.id), { editable: false, soloSucursales: true })
    assert.deepEqual(await puede(encargado, suyo.id), { editable: true, soloSucursales: false })
    assert.deepEqual(await puede(encargado, (await crearUsuarioConRol('regente', [], [centro.id, norte.id])).id), { editable: false, soloSucursales: false })

    // Quien ve las dos, sí.
    const deAmbas = await actorDeProceso((await crearUsuarioConRol('encargado', [], [centro.id, norte.id])).id, norte.id)
    assert.deepEqual(await puede(deAmbas, deLasDos.id), { editable: true, soloSucursales: false })
    await editarUsuario(deLasDos.id, { nombre: 'Otro nombre' }, deAmbas)
    assert.ok(await restablecerClave(deLasDos.id, deAmbas))
})

test('quien ve todas y no las administra tampoco abre las demás: ni con el permiso que tiene ni con la clave de un administrador', async () => {
    const extra: Permiso[] = ['usuarios.administrar', 'sucursales.ver_todas']
    const gerente = await actorDeProceso((await crearUsuarioConRol('cajero', extra.map((permiso) => ({ permiso, concedido: true })), [norte.id])).id)
    assert.ok((await listarUsuarios(gerente)).some((u) => u.id === cajeroDeCentro.id && u.editable))
    await assert.rejects(restablecerClave(admin.usuarioId, gerente), PUEDE_MAS)

    const soloQuienAdministra = esError('SIN_PERMISO', /^Lo puede dar solo quien administra las sucursales: /)
    await assert.rejects(editarUsuario(cajeroDeCentro.id, { excepciones: [{ permiso: 'sucursales.ver_todas', concedido: true }] }, gerente), soloQuienAdministra)
    await assert.rejects(crearRol({ codigo: 'mira_todo', nombre: 'X', permisos: ['sucursales.ver_todas'] }, gerente), soloQuienAdministra)
    await assert.rejects(crearRol({ codigo: 'puede_mas', nombre: 'X', permisos: ['ventas.anular'] }, gerente), NO_LO_TIENE)
    const { id } = await crearRol({ codigo: 'mostrador', nombre: 'Mostrador', permisos: ['ventas.crear'] }, gerente)
    await assert.rejects(editarRol(id, { permisos: ['ventas.crear', 'ventas.anular'] }, gerente), NO_LO_TIENE)
    await editarRol(id, { permisos: ['ventas.crear', 'ventas.ver'] }, gerente)

    // Lo que ya tenía no se le quita por editarlo, y puede sacarlo de Norte pero no de Centro.
    const otroGerente = await crearUsuarioConRol('cajero', extra.map((permiso) => ({ permiso, concedido: true })), [centro.id, norte.id])
    await editarUsuario(otroGerente.id, { nombre: 'Sigue igual', sucursales: [] }, gerente)
    assert.deepEqual(await trabajaEn(otroGerente.id), [centro.id])
    assert.ok((await permisosDeUsuario(otroGerente.id)).has('sucursales.ver_todas'))
})

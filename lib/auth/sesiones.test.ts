import { test } from 'node:test'
import assert from 'node:assert/strict'
import { consultar } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { crearUsuarioConRol, usuarioConSesion } from '../pos/pruebas/fixtures.ts'
import { actorDeProceso } from '../sucursales/sucursales.ts'
import { reiniciarLimiteIntentos } from './limite-intentos.ts'
import { cambiarClave, entrar, estadoSesion, hashToken, leerSesion, salir } from './sesiones.ts'
import { editarUsuario, restablecerClave } from './usuarios.ts'

const esCodigo = (codigo: string) => (e: unknown) => e instanceof ErrorPos && e.codigo === codigo

async function motivo(token: string): Promise<string | null> {
    const [s] = await consultar<{ motivo_revocacion: string | null }>('SELECT motivo_revocacion FROM pos.sesiones WHERE token_hash = $1', [hashToken(token)])
    return s.motivo_revocacion
}

test('I-SES-01: login bien → sesión; clave mal × N → bloqueado; bloqueo vencido → entra', async () => {
    reiniciarLimiteIntentos()
    const u = await crearUsuarioConRol('cajero')
    const { token, sesion } = await entrar({ usuario: ` ${u.usuario.toUpperCase()} `, clave: u.clave }, { ip: 'ses01' })
    assert.match(token, /^[A-Za-z0-9_-]{43}$/)
    assert.equal(sesion.usuarioId, u.id)
    assert.ok(sesion.permisos.has('ventas.crear'))
    assert.equal(estadoSesion(sesion).autenticado, true)
    const [s] = await consultar<{ token_hash: string }>('SELECT token_hash FROM pos.sesiones WHERE id = $1', [sesion.id])
    assert.equal(s.token_hash, hashToken(token))

    await assert.rejects(() => entrar({ usuario: 'no.existe', clave: 'cualquiera1' }, { ip: 'ses01' }), esCodigo('CREDENCIALES_INVALIDAS'))
    for (let i = 0; i < 5; i++) {
        await assert.rejects(() => entrar({ usuario: u.usuario, clave: 'mal-mal-mal' }, { ip: 'ses01' }), esCodigo('CREDENCIALES_INVALIDAS'))
    }
    await assert.rejects(() => entrar({ usuario: u.usuario, clave: u.clave }, { ip: 'ses01' }), esCodigo('USUARIO_BLOQUEADO'))
    await consultar("UPDATE sifen.usuarios SET bloqueado_hasta = now() - interval '1 minute' WHERE id = $1", [u.id])
    await entrar({ usuario: u.usuario, clave: u.clave }, { ip: 'ses01' })
    const [b] = await consultar<{ n: number }>("SELECT count(*)::int AS n FROM pos.bitacora WHERE accion = 'sesion.fallida' AND usuario_id = $1", [u.id])
    assert.equal(b.n, 6)
    const [sinClave] = await consultar<{ n: number }>("SELECT count(*)::int AS n FROM pos.bitacora WHERE detalle::text LIKE '%mal-mal-mal%'")
    assert.equal(sinClave.n, 0)
})

test('I-SES-01: inactivo no entra; límite por IP', async () => {
    reiniciarLimiteIntentos()
    const admin = await crearUsuarioConRol('administrador')
    const u = await crearUsuarioConRol('cajero')
    await editarUsuario(u.id, { activo: false }, await actorDeProceso(admin.id))
    await assert.rejects(() => entrar({ usuario: u.usuario, clave: u.clave }, { ip: 'ses01b' }), esCodigo('CREDENCIALES_INVALIDAS'))
    for (let i = 0; i < 29; i++) await assert.rejects(() => entrar({ usuario: 'x', clave: 'y' }, { ip: 'ses01b' }))
    await assert.rejects(() => entrar({ usuario: admin.usuario, clave: admin.clave }, { ip: 'ses01b' }), esCodigo('DEMASIADAS_SOLICITUDES'))
    reiniciarLimiteIntentos()
})

test('I-SES-02: expiración absoluta e inactividad → SESION_EXPIRADA y revocada', async () => {
    const a = await usuarioConSesion('cajero')
    await consultar("UPDATE pos.sesiones SET ultima_actividad_en = now() - interval '2 hours' WHERE token_hash = $1", [hashToken(a.token)])
    await assert.rejects(() => leerSesion(a.token), esCodigo('SESION_EXPIRADA'))
    assert.equal(await motivo(a.token), 'inactividad')
    await assert.rejects(() => leerSesion(a.token), esCodigo('NO_AUTENTICADO'))

    const b = await usuarioConSesion('cajero')
    const despues = new Date(Date.now() + 9 * 3_600_000)
    await consultar('UPDATE pos.sesiones SET ultima_actividad_en = $2 WHERE token_hash = $1', [hashToken(b.token), despues])
    await assert.rejects(() => leerSesion(b.token, despues), esCodigo('SESION_EXPIRADA'))
    assert.equal(await motivo(b.token), 'expirada')
})

test('renovar actualiza la actividad', async () => {
    const a = await usuarioConSesion('cajero')
    const luego = new Date(Date.now() + 5 * 60_000)
    const s = await leerSesion(a.token, luego, { renovar: true })
    assert.equal(s.inactividadExpiraEn.getTime(), luego.getTime() + 30 * 60_000)
})

test('I-SES-03: cambiar la clave cierra las otras; desactivado y logout → 401', async () => {
    reiniciarLimiteIntentos()
    const u = await usuarioConSesion('cajero')
    const otra = await entrar({ usuario: u.usuario, clave: u.clave }, { ip: 'ses03' })
    const nueva = await cambiarClave(u.token, { claveActual: u.clave, claveNueva: 'otra-clave-segura' }, { ip: 'ses03' })
    await assert.rejects(() => leerSesion(u.token), esCodigo('NO_AUTENTICADO'))
    await assert.rejects(() => leerSesion(otra.token), esCodigo('NO_AUTENTICADO'))
    assert.equal((await leerSesion(nueva.token)).usuarioId, u.id)
    await assert.rejects(() => entrar({ usuario: u.usuario, clave: u.clave }, { ip: 'ses03' }), esCodigo('CREDENCIALES_INVALIDAS'))

    await salir(nueva.token)
    await assert.rejects(() => leerSesion(nueva.token), esCodigo('NO_AUTENTICADO'))
    assert.equal(await motivo(nueva.token), 'salida')

    const admin = await crearUsuarioConRol('administrador')
    const d = await usuarioConSesion('cajero')
    await editarUsuario(d.id, { activo: false }, await actorDeProceso(admin.id))
    await assert.rejects(() => leerSesion(d.token), esCodigo('NO_AUTENTICADO'))
    assert.equal(await motivo(d.token), 'usuario_desactivado')
})

test('I-SES-04: debe_cambiar_clave → sesión solo para cambiarla; tras cambiarla, normal', async () => {
    reiniciarLimiteIntentos()
    const admin = await crearUsuarioConRol('administrador')
    const u = await crearUsuarioConRol('cajero')
    const temporal = await restablecerClave(u.id, await actorDeProceso(admin.id))
    const { token } = await entrar({ usuario: u.usuario, clave: temporal }, { ip: 'ses04' })
    const s = await leerSesion(token)
    assert.equal(s.soloCambioClave, true)
    assert.equal(estadoSesion(s).usuario?.debeCambiarClave, true)
    await assert.rejects(() => cambiarClave(token, { claveActual: 'mal', claveNueva: 'otra-clave-segura' }), esCodigo('CREDENCIALES_INVALIDAS'))
    await assert.rejects(() => cambiarClave(token, { claveActual: temporal, claveNueva: 'corta' }), esCodigo('VALIDACION'))
    const nueva = await cambiarClave(token, { claveActual: temporal, claveNueva: 'otra-clave-segura' })
    assert.equal(nueva.sesion.soloCambioClave, false)
    assert.equal(nueva.sesion.debeCambiarClave, false)
})

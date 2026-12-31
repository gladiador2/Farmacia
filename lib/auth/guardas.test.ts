import { test } from 'node:test'
import assert from 'node:assert/strict'
import { consultar } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { crearUsuarioConRol, usuarioConSesion } from '../pos/pruebas/fixtures.ts'
import { actorDeProceso } from '../sucursales/sucursales.ts'
import { reiniciarLimiteIntentos } from './limite-intentos.ts'
import { entrar, hashToken } from './sesiones.ts'
import { restablecerClave } from './usuarios.ts'
import { CABECERA_INACTIVIDAD, conPermiso, exigirPermiso } from './guardas.ts'
import type { SesionActiva } from './guardas.ts'

const ok = async (_r: Request, _c: unknown, s: SesionActiva | null) => Response.json({ ok: true, data: { usuarioId: s?.usuarioId ?? null } })

function pedido(opciones: { token?: string; metodo?: string; host?: string; origen?: string } = {}): Request {
    const h = new Headers({ host: opciones.host ?? 'localhost:3000' })
    if (opciones.token) h.set('cookie', `otra=1; farmacia_sesion=${opciones.token}`)
    if (opciones.origen) h.set('origin', opciones.origen)
    return new Request('http://localhost:3000/api/prueba', { method: opciones.metodo ?? 'GET', headers: h })
}

async function codigo(r: Response): Promise<string> {
    return ((await r.json()) as { error: { codigo: string } }).error.codigo
}

test('sin cookie → 401 NO_AUTENTICADO; regla publica → manejador con sesion null', async () => {
    const r = await conPermiso('sesion', ok)(pedido(), {})
    assert.equal(r.status, 401)
    assert.equal(await codigo(r), 'NO_AUTENTICADO')
    const p = await conPermiso('publica', ok)(pedido(), {})
    assert.equal(p.status, 200)
    assert.deepEqual(await p.json(), { ok: true, data: { usuarioId: null } })
})

test('sesión vencida → 401 SESION_EXPIRADA y borra la cookie', async () => {
    const u = await usuarioConSesion('cajero')
    await consultar("UPDATE pos.sesiones SET ultima_actividad_en = now() - interval '2 hours' WHERE token_hash = $1", [hashToken(u.token)])
    const r = await conPermiso('sesion', ok)(pedido({ token: u.token }), {})
    assert.equal(r.status, 401)
    assert.equal(await codigo(r), 'SESION_EXPIRADA')
    assert.match(r.headers.get('set-cookie') ?? '', /farmacia_sesion=;.*Max-Age=0/)
})

test('sin el permiso → 403 SIN_PERMISO; con el permiso → 200 y cabecera de inactividad', async () => {
    const u = await usuarioConSesion('cajero')
    const r = await conPermiso('stock.recibir', ok)(pedido({ token: u.token }), {})
    assert.equal(r.status, 403)
    assert.equal(await codigo(r), 'SIN_PERMISO')
    const lista = await conPermiso(['ventas.crear', 'stock.recibir'], ok)(pedido({ token: u.token }), {})
    assert.equal(lista.status, 403)
    const bien = await conPermiso('ventas.crear', ok)(pedido({ token: u.token }), {})
    assert.equal(bien.status, 200)
    assert.ok(!Number.isNaN(Date.parse(bien.headers.get(CABECERA_INACTIVIDAD) ?? '')))
})

test('debe_cambiar_clave → 403 CAMBIO_CLAVE_REQUERIDO salvo rutas de auth', async () => {
    reiniciarLimiteIntentos()
    const admin = await crearUsuarioConRol('administrador')
    const u = await crearUsuarioConRol('cajero')
    const temporal = await restablecerClave(u.id, await actorDeProceso(admin.id))
    const { token } = await entrar({ usuario: u.usuario, clave: temporal }, { ip: 'guardas' })
    const r = await conPermiso('sesion', ok)(pedido({ token }), {})
    assert.equal(r.status, 403)
    assert.equal(await codigo(r), 'CAMBIO_CLAVE_REQUERIDO')
    const auth = await conPermiso('sesion', ok, { permitirCambioClave: true })(pedido({ token, metodo: 'POST' }), {})
    assert.equal(auth.status, 200)
})

test('I-ACC-02: Origin de otro sitio u otro Host → 403 ORIGEN_NO_PERMITIDO (también en pública)', async () => {
    const u = await usuarioConSesion('cajero')
    const r = await conPermiso('sesion', ok)(pedido({ token: u.token, metodo: 'POST', origen: 'https://otro.sitio' }), {})
    assert.equal(r.status, 403)
    assert.equal(await codigo(r), 'ORIGEN_NO_PERMITIDO')
    const h = await conPermiso('publica', ok)(pedido({ host: 'otro.example' }), {})
    assert.equal(h.status, 403)
    assert.equal(await codigo(h), 'ORIGEN_NO_PERMITIDO')
})

test('errores del manejador → respuesta estándar; exigirPermiso', async () => {
    const u = await usuarioConSesion('cajero')
    const falla = conPermiso('sesion', async (_r, _c, s) => {
        exigirPermiso(s as SesionActiva, 'ventas.anular')
        return Response.json({})
    })
    const r = await falla(pedido({ token: u.token }), {})
    assert.equal(r.status, 403)
    assert.equal(await codigo(r), 'SIN_PERMISO')
    const conflicto = await conPermiso('sesion', async () => {
        throw new ErrorPos('CONFLICTO', 'x')
    })(pedido({ token: u.token }), {})
    assert.equal(conflicto.status, 409)
    assert.ok(conflicto.headers.get(CABECERA_INACTIVIDAD))
})

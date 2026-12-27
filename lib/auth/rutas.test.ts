import { test } from 'node:test'
import assert from 'node:assert/strict'
import { crearUsuarioConRol } from '../pos/pruebas/fixtures.ts'
import { reiniciarLimiteIntentos } from './limite-intentos.ts'
import { restablecerClave } from './usuarios.ts'
import { cambiarClave, login, logout, renovar, sesion } from './rutas.ts'

function pedido(metodo: string, opciones: { cookie?: string; cuerpo?: unknown } = {}): Request {
    const h = new Headers({ host: 'localhost:3000', origin: 'http://localhost:3000', 'x-forwarded-for': 'rutas-test' })
    if (opciones.cookie) h.set('cookie', opciones.cookie)
    if (opciones.cuerpo !== undefined) h.set('content-type', 'application/json')
    return new Request('http://localhost:3000/api/auth', {
        method: metodo,
        headers: h,
        body: opciones.cuerpo === undefined ? undefined : JSON.stringify(opciones.cuerpo),
    })
}

function cookieDe(r: Response): string {
    const c = r.headers.get('set-cookie') ?? ''
    assert.match(c, /^farmacia_sesion=[^;]+; HttpOnly; SameSite=Strict; Path=\/; Max-Age=\d+$/)
    return c.split(';')[0]
}

type Estado = { ok: boolean; data: { autenticado: boolean; usuario: { usuario: string; debeCambiarClave: boolean } | null } }

test('login → la cookie vuelve a entrar → logout', async () => {
    reiniciarLimiteIntentos()
    const u = await crearUsuarioConRol('cajero')
    const r = await login(pedido('POST', { cuerpo: { usuario: u.usuario, clave: u.clave } }), {})
    assert.equal(r.status, 200)
    assert.equal(((await r.json()) as Estado).data.usuario?.usuario, u.usuario)
    const cookie = cookieDe(r)

    const s = await sesion(pedido('GET', { cookie }), {})
    assert.equal(((await s.json()) as Estado).data.autenticado, true)
    assert.equal((await renovar(pedido('POST', { cookie }), {})).status, 200)

    const fuera = await logout(pedido('POST', { cookie }), {})
    assert.equal(fuera.status, 200)
    assert.match(fuera.headers.get('set-cookie') ?? '', /Max-Age=0/)
    assert.equal((await renovar(pedido('POST', { cookie }), {})).status, 401)
    const despues = (await (await sesion(pedido('GET', { cookie }), {})).json()) as Estado
    assert.deepEqual([despues.data.autenticado, despues.data.usuario], [false, null])
})

test('sesión sin cookie → { autenticado: false }, no 401; login mal → 401; cuerpo inválido → 400', async () => {
    reiniciarLimiteIntentos()
    const s = await sesion(pedido('GET'), {})
    assert.equal(s.status, 200)
    assert.equal(((await s.json()) as Estado).data.autenticado, false)
    const mal = await login(pedido('POST', { cuerpo: { usuario: 'nadie', clave: 'nada-nada-nada' } }), {})
    assert.equal(mal.status, 401)
    const roto = await login(new Request('http://localhost:3000/api/auth/login', { method: 'POST', headers: { host: 'localhost:3000' }, body: 'x' }), {})
    assert.equal(roto.status, 400)
})

test('clave temporal: login, cambiar-clave con nueva cookie', async () => {
    reiniciarLimiteIntentos()
    const admin = await crearUsuarioConRol('administrador')
    const u = await crearUsuarioConRol('cajero')
    const temporal = await restablecerClave(u.id, admin.id)
    const r = await login(pedido('POST', { cuerpo: { usuario: u.usuario, clave: temporal } }), {})
    assert.equal(((await r.json()) as Estado).data.usuario?.debeCambiarClave, true)
    const cookie = cookieDe(r)
    const c = await cambiarClave(pedido('POST', { cookie, cuerpo: { claveActual: temporal, claveNueva: 'una-clave-nueva' } }), {})
    assert.equal(c.status, 200)
    const nueva = cookieDe(c)
    assert.notEqual(nueva, cookie)
    assert.equal((await renovar(pedido('POST', { cookie }), {})).status, 401)
    const estado = (await (await renovar(pedido('POST', { cookie: nueva }), {})).json()) as Estado
    assert.equal(estado.data.usuario?.debeCambiarClave, false)
})

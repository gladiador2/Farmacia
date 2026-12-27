import { test } from 'node:test'
import assert from 'node:assert/strict'
import { borrarCookieSesion, crearCookieSesion, leerCookie } from './cookies.ts'
import { registrarIntento, reiniciarLimiteIntentos, MAX_INTENTOS_POR_IP, VENTANA_MS } from './limite-intentos.ts'

test('Set-Cookie con HttpOnly, SameSite=Strict, Path=/ y Max-Age; Secure solo con https', () => {
    const ahora = new Date('2026-12-21T12:00:00Z')
    const c = crearCookieSesion('abc', new Date('2026-12-21T20:00:00Z'), ahora, false)
    assert.equal(c, 'farmacia_sesion=abc; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800')
    assert.ok(crearCookieSesion('abc', new Date('2026-12-21T20:00:00Z'), ahora, true).endsWith('; Secure'))
    assert.match(borrarCookieSesion(false), /Max-Age=0$/)
})

test('leerCookie entre varias', () => {
    assert.equal(leerCookie('a=1; farmacia_sesion=tok-en_9; b=2'), 'tok-en_9')
    assert.equal(leerCookie('otra_farmacia_sesion=x'), null)
    assert.equal(leerCookie('farmacia_sesion='), null)
    assert.equal(leerCookie(null), null)
})

test('límite de intentos: 30 por ventana de 15 min', () => {
    reiniciarLimiteIntentos()
    const t = new Date('2026-12-21T12:00:00Z')
    for (let i = 0; i < MAX_INTENTOS_POR_IP; i++) assert.equal(registrarIntento('ip', t), true)
    assert.equal(registrarIntento('ip', t), false)
    assert.equal(registrarIntento('otra', t), true)
    assert.equal(registrarIntento('ip', new Date(t.getTime() + VENTANA_MS + 1)), true)
    reiniciarLimiteIntentos()
})

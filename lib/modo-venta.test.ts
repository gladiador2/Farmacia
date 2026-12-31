import { test } from 'node:test'
import assert from 'node:assert/strict'
import { leerCookie } from './auth/cookies.ts'
import { COOKIE_MODO, cookieDeModo, modoDeCookie } from './modo-venta.ts'

test('modo de la venta: vuelve el que se guardó en la terminal; sin nada guardado, o con otra cosa, Táctil', () => {
    for (const modo of ['touch', 'keyboard'] as const) {
        const [par, ...atributos] = cookieDeModo(modo).split('; ')
        assert.equal(modoDeCookie(leerCookie(`farmacia_sesion=abc; ${par}`, COOKIE_MODO)), modo)
        // Se recuerda de un día para el otro y vale en todas las páginas. Sin Secure: en la red de la farmacia se entra por http.
        assert.deepEqual(atributos, ['Path=/', 'Max-Age=31536000', 'SameSite=Lax'])
    }
    for (const otra of [null, undefined, '', 'clasico']) assert.equal(modoDeCookie(otra), 'touch')
})

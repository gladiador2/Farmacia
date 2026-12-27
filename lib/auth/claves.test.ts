import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generarClave, validarClave, hashearClave, verificarClave } from './claves.ts'

test('generarClave produce claves de 10 a 128 caracteres', () => {
    const clave = generarClave()
    assert.ok(validarClave(clave, 'usuario-de-prueba'))
})

test('validarClave rechaza claves cortas o iguales al usuario', () => {
    assert.ok(!validarClave('corta', 'usuario'))
    assert.ok(!validarClave('misma', 'misma'))
})

test('hashearClave + verificarClave verifica la clave y rechaza otra', async () => {
    const clave = 'clave-de-prueba-123'
    const hash = await hashearClave(clave)
    assert.match(hash, /^scrypt\$16384\$8\$1\$/)
    assert.ok(await verificarClave(clave, hash))
    assert.ok(!(await verificarClave('otra-clave-999', hash)))
})

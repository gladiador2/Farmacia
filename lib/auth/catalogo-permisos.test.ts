import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PERMISOS, permisosEfectivos, type Permiso } from './catalogo-permisos.ts'

test('Administrador tiene todo el catálogo', () => {
    const efectivos = permisosEfectivos(['administrador'], [], [])
    assert.equal(efectivos.size, Object.keys(PERMISOS).length)
    for (const permiso of Object.keys(PERMISOS) as Permiso[]) {
        assert.ok(efectivos.has(permiso), `Falta el permiso ${permiso}`)
    }
})

test('Un rol da los permisos del rol menos los quitados', () => {
    const efectivos = permisosEfectivos(['cajero'], ['ventas.crear', 'articulos.ver'], [])
    assert.ok(efectivos.has('ventas.crear'))
    assert.ok(efectivos.has('articulos.ver'))
    assert.ok(!efectivos.has('ventas.anular'))
})

test('Un permiso quitado gana sobre el rol', () => {
    const efectivos = permisosEfectivos(['cajero'], ['ventas.crear'], [{ permiso: 'ventas.crear', concedido: false }])
    assert.ok(!efectivos.has('ventas.crear'))
})

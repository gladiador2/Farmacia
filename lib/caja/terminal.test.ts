import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { CajaEstado } from '../pos-types.ts'
import { cajaDeCookie, cajaDeTrabajo, cookieDeCaja } from './terminal.ts'

const caja = (id: number, activa = true): CajaEstado => ({ id, sucursalId: 1, nombre: `Caja ${id}`, activa, arqueo: null, enEspera: null })

test('U-CAJ-07: con una sola caja no hay que elegir; con varias, la terminal recuerda la suya', () => {
    assert.equal(cajaDeTrabajo([caja(1), caja(2, false)], null)?.id, 1)
    assert.equal(cajaDeTrabajo([caja(1), caja(2, false)], 2)?.id, 1, 'la que se había elegido se desactivó')
    assert.equal(cajaDeTrabajo([caja(1), caja(2)], null), null)
    assert.equal(cajaDeTrabajo([caja(1), caja(2)], 2)?.id, 2)
    assert.equal(cajaDeTrabajo([caja(1), caja(3)], 2), null, 'entre varias, no se elige otra sola')
})

test('U-CAJ-07: la elección va en una cookie que el servidor puede leer', () => {
    const [par] = cookieDeCaja(12).split(';')
    assert.equal(cajaDeCookie(par.split('=')[1]), 12)
    for (const basura of [undefined, '', 'x', '-1', '1.5', '0']) assert.equal(cajaDeCookie(basura), null, String(basura))
})

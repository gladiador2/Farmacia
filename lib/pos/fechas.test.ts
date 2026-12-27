import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hoyParaguay } from './fechas.ts'

test('hoyParaguay con una fecha fija dentro del mismo día', () => {
    const hoy = hoyParaguay(new Date('2026-12-21T12:00:00Z'))
    assert.equal(hoy, '2026-12-21')
})

test('hoyParaguay cruza a la fecha de Asunción', () => {
    const hoy = hoyParaguay(new Date('2026-12-21T02:00:00Z'))
    assert.equal(hoy, '2026-12-20')
})

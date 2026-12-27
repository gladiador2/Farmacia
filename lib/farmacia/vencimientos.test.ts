import { test } from 'node:test'
import assert from 'node:assert/strict'
import { diasHasta, nivelVencimiento } from './vencimientos.ts'

const U = [90, 60, 30] as const

test('U-VTO-01: bordes 90/60/30/0/−1 días', () => {
    const hoy = '2026-03-01'
    assert.deepEqual(nivelVencimiento('2026-05-30', hoy, U), { nivel: 'aviso', dias: 90 })
    assert.deepEqual(nivelVencimiento('2026-05-31', hoy, U), { nivel: 'ok', dias: 91 })
    assert.deepEqual(nivelVencimiento('2026-04-30', hoy, U), { nivel: 'alerta', dias: 60 })
    assert.deepEqual(nivelVencimiento('2026-05-01', hoy, U), { nivel: 'aviso', dias: 61 })
    assert.deepEqual(nivelVencimiento('2026-03-31', hoy, U), { nivel: 'critico', dias: 30 })
    assert.deepEqual(nivelVencimiento('2026-04-01', hoy, U), { nivel: 'alerta', dias: 31 })
    assert.deepEqual(nivelVencimiento('2026-03-01', hoy, U), { nivel: 'critico', dias: 0 })
    assert.deepEqual(nivelVencimiento('2026-02-28', hoy, U), { nivel: 'vencido', dias: -1 })
})

test('U-VTO-02: sin vencimiento', () => {
    assert.deepEqual(nivelVencimiento(null, '2026-03-01', U), { nivel: 'sin_vencimiento', dias: null })
})

test('U-VTO-03: días calendario sin errores de zona horaria (años bisiestos y cambios de horario)', () => {
    assert.equal(diasHasta('2028-03-01', '2028-02-28'), 2)
    assert.equal(diasHasta('2027-03-01', '2027-02-28'), 1)
    assert.equal(diasHasta('2026-10-05', '2026-10-03'), 2)
    assert.equal(diasHasta('2027-01-01', '2026-12-31'), 1)
    assert.equal(diasHasta('2026-01-01', '2027-01-01'), -365)
    assert.throws(() => diasHasta('31/12/2026', '2026-01-01'))
})

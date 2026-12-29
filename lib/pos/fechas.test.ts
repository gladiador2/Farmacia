import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ErrorPos } from './errores.ts'
import { diaDeFiltro, esDia, hoyParaguay } from './fechas.ts'

test('hoyParaguay con una fecha fija dentro del mismo día', () => {
    const hoy = hoyParaguay(new Date('2026-12-21T12:00:00Z'))
    assert.equal(hoy, '2026-12-21')
})

test('hoyParaguay cruza a la fecha de Asunción', () => {
    const hoy = hoyParaguay(new Date('2026-12-21T02:00:00Z'))
    assert.equal(hoy, '2026-12-20')
})

test('U-FEC-01: esDia acepta solo días que existen, escritos AAAA-MM-DD', () => {
    for (const si of ['2026-12-31', '2028-02-29', '2026-02-28', '2000-01-01']) assert.equal(esDia(si), true, si)
    for (const no of ['2026-02-29', '2026-02-31', '2026-13-01', '2026-00-10', '2026-01-00', '2026-1-1', '31/12/2026', '12026-01-01', ' 2026-01-01', '']) {
        assert.equal(esDia(no), false, no)
    }
})

test('U-FEC-02: un filtro por día es opcional, pero si viene tiene que existir', () => {
    for (const nada of [null, undefined, '', '  ']) assert.equal(diaDeFiltro('desde', nada), null)
    assert.equal(diaDeFiltro('desde', ' 2026-12-31 '), '2026-12-31')
    assert.throws(() => diaDeFiltro('hasta', '2026-02-31'), (e: unknown) => {
        assert.ok(e instanceof ErrorPos && e.codigo === 'VALIDACION')
        assert.match(e.message, /«hasta»/)
        assert.deepEqual(e.detalles.map((d) => (d as { ruta: string }).ruta), ['hasta'])
        return true
    })
})

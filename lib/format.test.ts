// U-FMT: el mismo dato se escribe igual en todas las pantallas.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { contar, fechaDe, fechaDia, fechaHora, fechaHoraSegundos, mesAnio, plural } from './format.ts'

test('U-FMT-01: los días se escriben DD/MM/AAAA y los instantes, con la hora de Paraguay en 24 h', () => {
    assert.equal(fechaDia('2027-07-31'), '31/07/2027')
    assert.equal(mesAnio('2027-07-31'), '07/2027')
    assert.equal(fechaHora('2026-12-29T17:30:05.000Z'), '29/12/2026 14:30')
    assert.equal(fechaHoraSegundos('2026-12-29T17:30:05.000Z'), '29/12/2026 14:30:05')
    // El día es el de Paraguay, no el de UTC, y la medianoche es 00.
    assert.equal(fechaHora('2026-12-30T02:59:00.000Z'), '29/12/2026 23:59')
    assert.equal(fechaDe('2026-12-30T02:59:00.000Z'), '29/12/2026')
    assert.equal(fechaHora('2026-12-30T03:05:00.000Z'), '30/12/2026 00:05')
})

test('U-FMT-02: el nombre concuerda con la cantidad', () => {
    assert.deepEqual([0, 1, 2, 1234].map((n) => contar(n, 'línea')), ['0 líneas', '1 línea', '2 líneas', '1.234 líneas'])
    assert.deepEqual([1, 3].map((n) => contar(n, 'artículo verificado', 'artículos verificados')), ['1 artículo verificado', '3 artículos verificados'])
})

test('U-FMT-03: plural de la unidad base, que la farmacia escribe como quiere', () => {
    const casos: Record<string, string> = {
        unidad: 'unidades', comprimido: 'comprimidos', cápsula: 'cápsulas', frasco: 'frascos', sobre: 'sobres', vial: 'viales', inhalador: 'inhaladores',
        porción: 'porciones', lápiz: 'lápices', kit: 'kits', spray: 'sprays', pen: 'pens', bisturí: 'bisturís',
        ml: 'ml', g: 'g', mcg: 'mcg', UI: 'UI', dosis: 'dosis', comprimidos: 'comprimidos', 'comp.': 'comp.',
        Unidad: 'Unidades', UNIDAD: 'UNIDADES', 'frasco ampolla': 'frascos ampolla',
    }
    for (const [uno, varios] of Object.entries(casos)) assert.equal(plural(uno), varios)
})

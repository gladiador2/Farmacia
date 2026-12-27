// Casos portados de karuRestaureante tests/unit/impuestos.test.ts (vitest → node:test).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { desglosar, liquidar, textoIva, validarImpuesto } from './impuestos.ts'

const iva10 = { ivaTipo: 1, ivaTasa: 10, ivaBase: 100 }
const iva5 = { ivaTipo: 1, ivaTasa: 5, ivaBase: 100 }
const exento = { ivaTipo: 3, ivaTasa: 0, ivaBase: 0 }
const exonerado = { ivaTipo: 2, ivaTasa: 0, ivaBase: 0 }
const cerca = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≉ ${b}`)

test('U-IVA-01: con todo gravado, la fórmula de la NT13 da /11 y /21', () => {
    cerca(desglosar(8000, iva10).iva, 8000 / 11)
    cerca(desglosar(21000, iva5).iva, 1000)
})

test('U-IVA-02: exento, exonerado y gravado parcial', () => {
    assert.deepEqual(desglosar(5000, exento), { tasa: 0, gravada: 0, iva: 0, exenta: 5000 })
    assert.deepEqual(desglosar(5000, exonerado), { tasa: 0, gravada: 0, iva: 0, exenta: 5000 })
    const p = desglosar(10000, { ivaTipo: 4, ivaTasa: 10, ivaBase: 30 })
    cerca(p.gravada + p.iva + p.exenta, 10000)
    assert.ok(p.exenta > p.gravada)
    assert.equal(textoIva(exonerado), 'Exonerado')
    assert.equal(textoIva({ ivaTipo: 4, ivaTasa: 10, ivaBase: 30 }), 'IVA 10% sobre el 30%')
})

test('U-IVA-03: liquida por tasa; descuento global repartido por el bruto y redondeo al final', () => {
    const l = liquidar([
        { cantidad: 2, precioUnit: 22000, total: 44000, ...iva10 },
        { cantidad: 1, precioUnit: 21000, total: 21000, ...iva5 },
        { cantidad: 1, precioUnit: 8000, total: 8000, ...exento },
    ], 0)
    assert.deepEqual(l, { gravada10: 40000, iva10: 4000, gravada5: 20000, iva5: 1000, exenta: 8000, iva: 5000 })
    const d = liquidar([{ cantidad: 1, precioUnit: 66000, total: 66000, ...iva10 }, { cantidad: 1, precioUnit: 7000, total: 7000, ...exento }], 7300)
    assert.equal(d.gravada10 + d.iva10 + d.exenta, 73000 - 7300)
    assert.equal(d.exenta, 6300)
    assert.equal(d.iva10, 5400)
})

test('U-IVA-04: validación de combinaciones', () => {
    assert.equal(validarImpuesto({ ivaTipo: 1, ivaTasa: 7 }), null)
    assert.deepEqual(validarImpuesto({ ivaTipo: 3, ivaTasa: 10 }), exento)
    assert.equal(validarImpuesto({ ivaTipo: 4, ivaTasa: 5, ivaBase: 0 }), null)
    assert.deepEqual(validarImpuesto({}), iva10)
    assert.equal(validarImpuesto({ ivaTipo: 9 }), null)
})

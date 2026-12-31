import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cursorDeImporte, escribirImporte, leerImporte } from './importe.ts'

test('U-IMP-01: un importe se escribe con los puntos de miles y se lee como número', () => {
    for (const [escrito, seVe, vale] of [
        ['1500000', '1.500.000', 1500000],
        ['1.500.0005', '15.000.005', 15000005],
        ['Gs. 25 000', '25.000', 25000],
        ['0', '0', 0],
        ['007', '7', 7],
        ['', '', null],
        ['abc', '', null],
        ['-300', '300', 300],
    ] as const) {
        assert.equal(escribirImporte(escrito), seVe, escrito)
        assert.equal(leerImporte(seVe), vale, escrito)
    }
})

test('U-IMP-02: donde puede ser negativo, el menos va adelante', () => {
    assert.equal(escribirImporte('-45000', true), '-45.000')
    assert.equal(leerImporte('-45.000'), -45000)
    assert.equal(escribirImporte('-', true), '-', 'recién se empezó a escribir')
    assert.equal(leerImporte('-'), null)
    assert.equal(escribirImporte('45-000', true), '45.000')
})

test('U-IMP-03: al corregir un dígito del medio, el cursor queda donde estaba', () => {
    // «1.5|00.000» sin el 5 pasa a ser «100.000»: detrás siguen quedando cinco dígitos.
    assert.equal(cursorDeImporte('100.000', 5), 1)
    assert.equal(cursorDeImporte('1.500.000', 0), 9)
    // Antes del punto: así la próxima tecla de borrar saca un dígito. Detrás, sacaría el punto y volvería a aparecer.
    assert.equal(cursorDeImporte('1.500.000', 3), 5)
    assert.equal(cursorDeImporte('-45.000', 5), 1, 'pero nunca antes del menos')
    assert.equal(cursorDeImporte('', 4), 0)
})

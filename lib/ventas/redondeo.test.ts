// U-RED-01/02: el redondeo de la caja es el mismo que hace xmlgen con la factura.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import totales from 'facturacionelectronicapy-xmlgen/dist/services/jsonDteTotales.service.js'
import { instanciaPorDefecto } from '../sifen/utils/interop.ts'
import { redondeoDe } from './redondeo.ts'

const xmlgen = instanciaPorDefecto<{ redondeoSedeco(total: number): number }>(totales, 'redondeoSedeco')

test('U-RED-01: el total baja al múltiplo de 50 guaraníes, igual que en la factura', () => {
    assert.deepEqual([1000, 1030, 1050, 1080, 1099].map((t) => redondeoDe(t, true)), [0, 30, 0, 30, 49])
    for (const desde of [50, 1_234_500, 98_765_400]) {
        for (let total = desde; total < desde + 1000; total++) assert.equal(redondeoDe(total, true), xmlgen.redondeoSedeco(total), `Gs. ${total}`)
    }
})

test('U-RED-02: con el ajuste apagado no se redondea, y un total de menos de 50 guaraníes no queda en cero', () => {
    for (const total of [1000, 1030, 1099]) assert.equal(redondeoDe(total, false), 0)
    for (const total of [0, 1, 30, 49]) assert.equal(redondeoDe(total, true), 0)
})

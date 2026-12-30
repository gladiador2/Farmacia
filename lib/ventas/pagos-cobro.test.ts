import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pagosDelCobro } from './pagos-cobro.ts'
import type { OtroPago } from './pagos-cobro.ts'

const otro = (medio: OtroPago['medio'], monto: string): OtroPago => ({ clave: `${medio}${monto}`, medio, monto })

test('U-PAG-01: con un solo medio, paga el total; en efectivo se calcula el vuelto', () => {
    assert.deepEqual(pagosDelCobro(35000, 'tarjeta_debito', '', []), { pagos: [{ tipo: 'tarjeta_debito', monto: 35000 }], resto: 35000, vuelto: 0, error: null })
    assert.deepEqual(pagosDelCobro(35000, 'efectivo', '35000', []), { pagos: [{ tipo: 'efectivo', monto: 35000 }], resto: 35000, vuelto: 0, error: null })
    assert.deepEqual(pagosDelCobro(35000, 'efectivo', '', []).pagos, [{ tipo: 'efectivo', monto: 35000 }])
    assert.deepEqual(pagosDelCobro(35000, 'efectivo', '50000', []), {
        pagos: [{ tipo: 'efectivo', monto: 35000, entregado: 50000 }], resto: 35000, vuelto: 15000, error: null,
    })
    assert.equal(pagosDelCobro(35000, 'efectivo', '30000', []).error, 'Lo entregado no cubre el total')
})

test('U-PAG-02: con varios medios, el principal paga lo que falta y el vuelto sale de su parte', () => {
    const r = pagosDelCobro(100000, 'efectivo', '50000', [otro('tarjeta_credito', '40000'), otro('transferencia', '20000')])
    assert.deepEqual(r, {
        pagos: [{ tipo: 'efectivo', monto: 40000, entregado: 50000 }, { tipo: 'tarjeta_credito', monto: 40000 }, { tipo: 'transferencia', monto: 20000 }],
        resto: 40000, vuelto: 10000, error: null,
    })
    assert.equal(r.pagos.reduce((s, p) => s + p.monto, 0), 100000)
    assert.equal(pagosDelCobro(100000, 'efectivo', '30000', [otro('tarjeta_credito', '60000')]).error, 'Lo entregado no cubre la parte en efectivo (Gs. 40.000)')
})

test('U-PAG-03: un monto sin escribir o que ya cubre todo no se cobra', () => {
    assert.equal(pagosDelCobro(100000, 'efectivo', '', [otro('tarjeta_debito', '')]).error, 'Falta el monto de Tarjeta de débito')
    assert.equal(pagosDelCobro(100000, 'efectivo', '', [otro('tarjeta_debito', '0')]).error, 'Falta el monto de Tarjeta de débito')
    const pasado = pagosDelCobro(100000, 'efectivo', '', [otro('tarjeta_debito', '100000')])
    assert.equal(pasado.error, 'Los otros medios de pago ya cubren el total: bajá un monto o quitá uno')
    assert.equal(pasado.resto, 0)
})

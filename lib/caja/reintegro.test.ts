// U-CAJ-01/02: con qué medios se devuelve la plata de una venta anulada o devuelta.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { porDevolver, reintegroDe, textoReintegro } from './reintegro.ts'
import type { ImporteMedio } from '../pos-types.ts'

const efectivo = (monto: number): ImporteMedio => ({ medio: 'efectivo', monto })
const debito = (monto: number): ImporteMedio => ({ medio: 'tarjeta_debito', monto })
const suma = (x: readonly ImporteMedio[]) => x.reduce((s, i) => s + i.monto, 0)

test('U-CAJ-01: lo que falta devolver de cada medio es lo pagado menos lo ya devuelto', () => {
    assert.deepEqual(porDevolver([debito(20000), efectivo(30000)], []), [efectivo(30000), debito(20000)])
    assert.deepEqual(porDevolver([efectivo(30000), debito(20000)], [efectivo(10000)]), [efectivo(20000), debito(20000)])
    // El mismo medio dos veces (dos tarjetas) es un solo importe.
    assert.deepEqual(porDevolver([debito(20000), debito(5000)], []), [debito(25000)])
    // Se devolvió en efectivo una venta pagada con tarjeta: lo que queda sigue siendo de la tarjeta.
    assert.deepEqual(porDevolver([debito(50000)], [efectivo(10000)]), [debito(40000)])
    // De una devolución anterior a las cajas no se sabe el medio: descuenta igual.
    assert.deepEqual(porDevolver([efectivo(30000), debito(20000)], [{ medio: null, monto: 35000 }]), [debito(15000)])
    assert.deepEqual(porDevolver([efectivo(30000)], [efectivo(30000)]), [])
})

test('U-CAJ-02: se devuelve como se pagó, primero el efectivo, o todo en efectivo', () => {
    const mixta = [efectivo(30000), debito(20000)]
    assert.deepEqual(reintegroDe(mixta, 50000, 'mismo'), [efectivo(30000), debito(20000)])
    assert.deepEqual(reintegroDe(mixta, 10000, 'mismo'), [efectivo(10000)])
    assert.deepEqual(reintegroDe(mixta, 40000, 'mismo'), [efectivo(30000), debito(10000)])
    assert.deepEqual(reintegroDe(mixta, 40000, 'efectivo'), [efectivo(40000)])
    assert.deepEqual(reintegroDe([debito(50000)], 12000, 'mismo'), [debito(12000)])
    // Nada que devolver (el redondeo dejó la devolución en cero): ningún movimiento.
    assert.deepEqual(reintegroDe(mixta, 0, 'mismo'), [])
    assert.deepEqual(reintegroDe(mixta, 0, 'efectivo'), [])
})

test('U-CAJ-02: se dice con qué se devuelve antes de confirmarlo', () => {
    assert.equal(textoReintegro([debito(20000)]), 'Tarjeta de débito Gs. 20.000')
    assert.equal(textoReintegro([efectivo(5000), debito(20000)]), 'Efectivo Gs. 5.000 y Tarjeta de débito Gs. 20.000')
})

test('U-CAJ-02: lo devuelto siempre suma el importe, aunque supere lo que quedaba', () => {
    // Se vendió con redondeo (2.000) y se devuelve sin redondeo (2.040).
    assert.deepEqual(reintegroDe([efectivo(2000)], 2040, 'mismo'), [efectivo(2040)])
    assert.deepEqual(reintegroDe([debito(2000)], 2040, 'mismo'), [debito(2040)])
    assert.deepEqual(reintegroDe([], 500, 'mismo'), [efectivo(500)])
    for (const monto of [1, 29999, 30000, 30001, 50000, 50001]) {
        for (const modo of ['mismo', 'efectivo'] as const) assert.equal(suma(reintegroDe([efectivo(30000), debito(20000)], monto, modo)), monto, `${modo} ${monto}`)
    }
})

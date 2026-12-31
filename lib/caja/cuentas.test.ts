// U-CAJ-03/04: las cuentas del arqueo: lo que tiene que haber, lo contado y la diferencia.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cuentasDelArqueo, diferenciaEn, diferenciasDe, mediosDelArqueo, textoDiferencia } from './cuentas.ts'
import type { GrupoCaja } from './cuentas.ts'

// 3 ventas: 100.000 en efectivo, 50.000 con débito y una partida (20.000 en efectivo y 30.000 por transferencia).
const DIA: GrupoCaja[] = [
    { tipo: 'venta', medio: null, cantidad: 3, monto: 200000 },
    { tipo: 'venta', medio: 'efectivo', cantidad: 2, monto: 120000 },
    { tipo: 'venta', medio: 'tarjeta_debito', cantidad: 1, monto: 50000 },
    { tipo: 'venta', medio: 'transferencia', cantidad: 1, monto: 30000 },
    { tipo: 'anulacion', medio: null, cantidad: 1, monto: -50000 },
    { tipo: 'anulacion', medio: 'tarjeta_debito', cantidad: 1, monto: -50000 },
    { tipo: 'devolucion', medio: null, cantidad: 1, monto: -15000 },
    { tipo: 'devolucion', medio: 'efectivo', cantidad: 1, monto: -15000 },
    { tipo: 'ingreso', medio: null, cantidad: 1, monto: 5000 },
    { tipo: 'ingreso', medio: 'efectivo', cantidad: 1, monto: 5000 },
    { tipo: 'retiro', medio: null, cantidad: 2, monto: -60000 },
    { tipo: 'retiro', medio: 'efectivo', cantidad: 2, monto: -60000 },
]

test('U-CAJ-03: tiene que haber el fondo más las ventas y los ingresos, menos lo anulado, lo devuelto y los retiros', () => {
    const c = cuentasDelArqueo(200000, DIA, null)
    assert.deepEqual(c.medios.map((m) => [m.medio, m.esperado]), [['efectivo', 250000], ['tarjeta_debito', 0], ['tarjeta_credito', 0], ['transferencia', 30000]])
    assert.deepEqual(c.filas.map((f) => [f.tipo, f.cantidad, f.total]), [
        ['fondo', null, 200000], ['venta', 3, 200000], ['anulacion', 1, -50000], ['devolucion', 1, -15000], ['ingreso', 1, 5000], ['retiro', 2, -60000],
    ])
    assert.deepEqual(c.filas[1].montos, { efectivo: 120000, tarjeta_debito: 50000, transferencia: 30000 })
    assert.equal(c.esperado, 280000)
    // Abierta todavía no se contó nada.
    assert.equal(c.contado, null)
    assert.equal(c.diferencia, null)
    assert.ok(c.medios.every((m) => m.contado === null && m.diferencia === null))
})

test('U-CAJ-03: una caja sin movimientos muestra igual todas las filas, en cero', () => {
    const c = cuentasDelArqueo(0, [], null)
    assert.deepEqual(c.filas.map((f) => [f.tipo, f.cantidad, f.total]), [['fondo', null, 0], ['venta', 0, 0], ['anulacion', 0, 0], ['devolucion', 0, 0], ['ingreso', 0, 0], ['retiro', 0, 0]])
    assert.equal(c.esperado, 0)
})

test('U-CAJ-04: la diferencia es lo contado menos lo que tiene que haber, medio por medio', () => {
    const c = cuentasDelArqueo(200000, DIA, [{ medio: 'efectivo', monto: 240000 }, { medio: 'transferencia', monto: 40000 }])
    assert.deepEqual(c.medios.map((m) => [m.medio, m.contado, m.diferencia]), [
        ['efectivo', 240000, -10000], ['tarjeta_debito', 0, 0], ['tarjeta_credito', 0, 0], ['transferencia', 40000, 10000],
    ])
    // Los totales coinciden, pero falta en un medio y sobra en otro: igual hay diferencias.
    assert.equal(c.contado, 280000)
    assert.equal(c.diferencia, 0)
    assert.deepEqual(diferenciasDe(c.medios), [{ medio: 'efectivo', monto: -10000 }, { medio: 'transferencia', monto: 10000 }])
    assert.equal(textoDiferencia(-10000), 'Faltan Gs. 10.000')
    assert.equal(textoDiferencia(10000), 'Sobran Gs. 10.000')
    assert.equal(textoDiferencia(0), 'Coincide')
    assert.equal(diferenciaEn({ medio: 'tarjeta_debito', monto: -5000 }), 'Faltan Gs. 5.000 en tarjeta de débito')
})

test('U-CAJ-04: un medio que no está en la pantalla de venta aparece solo si se usó', () => {
    assert.deepEqual(mediosDelArqueo([]), ['efectivo', 'tarjeta_debito', 'tarjeta_credito', 'transferencia'])
    assert.deepEqual(mediosDelArqueo(['otro', 'billetera', 'efectivo']), ['efectivo', 'tarjeta_debito', 'tarjeta_credito', 'transferencia', 'billetera', 'otro'])
    const c = cuentasDelArqueo(0, [{ tipo: 'venta', medio: null, cantidad: 1, monto: 9000 }, { tipo: 'venta', medio: 'billetera', cantidad: 1, monto: 9000 }], [{ medio: 'billetera', monto: 9000 }])
    assert.deepEqual(c.medios.at(-1), { medio: 'billetera', esperado: 9000, contado: 9000, diferencia: 0 })
})

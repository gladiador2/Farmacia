// U-KAR: cómo se lee un movimiento en el kardex: si entró o salió, qué fue y de dónde viene.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { TipoMovimiento } from './movimientos.ts'
import { NOMBRE_MOVIMIENTO, origenDeMovimiento, sentidoDe } from './kardex-texto.ts'

const DATOS = { ventaId: null, devolucionId: null, ingresoId: null, proveedor: null, comprobante: null, motivo: null }
const origen = (tipo: TipoMovimiento, datos: Partial<Record<keyof typeof DATOS, string | number | null>> = {}) =>
    origenDeMovimiento({ ...DATOS, tipo, ...datos } as Parameters<typeof origenDeMovimiento>[0])

test('U-KAR-01: lo que suma stock es una entrada y lo que lo resta, una salida', () => {
    assert.deepEqual([sentidoDe(24), sentidoDe(1), sentidoDe(-1), sentidoDe(-300)], ['entrada', 'entrada', 'salida', 'salida'])
})

test('U-KAR-02: el nombre del movimiento no repite si entra o sale: eso lo dice la flecha', () => {
    assert.equal(NOMBRE_MOVIMIENTO.ajuste_positivo, NOMBRE_MOVIMIENTO.ajuste_negativo)
    for (const nombre of Object.values(NOMBRE_MOVIMIENTO)) assert.doesNotMatch(nombre, /[+−]|entrada|salida/i)
})

test('U-KAR-03: cada movimiento dice de dónde viene', () => {
    assert.equal(origen('ingreso_compra', { ingresoId: 12, proveedor: 'Distribuidora Sur', comprobante: '001-002-0000123' }), 'Distribuidora Sur · 001-002-0000123')
    assert.equal(origen('ingreso_compra', { ingresoId: 12, proveedor: 'Distribuidora Sur' }), 'Distribuidora Sur · ingreso N° 12')
    assert.equal(origen('venta', { ventaId: 39 }), 'N° 39')
    assert.equal(origen('devolucion_venta', { ventaId: 45, devolucionId: 13 }), 'Venta N° 45')
    assert.equal(origen('anulacion_venta', { ventaId: 77, motivo: 'Se cobró dos veces' }), 'Venta N° 77 · Se cobró dos veces')
    assert.equal(origen('ajuste_negativo', { motivo: 'Faltante o pérdida' }), 'Faltante o pérdida')
    assert.equal(origen('baja_retiro', { motivo: 'Rotura o daño: se cayó del estante' }), 'Rotura o daño: se cayó del estante')
    assert.equal(origen('apertura'), null)
})

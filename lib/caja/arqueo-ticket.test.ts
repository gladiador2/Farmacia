// U-CAJ-05/06: cómo se nombra cada operación y qué lleva el arqueo impreso.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Renglon } from '../comprobantes/ticket.ts'
import type { ArqueoDetalle, OperacionCaja } from '../pos-types.ts'
import { renglonesArqueo } from './arqueo-ticket.ts'
import { cuentasDelArqueo, detalleOperacion, tituloOperacion } from './cuentas.ts'

const op = (o: Partial<OperacionCaja>): OperacionCaja => ({
    id: 1, fecha: '2026-12-30T14:05:00.000Z', tipo: 'venta', medio: 'efectivo', monto: 6000, ventaId: 45, devolucionId: null,
    factura: '001-001-0000012', notaCredito: null, cliente: 'Ana Benítez', usuario: 'Caja', motivo: null, ...o,
})
const nombres = (o: Partial<OperacionCaja>) => [tituloOperacion(op(o)), detalleOperacion(op(o))]

test('U-CAJ-05: cada operación dice qué fue y de dónde sale', () => {
    assert.deepEqual(nombres({}), ['Venta N° 45', 'Factura 001-001-0000012 · Ana Benítez'])
    assert.deepEqual(nombres({ factura: null, cliente: null }), ['Venta N° 45', ''])
    assert.deepEqual(nombres({ tipo: 'anulacion', monto: -6000, motivo: 'Error del cajero' }), ['Anulación de la venta N° 45', 'Factura 001-001-0000012 · Error del cajero'])
    assert.deepEqual(nombres({ tipo: 'devolucion', devolucionId: 7, notaCredito: '001-001-0000009', motivo: 'Envase dañado' }), ['Nota de crédito 001-001-0000009', 'Venta N° 45 · Envase dañado'])
    // Una venta sin factura no tiene nota de crédito.
    assert.deepEqual(nombres({ tipo: 'devolucion', devolucionId: 7, factura: null, motivo: 'Envase dañado' }), ['Devolución de la venta N° 45', 'Envase dañado'])
    assert.deepEqual(nombres({ tipo: 'retiro', ventaId: null, factura: null, cliente: null, motivo: 'Pago al proveedor' }), ['Retiro de efectivo', 'Pago al proveedor'])
    assert.deepEqual(nombres({ tipo: 'ingreso', ventaId: null, factura: null, cliente: null, motivo: 'Cambio' }), ['Ingreso de efectivo', 'Cambio'])
})

const ARQUEO: ArqueoDetalle = {
    id: 12, sucursal: { id: 1, nombre: 'Casa central' }, cajaId: 1, caja: 'Caja 1', abiertoEn: '2026-12-30T11:02:00.000Z', abiertoPor: 'María', cerradoEn: '2026-12-30T23:05:00.000Z', cerradoPor: 'José',
    fondoInicial: 20000, observacion: 'Faltó dar un vuelto', ultimoMovimientoId: 9, porConfirmar: { anulaciones: 0, devoluciones: 0 },
    cuentas: cuentasDelArqueo(20000, [
        { tipo: 'venta', medio: null, cantidad: 1, monto: 11000 }, { tipo: 'venta', medio: 'efectivo', cantidad: 1, monto: 6000 }, { tipo: 'venta', medio: 'tarjeta_debito', cantidad: 1, monto: 5000 },
    ], [{ medio: 'efectivo', monto: 25000 }, { medio: 'tarjeta_debito', monto: 5000 }]),
}
const NEGOCIO = { nombre: 'Farmacia Central', nombreFantasia: null, razonSocial: null, ruc: '80000000-1', logoSha256: null }
const enTexto = (renglones: readonly Renglon[]) => renglones.map((r) => (r.t === 'par' ? `${r.izq} | ${r.der}` : r.t === 'texto' ? r.texto : `(${r.t})`))

test('U-CAJ-06: el arqueo impreso lleva la caja, quién abrió y cerró, las cuentas y la diferencia de cada medio usado', () => {
    const t = enTexto(renglonesArqueo(ARQUEO, null, NEGOCIO, false))
    for (const esperado of [
        'Farmacia Central', 'RUC: 80000000-1', 'ARQUEO DE CAJA N° 12', 'Caja 1', 'Abrió: María, 30/12/2026 08:02', 'Cerró: José, 30/12/2026 20:05',
        'Fondo inicial | Gs. 20.000', 'Ventas (1) | Gs. 11.000', 'Anulaciones (0) | Gs. 0', 'Notas de crédito (0) | Gs. 0', 'Efectivo', 'Tarjeta de débito',
        'Tiene que haber | Gs. 26.000', 'Contado | Gs. 25.000', 'Faltan Gs. 1.000', 'Coincide', 'Observación: Faltó dar un vuelto',
    ]) assert.ok(t.some((r) => r.trim() === esperado), `falta «${esperado}» en:\n${t.join('\n')}`)
    // Los medios que no se usaron no ocupan papel.
    assert.ok(!t.some((r) => /crédito$|Transferencia/.test(r)), t.join('\n'))
    assert.ok(!t.includes('DETALLE'))
    // Con una sola sucursal el papel es el de siempre; con varias, la nombra.
    const conVarias = enTexto(renglonesArqueo(ARQUEO, null, NEGOCIO, true))
    assert.deepEqual(conVarias.filter((r) => !t.includes(r)), ['Sucursal: Casa central'])
    assert.equal(conVarias.indexOf('Sucursal: Casa central') + 1, conVarias.indexOf('Caja 1'))
})

test('U-CAJ-06: con el detalle, una operación con dos medios de pago se nombra una vez', () => {
    const t = enTexto(renglonesArqueo(ARQUEO, [op({}), op({ id: 2, medio: 'tarjeta_debito', monto: 5000 }), op({ id: 3, tipo: 'retiro', ventaId: null, factura: null, cliente: null, motivo: 'Banco', monto: -3000 })], NEGOCIO, false))
    assert.deepEqual(t.slice(t.indexOf('DETALLE') + 1).map((r) => r.trim()).slice(0, 7), [
        '30/12/2026 11:05 Venta N° 45', 'Factura 001-001-0000012 · Ana Benítez', 'Efectivo | Gs. 6.000', 'Tarjeta de débito | Gs. 5.000',
        '30/12/2026 11:05 Retiro de efectivo', 'Banco', 'Efectivo | -Gs. 3.000',
    ])
})

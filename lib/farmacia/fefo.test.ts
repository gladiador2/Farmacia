import { test } from 'node:test'
import assert from 'node:assert/strict'
import { asignarFefo, disponiblePara, esCambioDeLote, loteSugerido, lotesVendibles, motivoNoVendible, ordenarFefo } from './fefo.ts'
import type { ContextoFefo, LoteFefo } from './fefo.ts'

const HOY = '2026-06-15'
const CTX: ContextoFefo = { hoy: HOY, diasBloqueo: 0 }
const SIN_RESERVA: ReadonlyMap<number, number> = new Map()

function lote(id: number, extra: Partial<LoteFefo> = {}): LoteFefo {
    return { id, numero: `L-${id}`, vencimiento: '2027-12-31', saldo: 100, estado: 'disponible', recibidoEn: '2026-01-01T10:00:00.000Z', ...extra }
}

test('U-FEFO-01: orden por vencimiento ascendente, NULL al final, empate por recibidoEn y por id', () => {
    const lotes = [
        lote(1, { vencimiento: null }),
        lote(2, { vencimiento: '2027-03-31' }),
        lote(3, { vencimiento: '2026-12-31', recibidoEn: '2026-02-01T00:00:00.000Z' }),
        lote(4, { vencimiento: '2026-12-31', recibidoEn: '2026-01-01T00:00:00.000Z' }),
        lote(6, { vencimiento: '2026-12-31', recibidoEn: '2026-01-01T00:00:00.000Z' }),
        lote(5, { vencimiento: '2026-12-31', recibidoEn: '2026-01-01T00:00:00.000Z' }),
    ]
    assert.deepEqual(ordenarFefo(lotes).map((l) => l.id), [4, 5, 6, 3, 2, 1])
    // No modifica la lista recibida.
    assert.equal(lotes[0].id, 1)
})

test('U-FEFO-02: vencido ayer → vencido; vence hoy → vendible', () => {
    assert.equal(motivoNoVendible(lote(1, { vencimiento: '2026-06-14' }), CTX), 'vencido')
    assert.equal(motivoNoVendible(lote(1, { vencimiento: HOY }), CTX), null)
    assert.equal(motivoNoVendible(lote(1, { vencimiento: null }), CTX), null)
})

test('U-FEFO-03: cuarentena, bloqueado, retirado y saldo 0 → su motivo; nunca sugeridos', () => {
    const lotes = [
        lote(1, { estado: 'cuarentena', vencimiento: '2026-07-01' }),
        lote(2, { estado: 'bloqueado', vencimiento: '2026-07-02' }),
        lote(3, { estado: 'retirado', vencimiento: '2026-07-03' }),
        lote(4, { saldo: 0, vencimiento: '2026-07-04' }),
        lote(5, { vencimiento: '2027-07-05' }),
    ]
    assert.deepEqual(lotes.map((l) => motivoNoVendible(l, CTX)), ['cuarentena', 'bloqueado', 'retirado', 'sin_saldo', null])
    assert.deepEqual(lotesVendibles(lotes, CTX).map((l) => l.id), [5])
    assert.equal(loteSugerido(lotes, 1, SIN_RESERVA, CTX), 5)
    assert.equal(loteSugerido(lotes.slice(0, 4), 1, SIN_RESERVA, CTX), null)
})

test('U-FEFO-04: con diasBloqueo = 30, vencer en 29 días → bloqueo_previo_vencimiento', () => {
    const ctx: ContextoFefo = { hoy: HOY, diasBloqueo: 30 }
    assert.equal(motivoNoVendible(lote(1, { vencimiento: '2026-07-14' }), ctx), 'bloqueo_previo_vencimiento') // 29 días
    assert.equal(motivoNoVendible(lote(1, { vencimiento: '2026-07-15' }), ctx), null) // 30 días
    assert.equal(motivoNoVendible(lote(1, { vencimiento: '2026-06-14' }), ctx), 'vencido')
})

test('U-FEFO-05: fraccionamiento: A con 15 y B con 40; caja x20 → B; blíster x10 → A', () => {
    const a = lote(1, { saldo: 15, vencimiento: '2026-09-30' })
    const b = lote(2, { saldo: 40, vencimiento: '2027-09-30' })
    assert.equal(disponiblePara(a, 20, SIN_RESERVA), 0)
    assert.equal(disponiblePara(b, 20, SIN_RESERVA), 2)
    assert.equal(loteSugerido([a, b], 20, SIN_RESERVA, CTX), 2)
    assert.equal(loteSugerido([a, b], 10, SIN_RESERVA, CTX), 1)
})

test('U-FEFO-06: asignarFefo reparte 3 cajas entre A (1) y B (2); faltante cuando no alcanza', () => {
    const a = lote(1, { saldo: 25, vencimiento: '2026-09-30' })
    const b = lote(2, { saldo: 40, vencimiento: '2027-09-30' })
    assert.deepEqual(asignarFefo([b, a], 20, 3, SIN_RESERVA, CTX), {
        asignaciones: [{ loteId: 1, unidades: 1 }, { loteId: 2, unidades: 2 }],
        faltante: 0,
    })
    assert.deepEqual(asignarFefo([a, b], 20, 5, SIN_RESERVA, CTX), {
        asignaciones: [{ loteId: 1, unidades: 1 }, { loteId: 2, unidades: 2 }],
        faltante: 2,
    })
    assert.deepEqual(asignarFefo([], 1, 2, SIN_RESERVA, CTX), { asignaciones: [], faltante: 2 })
})

test('U-FEFO-07: lo reservado en el carrito descuenta', () => {
    const a = lote(1, { saldo: 20, vencimiento: '2026-09-30' })
    const b = lote(2, { saldo: 20, vencimiento: '2027-09-30' })
    const reservado = new Map([[1, 15]])
    assert.equal(disponiblePara(a, 1, reservado), 5)
    assert.equal(disponiblePara(a, 10, reservado), 0)
    assert.equal(loteSugerido([a, b], 10, reservado, CTX), 2)
    assert.equal(loteSugerido([a, b], 1, reservado, CTX), 1)
    assert.equal(disponiblePara(a, 1, new Map([[1, 30]])), 0)
})

test('U-FEFO-08: elegir B con A vendible y disponible → cambio de lote, sugerido A', () => {
    const a = lote(1, { vencimiento: '2026-09-30' })
    const b = lote(2, { vencimiento: '2027-09-30' })
    assert.deepEqual(esCambioDeLote(2, [a, b], 1, SIN_RESERVA, CTX), { cambio: true, loteSugeridoId: 1 })
    assert.deepEqual(esCambioDeLote(1, [a, b], 1, SIN_RESERVA, CTX), { cambio: false, loteSugeridoId: null })
    // El genérico sin vencimiento cuenta como infinito.
    const sinVto = lote(3, { vencimiento: null })
    assert.deepEqual(esCambioDeLote(3, [a, sinVto], 1, SIN_RESERVA, CTX), { cambio: true, loteSugeridoId: 1 })
})

test('U-FEFO-09: mismo vencimiento no es cambio; A sin disponible para la presentación tampoco', () => {
    const a = lote(1, { vencimiento: '2026-09-30' })
    const b = lote(2, { vencimiento: '2026-09-30' })
    assert.deepEqual(esCambioDeLote(2, [a, b], 1, SIN_RESERVA, CTX), { cambio: false, loteSugeridoId: null })
    const chico = lote(3, { saldo: 15, vencimiento: '2026-08-31' })
    const grande = lote(4, { saldo: 100, vencimiento: '2027-08-31' })
    assert.deepEqual(esCambioDeLote(4, [chico, grande], 20, SIN_RESERVA, CTX), { cambio: false, loteSugeridoId: null })
    assert.deepEqual(esCambioDeLote(4, [chico, grande], 10, SIN_RESERVA, CTX).cambio, true)
    // Lo que la venta ya reservó en el lote anterior también cuenta.
    assert.deepEqual(esCambioDeLote(4, [chico, grande], 10, new Map([[3, 10]]), CTX).cambio, false)
    // Un lote anterior no vendible no obliga.
    const vencido = lote(5, { vencimiento: '2026-01-31' })
    assert.deepEqual(esCambioDeLote(4, [vencido, grande], 1, SIN_RESERVA, CTX).cambio, false)
})

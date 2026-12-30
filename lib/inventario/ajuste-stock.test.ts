// U-AJU: el ajuste de stock que arma la pantalla, antes de mandarlo.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LARGO_DETALLE, MOTIVOS_AJUSTE, planearAjuste } from './ajuste-stock.ts'
import type { MotivoAjuste } from './ajuste-stock.ts'
import { esquemaAjuste } from './movimientos.ts'

const planear = (motivo: MotivoAjuste, cantidad: string, saldo = 20, detalle = '') => planearAjuste({ motivo, cantidad, saldo, detalle })
const falta = (r: ReturnType<typeof planearAjuste>) => ('falta' in r ? r.falta : `sin error: ${JSON.stringify(r)}`)

test('U-AJU-01: al contar se escribe cuántas hay, y la diferencia la saca el sistema', () => {
    assert.deepEqual(planear('conteo', '18'), { tipo: 'ajuste_negativo', sentido: 'salida', cantidad: 2, queda: 18, motivo: 'Conteo de inventario' })
    assert.deepEqual(planear('conteo', '23'), { tipo: 'ajuste_positivo', sentido: 'entrada', cantidad: 3, queda: 23, motivo: 'Conteo de inventario' })
    // No quedaba ninguna, o apareció una caja de un lote que figuraba agotado.
    assert.deepEqual(planear('conteo', '0'), { tipo: 'ajuste_negativo', sentido: 'salida', cantidad: 20, queda: 0, motivo: 'Conteo de inventario' })
    assert.deepEqual(planear('conteo', '30', 0), { tipo: 'ajuste_positivo', sentido: 'entrada', cantidad: 30, queda: 30, motivo: 'Conteo de inventario' })
    assert.match(falta(planear('conteo', '20')), /ya figura con esa cantidad/i)
})

test('U-AJU-02: cada motivo dice si entra o sale, y queda escrito con su detalle', () => {
    assert.deepEqual(planear('rotura', '2'), { tipo: 'baja_retiro', sentido: 'salida', cantidad: 2, queda: 18, motivo: 'Rotura o daño' })
    assert.deepEqual(planear('faltante', '1', 20, '  no está en el estante '), { tipo: 'ajuste_negativo', sentido: 'salida', cantidad: 1, queda: 19, motivo: 'Faltante o pérdida: no está en el estante' })
    assert.deepEqual(planear('sobrante', '5'), { tipo: 'ajuste_positivo', sentido: 'entrada', cantidad: 5, queda: 25, motivo: 'Sobrante' })
    // «Otra» no dice nada sola.
    for (const motivo of ['otra_salida', 'otra_entrada'] as const) assert.match(falta(planear(motivo, '1')), /detalle/)
    assert.deepEqual(planear('otra_salida', '1', 20, 'muestra para el laboratorio'), { tipo: 'ajuste_negativo', sentido: 'salida', cantidad: 1, queda: 19, motivo: 'Otra salida: muestra para el laboratorio' })
    assert.deepEqual(planear('otra_entrada', '4', 20, 'canje del proveedor'), { tipo: 'ajuste_positivo', sentido: 'entrada', cantidad: 4, queda: 24, motivo: 'Otro ingreso: canje del proveedor' })
})

test('U-AJU-03: no salen más de las que tiene el lote, ni se ajusta cero', () => {
    assert.match(falta(planear('rotura', '21')), /no pueden salir más/i)
    assert.deepEqual(planear('rotura', '20'), { tipo: 'baja_retiro', sentido: 'salida', cantidad: 20, queda: 0, motivo: 'Rotura o daño' })
    assert.match(falta(planear('faltante', '1', 0)), /agotado/)
    for (const motivo of ['rotura', 'sobrante'] as const) assert.match(falta(planear(motivo, '0')), /mayor que cero/)
})

test('U-AJU-04: la cantidad es un entero: «1.000» no pasa por uno', () => {
    for (const mal of ['1.000', '1,5', '-3', '2e3', 'dos', '99999999999']) for (const motivo of ['conteo', 'sobrante'] as const) {
        assert.match(falta(planear(motivo, mal)), /número entero, sin puntos/, `${motivo} ${mal}`)
    }
    assert.match(falta(planear('conteo', ' ')), /contaste/)
    assert.match(falta(planear('rotura', '')), /cuántas salen/i)
    assert.match(falta(planear('sobrante', '')), /cuántas entran/i)
})

test('U-AJU-05: lo que arma siempre lo acepta el servidor, con el detalle más largo que deja escribir', () => {
    for (const { valor } of MOTIVOS_AJUSTE) {
        const plan = planear(valor, '3', 20, 'x'.repeat(LARGO_DETALLE))
        assert.ok('motivo' in plan, valor)
        assert.ok(plan.motivo.endsWith('x'.repeat(LARGO_DETALLE)), valor)
        const { tipo, cantidad, motivo } = plan
        assert.equal(esquemaAjuste.safeParse({ loteId: 1, tipo, cantidad, motivo, despuesDe: 0 }).success, true, valor)
    }
})

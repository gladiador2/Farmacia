import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CONDICIONES_VENTA, TEXTO_CONDICION } from './condiciones.ts'

test('U-CON-01: cada condición de venta tiene un solo nombre, el mismo en todas las pantallas', () => {
    assert.deepEqual(
        CONDICIONES_VENTA.map((c) => TEXTO_CONDICION[c]),
        ['Venta libre', 'Bajo receta', 'Receta archivada', 'Psicotrópico', 'Estupefaciente']
    )
})

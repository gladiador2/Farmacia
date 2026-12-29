import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cambiosDeDetalle } from './bitacora-texto.ts'

test('U-BIT-03: los cambios de la bitácora se leen con el valor anterior y el nuevo', () => {
    // articulo.editar los guarda en `cambios`; ajustes.cambiar, en el detalle directamente.
    assert.deepEqual(
        cambiosDeDetalle({
            sku: 'PARA-500',
            cambios: {
                'presentación Caja x 20: precio': { antes: 18000, despues: 25000 },
                'presentación Caja x 20: precioLista': { antes: null, despues: 27000 },
                activo: { antes: true, despues: false },
                principios: { antes: [], despues: ['Paracetamol 500 mg', 'Cafeína'] },
                'presentación Sobre x 2': { antes: null, despues: { nombre: 'Sobre x 2', factor: 2, precio: 2100, precioLista: null, codigosBarra: [], vendible: true } },
            },
        }),
        [
            { dato: 'presentación Caja x 20: precio', antes: '18.000', despues: '25.000' },
            { dato: 'presentación Caja x 20: precioLista', antes: 'vacío', despues: '27.000' },
            { dato: 'activo', antes: 'sí', despues: 'no' },
            { dato: 'principios', antes: 'vacío', despues: 'Paracetamol 500 mg, Cafeína' },
            { dato: 'presentación Sobre x 2', antes: 'vacío', despues: 'nombre Sobre x 2, factor 2, precio 2.100, vendible sí' },
        ]
    )
    assert.deepEqual(cambiosDeDetalle({ 'farmacia.autorizacionMinutos': { antes: 5, despues: 7 } }), [
        { dato: 'farmacia.autorizacionMinutos', antes: '5', despues: '7' },
    ])
    assert.deepEqual(cambiosDeDetalle({ sku: 'PARA-500', cambios: {} }), [])
})

test('U-BIT-04: lo que no es una lista de cambios se sigue mostrando como está', () => {
    for (const detalle of [null, undefined, 'texto', 3, [], {}, { motivo: 'Vencido' }, { ventaId: 4, total: 12000 }, { sku: 'PARA-500' }, { a: { antes: 1, despues: 2 }, motivo: 'x' }]) {
        assert.equal(cambiosDeDetalle(detalle), null, JSON.stringify(detalle))
    }
})

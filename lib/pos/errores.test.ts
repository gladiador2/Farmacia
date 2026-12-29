import { test } from 'node:test'
import assert from 'node:assert/strict'
import { traducirErrorPg } from './errores.ts'

function errorPg(codigo: string, constraint?: string) {
    return Object.assign(new Error('error de PostgreSQL'), { code: codigo, constraint })
}

test('traducirErrorPg: 23514 en lotes_saldo_no_negativo', () => {
    const e = traducirErrorPg(errorPg('23514', 'lotes_saldo_no_negativo'))
    assert.equal(e.codigo, 'STOCK_INSUFICIENTE')
})

test('traducirErrorPg: 23514 en venta_items_receta', () => {
    const e = traducirErrorPg(errorPg('23514', 'venta_items_receta'))
    assert.equal(e.codigo, 'RECETA_REQUERIDA')
})

test('traducirErrorPg: 55P03 y 40P01', () => {
    assert.equal(traducirErrorPg(errorPg('55P03')).codigo, 'CONFLICTO')
    assert.equal(traducirErrorPg(errorPg('40P01')).codigo, 'CONFLICTO')
})

test('traducirErrorPg: P0002', () => {
    const e = traducirErrorPg(errorPg('P0002'))
    assert.equal(e.codigo, 'NO_ENCONTRADO')
})

test('traducirErrorPg: un dato que la base no acepta es un dato inválido, no una falla del sistema', () => {
    for (const [codigo, dice] of [['22007', /fecha/], ['22008', /fecha/], ['22003', /número/], ['22P02', /formato/], ['22021', /caracteres/]] as const) {
        const e = traducirErrorPg(errorPg(codigo))
        assert.equal(e.codigo, 'VALIDACION', codigo)
        assert.match(e.message, dice)
    }
    // Una división por cero también es de la clase 22, pero es un error del programa: tiene que quedar en el registro.
    assert.equal(traducirErrorPg(errorPg('22012')).codigo, 'INTERNO')
})

test('traducirErrorPg: otro error', () => {
    assert.equal(traducirErrorPg(new Error('x')).codigo, 'INTERNO')
})

test('traducirErrorPg: trigger (23514 sin restricción), otra restricción y duplicado', () => {
    const trigger = Object.assign(new Error('Para cambiar el control…'), { code: '23514' })
    assert.equal(traducirErrorPg(trigger).codigo, 'ESTADO_NO_PERMITE')
    assert.equal(traducirErrorPg(trigger).message, 'Para cambiar el control…')
    assert.equal(traducirErrorPg(errorPg('23514', 'articulos_iva_coherente')).codigo, 'VALIDACION')
    assert.equal(traducirErrorPg(errorPg('23505', 'articulos_sku_unico')).codigo, 'CONFLICTO')
})

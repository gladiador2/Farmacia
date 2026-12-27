import { test } from 'node:test'
import assert from 'node:assert/strict'
import { escribirAjuste, escribirAjustes, leerAjustes } from './ajustes.ts'
import { ErrorPos } from './errores.ts'

test('escribirAjuste rechaza una clave desconocida', async () => {
    await assert.rejects(() => escribirAjuste('otra.clave', 1, 1), (e) => e instanceof ErrorPos && e.codigo === 'VALIDACION')
})

test('escribirAjuste rechaza un valor fuera de rango', async () => {
    await assert.rejects(() => escribirAjuste('ventas.descuentoMaximoPorcentaje', 150, 1), (e) => e instanceof ErrorPos && e.codigo === 'VALIDACION')
})

test('escribirAjuste rechaza alertas que no son decrecientes', async () => {
    await assert.rejects(() => escribirAjuste('farmacia.alertasVencimientoDias', [30, 60, 90], 1), (e) => e instanceof ErrorPos && e.codigo === 'VALIDACION')
})

test('escribirAjuste guarda textos y listas como JSON y leerAjustes los devuelve', async () => {
    const { crearUsuarioConRol } = await import('./pruebas/fixtures.ts')
    const admin = await crearUsuarioConRol('administrador')
    await escribirAjuste('comprobantes.impresionFactura', 'ticket', admin.id)
    await escribirAjuste('farmacia.alertasVencimientoDias', [120, 60, 15], admin.id)
    const a = await leerAjustes()
    assert.equal(a['comprobantes.impresionFactura'], 'ticket')
    assert.deepEqual(a['farmacia.alertasVencimientoDias'], [120, 60, 15])
    await escribirAjuste('comprobantes.impresionFactura', 'kude_pdf', admin.id)
    await escribirAjuste('farmacia.alertasVencimientoDias', [90, 60, 30], admin.id)
})

test('escribirAjustes no guarda nada si una de las claves es inválida', async () => {
    const { crearUsuarioConRol } = await import('./pruebas/fixtures.ts')
    const admin = await crearUsuarioConRol('administrador')
    const antes = await leerAjustes()
    await assert.rejects(
        () => escribirAjustes({ 'farmacia.recetaValidezDias': 45, 'sesion.inactividadMinutos': 0 }, admin.id),
        (e) => e instanceof ErrorPos && e.codigo === 'VALIDACION'
    )
    assert.deepEqual(await leerAjustes(), antes)
    await escribirAjustes({ 'farmacia.recetaValidezDias': 45, 'sesion.inactividadMinutos': 20 }, admin.id)
    const despues = await leerAjustes()
    assert.equal(despues['farmacia.recetaValidezDias'], 45)
    assert.equal(despues['sesion.inactividadMinutos'], 20)
    await escribirAjustes({ 'farmacia.recetaValidezDias': antes['farmacia.recetaValidezDias'], 'sesion.inactividadMinutos': antes['sesion.inactividadMinutos'] }, admin.id)
})

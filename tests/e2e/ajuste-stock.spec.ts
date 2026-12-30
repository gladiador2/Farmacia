// E2E-AJS: ajustar el stock desde el kardex. Al contar se escribe cuántas hay; un reintento no ajusta dos veces, y si el
// lote se vendió mientras se contaba, la pantalla avisa y trae lo que tiene ahora.
import type { Locator, Page } from '@playwright/test'
import { consultarBase, crearArticulo, entrar, expect, menu, perderRespuesta, saldoLote, test, usuario } from './utils.ts'

const AJUSTES = '**/api/inventario/ajustes'

const ajustesDe = async (loteId: number) =>
    consultarBase<{ tipo: string; cantidad: number; motivo: string; usuario_id: number }>(
        "SELECT m.tipo, m.cantidad, m.motivo, m.usuario_id FROM pos.movimientos_stock m WHERE m.lote_id = $1 AND m.tipo <> 'apertura' ORDER BY m.id", [loteId]
    )

/** Abre «Ajustar stock» desde el kardex y elige el producto. */
async function abrirAjuste(page: Page, nombre: string): Promise<Locator> {
    await menu(page, 'Kardex').click()
    await page.getByRole('button', { name: 'Ajustar stock' }).click()
    const d = page.getByRole('dialog', { name: 'Ajustar stock' })
    await d.getByLabel('Producto').fill(nombre)
    await d.getByRole('button', { name: nombre }).click()
    return d
}

test('E2E-AJS-01: después de un conteo se escribe cuántas hay y el kardex muestra la diferencia', async ({ page }) => {
    const nombre = 'E2E Ajuste Conteo'
    const { lotes } = await crearArticulo({
        sku: 'E2E-AJS-1', nombre, precio: 1000,
        lotes: [{ numero: 'AJS-A', diasVencimiento: 200, saldo: 20 }, { numero: 'AJS-B', diasVencimiento: 400, saldo: 8 }],
    })
    const u = await entrar(page, 'regente')
    const d = await abrirAjuste(page, nombre)
    const registrar = d.getByRole('button', { name: 'Registrar ajuste' })
    // Con más de un lote hay que elegirlo: el primero no puede quedar puesto por descuido.
    await expect(registrar).toBeDisabled()
    await d.getByLabel('Lote').selectOption({ label: await d.getByRole('option', { name: /AJS-A/ }).innerText() })
    await d.getByLabel('Motivo').selectOption('Conteo de inventario')
    await d.getByLabel('Cantidad contada').fill('20')
    await expect(d).toContainText('no hay nada que ajustar')
    await expect(registrar).toBeDisabled()
    await d.getByLabel('Cantidad contada').fill('18')
    await expect(d.getByRole('status')).toContainText('Salen 2 unidades')
    await expect(d.getByRole('status')).toContainText('de 20 a 18')
    await registrar.click()

    await expect(d).toBeHidden()
    await expect(page.getByRole('status')).toContainText('El lote AJS-A de E2E Ajuste Conteo quedó con 18 unidades')
    const fila = page.getByRole('row').filter({ hasText: nombre }).first()
    await expect(fila).toContainText('Salida')
    await expect(fila).toContainText('Ajuste de stock')
    await expect(fila).toContainText('Conteo de inventario')
    await expect(fila).toContainText('−2')
    expect(await ajustesDe(lotes['AJS-A'])).toEqual([{ tipo: 'ajuste_negativo', cantidad: -2, motivo: 'Conteo de inventario', usuario_id: u.id }])
    expect([await saldoLote(lotes['AJS-A']), await saldoLote(lotes['AJS-B'])]).toEqual([18, 8])
})

test('E2E-AJS-02: se pierde la respuesta del ajuste y repetirlo no lo hace dos veces', async ({ page }) => {
    const nombre = 'E2E Ajuste Reintento'
    const { lotes: { 'AJS-R': lote } } = await crearArticulo({ sku: 'E2E-AJS-2', nombre, precio: 1000, lotes: [{ numero: 'AJS-R', diasVencimiento: 200, saldo: 12 }] })
    await entrar(page, 'regente')
    const d = await abrirAjuste(page, nombre)
    await d.getByLabel('Motivo').selectOption('Rotura o daño')
    await d.getByLabel('Cantidad que sale').fill('3')
    await d.getByLabel(/^Detalle/).fill('se cayó la caja')
    await perderRespuesta(page, AJUSTES)
    const registrar = d.getByRole('button', { name: 'Registrar ajuste' })
    await registrar.click()
    await expect(d.getByRole('alert')).toContainText('puede que el ajuste ya esté hecho')
    expect(await saldoLote(lote), 'el servidor ya lo había hecho').toBe(9)

    await registrar.click()
    await expect(d).toBeHidden()
    await expect(page.getByRole('status')).toContainText('ya estaba hecho')
    expect(await ajustesDe(lote)).toEqual([{ tipo: 'baja_retiro', cantidad: -3, motivo: 'Rotura o daño: se cayó la caja', usuario_id: usuario('regente').id }])
    expect(await saldoLote(lote)).toBe(9)
})

test('E2E-AJS-03: si el lote se vendió mientras se contaba, avisa y rehace la cuenta con lo que hay', async ({ page }) => {
    const nombre = 'E2E Ajuste Vendido'
    const { lotes: { 'AJS-V': lote } } = await crearArticulo({ sku: 'E2E-AJS-3', nombre, precio: 1000, lotes: [{ numero: 'AJS-V', diasVencimiento: 200, saldo: 20 }] })
    await entrar(page, 'regente')
    const d = await abrirAjuste(page, nombre)
    await d.getByLabel('Motivo').selectOption('Conteo de inventario')
    await d.getByLabel('Cantidad contada').fill('19')
    await consultarBase("SELECT pos.registrar_movimiento('venta', $1, -4, $2)", [lote, usuario('cajero').id])
    const registrar = d.getByRole('button', { name: 'Registrar ajuste' })
    await registrar.click()
    await expect(d.getByRole('alert')).toContainText('ahora tiene 16 unidades')
    expect(await saldoLote(lote), 'no se ajustó nada').toBe(16)
    // Los 19 se contaron antes de esa venta: hay que volver a contar.
    await expect(d.getByRole('status')).toContainText('Ahora tiene 16 unidades. Escribí cuántas contaste.')
    await expect(d.getByLabel('Cantidad contada')).toHaveValue('')
    await expect(registrar).toBeDisabled()
    await d.getByLabel('Cantidad contada').fill('15')
    await expect(d.getByRole('status')).toContainText('de 16 a 15')
    await registrar.click()
    await expect(d).toBeHidden()
    expect(await saldoLote(lote)).toBe(15)
})

test('E2E-AJS-04: solo lo ve quien puede ajustar', async ({ page }) => {
    await entrar(page, 'auxiliar')
    await menu(page, 'Kardex').click()
    await expect(page.getByLabel('Buscar en el kardex')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Ajustar stock' })).toHaveCount(0)
})

// El historial: la venta se encuentra con lo que trae el cliente (número de factura, RUC o cédula, CDC), lo anulado no se
// confunde con lo vigente y el ticket reimpreso lo dice.
import { abrirVenta, agregar, cerrarResultado, cobrar, contraste, crearArticulo, entrar, esperarFacturaAprobada, expect, menu, test, ventaApi } from './utils.ts'

test('E2E-HIS-01: buscar por factura, cédula y CDC; una venta anulada se ve y se reimprime como anulada', async ({ page }) => {
    test.setTimeout(120_000)
    const nombre = 'E2E Historial'
    await crearArticulo({ sku: 'E2E-HIS', nombre, precio: 7000, lotes: [{ numero: 'HIS-1', diasVencimiento: 300, saldo: 9 }] })
    await entrar(page, 'regente')
    await agregar(page, nombre, nombre, 'Unidad')
    const vigente = await cobrar(page)
    await cerrarResultado(page)
    await agregar(page, nombre, nombre, 'Unidad')
    const id = await cobrar(page, { ci: '3987654', nombre: 'Clienta E2E Historial' })
    await cerrarResultado(page)
    await esperarFacturaAprobada(page.request, id)
    const { documento } = await ventaApi(page.request, id)
    if (!documento) throw new Error('La venta no tiene factura')

    await menu(page, 'Ventas').click()
    const buscar = page.getByLabel('Buscar ventas')
    const fila = page.getByRole('row').filter({ hasText: 'Clienta E2E Historial' })
    for (const texto of [documento.numero, documento.numero.slice(-7), '3.987.654', documento.cdc.replace(/(.{4})/g, '$1 ').trim()]) {
        await buscar.fill('nada que coincida')
        await expect(page.getByText('No hay ventas con estos filtros.')).toBeVisible()
        await buscar.fill(texto)
        await expect(fila, `buscando «${texto}»`).toBeVisible()
    }
    await buscar.fill('')

    const detalle = await abrirVenta(page, id)
    const anular = detalle.getByRole('button', { name: 'Anular' })
    expect(await contraste(anular), 'texto claro sobre el botón principal').toBeGreaterThanOrEqual(4.5)
    await anular.click()
    const dialogo = page.getByRole('dialog', { name: 'Anular venta' })
    await dialogo.getByLabel('MOTIVO (5 A 500 CARACTERES)').fill('Prueba E2E: la clienta desistió')
    expect(await contraste(dialogo.getByRole('button', { name: 'Confirmar anulación' }))).toBeGreaterThanOrEqual(4.5)
    await dialogo.getByRole('button', { name: 'Confirmar anulación' }).click()
    await expect(dialogo).toBeHidden({ timeout: 30_000 })
    await expect.poll(async () => (await ventaApi(page.request, id)).estado, { timeout: 60_000, intervals: [500, 1000, 2000] }).toBe('anulada')
    await detalle.getByRole('button', { name: 'Actualizar' }).click()
    await expect(detalle.getByText('Anulada', { exact: true })).toBeVisible()

    await detalle.getByRole('button', { name: 'Reimprimir ticket' }).click()
    await expect(page.getByLabel('Vista previa del ticket')).toContainText('ANULADA')
    await page.getByRole('dialog', { name: `Ticket de la venta N° ${id}` }).getByRole('button', { name: 'Cerrar' }).first().click()
    await detalle.getByRole('button', { name: 'Cerrar' }).first().click()

    // El estado se distingue por el color, no solo por la palabra.
    await page.getByRole('button', { name: 'Actualizar' }).click()
    const filaDe = (venta: number) => page.getByRole('row').filter({ has: page.getByText(`N° ${venta}`, { exact: true }) })
    const color = (venta: number, texto: string) => filaDe(venta).getByText(texto, { exact: true }).evaluate((e) => getComputedStyle(e).color)
    expect(await color(id, 'Anulada')).not.toBe(await color(vigente, 'Confirmada'))
})

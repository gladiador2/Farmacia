// E2E-ANU-01 (SPEC 10.4): anular una venta interna repone el stock; una devolución parcial de una venta con factura
// emite la nota de crédito (aprobada por el simulador) y devuelve el stock al lote original; devolver de más bloquea.
// La hace el regente (tiene ventas.crear, ventas.anular y devoluciones.crear).
import {
    abrirVenta, agregar, apiComo, cerrarResultado, cobrar, consultarBase, crearArticulo, datoDe, entrar, esperarFacturaAprobada,
    expect, saldoLote, test, ventaApi,
} from './utils.ts'

test('E2E-ANU-01a: anular una venta sin factura devuelve el stock a cada lote', async ({ page }) => {
    const nombre = 'E2E Anulación interna'
    const art = await crearArticulo({
        sku: 'E2E-ANU', nombre, precio: 4000,
        lotes: [{ numero: 'AN-1', diasVencimiento: 120, saldo: 2 }, { numero: 'AN-2', diasVencimiento: 300, saldo: 10 }],
    })
    // Venta interna: sin factura electrónica mientras dura la prueba.
    const admin = await apiComo('administrador')
    let id = 0
    try {
        await datoDe(await admin.put('/api/ajustes', { data: { 'ventas.emitirFactura': false } }))
        await entrar(page, 'regente')
        await agregar(page, nombre, nombre, 'Unidad', 3)
        await expect(page.getByText('2 líneas')).toBeVisible()
        id = await cobrar(page)
        await expect(page.getByRole('dialog', { name: 'Comprobante interno' })).toBeVisible()
        await cerrarResultado(page)
    } finally {
        await datoDe(await admin.put('/api/ajustes', { data: { 'ventas.emitirFactura': true } }))
        await admin.dispose()
    }
    expect(await saldoLote(art.lotes['AN-1'])).toBe(0)
    expect(await saldoLote(art.lotes['AN-2'])).toBe(9)

    const detalle = await abrirVenta(page, id)
    await expect(detalle).toContainText('Sin factura electrónica')
    await detalle.getByRole('button', { name: 'Anular' }).click()
    const anular = page.getByRole('dialog', { name: 'Anular venta' })
    await anular.getByLabel('MOTIVO (5 A 500 CARACTERES)').fill('Prueba E2E: el cliente desistió')
    await anular.getByRole('button', { name: 'Confirmar anulación' }).click()
    await expect(anular).toBeHidden()
    await expect(detalle.getByRole('status')).toHaveText('Venta anulada: el stock volvió a cada lote.')
    await expect(detalle).toContainText('Anulada')
    await expect(detalle.getByRole('button', { name: 'Anular' })).toBeDisabled()

    expect(await saldoLote(art.lotes['AN-1'])).toBe(2)
    expect(await saldoLote(art.lotes['AN-2'])).toBe(10)
})

test('E2E-ANU-01b: devolución parcial con nota de crédito al lote original; devolver de más bloquea', async ({ page }) => {
    test.setTimeout(120_000)
    const nombre = 'E2E Devolución'
    const art = await crearArticulo({
        sku: 'E2E-DEV', nombre, precio: 6000,
        lotes: [{ numero: 'DV-1', diasVencimiento: 120, saldo: 3 }, { numero: 'DV-2', diasVencimiento: 300, saldo: 10 }],
    })
    await entrar(page, 'regente')
    await agregar(page, nombre, nombre, 'Unidad', 3)
    const id = await cobrar(page, { ci: '4567890', nombre: 'Cliente E2E Devolución' })
    await cerrarResultado(page)
    expect(await saldoLote(art.lotes['DV-1'])).toBe(0)
    await esperarFacturaAprobada(page.request, id)

    const detalle = await abrirVenta(page, id)
    await expect(detalle).toContainText(/Aprobad/i)
    await detalle.getByRole('button', { name: 'Devolver' }).click()
    const dev = page.getByRole('dialog', { name: 'Devolución' })
    const cantidad = dev.getByRole('spinbutton')
    // La interfaz no deja pedir más de lo vendido.
    await cantidad.fill('7')
    await expect(cantidad).toHaveValue('3')
    await cantidad.fill('1')
    await dev.getByLabel('Motivo (queda en la bitácora)').fill('El cliente devuelve una caja cerrada')
    await dev.getByRole('button', { name: 'Registrar devolución' }).click()
    await expect(dev).toBeHidden({ timeout: 30_000 })
    await expect(detalle.getByRole('status')).toContainText('confirmada: el stock volvió a cada lote')
    await expect(detalle.getByRole('row').filter({ hasText: 'DV-1' }).getByRole('cell').nth(3)).toHaveText('1')

    // La unidad vuelve al mismo lote del que salió (DV-1), no al FEFO de hoy (DV-2).
    expect(await saldoLote(art.lotes['DV-1'])).toBe(1)
    expect(await saldoLote(art.lotes['DV-2'])).toBe(10)

    // Nota de crédito aprobada por SIFEN (simulado).
    await expect.poll(async () => {
        const [f] = await consultarBase<{ estado: string | null }>(
            `SELECT d.estado FROM pos.devoluciones v LEFT JOIN sifen.documentos d ON d.id = v.documento_nc_id
             WHERE v.venta_id = $1 AND v.estado = 'confirmada'`,
            [id]
        )
        return f?.estado ?? null
    }, { timeout: 60_000, intervals: [500, 1000, 2000] }).toBe('aprobado')

    // Devolver de más (quedan 2): el servidor lo rechaza aunque se salte la interfaz.
    const venta = await ventaApi(page.request, id)
    const item = venta.items[0]
    expect(item.cantidad - item.devuelto).toBe(2)
    const r = await page.request.post(`/api/ventas/${id}/devoluciones`, {
        data: { items: [{ ventaItemId: item.id, cantidad: 3 }], motivoSifen: 2, motivo: 'Intento de devolver de más' },
    })
    expect(r.status()).toBe(400)
    expect(await r.json()).toMatchObject({ ok: false, error: { codigo: 'VALIDACION' } })
    expect(await saldoLote(art.lotes['DV-1'])).toBe(1)
})

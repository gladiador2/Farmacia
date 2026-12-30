// El total de la factura baja al múltiplo de 50 Gs. (Resolución SEDECO 347/2014). E2E-RED-01: la caja cobra ese mismo
// total, con el redondeo a la vista, y la devolución lo devuelve igual. E2E-RED-02: si el ajuste cambia con la venta
// abierta, la pantalla trae el total nuevo en lugar de quedar trabada.
import {
    abrirCobro, abrirVenta, agregar, apiComo, cerrarResultado, cobrar, crearArticulo, datoDe, entrar, esperarFacturaAprobada,
    expect, test, ventaApi,
} from './utils.ts'
import type { ConfiguracionCompleta } from '../../lib/sifen/domain/contratos.ts'

test('E2E-RED-01: la caja cobra el total redondeado de la factura y la devolución lo devuelve igual', async ({ page }) => {
    test.setTimeout(120_000)
    const nombre = 'E2E Redondeo'
    await crearArticulo({ sku: 'E2E-RED-A', nombre, precio: 1030, lotes: [{ numero: 'RED-A', diasVencimiento: 300, saldo: 9 }] })
    await entrar(page, 'regente')
    await agregar(page, nombre, nombre, 'Unidad')
    await expect(page.getByText('− Gs. 30', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Cobrar/ })).toContainText('Gs. 1.000')
    const id = await cobrar(page, { ci: '4567890', nombre: 'Cliente E2E Redondeo' })
    await cerrarResultado(page)
    await esperarFacturaAprobada(page.request, id)

    const detalle = await abrirVenta(page, id)
    await expect(detalle.getByText('Redondeo', { exact: true })).toBeVisible()
    await expect(detalle.getByText('− Gs. 30', { exact: true })).toBeVisible()
    await detalle.getByRole('button', { name: 'Devolver' }).click()
    const dev = page.getByRole('dialog', { name: 'Devolución' })
    await dev.getByRole('button', { name: 'Devolver todo' }).click()
    await expect(dev).toContainText('Importe estimado: Gs. 1.000')
    await dev.getByLabel('Motivo (queda en la bitácora)').fill('El cliente devuelve la caja cerrada')
    await dev.getByRole('button', { name: 'Registrar devolución' }).click()
    await expect(dev).toBeHidden({ timeout: 30_000 })
    await expect(detalle.getByRole('row').filter({ hasText: 'El cliente devuelve la caja cerrada' }).getByRole('cell').nth(3)).toHaveText('1.000')
})

test('E2E-RED-02: si el redondeo cambia con la venta abierta, se ve el total nuevo y se puede cobrar', async ({ page }) => {
    const nombre = 'E2E Redondeo apagado'
    await crearArticulo({ sku: 'E2E-RED-B', nombre, precio: 1030, lotes: [{ numero: 'RED-B', diasVencimiento: 300, saldo: 9 }] })
    await entrar(page, 'cajero')
    await agregar(page, nombre, nombre, 'Unidad')
    const botonCobrar = page.getByRole('button', { name: /^Cobrar/ })
    await expect(botonCobrar).toContainText('Gs. 1.000')

    const admin = await apiComo('administrador')
    const { emision } = await datoDe<ConfiguracionCompleta>(await admin.get('/api/sifen/configuracion'))
    try {
        await datoDe(await admin.put('/api/sifen/configuracion/emision', { data: { ...emision, redondeoSedeco: false } }))
        const cobro = await abrirCobro(page)
        await cobro.getByRole('button', { name: 'Confirmar cobro' }).click()
        await expect(cobro).toBeHidden()
        await expect(page.getByRole('status')).toContainText('El total de la venta cambió')
        await expect(botonCobrar).toContainText('Gs. 1.030')
        const id = await cobrar(page)
        expect(await ventaApi(page.request, id)).toMatchObject({ total: 1030, redondeo: 0 })
    } finally {
        await datoDe(await admin.put('/api/sifen/configuracion/emision', { data: emision }))
        await admin.dispose()
    }
})

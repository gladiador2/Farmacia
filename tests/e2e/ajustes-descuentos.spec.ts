// Ajustes del POS y descuentos en la venta (pendientes después de T54):
// E2E-AJU-01: el administrador cambia un ajuste desde la pantalla, queda en la bitácora; el orden de las alertas se
// valida; el cajero no tiene la pantalla ni la API.
// E2E-DES-01: el regente (ventas.descuento) pone un descuento dentro del tope; el de más se rechaza; la venta y la
// factura aprobada llevan el descuento. El cajero no ve el botón.
import {
    agregar, apiComo, cerrarResultado, cobrar, consultarBase, crearArticulo, datoDe, entrar, esperarFacturaAprobada, expect,
    menu, otroNavegador, test,
} from './utils.ts'

const AUTORIZACION = 'farmacia.autorizacionMinutos'

test('E2E-AJU-01: pantalla de ajustes del POS', async ({ page }) => {
    const admin = await apiComo('administrador')
    const antes = (await datoDe<Record<string, unknown>>(await admin.get('/api/ajustes')))[AUTORIZACION]
    try {
        await entrar(page, 'administrador')
        await menu(page, 'Ajustes del POS').click()
        await expect(page.getByRole('heading', { name: 'Ajustes del POS' })).toBeVisible()
        await expect(page.getByRole('group', { name: 'Ingreso y sesión' })).toBeVisible()

        const vigencia = page.getByLabel('Vigencia de una autorización del regente (minutos)')
        await expect(vigencia).toHaveValue(String(antes))
        await vigencia.fill('7')
        await page.getByRole('button', { name: 'Guardar ajustes' }).click()
        await expect(page.getByRole('status')).toHaveText('Ajustes guardados')
        expect((await datoDe<Record<string, unknown>>(await admin.get('/api/ajustes')))[AUTORIZACION]).toBe(7)
        const [bitacora] = await consultarBase<{ detalle: Record<string, { antes: unknown; despues: unknown }> }>(
            "SELECT detalle FROM pos.bitacora WHERE accion = 'ajustes.cambiar' ORDER BY id DESC LIMIT 1",
        )
        expect(bitacora?.detalle[AUTORIZACION]).toEqual({ antes, despues: 7 })

        // Alertas fuera de orden: no se manda nada.
        await page.getByLabel('Alerta de vencimiento: aviso (días)').fill('20')
        await page.getByRole('button', { name: 'Guardar ajustes' }).click()
        await expect(page.getByRole('alert').filter({ hasText: 'de mayor a menor' })).toBeVisible()
        expect((await datoDe<Record<string, unknown>>(await admin.get('/api/ajustes')))['farmacia.alertasVencimientoDias']).toEqual([90, 60, 30])

        const cajero = await apiComo('cajero')
        expect((await cajero.put('/api/ajustes', { data: { [AUTORIZACION]: 9 } })).status()).toBe(403)
        await cajero.dispose()
    } finally {
        await datoDe(await admin.put('/api/ajustes', { data: { [AUTORIZACION]: antes } }))
        await admin.dispose()
    }
})

test('E2E-DES-01: descuento por línea con tope, en la venta y en la factura', async ({ page, browser }) => {
    const nombre = 'E2E Descuento'
    await crearArticulo({ sku: 'E2E-DESC', nombre, precio: 10000, lotes: [{ numero: 'DS-1', diasVencimiento: 200, saldo: 20 }] })

    // El cajero no tiene ventas.descuento: no ve el botón ni la pantalla de ajustes.
    const otro = await otroNavegador(browser, 'cajero')
    const paginaCajero = await otro.newPage()
    await entrar(paginaCajero, 'cajero')
    await agregar(paginaCajero, nombre, nombre, 'Unidad')
    await expect(paginaCajero.getByText('1 línea', { exact: true })).toBeVisible()
    await expect(paginaCajero.getByRole('button', { name: `Descuento de ${nombre}` })).toHaveCount(0)
    await expect(menu(paginaCajero, 'Ajustes del POS')).toHaveCount(0)
    await otro.close()

    await entrar(page, 'regente')
    await agregar(page, nombre, nombre, 'Unidad', 2)
    const boton = page.getByRole('button', { name: `Descuento de ${nombre}` })

    // Tope por defecto: 10 % de Gs. 10.000 = Gs. 1.000 por unidad.
    page.once('dialog', (d) => void d.accept('1500'))
    await boton.click()
    await expect(page.getByRole('status')).toContainText('El descuento máximo es el 10 % del precio (Gs. 1000 por unidad)')
    await expect(page.getByText(/Descuento Gs\./)).toHaveCount(0)

    page.once('dialog', (d) => void d.accept('500'))
    await boton.click()
    await expect(page.getByText('Descuento Gs. 500 c/u')).toBeVisible()
    await expect(page.getByRole('button', { name: /^Cobrar/ })).toContainText('19.000')

    const id = await cobrar(page, { ci: '4567890', nombre: 'Cliente Descuento' })
    await cerrarResultado(page)
    const [venta] = await consultarBase<{ total: number; descuento_total: number }>('SELECT total, descuento_total FROM pos.ventas WHERE id = $1', [id])
    expect([venta?.total, venta?.descuento_total]).toEqual([19000, 1000])
    const [item] = await consultarBase<{ precio_unitario: number; descuento: number; total: number }>(
        'SELECT precio_unitario, descuento, total FROM pos.venta_items WHERE venta_id = $1', [id],
    )
    expect(item).toEqual({ precio_unitario: 10000, descuento: 500, total: 19000 })

    // La factura con el descuento por ítem la aprueba el simulador de SIFEN.
    const api = await apiComo('regente')
    try {
        await esperarFacturaAprobada(api, id)
    } finally {
        await api.dispose()
    }
})

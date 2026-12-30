// La pantalla de venta en el mostrador: el cliente a medias no se descarta, los códigos de barra con letras o cortos se
// encuentran, el botón del cobro entra en las pantallas comunes, se paga con más de un medio y el POS anda abierto por http
// desde otra PC de la red.
import {
    abrirCobro, abrirVenta, agregar, cerrarResultado, consultarBase, crearArticulo, dialogoCobro, entrar, esperarFacturaAprobada, expect, test, ventaRegistrada,
} from './utils.ts'

test('E2E-CLI-01: un RUC sin nombre no se descarta: el cobro dice qué falta y no vende', async ({ page }) => {
    const nombre = 'E2E Cliente a medias'
    const art = await crearArticulo({ sku: 'E2E-CLI', nombre, precio: 5000, lotes: [{ numero: 'CLI-1', diasVencimiento: 300, saldo: 5 }] })
    const ventas = async () => (await consultarBase<{ n: number }>('SELECT count(*)::int AS n FROM pos.venta_items WHERE articulo_id = $1', [art.id]))[0].n
    await entrar(page, 'cajero')
    await agregar(page, nombre, nombre, 'Unidad')
    const cobro = await abrirCobro(page)
    await cobro.getByLabel('Documento').selectOption('ruc')
    await cobro.getByLabel('Número', { exact: true }).fill('80069563-1')
    await cobro.getByRole('button', { name: 'Confirmar cobro' }).click()
    await expect(cobro.getByRole('alert')).toHaveText(/^Falta el nombre o razón social del cliente/)
    expect(await ventas()).toBe(0)

    await cobro.getByLabel('Nombre o razón social').fill('Comercial E2E SA')
    await cobro.getByRole('button', { name: 'Confirmar cobro' }).click()
    const id = await ventaRegistrada(page)
    const [v] = await consultarBase<{ cliente: unknown }>('SELECT cliente FROM pos.ventas WHERE id = $1', [id])
    expect(v.cliente).toEqual({ ruc: '80069563-1', nombre: 'Comercial E2E SA' })
})

test('E2E-BAR-01: Enter encuentra cualquier código de barras que se pueda guardar, y la ✕ se ve sin mouse', async ({ page }) => {
    const nombre = 'E2E Códigos raros'
    const art = await crearArticulo({ sku: 'E2E-BAR', nombre, precio: 2000, lotes: [{ numero: 'BAR-1', diasVencimiento: 300, saldo: 9 }] })
    for (const codigo of ['QA7840000001', '12345']) await consultarBase('INSERT INTO pos.codigos_barra (codigo, presentacion_id) VALUES ($1, $2)', [codigo, art.presentacionId])
    await entrar(page, 'cajero')
    const buscador = page.getByLabel('Buscar producto')
    const quitar = page.getByRole('button', { name: `Quitar ${nombre}` })
    await buscador.fill('QA7840000001')
    await buscador.press('Enter')
    await expect(page.getByText('1 línea', { exact: true })).toBeVisible()
    await expect(quitar).toBeVisible()
    await expect(buscador).toHaveValue('')
    await buscador.fill('12345')
    await buscador.press('Enter')
    await expect(page.getByRole('button', { name: 'Aumentar cantidad' }).locator('xpath=preceding-sibling::span')).toHaveText('2')

    await buscador.fill('99999')
    await buscador.press('Enter')
    const aviso = page.getByRole('status')
    await expect(aviso).toContainText('Ningún producto tiene el código 99999')
    // No salió bien: no lleva el tilde.
    await expect(aviso.locator('svg.lucide-check')).toHaveCount(0)
    await expect(aviso.locator('svg.lucide-triangle-alert')).toBeVisible()
    await quitar.click()
    await expect(page.getByText('Tu venta comienza aquí')).toBeVisible()
})

test('E2E-COB-01: el botón y los datos del cliente se ven enteros en 1366×768 y en 1024×768, también con un error', async ({ page }) => {
    const nombre = 'E2E Cobro a la vista'
    await crearArticulo({ sku: 'E2E-COB', nombre, precio: 5000, condicionVenta: 'bajo_receta', lotes: [{ numero: 'COB-1', diasVencimiento: 300, saldo: 5 }] })
    await entrar(page, 'cajero')
    for (const [ancho, alto] of [[1366, 768], [1024, 768]]) {
        await page.setViewportSize({ width: ancho, height: alto })
        if (await page.getByRole('button', { name: `Quitar ${nombre}` }).count() === 0) await agregar(page, nombre, nombre, 'Unidad')
        const cobro = await abrirCobro(page)
        const confirmar = cobro.getByRole('button', { name: 'Confirmar cobro' })
        await expect(confirmar, `${ancho}×${alto}`).toBeInViewport({ ratio: 1 })
        await cobro.getByLabel('Nombre o razón social').fill('Sin documento')
        await confirmar.click()
        await expect(cobro.getByRole('alert')).toBeInViewport({ ratio: 1 })
        await expect(confirmar).toBeInViewport({ ratio: 1 })
        // El error habla de estos campos: no pueden quedar más abajo, sin que se note.
        for (const campo of [/^Documento/, /^Número/, /^Nombre o razón social/]) await expect(cobro.getByLabel(campo), `${campo} en ${ancho}×${alto}`).toBeInViewport({ ratio: 1 })
        await cobro.getByRole('button', { name: 'Cerrar' }).click()
        await expect(dialogoCobro(page)).toBeHidden()
    }
})

test('E2E-PAG-01: una venta pagada con dos medios: el efectivo paga el resto y da el vuelto, y el historial muestra los dos', async ({ page }) => {
    test.setTimeout(90_000)
    const nombre = 'E2E Dos medios'
    await crearArticulo({ sku: 'E2E-PAG', nombre, precio: 25000, lotes: [{ numero: 'PAG-1', diasVencimiento: 300, saldo: 9 }] })
    await entrar(page, 'cajero')
    await agregar(page, nombre, nombre, 'Unidad', 4)
    const cobro = await abrirCobro(page)
    const confirmar = cobro.getByRole('button', { name: 'Confirmar cobro' })
    const valor = (renglon: string) => cobro.getByText(renglon, { exact: true }).locator('xpath=following-sibling::b')
    await cobro.getByRole('button', { name: 'Agregar otro medio de pago' }).click()
    const otro = cobro.getByRole('group', { name: 'Otro medio de pago 1' })
    await confirmar.click()
    await expect(cobro.getByRole('alert')).toHaveText('Falta el monto de Tarjeta de débito')
    await otro.getByLabel('Monto en Gs.').fill('100000')
    await confirmar.click()
    await expect(cobro.getByRole('alert')).toContainText('ya cubren el total')

    await otro.getByLabel('Medio', { exact: true }).selectOption('transferencia')
    await otro.getByLabel('Monto en Gs.').fill('60000')
    await expect(valor('Efectivo paga el resto')).toHaveText('Gs. 40.000')
    await cobro.getByLabel('MONTO RECIBIDO').fill('30000')
    await confirmar.click()
    await expect(cobro.getByRole('alert')).toHaveText('Lo entregado no cubre la parte en efectivo (Gs. 40.000)')
    await cobro.getByLabel('MONTO RECIBIDO').fill('50000')
    await expect(valor('Vuelto')).toHaveText('Gs. 10.000')
    await confirmar.click()
    const id = await ventaRegistrada(page)
    await cerrarResultado(page)

    expect(await consultarBase('SELECT tipo, monto, entregado, vuelto FROM pos.venta_pagos WHERE venta_id = $1 ORDER BY id', [id])).toEqual([
        { tipo: 'efectivo', monto: 40000, entregado: 50000, vuelto: 10000 },
        { tipo: 'transferencia', monto: 60000, entregado: null, vuelto: null },
    ])
    await esperarFacturaAprobada(page.request, id)
    const detalle = await abrirVenta(page, id)
    await expect(detalle).toContainText('Efectivo · vuelto Gs. 10.000')
    await expect(detalle).toContainText('Transferencia')
})

test('E2E-LAN-01: abierto por http desde otra PC de la red (sin https) también se puede cobrar', async ({ playwright, baseURL }, info) => {
    const nombre = 'E2E Desde otra PC'
    await crearArticulo({ sku: 'E2E-LAN', nombre, precio: 5000, lotes: [{ numero: 'LAN-1', diasVencimiento: 300, saldo: 5 }] })
    // El nombre apunta a esta misma PC, pero para Chrome es otra máquina por http: sin contexto seguro no hay crypto.randomUUID.
    const navegador = await playwright.chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP pos.farmacia.lan 127.0.0.1'] })
    try {
        const url = new URL(baseURL ?? '')
        const contexto = await navegador.newContext({
            baseURL: `http://pos.farmacia.lan:${url.port}`, locale: 'es-PY', timezoneId: 'America/Asuncion', extraHTTPHeaders: { 'x-forwarded-for': `e2e-${info.testId}-lan` },
        })
        const page = await contexto.newPage()
        await entrar(page, 'cajero')
        expect(await page.evaluate(() => window.isSecureContext)).toBe(false)
        await agregar(page, nombre, nombre, 'Unidad')
        const cobro = await abrirCobro(page)
        await cobro.getByRole('button', { name: 'Confirmar cobro' }).click()
        expect(await ventaRegistrada(page)).toBeGreaterThan(0)
        await cerrarResultado(page)
    } finally {
        await navegador.close()
    }
})

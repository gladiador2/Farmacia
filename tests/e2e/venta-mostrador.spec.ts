// La pantalla de venta en el mostrador: el cliente a medias no se descarta, los códigos de barra con letras o cortos se
// encuentran, el botón del cobro entra en las pantallas comunes y el POS anda abierto por http desde otra PC de la red.
import { abrirCobro, agregar, cerrarResultado, consultarBase, crearArticulo, dialogoCobro, entrar, expect, test, ventaRegistrada } from './utils.ts'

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
    await expect(page.getByText('1 líneas').or(page.getByText('1 línea', { exact: true }))).toBeVisible()
    await expect(quitar).toBeVisible()
    await expect(buscador).toHaveValue('')
    await buscador.fill('12345')
    await buscador.press('Enter')
    await expect(page.getByRole('button', { name: 'Aumentar cantidad' }).locator('xpath=preceding-sibling::span')).toHaveText('2')

    await buscador.fill('99999')
    await buscador.press('Enter')
    await expect(page.getByRole('status')).toContainText('Ningún producto tiene el código 99999')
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

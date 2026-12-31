// La pantalla de la terminal: recuerda cómo se ve la venta, la campana avisa solo si hay algo pendiente, Esc cierra el diálogo de
// arriba y no el de abajo, mientras carga no dice que no hay nada, y las páginas llevan las cabeceras de seguridad.
import { abrirCobro, abrirVenta, agregar, crearArticulo, demorar, dialogoResultado, entrar, expect, menu, test, ventaRegistrada } from './utils.ts'

test('E2E-TER-01: Táctil o Clásico se elige solo en el punto de venta y la terminal lo recuerda', async ({ page }) => {
    await entrar(page, 'administrador')
    const clasico = page.getByRole('button', { name: 'Clásico' })
    const tactil = page.getByRole('button', { name: 'Táctil' })
    await expect(tactil).toHaveAttribute('aria-pressed', 'true')
    await clasico.click()
    await expect(page.getByLabel('Buscar producto'), 'listo para el lector').toBeFocused()

    // Al recargar, el servidor ya manda la pantalla elegida: no se ve primero la otra.
    const pagina = async () => (await page.request.get('/')).text()
    expect(await pagina()).toContain('role="grid"')
    await page.reload()
    await expect(clasico).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByLabel('Buscar producto')).toBeFocused()

    const secciones = await page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button').allInnerTexts()
    const otras = [...secciones.map((s) => s.split('\n')[0]).filter((s) => s !== 'Punto de venta'), 'Configuración']
    expect(otras.length).toBeGreaterThan(10)
    for (const seccion of otras) {
        await page.getByRole('button', { name: seccion, exact: true }).click()
        await expect(clasico.or(tactil), seccion).toHaveCount(0)
    }

    // F2 vuelve a buscar en la venta, tal como estaba elegida.
    await page.keyboard.press('F2')
    await expect(page.getByLabel('Buscar producto')).toBeFocused()
    await expect(clasico).toHaveAttribute('aria-pressed', 'true')
    await tactil.click()
    await menu(page, 'Productos').click()
    await page.keyboard.press('F2')
    await expect(page.getByLabel('Buscar producto')).toBeFocused()
    await expect(tactil).toHaveAttribute('aria-pressed', 'true')
    expect(await pagina()).not.toContain('role="grid"')
})

test('E2E-TER-05: no quedan secciones sin terminar ni la marca vieja', async ({ page }) => {
    await entrar(page, 'administrador')
    await expect(menu(page, 'Productos')).toBeVisible()
    for (const nombre of ['Módulos', 'Consultas IA']) await expect(menu(page, nombre)).toHaveCount(0)
    await expect(page.getByText(/nexo/i)).toHaveCount(0)
    await menu(page, 'Facturación').click()
    await expect(page.getByRole('heading', { name: 'Resumen de facturación' })).toBeVisible()
    await expect(page.getByText(/sqlcoder/i)).toHaveCount(0)
})

test('E2E-TER-02: la campana avisa solo cuando hay algo pendiente, y lleva a las alertas', async ({ page }) => {
    const alertas = '**/api/farmacia/alertas'
    await page.route(alertas, (r) => r.fulfill({ json: { ok: true, data: { umbrales: [90, 60, 30], vencidos: [], criticos: [], alertas: [], avisos: [], apartados: [], stockBajo: [] } } }))
    await entrar(page, 'cajero')
    const campana = page.getByRole('button', { name: /^Alertas de stock: / })
    await expect(campana).toHaveAccessibleName('Alertas de stock: ninguna pendiente')
    await expect(campana.locator('i'), 'el punto rojo').toHaveCount(0)

    // La semilla trae un lote vencido con saldo. Al cambiar de sección se cuenta de nuevo.
    await page.unroute(alertas)
    await menu(page, 'Productos').click()
    await expect(campana).toHaveAccessibleName(/^Alertas de stock: \d+ pendientes?$/)
    await expect(campana.locator('i')).toBeVisible()
    await campana.click()
    await expect(page.getByRole('heading', { name: 'Vencimientos y stock bajo' })).toBeVisible()
})

test('E2E-TER-03: Esc cierra el diálogo de arriba, no el de abajo, y no esconde un cobro que se está enviando', async ({ page }) => {
    const nombre = 'E2E Escape'
    await crearArticulo({ sku: 'E2E-TER-E', nombre, precio: 2500, lotes: [{ numero: 'ESC-1', diasVencimiento: 300, saldo: 5 }] })
    await entrar(page, 'regente')
    await agregar(page, nombre, nombre, 'Unidad')
    const cobro = await abrirCobro(page)
    await page.keyboard.press('Escape')
    await expect(cobro).toBeHidden()

    await abrirCobro(page)
    const seguir = await demorar(page, '**/api/ventas')
    await cobro.getByRole('button', { name: 'Confirmar cobro' }).click()
    await expect(cobro.getByRole('button', { name: 'Cobrando…' })).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(cobro).toBeVisible()
    seguir()
    const id = await ventaRegistrada(page)
    await page.keyboard.press('Escape')
    await expect(dialogoResultado(page)).toBeHidden()

    const detalle = await abrirVenta(page, id)
    for (const [boton, titulo] of [['Reimprimir ticket', `Ticket de la venta N° ${id}`], ['Anular', 'Anular venta']] as const) {
        await detalle.getByRole('button', { name: boton }).click()
        const encima = page.getByRole('dialog', { name: titulo })
        await expect(encima).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(encima).toBeHidden()
        await expect(detalle).toBeVisible()
    }
    await page.keyboard.press('Escape')
    await expect(detalle).toBeHidden()
})

test('E2E-TER-04: mientras carga dice que está cargando; que no hay nada, solo cuando ya se sabe', async ({ page }) => {
    await entrar(page, 'administrador')
    const secciones: [seccion: string, ruta: RegExp, vacio: RegExp][] = [
        ['Productos', /\/api\/articulos\?/, /No hay artículos/],
        ['Ventas', /\/api\/ventas\?/, /No hay ventas|^0 ventas/],
        ['Kardex', /\/api\/inventario\/movimientos/, /Sin movimientos/],
        ['Alertas de stock', /\/api\/farmacia\/alertas/, /Sin lotes en esta franja/],
        ['Caja', /\/api\/arqueos\/\d+$/, /está cerrada|Sin operaciones/],
        ['Bitácora', /\/api\/bitacora/, /No hay|Sin |^0 /],
        ['Facturación', /\/api\/sifen\/documentos/, /No hay|Sin comprobantes|^Gs\. 0$/],
    ]
    for (const [seccion, ruta, vacio] of secciones) {
        const seguir = await demorar(page, ruta)
        await menu(page, seccion).click()
        const cargando = page.getByText(/^Cargando/)
        await expect(cargando, seccion).toBeVisible()
        await expect(page.getByText(vacio), seccion).toHaveCount(0)
        seguir()
        await expect(cargando, seccion).toHaveCount(0)
    }
})

test('E2E-SEG-01: las páginas llevan las cabeceras de seguridad y ninguna respuesta dice con qué está hecho el sistema', async ({ page }) => {
    const deTodas = { 'x-content-type-options': 'nosniff', 'x-frame-options': 'SAMEORIGIN', 'strict-transport-security': 'max-age=31536000' }
    let guion = ''
    page.on('response', (r) => { if (r.url().includes('/_next/static/') && r.url().endsWith('.js')) guion = r.url() })
    const ingreso = await page.goto('/login')
    const politica = ingreso?.headers()['content-security-policy'] ?? ''
    for (const regla of ["default-src 'self'", "object-src 'none'", "base-uri 'self'", "frame-ancestors 'self'"]) expect(politica).toContain(regla)
    expect(politica).not.toContain('unsafe-eval')
    expect(guion).not.toBe('')

    for (const r of [ingreso, await page.request.get('/api/ajustes'), await page.request.get(guion), await page.request.get('/no-existe')]) {
        expect(r?.headers(), r?.url()).toMatchObject(deTodas)
        expect(r?.headers(), r?.url()).not.toHaveProperty('x-powered-by')
    }
})

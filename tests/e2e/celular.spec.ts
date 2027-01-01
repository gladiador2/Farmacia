// En un celular (390 px): todas las secciones, Configuración y Salir están en el menú; el total de la venta queda a la
// vista mientras se busca y el ticket no se corta. En los diálogos de una venta, todos los botones y campos se alcanzan.
import { randomUUID } from 'node:crypto'
import { abrirVenta, agregar, apiComo, cajasApi, cerrarResultado, cobrar, cortados, crearArticulo, datoDe, entrar, esperarFacturaAprobada, expect, menu, test } from './utils.ts'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

test('E2E-CEL-01: menú con Configuración y Salir, resumen de la venta a la vista y ticket entero', async ({ page }) => {
    const nombre = 'E2E Celular'
    await crearArticulo({ sku: 'E2E-CEL', nombre, precio: 4500, lotes: [{ numero: 'CEL-1', diasVencimiento: 300, saldo: 9 }] })
    await entrar(page, 'administrador')

    // Resumen de la venta: no hace falta bajar hasta el carrito para ver cuánto va.
    const resumen = page.getByRole('button', { name: /^Ver la venta/ })
    await expect(resumen).toBeHidden()
    await agregar(page, nombre, nombre, 'Unidad', 2)
    await page.getByLabel('Buscar producto').fill('')
    await expect(page.getByRole('button', { name: /^Agregar Paracetamol/ }).first()).toBeAttached()
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(resumen).toBeInViewport({ ratio: 1 })
    await expect(resumen).toContainText('9.000')
    await resumen.click()
    await expect(page.getByRole('button', { name: /^Cobrar/ })).toBeInViewport({ ratio: 1 })

    // Menú con todas las secciones.
    const menuCelular = page.getByRole('button', { name: 'Menú', exact: true })
    await menuCelular.click()
    await page.getByRole('button', { name: 'Ticket y KuDE' }).click()
    const ticket = page.getByLabel('Vista previa del ticket')
    await expect(ticket).toBeVisible()
    const caja = await ticket.boundingBox()
    expect(caja && caja.x >= 0 && caja.x + caja.width <= 390, `el ticket ocupa de ${caja?.x} a ${(caja?.x ?? 0) + (caja?.width ?? 0)}`).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'sin desplazamiento horizontal').toBeLessThanOrEqual(390)

    await menuCelular.click()
    await page.getByRole('button', { name: 'Configuración' }).click()
    await expect(page.getByRole('heading', { name: 'Apariencia y negocio' })).toBeVisible()
    await menuCelular.click()
    await page.getByRole('button', { name: 'Salir' }).click()
    await expect(page).toHaveURL(/\/login/)
})

test('E2E-CEL-03: si no se pudo recuperar la venta, el aviso se ve sin bajar hasta el carrito', async ({ page }) => {
    const nombre = 'E2E Celular Recarga'
    await crearArticulo({ sku: 'E2E-CEL-REC', nombre, precio: 4500, lotes: [{ numero: 'CEL-3', diasVencimiento: 300, saldo: 9 }] })
    await entrar(page, 'cajero')
    await agregar(page, nombre, nombre, 'Unidad')
    await page.route(/\/api\/articulos\/\d+$/, (r) => r.abort('connectionrefused'))
    // Con una conexión lenta la lista llega después de tocar el aviso; está arriba del carrito y al crecer no lo tiene que correr.
    let llegaLaLista = () => {}
    const lista = new Promise<void>((ok) => { llegaLaLista = ok })
    await page.route('**/api/articulos?pagina=1', async (r) => { await lista; await r.continue() })
    await page.reload()
    const aviso = page.getByRole('button', { name: 'Hay una venta sin recuperar' })
    await expect(aviso).toBeInViewport({ ratio: 1 })
    await aviso.click()
    await expect(page.getByRole('button', { name: 'Reintentar' })).toBeInViewport({ ratio: 1 })
    llegaLaLista()
    await expect(page.getByRole('button', { name: /^Agregar / }).first()).toBeAttached()
    await expect(page.getByRole('button', { name: 'Reintentar' })).toBeInViewport({ ratio: 1 })
    await page.getByRole('button', { name: 'Descartar' }).click()
    await expect(page.getByText('Tu venta comienza aquí')).toBeVisible()
    await expect(aviso).toHaveCount(0)
})

test('E2E-CEL-02: en el producto, el detalle de la venta y la devolución ningún botón ni campo queda fuera de la pantalla', async ({ page }) => {
    const nombre = 'E2E Celular Botones'
    await crearArticulo({ sku: 'E2E-CEL-BOT', nombre, precio: 4500, lotes: [{ numero: 'CEL-2', diasVencimiento: 300, saldo: 9 }] })
    // Con el tamaño 125 % es donde menos lugar hay.
    await page.addInitScript(() => localStorage.setItem('farmacia.apariencia', JSON.stringify({ escala: '125' })))
    await entrar(page, 'administrador')
    await agregar(page, nombre, nombre, 'Unidad')
    const id = await cobrar(page)
    await cerrarResultado(page)
    const api = await apiComo('administrador')
    try {
        await esperarFacturaAprobada(api, id)
    } finally {
        await api.dispose()
    }

    const detalle = await abrirVenta(page, id)
    await expect(detalle.getByRole('button', { name: 'Devolver' })).toBeEnabled()
    expect(await cortados(detalle)).toEqual([])

    await detalle.getByRole('button', { name: 'Devolver' }).click()
    const devolucion = page.getByRole('dialog', { name: 'Devolución' })
    await expect(devolucion.getByLabel(`Cantidad a devolver de ${nombre}`)).toBeVisible()
    expect(await cortados(devolucion)).toEqual([])

    await page.reload()
    await menu(page, 'Productos').click()
    await page.getByRole('row').filter({ hasText: nombre }).getByRole('button', { name: 'Editar' }).click()
    const producto = page.getByRole('dialog', { name: nombre })
    await expect(producto.getByLabel('Nombre presentación 1')).toBeVisible()
    expect(await cortados(producto)).toEqual([])
})

test('E2E-CEL-05: el detalle de una venta larga entra en la ventana, con sus datos enteros, sea cual sea el tamaño de letra', async ({ page }) => {
    const lotes = Array.from({ length: 14 }, (_, n) => ({ numero: `LAR-${n + 1}`, diasVencimiento: 300 + n, saldo: 1 }))
    const a = await crearArticulo({ sku: 'E2E-CEL-LAR', nombre: 'E2E Venta Larga', precio: 1000, lotes })
    const items = lotes.map((l) => ({ presentacionId: a.presentacionId, loteId: a.lotes[l.numero], cantidad: 1 }))
    const api = await apiComo('administrador')
    const caja = (await cajasApi(api)).find((c) => c.nombre === 'Caja 1')
    const cliente = { documento: '4567890', documentoTipo: 1, nombre: 'Cliente E2E con un nombre bastante largo' }
    const { venta } = await datoDe<{ venta: { id: number } }>(await api.post('/api/ventas', {
        data: { idempotencia: randomUUID(), cajaId: caja?.id, cliente, items, pagos: [{ tipo: 'efectivo', monto: items.length * 1000 }] },
    }))
    await esperarFacturaAprobada(api, venta.id)
    await api.dispose()

    await entrar(page, 'administrador')
    const detalle = await abrirVenta(page, venta.id)
    await expect(detalle.getByRole('button', { name: 'Devolver' })).toBeEnabled()
    const fallas: string[] = []
    for (const [width, height] of [[390, 844], [360, 640], [768, 1024], [1366, 590], [1366, 768]]) for (const escala of ['100', '125']) {
        await page.setViewportSize({ width, height })
        await page.evaluate((e) => { document.documentElement.dataset.escala = e }, escala)
        const mal = await detalle.evaluate((d) => {
            const r = d.getBoundingClientRect()
            // La tabla de productos se desplaza dentro de su recuadro.
            const afuera = [...d.querySelectorAll('*')].filter((e) => !e.closest('table')).filter((e) => {
                const { left, right, width } = e.getBoundingClientRect()
                return width > 0 && (left < r.left || right > r.right)
            })
            return [
                ...(r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth ? [`el diálogo va de ${Math.round(r.top)} a ${Math.round(r.bottom)}`] : []),
                ...afuera.map((e) => `«${e.textContent}» empieza en ${Math.round(e.getBoundingClientRect().left)}`),
            ]
        })
        fallas.push(...mal.map((m) => `${width}×${height} al ${escala} %: ${m}`))
    }
    expect(fallas).toEqual([])
})

test('E2E-CEL-04: el kardex y el ajuste de stock entran en la pantalla', async ({ page }) => {
    const nombre = 'E2E Celular Ajuste con un nombre de producto bastante largo'
    await crearArticulo({
        sku: 'E2E-CEL-AJS', nombre, precio: 4500,
        lotes: [{ numero: 'LOTE-CON-NUMERO-MUY-LARGO-0001', diasVencimiento: 300, saldo: 9 }, { numero: 'CEL-5', diasVencimiento: 400, saldo: 3 }],
    })
    await page.addInitScript(() => localStorage.setItem('farmacia.apariencia', JSON.stringify({ escala: '125' })))
    await entrar(page, 'regente')
    await page.getByRole('button', { name: 'Menú', exact: true }).click()
    await page.getByRole('button', { name: 'Kardex', exact: true }).click()
    await expect(page.getByRole('row').filter({ hasText: nombre }).first()).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'la página no se ensancha').toBeLessThanOrEqual(390)

    await page.getByRole('button', { name: 'Ajustar stock' }).click()
    const d = page.getByRole('dialog', { name: 'Ajustar stock' })
    await d.getByLabel('Producto').fill(nombre)
    await d.getByRole('button', { name: nombre }).click()
    await d.getByLabel('Lote').selectOption({ label: await d.getByRole('option', { name: /LARGO-0001/ }).innerText() })
    await d.getByLabel('Motivo').selectOption('Rotura o daño')
    await d.getByLabel('Cantidad que sale').fill('2')
    await expect(d.getByRole('status')).toContainText('de 9 a 7')
    expect(await cortados(d)).toEqual([])
    expect(await d.evaluate((e) => e.scrollWidth <= e.clientWidth), 'el diálogo no se desplaza de costado').toBe(true)
})

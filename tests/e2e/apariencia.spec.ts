// E2E-APA-01/02: apariencia configurable (tema, modo claro/oscuro, densidad y tamaño).
// Lo que elige una terminal queda en su navegador; lo que guarda un administrador queda en los ajustes y es
// con lo que arranca una terminal nueva, incluida la pantalla de ingreso. E2E-APA-03: en todas las secciones los campos se
// ven como campos, nada se ensancha más que la pantalla ni queda cortado y el texto de los botones entra en su alto. E2E-APA-04: el menú.
import { recorrerPantallas } from './recorrido.ts'
import { entrar, expect, menu, otroNavegador, test } from './utils.ts'

const ATRIBUTO = (nombre: string) => `html[${nombre}]`

test('E2E-APA-01: el modo oscuro y el tema se eligen en la terminal y sobreviven a recargar', async ({ page }) => {
    await entrar(page, 'administrador')
    const html = page.locator('html')
    await expect(html).toHaveAttribute('data-apariencia', 'claro')

    // Cambio rápido desde la barra superior.
    await page.getByRole('button', { name: 'Pasar a modo oscuro' }).click()
    await expect(html).toHaveAttribute('data-apariencia', 'oscuro')

    // Sobrevive a una recarga completa (lo aplica el guion previo al pintado, sin parpadeo).
    await page.reload()
    await expect(html).toHaveAttribute('data-apariencia', 'oscuro')

    // Tema, densidad y tamaño desde Configuración.
    await page.getByRole('button', { name: 'Configuración', exact: true }).click()
    await page.getByRole('button', { name: /^Océano/ }).click()
    await expect(html).toHaveAttribute('data-tema', 'oceano')
    await page.getByRole('button', { name: 'Compacta', exact: true }).click()
    await expect(html).toHaveAttribute('data-densidad', 'compacta')
    await page.getByRole('button', { name: '125 %', exact: true }).click()
    await expect(html).toHaveAttribute('data-escala', '125')

    await page.reload()
    await expect(page.locator(ATRIBUTO("data-tema='oceano'"))).toHaveCount(1)
    await expect(page.locator(ATRIBUTO("data-escala='125'"))).toHaveCount(1)

    // «Volver a la de la farmacia» olvida lo de esta terminal (al recargar, el POS vuelve a su primera sección).
    await page.getByRole('button', { name: 'Configuración', exact: true }).click()
    await page.getByRole('button', { name: 'Volver a la de la farmacia' }).click()
    await expect(html).toHaveAttribute('data-tema', 'bosque')
    await expect(html).toHaveAttribute('data-apariencia', 'claro')
})

test('E2E-APA-02: el administrador guarda la apariencia de la farmacia y la usa una terminal nueva', async ({ page, browser }) => {
    await entrar(page, 'administrador')
    await page.getByRole('button', { name: 'Configuración', exact: true }).click()
    await page.getByRole('button', { name: /^Arcilla/ }).click()
    await page.getByRole('button', { name: 'Guardar para la farmacia' }).click()
    await expect(page.getByText('las terminales nuevas y la pantalla de ingreso')).toBeVisible()

    // «Volver a la de la farmacia» vuelve a la que se acaba de guardar, sin tener que recargar.
    await page.getByRole('button', { name: /^Océano/ }).click()
    await page.getByRole('button', { name: 'Volver a la de la farmacia' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-tema', 'arcilla')

    // Otra terminal (otro navegador, sin nada guardado) abre el ingreso ya con ese tema.
    const otro = await otroNavegador(browser, 'apariencia')
    try {
        const limpia = await otro.newPage()
        await limpia.goto('/login')
        await expect(limpia.locator('html')).toHaveAttribute('data-tema', 'arcilla')
    } finally {
        await otro.close()
    }
})

test('E2E-APA-04: en el menú, «Sistema» queda separado de la última sección también cuando no entran todas', async ({ page }) => {
    await entrar(page, 'administrador')
    const ultima = menu(page, 'Bitácora'), titulo = page.getByText('SISTEMA', { exact: true })
    for (const height of [1080, 900, 768, 590]) for (const escala of ['100', '125']) {
        await page.setViewportSize({ width: 1366, height })
        await page.evaluate((e) => { document.documentElement.dataset.escala = e }, escala)
        const [a, b] = [await ultima.boundingBox(), await titulo.boundingBox()]
        expect(b!.y - (a!.y + a!.height), `${height} px al ${escala} %`).toBeGreaterThanOrEqual(16)
    }
})

test('E2E-APA-03: en todas las secciones los campos tienen marco, las casillas van al lado de su texto y nada se sale de la pantalla ni queda cortado', async ({ page }) => {
    await entrar(page, 'administrador')
    const { fallas, campos } = await recorrerPantallas(page)
    expect(fallas).toEqual([])
    // Que no pase por no haber encontrado nada para revisar.
    for (const [pantalla, minimo] of Object.entries({ 'Productos › Nuevo producto': 15, 'Factura electrónica › General': 8, 'Factura electrónica › Certificado': 2, 'Ticket y KuDE': 7, 'Ajustes del POS': 5 })) {
        expect(campos[pantalla], pantalla).toBeGreaterThanOrEqual(minimo)
    }
})

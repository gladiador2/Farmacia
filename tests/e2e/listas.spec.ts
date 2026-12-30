// E2E-LIS: las listas por páginas que además se buscan. El buscador espera a que se deje de escribir, y esa espera no
// puede mover la página si no se escribió nada.
import type { Route } from '@playwright/test'
import { entrar, expect, menu, test } from './utils.ts'

/** Una lista larga sin cargar cientos de filas: solo se cambia cuántas dice el servidor que hay. */
async function alargar(route: Route): Promise<void> {
    const response = await route.fetch()
    const json = (await response.json()) as { data: object }
    await route.fulfill({ response, json: { ...json, data: { ...json.data, total: 120 } } })
}

test('E2E-LIS-01: pasar de página apenas se abre la lista no vuelve a la primera', async ({ page }) => {
    await page.clock.install()
    await entrar(page, 'administrador')
    // Con el reloj quieto, todo pasa antes de que termine esa espera.
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000)
    const paginas: Record<string, string | undefined> = {}
    for (const [seccion, ruta] of [['Productos', '**/api/articulos?*'], ['Kardex', '**/api/inventario/movimientos?*'], ['Ventas', '**/api/ventas?*']] as const) {
        await page.route(ruta, alargar)
        await menu(page, seccion).click()
        await expect(page.getByText(/^120 .* página 1 de 3$/)).toBeVisible()
        await page.getByRole('button', { name: 'Página siguiente' }).click()
        await expect(page.getByText(/^120 .* página 2 de 3$/)).toBeVisible()
        await page.clock.runFor(1_000)
        await page.waitForTimeout(200)
        paginas[seccion] = /página \d/.exec(await page.locator('main').innerText())?.[0]
    }
    expect(paginas).toEqual({ Productos: 'página 2', Kardex: 'página 2', Ventas: 'página 2' })
})

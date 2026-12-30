// E2E-APA-01/02: apariencia configurable (tema, modo claro/oscuro, densidad y tamaño).
// Lo que elige una terminal queda en su navegador; lo que guarda un administrador queda en los ajustes y es
// con lo que arranca una terminal nueva, incluida la pantalla de ingreso. E2E-APA-03: en todas las secciones los campos se
// ven como campos, nada se ensancha más que la pantalla del celular y el texto de los botones entra en su alto.
import type { Page } from '@playwright/test'
import { entrar, expect, otroNavegador, test } from './utils.ts'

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

/** Lo que está mal dibujado: un campo sin marco parece texto suelto; una casilla o un icono, encima de su texto y no al lado. */
function malDibujados(page: Page): Promise<{ campos: number; fallas: string[] }> {
    return page.evaluate(() => {
        const seVe = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 }
        const conMarco = (e: Element | null) => {
            if (!e) return false
            const s = getComputedStyle(e)
            return parseFloat(s.borderTopWidth) > 0 && parseFloat(s.borderBottomWidth) > 0 && s.borderTopColor !== 'rgba(0, 0, 0, 0)'
        }
        const campos = [...document.querySelectorAll('input:not([type=checkbox], [type=radio]), select, textarea')].filter(seVe)
        // El marco puede ser del campo o de la caja que lo envuelve (los buscadores).
        const sinMarco = campos.filter((e) => !conMarco(e) && !conMarco(e.parentElement))
            .map((e) => `sin marco: ${(e.getAttribute('aria-label') ?? e.closest('label')?.firstChild?.textContent ?? e.outerHTML).slice(0, 60)}`)
        const apilados = [...document.querySelectorAll('label')].filter(seVe).flatMap((l) => {
            const marca = l.querySelector(':scope > input[type=checkbox], :scope > input[type=radio], :scope > svg')
            const texto = [...l.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())
            if (!marca || !texto) return []
            const r = document.createRange()
            r.selectNodeContents(texto)
            return marca.getBoundingClientRect().bottom <= r.getBoundingClientRect().top + 2 ? [`encima de su texto: ${l.textContent?.trim().slice(0, 60)}`] : []
        })
        return { campos: campos.length, fallas: [...sinMarco, ...apilados] }
    })
}

/** Botones con más renglones de texto de los que entran en su alto. */
const textosQueNoEntran = (page: Page): Promise<string[]> => page.locator('main').evaluate((m) =>
    [...m.querySelectorAll<HTMLElement>('button, a')].filter((b) => b.offsetParent && b.scrollHeight > b.clientHeight + 1).map((b) => b.innerText.trim() || (b.getAttribute('aria-label') ?? b.tagName)))

test('E2E-APA-03: en todas las secciones los campos tienen marco, las casillas van al lado de su texto y el celular no se desplaza de costado', async ({ page }) => {
    const pc = page.viewportSize() ?? { width: 1366, height: 768 }
    await entrar(page, 'administrador')
    const fallas: string[] = []
    const campos: Record<string, number> = {}
    const revisar = async (pantalla: string) => {
        await expect(page.getByText(/^(Cargando|Buscando)…$/)).toHaveCount(0)
        const r = await malDibujados(page)
        campos[pantalla] = r.campos
        fallas.push(...r.fallas.map((f) => `${pantalla}: ${f}`))
        // Una tabla ancha se desplaza dentro de su recuadro, no con toda la página.
        await page.setViewportSize({ width: 390, height: 844 })
        for (const escala of ['125', '100']) {
            const ancho = await page.evaluate((e) => {
                document.documentElement.dataset.escala = e
                return document.documentElement.scrollWidth
            }, escala)
            if (ancho > 390) fallas.push(`${pantalla}: en el celular, al ${escala} %, se ensancha a ${ancho} px`)
            fallas.push(...(await textosQueNoEntran(page)).map((t) => `${pantalla}: en el celular, al ${escala} %, no entra el texto de «${t}»`))
        }
        await page.setViewportSize(pc)
    }
    const menu = page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button')
    const secciones = await menu.evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label') ?? b.textContent ?? ''))
    for (const seccion of [...secciones, 'Configuración']) {
        await page.getByRole('button', { name: seccion, exact: true }).click()
        await revisar(seccion)
        for (const pestana of await page.getByRole('tab').all()) {
            await pestana.click()
            await revisar(`${seccion} › ${await pestana.textContent()}`)
        }
        if (seccion === 'Productos') {
            await page.getByRole('button', { name: 'Crear artículo' }).click()
            await revisar('Productos › Nuevo producto')
            await page.reload()
        }
    }
    expect(fallas).toEqual([])
    // Que no pase por no haber encontrado nada para revisar.
    for (const [pantalla, minimo] of Object.entries({ 'Productos › Nuevo producto': 15, 'Factura electrónica › General': 8, 'Factura electrónica › Certificado': 2, 'Ticket y KuDE': 7, 'Ajustes del POS': 5 })) {
        expect(campos[pantalla], pantalla).toBeGreaterThanOrEqual(minimo)
    }
})

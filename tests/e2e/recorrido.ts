// Recorre todas las secciones del menú, con sus pestañas, y junta lo que está mal dibujado: campos sin marco, casillas encima de su
// texto y, a 390 px, lo que ensancha la página o no entra en su botón. E2E-APA-03 lo hace con una sucursal y E2E-SUC-07 con dos.
import type { Page } from '@playwright/test'
import { expect } from './utils.ts'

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

export interface Recorrido {
    fallas: string[]
    /** Cuántos campos tiene cada pantalla: que no pase por no haber encontrado nada para revisar. */
    campos: Record<string, number>
}

/** Con la sesión ya empezada. `preparar` corre en cada pantalla, una vez cargada, antes de mirarla. */
export async function recorrerPantallas(page: Page, preparar: (pantalla: string) => Promise<void> = async () => {}): Promise<Recorrido> {
    const pc = page.viewportSize() ?? { width: 1366, height: 768 }
    const fallas: string[] = []
    const campos: Record<string, number> = {}
    const cargada = () => expect(page.getByText(/^(Cargando|Buscando)( comprobantes)?…$/)).toHaveCount(0)
    const revisar = async (pantalla: string) => {
        await cargada()
        await preparar(pantalla)
        await cargada()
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
    return { fallas, campos }
}

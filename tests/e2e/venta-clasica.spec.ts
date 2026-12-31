// El punto de venta en Clásico: los productos y la venta son grillas, todo se puede hacer con el teclado o el lector, la
// cantidad se escribe en la celda y el total queda a la vista en las pantallas comunes, sin desplazar la página.
import type { Locator, Page } from '@playwright/test'
import { agregar, cargarReceta, cerrarResultado, cobrar, consultarBase, cortados, crearArticulo, dialogoCobro, entrar, expect, selectorLote, test } from './utils.ts'
import type { ClaveE2E } from './utils.ts'

const productos = (page: Page): Locator => page.getByRole('grid', { name: 'Productos' })
const venta = (page: Page): Locator => page.getByRole('table', { name: 'Venta actual' })
const cantidad = (page: Page, producto: string): Locator => page.getByRole('textbox', { name: `Cantidad de ${producto}`, exact: true })
const elegida = (page: Page): Locator => productos(page).getByRole('row', { selected: true })
const buscador = (page: Page): Locator => page.getByLabel('Buscar producto')

/** Cuánto le falta a una fila para verse entera: la puede tapar el encabezado, que queda fijo, o el borde de la caja. */
const tapado = (fila: Locator): Promise<number> => fila.evaluate((f) => {
    const tabla = f.closest('table')!, propio = f.getBoundingClientRect()
    const arriba = tabla.tHead!.getBoundingClientRect().bottom, abajo = tabla.parentElement!.getBoundingClientRect().bottom
    return Math.max(0, Math.round(arriba - propio.top), Math.round(propio.bottom - abajo))
})

async function entrarEnClasico(page: Page, clave: ClaveE2E): Promise<void> {
    await entrar(page, clave)
    await page.getByRole('button', { name: 'Clásico' }).click()
    await expect(productos(page)).toBeVisible()
}

/** Más presentaciones para un artículo: cada una es una fila de la grilla. */
async function agregarPresentaciones(articuloId: number, lista: [nombre: string, factor: number, precio: number][]): Promise<number[]> {
    const ids: number[] = []
    for (const [i, [nombre, factor, precio]] of lista.entries()) {
        const [p] = await consultarBase<{ id: number }>(
            `INSERT INTO pos.presentaciones (articulo_id, nombre, factor, precio, codigo_item, es_base, orden)
             VALUES ($1, $2, $3, $4, $5, false, $6) RETURNING id`,
            [articuloId, nombre, factor, precio, `E2E-${articuloId}-${i}`, i + 2]
        )
        ids.push(p.id)
    }
    return ids
}

test('E2E-GRI-01: los productos y la venta son grillas, y se agrega con «+», con doble clic, con las flechas y Enter o con el lector', async ({ page }) => {
    const alfa = 'E2E Grilla Alfa', beta = 'E2E Grilla Beta'
    const a = await crearArticulo({ sku: 'E2E-GRI-A', nombre: alfa, precio: 1000, lotes: [{ numero: 'GRI-A', diasVencimiento: 300, saldo: 35 }] })
    await agregarPresentaciones(a.id, [['Caja x 10', 10, 9000]])
    await consultarBase('INSERT INTO pos.codigos_barra (codigo, presentacion_id) VALUES ($1, $2)', ['7840000777001', a.presentacionId])
    await crearArticulo({ sku: 'E2E-GRI-B', nombre: beta, precio: 2500, precioLista: 3000, condicionVenta: 'bajo_receta', lotes: [{ numero: 'GRI-B', diasVencimiento: 300, saldo: 9 }] })
    await page.setViewportSize({ width: 1440, height: 900 })
    await entrar(page, 'cajero')
    // En Táctil, tarjetas; en Clásico, ninguna.
    await expect(page.getByRole('article').first()).toBeVisible()
    await page.getByRole('button', { name: 'Clásico' }).click()
    await expect(productos(page).getByRole('columnheader')).toHaveText(['Agregar', 'Código', 'Producto', 'Principio activo', 'Laboratorio', 'Presentación', 'IVA', 'Stock', 'Precio'])
    await expect(page.getByRole('article')).toHaveCount(0)
    await expect(page.getByText('Tu venta comienza aquí')).toBeVisible()

    // Una fila por presentación.
    await buscador(page).fill('E2E Grilla')
    const filas = productos(page).locator('tbody').getByRole('row')
    await expect(filas).toHaveCount(3)
    await expect(filas.filter({ hasText: 'Caja x 10' }).getByRole('gridcell')).toHaveText(['', 'E2E-GRI-A', alfa, '', 'Laboratorio E2E', 'Caja x 10', '10%', '35 unidades', '9.000'], { useInnerText: true })
    await expect(filas.filter({ hasText: beta })).toContainText('Bajo receta')
    await expect(filas.filter({ hasText: beta }).locator('s')).toHaveText('3.000')

    // Con el botón de la fila; el buscador sigue listo para el lector.
    await agregar(page, 'E2E Grilla', alfa, 'Caja x 10')
    await expect(buscador(page)).toBeFocused()
    await expect(venta(page).getByRole('columnheader')).toHaveText(['N°', 'Código', 'Producto', 'Presentación', 'Lote', 'Cantidad', 'Precio', 'Desc. c/u', 'IVA', 'Importe', 'Quitar'])
    await expect(cantidad(page, `${alfa} Caja x 10`)).toHaveValue('1')

    // Con las flechas y Enter. Mantener Enter apretado no agrega de más.
    await page.keyboard.press('ArrowDown')
    await expect(elegida(page)).toContainText(beta)
    await page.keyboard.down('Enter')
    await page.keyboard.down('Enter')
    await page.keyboard.up('Enter')
    await expect(cantidad(page, `${beta} Unidad`)).toHaveValue('1')
    // El precio de lista, el descuento y el importe se leen en la misma fila y cierran.
    await expect(venta(page).getByRole('row').filter({ hasText: beta }).getByRole('cell'))
        .toHaveText(['2', 'E2E-GRI-B', `${beta} Bajo receta`, 'Unidad', /GRI-B · vto\. .+ · disp\. 9/, '', '3.000', '−500', '10%', '2.500', ''], { useInnerText: true })

    // El lector agrega lo que lee, aunque haya otra fila elegida.
    await expect(elegida(page)).toContainText(beta)
    await page.keyboard.type('7840000777001')
    await expect(elegida(page)).toHaveCount(0)
    await page.keyboard.press('Enter')
    await expect(cantidad(page, `${alfa} Unidad`)).toHaveValue('1')
    await expect(cantidad(page, `${beta} Unidad`)).toHaveValue('1')
    await expect(buscador(page)).toHaveValue('')

    // Doble clic agrega una sola.
    await buscador(page).fill('E2E Grilla Beta')
    await expect(filas).toHaveCount(1)
    await filas.first().getByText(beta).dblclick()
    await expect(cantidad(page, `${beta} Unidad`)).toHaveValue('2')
    await expect(buscador(page)).toBeFocused()
    await expect(page.getByText('3 líneas')).toBeVisible()
})

test('E2E-GRI-02: la cantidad se escribe en la celda; F8 cobra la que se ve, y una que no alcanza no se cobra hasta corregirla', async ({ page }) => {
    const nombre = 'E2E Cantidad'
    await crearArticulo({ sku: 'E2E-GRI-C', nombre, precio: 1000, lotes: [{ numero: 'CAN-1', diasVencimiento: 100, saldo: 5 }, { numero: 'CAN-2', diasVencimiento: 300, saldo: 7 }] })
    await entrarEnClasico(page, 'cajero')
    await agregar(page, nombre, nombre, 'Unidad')
    const celda = cantidad(page, `${nombre} Unidad`)
    const cobro = dialogoCobro(page)

    // Un clic y escribir reemplaza lo que había.
    await celda.click()
    await page.keyboard.type('4')
    await page.keyboard.press('Enter')
    await expect(celda).toHaveValue('4')
    await expect(buscador(page)).toBeFocused()
    await celda.fill('9')
    await celda.press('Escape')
    await expect(celda).toHaveValue('4')
    await celda.fill('')
    await celda.press('Enter')
    await expect(celda).toHaveValue('4')

    // F8 con la cantidad todavía sin confirmar: el cobro ya la cuenta.
    await celda.fill('3')
    await page.keyboard.press('F8')
    await expect(cobro).toContainText('Gs. 3.000')
    await expect(cobro.getByLabel('MONTO RECIBIDO')).toHaveValue('3000')
    await page.keyboard.press('Escape')

    // No alcanza: queda la que había, la fila lo dice y no se puede cobrar.
    await celda.fill('50')
    await page.keyboard.press('F8')
    await expect(venta(page).getByRole('alert')).toHaveText('No alcanza el stock: esta línea puede llevar hasta 12')
    await expect(page.getByRole('status')).toContainText('Revisá las líneas marcadas antes de cobrar')
    await expect(cobro).toBeHidden()
    await expect(celda).toHaveValue('3')

    // Lo que falta en el lote sale del que vence después.
    await celda.fill('12')
    await celda.press('Enter')
    await expect(venta(page).getByRole('alert')).toHaveCount(0)
    await expect(celda).toHaveCount(2)
    await expect(celda.first()).toHaveValue('5')
    await expect(celda.last()).toHaveValue('7')
    await expect(page.getByRole('status')).toContainText('Se completó con el lote CAN-2')

    // 0 quita la línea.
    await celda.last().fill('0')
    await celda.last().press('Enter')
    await expect(celda).toHaveCount(1)
    const id = await cobrar(page)
    await cerrarResultado(page)
    expect(await consultarBase('SELECT cantidad, precio_unitario FROM pos.venta_items WHERE venta_id = $1', [id])).toEqual([{ cantidad: 5, precio_unitario: 1000 }])
    await expect(page.getByText('Tu venta comienza aquí')).toBeVisible()
    await expect(buscador(page)).toBeFocused()
})

test('E2E-GRI-03: con el cobro abierto, el teclado y el lector no llegan a la grilla de atrás', async ({ page }) => {
    const nombre = 'E2E Detrás del cobro'
    await crearArticulo({ sku: 'E2E-GRI-D', nombre, precio: 1000, lotes: [{ numero: 'DET-1', diasVencimiento: 300, saldo: 9 }] })
    await entrarEnClasico(page, 'cajero')
    await agregar(page, nombre, nombre, 'Unidad')
    await expect(elegida(page)).toContainText(nombre)
    await page.keyboard.press('F8')
    const cobro = dialogoCobro(page)
    await expect(cobro).toBeVisible()
    await page.keyboard.press('Enter')
    await page.keyboard.type('123')
    await page.keyboard.press('Enter')
    // Tab entra al cobro, no a lo de atrás.
    await page.keyboard.press('Tab')
    expect(await cobro.evaluate((d) => d.contains(document.activeElement)), 'el foco está en el cobro').toBe(true)
    await page.keyboard.press('Escape')
    await expect(cobro).toBeHidden()

    // Al volver, el buscador espera al lector y Enter solo no agrega nada.
    await expect(buscador(page)).toBeFocused()
    await expect(buscador(page)).toHaveValue(nombre)
    await expect(elegida(page)).toHaveCount(0)
    await page.keyboard.press('Enter')
    await expect(cantidad(page, `${nombre} Unidad`)).toHaveValue('1')
})

test('E2E-GRI-04: el total y «Cobrar» quedan a la vista sin desplazar la página, y la última línea agregada también', async ({ page }) => {
    test.setTimeout(90_000)
    const nombre = 'E2E Pantalla de mostrador'
    const art = await crearArticulo({ sku: 'E2E-GRI-P', nombre, precio: 1000, condicionVenta: 'controlado_psicotropico', lotes: [{ numero: 'LOTE-CON-NUMERO-LARGO-01', diasVencimiento: 300, saldo: 900 }] })
    const cajas = Array.from({ length: 11 }, (_, i): [string, number, number] => [`Caja x ${i + 2}`, i + 2, (i + 2) * 1000])
    await agregarPresentaciones(art.id, cajas)
    await entrarEnClasico(page, 'regente')
    await agregar(page, nombre, nombre, 'Unidad')
    for (const [caja] of cajas.slice(0, -1)) await agregar(page, nombre, nombre, caja)
    const ultima = cajas.at(-1)![0]
    // 650 y 590 de alto: lo que dejan las barras del navegador en una notebook de 768 y en un monitor de 720.
    const pantallas: [ancho: number, alto: number, escala: string][] = [
        [1920, 1080, '100'], [1366, 768, '125'], [1366, 650, '100'], [1366, 650, '125'], [1280, 590, '100'], [1024, 768, '100'], [1024, 768, '125'], [768, 1024, '100'], [390, 844, '100'], [390, 844, '125'],
    ]
    for (const [ancho, alto, escala] of pantallas) {
        const donde = `${ancho}×${alto} al ${escala} %`
        await page.setViewportSize({ width: ancho, height: alto })
        await page.evaluate((e) => { document.documentElement.dataset.escala = e }, escala)
        await agregar(page, nombre, nombre, ultima)
        const linea = venta(page).getByRole('row').filter({ hasText: ultima })
        await expect.poll(() => tapado(linea), `la última línea se ve entera en ${donde}`).toBe(0)
        await expect(linea, donde).toBeInViewport({ ratio: 0.98 })
        await expect(page.getByRole('button', { name: /^Cobrar/ }), donde).toBeInViewport({ ratio: 1 })
        await expect(page.getByText('Total a pagar'), donde).toBeInViewport({ ratio: 1 })
        await expect(page.getByText('Falta la receta'), donde).toBeInViewport({ ratio: 1 })
        expect(await tapado(elegida(page)), `el producto elegido se ve entero en ${donde}`).toBe(0)
        const sobra = await page.evaluate(() => {
            const { scrollWidth, scrollHeight, clientWidth, clientHeight } = document.documentElement
            return { ancho: scrollWidth - clientWidth, alto: scrollHeight - clientHeight }
        })
        expect(sobra, `la página no se desplaza en ${donde}`).toEqual({ ancho: 0, alto: 0 })
        for (const grilla of [productos(page), venta(page)]) {
            expect(await grilla.evaluate((g) => g.parentElement!.scrollWidth - g.parentElement!.clientWidth), `la grilla entra a lo ancho en ${donde}`).toBeLessThanOrEqual(0)
            expect(await cortados(grilla), donde).toEqual([])
        }
        await linea.getByRole('button', { name: `Quitar ${nombre}` }).click()
        await expect(linea).toHaveCount(0)
    }
})

test('E2E-GRI-05: al recorrer los productos con las flechas, la fila elegida se ve siempre entera', async ({ page }) => {
    const nombre = 'E2E Recorrido'
    const art = await crearArticulo({ sku: 'E2E-GRI-R', nombre, precio: 1000, lotes: [{ numero: 'REC-1', diasVencimiento: 300, saldo: 900 }] })
    await agregarPresentaciones(art.id, Array.from({ length: 14 }, (_, i): [string, number, number] => [`Caja x ${i + 2}`, i + 2, (i + 2) * 1000]))
    await page.setViewportSize({ width: 1366, height: 768 })
    await entrarEnClasico(page, 'cajero')
    for (const escala of ['100', '125']) {
        await page.evaluate((e) => { document.documentElement.dataset.escala = e }, escala)
        await buscador(page).fill(nombre)
        const filas = productos(page).locator('tbody').getByRole('row')
        await expect(filas).toHaveCount(15)
        expect(await tapado(filas.last()), `la última no entra sin desplazar, al ${escala} %`).toBeGreaterThan(0)
        for (let i = 0; i < 15; i++) {
            await page.keyboard.press('ArrowDown')
            await expect(filas.nth(i)).toHaveAttribute('aria-selected', 'true')
            expect(await tapado(filas.nth(i)), `bajando, fila ${i + 1} al ${escala} %`).toBe(0)
        }
        // En la última no pasa nada más; de vuelta hacia arriba tampoco la tapa el encabezado.
        await page.keyboard.press('ArrowDown')
        await expect(filas.last()).toHaveAttribute('aria-selected', 'true')
        for (let i = 13; i >= 0; i--) {
            await page.keyboard.press('ArrowUp')
            await expect(filas.nth(i)).toHaveAttribute('aria-selected', 'true')
            expect(await tapado(filas.nth(i)), `subiendo, fila ${i + 1} al ${escala} %`).toBe(0)
        }
        await expect(elegida(page)).toHaveCount(1)
        await buscador(page).fill('')
    }
})

test('E2E-GRI-06: el lote y el descuento se cambian en la fila, y vuelven igual al recargar o al pasar por Táctil', async ({ page }) => {
    const nombre = 'E2E Fila completa', motivo = 'El cliente pide el vencimiento más largo'
    const art = await crearArticulo({
        sku: 'E2E-GRI-F', nombre, precio: 10000, condicionVenta: 'controlado_psicotropico',
        lotes: [{ numero: 'FIL-CORTO', diasVencimiento: 100, saldo: 10 }, { numero: 'FIL-LARGO', diasVencimiento: 400, saldo: 10 }],
    })
    await page.setViewportSize({ width: 1440, height: 900 })
    await entrarEnClasico(page, 'regente')
    await agregar(page, nombre, nombre, 'Unidad', 3)
    page.once('dialog', (d) => void d.accept(motivo))
    await selectorLote(page, nombre).selectOption(String(art.lotes['FIL-LARGO']))
    await expect(buscador(page), 'listo para el lector').toBeFocused()
    page.once('dialog', (d) => void d.accept('500'))
    await venta(page).getByRole('button', { name: `Descuento de ${nombre}` }).click()
    await expect(buscador(page), 'listo para el lector').toBeFocused()

    const comoEstaba = async () => {
        await expect(venta(page).getByRole('row').filter({ hasText: nombre }).getByRole('cell'))
            .toHaveText(['1', 'E2E-GRI-F', `${nombre} Psicotrópico`, 'Unidad', new RegExp(`Cambio de lote: ${motivo}`), '', '10.000', '−500', '10%', '28.500', ''], { useInnerText: true })
        await expect(selectorLote(page, nombre)).toHaveValue(String(art.lotes['FIL-LARGO']))
        await expect(cantidad(page, `${nombre} Unidad`)).toHaveValue('3')
        await expect(page.getByText('Total a pagar').locator('..')).toContainText('Gs. 28.500')
        await expect(page.getByText('Falta la receta')).toBeVisible()
    }
    await comoEstaba()
    await page.reload()
    await comoEstaba()

    await page.getByRole('button', { name: 'Cargar', exact: true }).click()
    await page.keyboard.press('F8')
    // Un número que no usa ninguna otra prueba: el sistema compara solo los dígitos y pediría autorizar la receta repetida.
    await cargarReceta(page, 'R-GRI-777')
    await expect(page.getByText('Receta N° R-GRI-777')).toBeVisible()
    await expect(dialogoCobro(page), 'F8 no abre el cobro detrás de la receta').toHaveCount(0)

    // Es la misma venta en los dos modos: pasar de uno a otro no pierde nada, tampoco la receta.
    await page.getByRole('button', { name: 'Táctil' }).click()
    await expect(venta(page)).toHaveCount(0)
    await expect(selectorLote(page, nombre)).toHaveValue(String(art.lotes['FIL-LARGO']))
    await expect(page.getByText('Descuento Gs. 500 c/u')).toBeVisible()
    await page.getByRole('button', { name: 'Clásico' }).click()
    await expect(cantidad(page, `${nombre} Unidad`)).toHaveValue('3')
    await expect(page.getByText('Receta N° R-GRI-777')).toBeVisible()
    const id = await cobrar(page)
    await cerrarResultado(page)
    expect(await consultarBase('SELECT lote_id, cantidad, precio_unitario, descuento, total FROM pos.venta_items WHERE venta_id = $1', [id]))
        .toEqual([{ lote_id: art.lotes['FIL-LARGO'], cantidad: 3, precio_unitario: 10000, descuento: 500, total: 28500 }])
})

test('E2E-GRI-08: lo que lee el lector llega al buscador esté donde esté el foco, y reemplaza lo que había escrito', async ({ page }) => {
    const nombre = 'E2E Lector', codigo = '7840000777002'
    // El segundo lote empieza igual que el código: con el foco en el selector, leerlo no lo puede elegir.
    const art = await crearArticulo({
        sku: 'E2E-GRI-L', nombre, precio: 1000,
        lotes: [{ numero: 'LEC-1', diasVencimiento: 100, saldo: 20 }, { numero: '7840-LEC', diasVencimiento: 300, saldo: 20 }],
    })
    await consultarBase('INSERT INTO pos.codigos_barra (codigo, presentacion_id) VALUES ($1, $2)', [codigo, art.presentacionId])
    await entrarEnClasico(page, 'regente')
    const leer = async (esperada: string, donde: string) => {
        await page.keyboard.type(codigo)
        await page.keyboard.press('Enter')
        await expect(cantidad(page, `${nombre} Unidad`), donde).toHaveValue(esperada)
    }
    await agregar(page, nombre, nombre, 'Unidad')
    await leer('2', 'después de agregar con el botón, con la búsqueda todavía escrita')
    await buscador(page).fill('otra búsqueda')
    await page.keyboard.press('F2')
    await leer('3', 'después de F2')
    await page.getByRole('button', { name: 'Modo oscuro' }).click()
    await leer('4', 'después de tocar un botón de la barra de arriba')
    await expect(page.getByRole('button', { name: 'Modo claro' }), 'Enter no lo volvió a apretar').toBeVisible()
    await selectorLote(page, nombre).focus()
    await leer('5', 'con el foco en el lote')
    await expect(selectorLote(page, nombre)).toHaveValue(String(art.lotes['LEC-1']))
    await page.keyboard.type('7840000999999')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('status')).toContainText('Ningún producto tiene el código 7840000999999')
    await page.getByRole('button', { name: 'Cerrar aviso' }).click()
    await leer('6', 'después de cerrar un aviso')
})

test('E2E-GRI-07: si no se pudo recuperar la venta, los botones para seguir se ven sin desplazar la grilla; vacía, tampoco se desplaza', async ({ page }) => {
    const nombre = 'E2E Sin recuperar'
    await crearArticulo({ sku: 'E2E-GRI-S', nombre, precio: 1000, lotes: [{ numero: 'SIN-1', diasVencimiento: 300, saldo: 9 }] })
    // Con el tamaño 125 % es donde menos alto hay.
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.addInitScript(() => localStorage.setItem('farmacia.apariencia', JSON.stringify({ escala: '125' })))
    await entrarEnClasico(page, 'cajero')
    const sobra = () => venta(page).evaluate((g) => g.parentElement!.scrollHeight - g.parentElement!.clientHeight)
    await expect(page.getByText('Tu venta comienza aquí')).toBeInViewport({ ratio: 1 })
    expect(await sobra(), 'vacía').toBe(0)

    await agregar(page, nombre, nombre, 'Unidad', 2)
    await page.route(/\/api\/articulos\/\d+$/, (r) => r.abort('connectionrefused'))
    await page.reload()
    for (const boton of ['Reintentar', 'Descartar']) await expect(page.getByRole('button', { name: boton })).toBeInViewport({ ratio: 0.98 })
    expect(await sobra(), 'sin recuperar').toBe(0)
    await page.unroute(/\/api\/articulos\/\d+$/)
    await page.getByRole('button', { name: 'Reintentar' }).click()
    await expect(cantidad(page, `${nombre} Unidad`)).toHaveValue('2')
})

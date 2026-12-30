// El catálogo en pantalla. El sistema es solo para farmacias (E2E-ART-01): crear un producto no pregunta el tipo de negocio y
// el producto queda como de farmacia. Que editar uno no le cambie el rubro lo comprueba E2E-BIT-01, junto con lo demás que el
// formulario no muestra. Con más productos de los que entran en una lista (E2E-ART-02/03), se llega a todos.
import { consultarBase, entrar, expect, menu, test } from './utils.ts'

test('E2E-ART-01: al crear un producto no se elige el rubro: es siempre de farmacia', async ({ page }) => {
    const nombre = 'E2E Solo Farmacia'
    await entrar(page, 'administrador')
    await menu(page, 'Productos').click()
    await page.getByRole('button', { name: 'Crear artículo' }).click()
    const formulario = page.getByRole('dialog', { name: 'Crear artículo' })
    await formulario.getByLabel('Nombre comercial').fill(nombre)
    await formulario.getByLabel('SKU').fill('E2E-ART-1')
    await formulario.getByLabel('Precio presentación 1').fill('9000')
    await expect(formulario.getByLabel('Condición de venta')).toBeVisible()
    await expect(formulario.getByLabel('Rubro'), 'el selector de rubro').toHaveCount(0)
    await formulario.getByRole('button', { name: 'Guardar' }).click()
    await expect(formulario).toBeHidden()

    await expect(page.getByRole('row').filter({ hasText: nombre })).toBeVisible()
    const [creado] = await consultarBase<{ rubro: string }>("SELECT rubro FROM pos.articulos WHERE sku = 'E2E-ART-1'")
    expect(creado?.rubro).toBe('farmacia')
})

test.describe('con más productos de los que entran en una lista', () => {
    const NUEVOS = 55
    const POR_PAGINA = 50
    test.beforeAll(async () => {
        await consultarBase(
            `WITH a AS (INSERT INTO pos.articulos (sku, nombre_comercial, laboratorio, controla_lote)
                       SELECT 'E2E-PAG-' || n, 'E2E Página ' || lpad(n::text, 2, '0'), 'Laboratorio de Nombre Muy Largo S.A.', true FROM generate_series(1, ${NUEVOS}) n RETURNING id, sku)
             INSERT INTO pos.presentaciones (articulo_id, nombre, factor, precio, codigo_item, es_base, orden) SELECT id, 'Unidad', 1, 1000, sku || '-UN', true, 1 FROM a`
        )
    })
    test.afterAll(async () => {
        await consultarBase("DELETE FROM pos.presentaciones WHERE articulo_id IN (SELECT id FROM pos.articulos WHERE sku LIKE 'E2E-PAG-%')")
        await consultarBase("DELETE FROM pos.articulos WHERE sku LIKE 'E2E-PAG-%'")
    })

    test('E2E-ART-02: «Productos» los muestra todos, por páginas', async ({ page }) => {
        const todos = (await consultarBase<{ nombre: string }>('SELECT nombre_comercial AS nombre FROM pos.articulos ORDER BY pos.normalizar(nombre_comercial), id')).map((a) => a.nombre)
        const paginas = Math.ceil(todos.length / POR_PAGINA)
        await entrar(page, 'administrador')
        await menu(page, 'Productos').click()
        const nombres = page.locator('tbody tr td:first-child b')
        const siguiente = page.getByRole('button', { name: 'Página siguiente' })
        for (let p = 1; p <= paginas; p++) {
            await expect(nombres).toHaveText(todos.slice((p - 1) * POR_PAGINA, p * POR_PAGINA))
            await expect(page.getByText(`${todos.length} productos · página ${p} de ${paginas}`)).toBeVisible()
            if (p < paginas) await siguiente.click()
        }
        await expect(siguiente).toBeDisabled()

        // Buscar desde la última página no deja la lista vacía: vuelve a la primera.
        await page.getByLabel('Buscar productos').fill('E2E Página 07')
        await expect(page.getByText('1 producto · página 1 de 1')).toBeVisible()
        await expect(nombres).toHaveText(['E2E Página 07'])
    })

    test('E2E-ART-03: el punto de venta avisa que hay más de los que muestra', async ({ page }) => {
        const [{ activos }] = await consultarBase<{ activos: number }>('SELECT count(*)::int AS activos FROM pos.articulos WHERE activo')
        await entrar(page, 'cajero')
        const buscador = page.getByLabel('Buscar producto')
        await expect(page.getByText(`${POR_PAGINA} de ${activos} productos · escribí para encontrar los demás`)).toBeVisible()
        await buscador.fill('E2E Página')
        await expect(page.getByText(`30 de ${NUEVOS} productos · escribí para encontrar los demás`)).toBeVisible()
        await buscador.fill('E2E Página 55')
        await expect(page.getByText('1 producto', { exact: true })).toBeVisible()
    })
})

// Precio de lista (el de la caja) con descuento predeterminado (después de T55):
// E2E-PLI-01: el administrador carga el precio de lista en la ficha; el cajero (sin ventas.descuento) ve los dos precios,
// cobra el de venta; la línea guarda el de la caja y el descuento; la factura la aprueba el simulador y el ticket
// muestra el descuento.
import { agregar, apiComo, cerrarResultado, cobrar, consultarBase, crearArticulo, datoDe, entrar, esperarFacturaAprobada, expect, menu, test } from './utils.ts'
import type { Renglon } from '../../lib/comprobantes/ticket.ts'

test('E2E-PLI-01: precio de lista en la ficha, la venta, la factura y el ticket', async ({ page }) => {
    const nombre = 'E2E Precio Lista'
    const { presentacionId } = await crearArticulo({ sku: 'E2E-PLISTA', nombre, precio: 9000, lotes: [{ numero: 'PL-1', diasVencimiento: 300, saldo: 20 }] })

    // Ficha: el administrador carga el precio de la caja; menor que el de venta no se acepta.
    await entrar(page, 'administrador')
    await menu(page, 'Productos').click()
    await page.getByLabel('Buscar productos').fill('E2E-PLISTA')
    await page.getByRole('row', { name: new RegExp(nombre) }).getByRole('button', { name: 'Editar' }).click()
    const lista = page.getByLabel('Precio de lista presentación 1')
    await lista.fill('8000')
    await page.getByRole('button', { name: 'Guardar' }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'no puede ser menor que el precio de venta' })).toBeVisible()
    await lista.fill('10000')
    await expect(page.getByText('Descuento de lista 10 %')).toBeVisible()
    await page.getByRole('button', { name: 'Guardar' }).click()
    await expect(page.getByRole('row', { name: new RegExp(`${nombre}.*lista 10\\.000`) })).toBeVisible()
    const [pres] = await consultarBase<{ precio: number; precio_lista: number | null }>('SELECT precio, precio_lista FROM pos.presentaciones WHERE id = $1', [presentacionId])
    expect(pres).toEqual({ precio: 9000, precio_lista: 10000 })

    // Venta: el cajero ve los dos precios y cobra el de venta sin pedir permiso de descuento.
    await page.getByRole('button', { name: 'Salir' }).click()
    await expect(page).toHaveURL(/\/login/)
    await entrar(page, 'cajero')
    await agregar(page, nombre, nombre, 'Unidad', 2)
    await expect(page.getByRole('button', { name: `Agregar ${nombre} Unidad` })).toContainText('10.000')
    await expect(page.getByText('Lista Gs. 10.000 · −10 %')).toHaveAttribute('title', 'Precio de lista Gs. 10.000 · descuento Gs. 1.000 c/u')
    await expect(page.getByText('Gs. 20.000')).toBeVisible()
    await expect(page.getByText('− Gs. 2.000')).toBeVisible()
    await expect(page.getByRole('button', { name: /^Cobrar/ })).toContainText('18.000')
    await expect(page.getByRole('button', { name: `Descuento de ${nombre}` })).toHaveCount(0)

    const id = await cobrar(page)
    await cerrarResultado(page)
    const [venta] = await consultarBase<{ total: number; descuento_total: number }>('SELECT total, descuento_total FROM pos.ventas WHERE id = $1', [id])
    expect([venta?.total, venta?.descuento_total]).toEqual([18000, 2000])
    const [item] = await consultarBase<{ precio_unitario: number; descuento: number; descuento_lista: number; total: number }>(
        'SELECT precio_unitario, descuento, descuento_lista, total FROM pos.venta_items WHERE venta_id = $1', [id],
    )
    expect(item).toEqual({ precio_unitario: 10000, descuento: 1000, descuento_lista: 1000, total: 18000 })

    const api = await apiComo('cajero')
    try {
        await esperarFacturaAprobada(api, id)
        const { renglones } = await datoDe<{ renglones: Renglon[] }>(await api.get(`/api/ventas/${id}/ticket`))
        const textos = renglones.map((r) => (r.t === 'texto' ? r.texto : r.t === 'par' ? `${r.izq} | ${r.der}` : ''))
        expect(textos).toContain('  Precio Gs. 10.000 - Desc. Gs. 1.000 c/u')
        expect(textos).toContain('Subtotal | Gs. 20.000')
        expect(textos).toContain('Descuento | -Gs. 2.000')
    } finally {
        await api.dispose()
    }
})

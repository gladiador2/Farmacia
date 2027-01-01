// E2E-COMP-01 (SPEC 10.4): cambiar la plantilla del ticket (encabezado, ocultar lote) → la venta vieja se reimprime
// como salió; la venta nueva sale con la plantilla nueva.
import type { Page } from '@playwright/test'
import { abrirVenta, agregar, cerrarResultado, cobrar, crearArticulo, datoDe, entrar, expect, menu, test } from './utils.ts'

const NOMBRE = 'E2E Ticket'
const ENCABEZADO = 'E2E ENCABEZADO NUEVO'

/** Reimprime desde el historial y devuelve el texto del ticket. */
async function reimprimir(page: Page, id: number): Promise<string> {
    const detalle = await abrirVenta(page, id)
    await detalle.getByRole('button', { name: 'Reimprimir ticket' }).click()
    const modal = page.getByRole('dialog', { name: `Ticket de la venta N° ${id}` })
    const ticket = modal.getByLabel('Vista previa del ticket')
    // El número de la venta está en el título: el ticket de una factura lleva el de la factura, que puede ser otro.
    await expect(ticket).toContainText(NOMBRE)
    const texto = (await ticket.innerText()).replace(/\s+/g, ' ')
    await modal.getByRole('button', { name: 'Cerrar' }).last().click()
    await expect(modal).toBeHidden()
    await detalle.getByRole('button', { name: 'Cerrar' }).click()
    await expect(detalle).toBeHidden()
    return texto
}

async function renglones(page: Page, id: number): Promise<unknown> {
    return (await datoDe<{ renglones: unknown }>(await page.request.get(`/api/ventas/${id}/ticket`))).renglones
}

test('E2E-COMP-01: la plantilla nueva no cambia los tickets viejos', async ({ page }) => {
    await crearArticulo({ sku: 'E2E-TCK', nombre: NOMBRE, precio: 7000, lotes: [{ numero: 'TK-0001', diasVencimiento: 200, saldo: 10 }] })
    await entrar(page, 'administrador')

    await menu(page, 'Punto de venta').click()
    await agregar(page, NOMBRE, NOMBRE, 'Unidad')
    const vieja = await cobrar(page)
    await cerrarResultado(page)
    const textoViejo = await reimprimir(page, vieja)
    expect(textoViejo).toContain('Lote TK-0001')
    expect(textoViejo).not.toContain(ENCABEZADO)
    const renglonesViejos = await renglones(page, vieja)

    // Plantilla nueva: encabezado y sin lote ni vencimiento.
    await menu(page, 'Ticket y KuDE').click()
    const encabezado = page.getByLabel(/^Encabezado/)
    await expect(encabezado).toBeVisible()
    await encabezado.fill(ENCABEZADO)
    await page.getByLabel('Lote y vencimiento').uncheck()
    await page.getByRole('button', { name: 'Guardar versión nueva' }).click()
    await expect(page.getByRole('status')).toHaveText('Plantilla guardada')

    // La venta vieja sale igual que antes (copia fiel).
    const textoViejoDespues = await reimprimir(page, vieja)
    expect(textoViejoDespues).toBe(textoViejo)
    expect(await renglones(page, vieja)).toEqual(renglonesViejos)

    // La venta nueva usa la plantilla nueva.
    await menu(page, 'Punto de venta').click()
    await agregar(page, NOMBRE, NOMBRE, 'Unidad')
    const nueva = await cobrar(page)
    await cerrarResultado(page)
    const textoNuevo = await reimprimir(page, nueva)
    expect(textoNuevo).toContain(ENCABEZADO)
    expect(textoNuevo).not.toContain('Lote TK-0001')
})

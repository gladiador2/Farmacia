// E2E-IMP: el ticket sale solo, desde el borde del papel y sin hojas en blanco, desde los tres lugares que lo imprimen.
// Se mira el PDF que arma Chrome con papel de 80 mm, que es lo que recibe la impresora.
import type { Page } from '@playwright/test'
import { abrirCobro, abrirVenta, agregar, apiComo, cerrarResultado, crearArticulo, datoDe, entrar, expect, menu, test, ventaRegistrada } from './utils.ts'

async function revisarImpresion(page: Page): Promise<void> {
    const ticket = page.getByLabel('Vista previa del ticket')
    await expect(ticket).toContainText('TOTAL')
    const pdf = await page.pdf({ width: '80mm', height: '297mm', printBackground: true })
    expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g), 'hojas que salen de la impresora').toHaveLength(1)

    await page.emulateMedia({ media: 'print' })
    const lugar = await ticket.boundingBox()
    expect([lugar?.x, lugar?.y], 'el ticket empieza en la esquina del papel').toEqual([0, 0])
    await expect(page.getByRole('button'), 'no se imprime nada más').toHaveCount(0)
    await page.emulateMedia({ media: null })
}

test('E2E-IMP-01: el ticket se imprime entero en una hoja al vender y al reimprimirlo', async ({ page }) => {
    const nombre = 'E2E Impresión'
    await crearArticulo({ sku: 'E2E-IMP', nombre, precio: 4000, lotes: [{ numero: 'IMP-1', diasVencimiento: 300, saldo: 10 }] })
    const admin = await apiComo('administrador')
    try {
        await datoDe(await admin.put('/api/ajustes', { data: { 'comprobantes.impresionFactura': 'ticket' } }))
        await entrar(page, 'cajero')
        await agregar(page, nombre, nombre, 'Unidad', 2)
        const cobro = await abrirCobro(page)
        await cobro.getByRole('button', { name: 'Confirmar cobro' }).click()
        const id = await ventaRegistrada(page)
        await revisarImpresion(page)
        await cerrarResultado(page)

        const detalle = await abrirVenta(page, id)
        await detalle.getByRole('button', { name: 'Reimprimir ticket' }).click()
        await revisarImpresion(page)
    } finally {
        await datoDe(await admin.put('/api/ajustes', { data: { 'comprobantes.impresionFactura': 'kude_pdf' } }))
        await admin.dispose()
    }
})

test('E2E-IMP-02: «Imprimir prueba» de Ticket y KuDE saca solo el ticket', async ({ page }) => {
    await entrar(page, 'administrador')
    await menu(page, 'Ticket y KuDE').click()
    await revisarImpresion(page)
})

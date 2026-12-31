// E2E-IMP: el ticket sale solo, desde el borde del papel y sin hojas en blanco, desde los tres lugares que lo imprimen.
// El arqueo de caja, en caja.spec.ts.
import { abrirCobro, abrirVenta, agregar, apiComo, cerrarResultado, crearArticulo, datoDe, entrar, menu, revisarImpresion, test, ventaRegistrada } from './utils.ts'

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
        await revisarImpresion(page, 'TOTAL')
        await cerrarResultado(page)

        const detalle = await abrirVenta(page, id)
        await detalle.getByRole('button', { name: 'Reimprimir ticket' }).click()
        await revisarImpresion(page, 'TOTAL')
    } finally {
        await datoDe(await admin.put('/api/ajustes', { data: { 'comprobantes.impresionFactura': 'kude_pdf' } }))
        await admin.dispose()
    }
})

test('E2E-IMP-02: «Imprimir prueba» de Ticket y KuDE saca solo el ticket', async ({ page }) => {
    await entrar(page, 'administrador')
    await menu(page, 'Ticket y KuDE').click()
    await revisarImpresion(page, 'TOTAL')
})

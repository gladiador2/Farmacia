// Configuración › Identidad del negocio (E2E-IDE-01): el nombre y el logo quedan guardados —antes se perdían al recargar—,
// son los mismos de la factura y del ticket, y los ve también quien no puede entrar a la factura electrónica.
import { apiComo, datoDe, entrar, expect, menu, otroNavegador, test } from './utils.ts'
import type { ConfiguracionCompleta } from '../../lib/sifen/domain/contratos.ts'

const LOGO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

test('E2E-IDE-01: el nombre y el logo del negocio quedan guardados y los ven todos', async ({ page, browser }) => {
    const nombre = 'Farmacia Identidad E2E'
    const admin = await apiComo('administrador')
    const { emisor, actividades } = await datoDe<ConfiguracionCompleta>(await admin.get('/api/sifen/configuracion'))
    if (!emisor) throw new Error('La base de prueba no tiene emisor')
    const nombreAnterior = emisor.nombreFantasia || emisor.razonSocial
    const encabezado = page.locator('header')
    const logo = encabezado.getByRole('img', { name: `Logo de ${nombre}` })
    try {
        await entrar(page, 'administrador')
        await expect(encabezado).toContainText(nombreAnterior)
        await page.getByRole('button', { name: 'Configuración', exact: true }).click()
        const identidad = page.getByRole('region', { name: 'Identidad del negocio' })
        await identidad.getByLabel('Nombre comercial').fill(nombre)
        await identidad.getByRole('button', { name: 'Guardar nombre' }).click()
        await expect(identidad.getByRole('status')).toContainText('Nombre guardado')
        await identidad.locator('input[type="file"]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: LOGO })
        await expect(logo).toBeVisible()
        await expect(encabezado).toContainText(nombre)

        await page.reload()
        await expect(encabezado).toContainText(nombre)
        await expect(logo).toBeVisible()
        expect(await logo.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)

        // La pantalla de ingreso y quien no tiene permiso para ver la factura electrónica.
        const otro = await otroNavegador(browser, 'auxiliar')
        try {
            const auxiliar = await otro.newPage()
            await auxiliar.goto('/login')
            await expect(auxiliar.getByText(nombre).first()).toBeVisible()
            await entrar(auxiliar, 'auxiliar')
            await expect(auxiliar.locator('header')).toContainText(nombre)
            await expect(auxiliar.locator('aside')).toContainText(`RUC ${emisor.ruc}`)
        } finally {
            await otro.close()
        }

        // Es el mismo logo de «Ticket y KuDE» y el mismo nombre de «Factura electrónica»: lo que se cambia allá se ve acá.
        await menu(page, 'Ticket y KuDE').click()
        await page.getByRole('button', { name: 'Quitar' }).click()
        await expect(logo).toHaveCount(0)
        await menu(page, 'Factura electrónica').click()
        await page.getByRole('tab', { name: 'Empresa' }).click()
        await page.getByLabel('Nombre de fantasía').fill(emisor.nombreFantasia ?? '')
        await page.getByRole('button', { name: 'Guardar emisor' }).click()
        await expect(encabezado).toContainText(nombreAnterior)
    } finally {
        await datoDe(await admin.put('/api/sifen/configuracion/emisor', { data: { ...emisor, actividades: actividades.map(({ codigo, descripcion }) => ({ codigo, descripcion })) } }))
        await datoDe(await admin.delete('/api/comprobantes/logo'))
        await admin.dispose()
    }
})

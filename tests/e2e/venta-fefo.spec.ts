// E2E-FEFO-01/02 (SPEC 10.4): selector de lote FEFO, lotes no vendibles con su motivo, línea partida y escaneo.
// Usa el Paracetamol 500 mg de la semilla demo (ninguna otra prueba lo vende): PA-VENC vencido (20), PA-30 (15),
// PA-60 (40), PA-90 (60) y PA-2029 (200). Se le suma un lote en cuarentena.
import { abrirCobro, agregar, consultarBase, entrar, expect, idLote, saldoLote, selectorLote, test, usuario, ventaRegistrada } from './utils.ts'

const NOMBRE = 'Paracetamol 500 mg'

test.beforeAll(async () => {
    const [ya] = await consultarBase("SELECT 1 FROM pos.lotes l WHERE l.numero = 'PA-CUAR'")
    if (ya) return
    const [l] = await consultarBase<{ id: number }>(
        `INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento, costo_unitario)
         SELECT 1, a.id, 'PA-CUAR', pos.hoy() + 15, 450 FROM pos.articulos a WHERE a.sku = 'PARA-500' RETURNING id`
    )
    await consultarBase("SELECT pos.registrar_movimiento('apertura', $1, 30, $2)", [l.id, usuario('administrador').id])
    await consultarBase("UPDATE pos.lotes SET estado = 'cuarentena', motivo_estado = 'Prueba E2E: en revisión' WHERE id = $1", [l.id])
})

test('E2E-FEFO-01: caja con el lote FEFO, vencido y cuarentena deshabilitados, línea partida y KuDE', async ({ page }) => {
    await entrar(page, 'cajero')
    const pa60 = await idLote('PA-60')
    const pa90 = await idLote('PA-90')
    const antes = { pa60: await saldoLote(pa60), pa90: await saldoLote(pa90) }
    expect(antes).toEqual({ pa60: 40, pa90: 60 })

    await agregar(page, 'paracet', NOMBRE, 'Caja x 20')
    const lote = selectorLote(page, NOMBRE)
    await expect(lote).toHaveCount(1)
    // PA-30 vence antes pero no completa una caja (15 < 20): el FEFO de la caja es PA-60.
    await expect(lote).toHaveValue(String(pa60))
    await expect(lote.locator('option:checked')).toContainText('PA-60')
    await expect(lote.locator('option:checked')).toContainText('FEFO')
    const vencido = lote.locator('option', { hasText: 'PA-VENC' })
    await expect(vencido).toBeDisabled()
    await expect(vencido).toContainText('vencido')
    const cuarentena = lote.locator('option', { hasText: 'PA-CUAR' })
    await expect(cuarentena).toBeDisabled()
    await expect(cuarentena).toContainText('en cuarentena')

    // Dos cajas agotan PA-60; la tercera sale de PA-90 en otra línea, con aviso.
    const mas = page.getByRole('button', { name: 'Aumentar cantidad' }).first()
    await mas.click()
    await mas.click()
    await expect(page.getByRole('status')).toContainText('Se completó con el lote PA-90')
    await expect(lote).toHaveCount(2)
    await expect(lote.nth(0)).toHaveValue(String(pa60))
    await expect(lote.nth(1)).toHaveValue(String(pa90))
    await expect(page.getByText('2 líneas')).toBeVisible()

    const cobro = await abrirCobro(page)
    await expect(cobro).toContainText('Gs. 54.000')
    await cobro.getByRole('button', { name: 'Confirmar cobro' }).click()
    const id = await ventaRegistrada(page)
    await expect(page.locator(`iframe[title="KuDE de la venta ${id}"]`)).toBeVisible()
    const kude = await page.request.get(`/api/ventas/${id}/kude`)
    expect(kude.status()).toBe(200)
    expect(kude.headers()['content-type']).toContain('application/pdf')

    expect(await saldoLote(pa60)).toBe(0)
    expect(await saldoLote(pa90)).toBe(40)
})

test('E2E-FEFO-02: escanear el código del blíster agrega el blíster con su lote FEFO', async ({ page }) => {
    await entrar(page, 'cajero')
    const pa30 = await idLote('PA-30')
    const buscador = page.getByLabel('Buscar producto')
    await buscador.fill('7840001000024')
    await buscador.press('Enter')
    await expect(buscador).toHaveValue('')
    await expect(page.getByText('1 línea', { exact: true })).toBeVisible()
    await expect(page.getByText(/^Blíster x 10 ·/)).toBeVisible()
    // PA-30 (15 comprimidos) alcanza para un blíster de 10 y es el que vence primero.
    const lote = selectorLote(page, NOMBRE)
    await expect(lote).toHaveValue(String(pa30))
    await expect(lote.locator('option:checked')).toContainText('FEFO')
    await expect(page.getByRole('button', { name: /^Cobrar F8/ })).toContainText('Gs. 9.500')
})

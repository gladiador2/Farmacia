// E2E-CTRL-01 (SPEC 10.4): controlado sin receta → bloquea; con receta y cajero → pide al regente; el regente vende
// directo; el libro muestra las salidas y «Verificar» da íntegro. Usa el Clonazepam 2 mg de la semilla demo.
import type { Locator, Page } from '@playwright/test'
import { abrirCobro, agregar, cerrarResultado, consultarBase, entrar, expect, menu, test, usuario, ventaRegistrada } from './utils.ts'

const NOMBRE = 'Clonazepam 2 mg'

async function cargarReceta(page: Page, numero: string): Promise<void> {
    const r = page.getByRole('dialog', { name: 'Datos de la receta' })
    await expect(r).toBeVisible()
    await r.getByLabel('Número', { exact: true }).fill(numero)
    await r.getByLabel('Prescriptor').fill('Dra. Ana Prueba')
    await r.getByLabel(/^Registro/).fill('MP-4521')
    await r.getByLabel(/^Paciente/).fill('Juan Paciente')
    await r.getByLabel(/^Número de documento/).fill('1234567')
    await r.getByRole('button', { name: 'Guardar receta' }).click()
    await expect(r).toBeHidden()
}

async function contarVentas(): Promise<number> {
    const [f] = await consultarBase<{ n: number }>('SELECT count(*)::int AS n FROM pos.ventas v')
    return f.n
}

function confirmar(cobro: Locator) {
    return cobro.getByRole('button', { name: 'Confirmar cobro' }).click()
}

test('E2E-CTRL-01: receta obligatoria, dispensa del regente y libro íntegro', async ({ page }) => {
    const regente = usuario('regente')

    // Cajero: sin receta no se cobra.
    await entrar(page, 'cajero')
    await agregar(page, 'clonazepam', NOMBRE, 'Comprimido', 2)
    await expect(page.getByText('Falta la receta')).toBeVisible()
    const antes = await contarVentas()
    let cobro = await abrirCobro(page)
    await confirmar(cobro)
    const receta = page.getByRole('dialog', { name: 'Datos de la receta' })
    await expect(receta).toBeVisible()
    await receta.getByRole('button', { name: 'Cancelar' }).click()
    await expect(receta).toBeHidden()
    expect(await contarVentas()).toBe(antes)

    // Con la receta, el cajero necesita la autorización del regente para dispensar.
    await cobro.getByRole('button', { name: 'Cargar' }).click()
    await cargarReceta(page, 'R-E2E-001')
    await confirmar(cobro)
    const aut = page.getByRole('dialog', { name: 'Dispensa de medicamentos controlados' })
    await expect(aut).toBeVisible()
    expect(await contarVentas()).toBe(antes)
    await aut.getByLabel('USUARIO DEL SUPERVISOR').fill(regente.usuario)
    await aut.getByLabel('CLAVE').fill(regente.clave)
    await aut.getByRole('button', { name: 'Autorizar' }).click()
    await expect(aut).toBeHidden()
    await expect(page.getByRole('status')).toContainText(`Dispensa autorizada por ${regente.nombre}`)
    await confirmar(cobro)
    const ventaCajero = await ventaRegistrada(page)
    await cerrarResultado(page)

    // El regente vende directo: receta sí, autorización no.
    await page.getByRole('button', { name: 'Salir' }).click()
    await expect(page).toHaveURL(/\/login/)
    await entrar(page, 'regente')
    await agregar(page, 'clonazepam', NOMBRE, 'Comprimido')
    cobro = await abrirCobro(page)
    await confirmar(cobro)
    await cargarReceta(page, 'R-E2E-002')
    await confirmar(cobro)
    const ventaRegente = await ventaRegistrada(page)
    await expect(page.getByRole('dialog', { name: 'Dispensa de medicamentos controlados' })).toHaveCount(0)
    await cerrarResultado(page)

    // Libro: las dos dispensaciones con su receta y la verificación íntegra.
    await menu(page, 'Libro de controlados').click()
    await expect(page.getByRole('heading', { name: 'Libro de controlados' })).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Artículo' })).toContainText(NOMBRE)
    const filaCajero = page.getByRole('row').filter({ hasText: `venta N° ${ventaCajero}` })
    await expect(filaCajero).toContainText('Dispensación')
    await expect(filaCajero).toContainText('R-E2E-001')
    await expect(filaCajero).toContainText(`autorizó ${regente.nombre}`)
    const filaRegente = page.getByRole('row').filter({ hasText: `venta N° ${ventaRegente}` })
    await expect(filaRegente).toContainText('R-E2E-002')
    await expect(filaRegente.getByRole('cell').nth(5)).toHaveText('1')

    await page.getByRole('button', { name: 'Verificar este artículo' }).click()
    await expect(page.getByRole('status')).toContainText('Libro íntegro')
    await page.getByRole('button', { name: 'Verificar todo' }).click()
    await expect(page.getByRole('status')).toContainText('Libro íntegro')
})

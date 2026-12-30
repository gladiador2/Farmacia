// E2E-LOTE-01 (SPEC 10.4): el cajero elige un lote que no es el FEFO → motivo → autorización del regente
// (clave mal: error; bien: sigue) → venta OK y el detalle muestra el lote sugerido y el elegido.
import { abrirVenta, agregar, cerrarResultado, cobrar, crearArticulo, entrar, expect, saldoLote, selectorLote, test, usuario } from './utils.ts'

const NOMBRE = 'E2E Cambio de lote'
const MOTIVO = 'El cliente pide el vencimiento más largo'

test('E2E-LOTE-01: cambio de lote con autorización del regente', async ({ page }) => {
    const art = await crearArticulo({
        sku: 'E2E-LOTE', nombre: NOMBRE, precio: 5000,
        lotes: [{ numero: 'LT-CORTO', diasVencimiento: 100, saldo: 10 }, { numero: 'LT-LARGO', diasVencimiento: 400, saldo: 10 }],
    })
    const cajero = await entrar(page, 'cajero')
    const regente = usuario('regente')

    await agregar(page, NOMBRE, NOMBRE, 'Unidad')
    const lote = selectorLote(page, NOMBRE)
    await expect(lote).toHaveValue(String(art.lotes['LT-CORTO']))

    // Elegir el lote largo: pide el motivo (window.prompt) y después la autorización (el cajero no tiene ventas.cambiar_lote).
    page.once('dialog', (d) => void d.accept(MOTIVO))
    await lote.selectOption(String(art.lotes['LT-LARGO']))
    const aut = page.getByRole('dialog', { name: 'Cambio de lote' })
    await expect(aut).toBeVisible()

    await aut.getByLabel('USUARIO DEL SUPERVISOR').fill(regente.usuario)
    await aut.getByLabel('CLAVE').fill('una-clave-equivocada')
    await aut.getByRole('button', { name: 'Autorizar' }).click()
    await expect(aut.getByRole('alert')).toHaveText('Usuario o clave incorrectos')
    // Una clave mal del supervisor no termina la sesión del cajero ni vacía el carrito.
    await expect(aut).toBeVisible()
    await expect(page).not.toHaveURL(/\/login/)
    await expect(page.getByText('1 línea', { exact: true })).toBeVisible()

    await aut.getByLabel('CLAVE').fill(regente.clave)
    await aut.getByRole('button', { name: 'Autorizar' }).click()
    await expect(aut).toBeHidden()
    await expect(page.getByRole('status')).toContainText(`Cambio de lote autorizado por ${regente.nombre}`)
    await expect(page.getByRole('status').locator('svg.lucide-check')).toBeVisible()
    await expect(lote).toHaveValue(String(art.lotes['LT-LARGO']))
    await expect(page.getByText(`Cambio de lote: ${MOTIVO}`)).toBeVisible()

    const id = await cobrar(page)
    await cerrarResultado(page)
    expect(await saldoLote(art.lotes['LT-LARGO'])).toBe(9)
    expect(await saldoLote(art.lotes['LT-CORTO'])).toBe(10)

    const detalle = await abrirVenta(page, id)
    const fila = detalle.getByRole('row', { name: new RegExp(NOMBRE) })
    await expect(fila).toContainText('LT-LARGO')
    await expect(fila).toContainText(`Cambio de lote (sugerido LT-CORTO): ${MOTIVO} · autorizó ${regente.nombre}`)
    expect(cajero.usuario).toBe('e2e_cajero')
})

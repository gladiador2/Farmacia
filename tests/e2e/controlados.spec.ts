// E2E-CTRL-01 (SPEC 10.4): controlado sin receta → bloquea; con receta y cajero → pide al regente; el regente vende
// directo; el libro muestra las salidas y «Verificar» da íntegro. Usa el Clonazepam 2 mg de la semilla demo.
// E2E-CTRL-02: con una receta que ya se usó, quien autoriza ve en qué ventas antes de firmar o de aceptar.
import type { Locator, Page } from '@playwright/test'
import { abrirCobro, agregar, cerrarResultado, consultarBase, crearArticulo, dialogoResultado, entrar, expect, menu, perderRespuesta, test, usuario, ventaRegistrada } from './utils.ts'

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

function dialogoAutorizacion(page: Page): Locator {
    return page.getByRole('dialog', { name: 'Dispensa de medicamentos controlados' })
}

/** El regente escribe su usuario y su clave en la caja del cajero. */
async function firmar(page: Page): Promise<void> {
    const regente = usuario('regente')
    const aut = dialogoAutorizacion(page)
    await aut.getByLabel('USUARIO DEL SUPERVISOR').fill(regente.usuario)
    await aut.getByLabel('CLAVE').fill(regente.clave)
    await aut.getByRole('button', { name: 'Autorizar' }).click()
    await expect(aut).toBeHidden()
    await expect(page.getByRole('status')).toContainText(`Dispensa autorizada por ${regente.nombre}`)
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
    await expect(dialogoAutorizacion(page)).toBeVisible()
    expect(await contarVentas()).toBe(antes)
    await firmar(page)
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
    await expect(dialogoAutorizacion(page)).toHaveCount(0)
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

test('E2E-CTRL-02: una receta que ya se usó: el regente la ve antes de firmar, y si vende él la tiene que aceptar', async ({ page }) => {
    const nombre = 'E2E Controlado'
    await crearArticulo({ sku: 'E2E-CTRL', nombre, precio: 5000, condicionVenta: 'controlado_psicotropico', lotes: [{ numero: 'CTRL-1', diasVencimiento: 300, saldo: 10 }] })
    /** Una unidad con esa receta, hasta apretar «Confirmar cobro». */
    const intentar = async (numero: string) => {
        await agregar(page, nombre, nombre, 'Unidad')
        const cobro = await abrirCobro(page)
        await confirmar(cobro)
        await cargarReceta(page, numero)
        await confirmar(cobro)
        return cobro
    }

    // La primera vez, el cajero pide la firma de siempre.
    await entrar(page, 'cajero')
    let cobro = await intentar('R-000552')
    const aut = dialogoAutorizacion(page)
    await expect(aut).toBeVisible()
    await expect(aut.getByRole('alert')).toHaveCount(0)
    await firmar(page)
    await confirmar(cobro)
    const primera = await ventaRegistrada(page)
    await cerrarResultado(page)

    // La misma receta, escrita de otra forma: el regente firma una sola vez, viendo en qué venta se usó.
    cobro = await intentar('552')
    await expect(aut.getByRole('alert')).toContainText('La receta N° 552 ya se usó')
    await expect(aut.getByRole('alert')).toContainText(new RegExp(`Venta N° ${primera} del \\d\\d/\\d\\d/\\d{4}: 1× ${nombre} \\(Unidad\\)`))
    await firmar(page)
    await confirmar(cobro)
    const segunda = await ventaRegistrada(page)
    await cerrarResultado(page)

    // Si vende el regente no hace falta otra firma, pero la tiene que aceptar aparte: repetir «Confirmar cobro» no alcanza.
    await page.getByRole('button', { name: 'Salir' }).click()
    await expect(page).toHaveURL(/\/login/)
    await entrar(page, 'regente')
    cobro = await intentar('552')
    await expect(cobro.getByRole('alert')).toContainText('La receta N° 552 ya se usó')
    await expect(cobro.getByRole('listitem')).toHaveText([new RegExp(`^Venta N° ${segunda} `), new RegExp(`^Venta N° ${primera} `)])
    await expect(cobro.getByRole('button', { name: 'Confirmar cobro' })).toBeDisabled()
    // Se corta la conexión después de aceptarla: reintentar es el mismo cobro, no otra venta.
    await perderRespuesta(page, '**/api/ventas')
    await cobro.getByRole('button', { name: 'Autorizar y cobrar' }).click()
    await expect(cobro.getByRole('alert')).toContainText('puede que la venta ya esté registrada')
    await confirmar(cobro)
    const tercera = await ventaRegistrada(page)
    await expect(dialogoResultado(page)).toContainText('YA REGISTRADA')

    const avisos = await consultarBase(
        `SELECT b.entidad_id AS venta, u.usuario AS autorizo FROM pos.bitacora b JOIN sifen.usuarios u ON u.id = b.usuario_id
         WHERE b.accion = 'receta.repetida' AND b.entidad_id = ANY($1) ORDER BY b.id`,
        [[primera, segunda, tercera].map(String)]
    )
    expect(avisos).toEqual([segunda, tercera].map((v) => ({ venta: String(v), autorizo: usuario('regente').usuario })))
})

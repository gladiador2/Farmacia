// La venta sin cobrar sobrevive a recargar la página (F5), también si se perdió la respuesta del cobro, y en el navegador
// no quedan datos de la receta, del paciente ni del cliente. «Limpiar» pregunta y la venta no pasa de una persona a otra.
import type { Locator, Route } from '@playwright/test'
import {
    abrirCobro, agregar, cargarReceta, cerrarResultado, cobrar, consultarBase, crearArticulo, dialogoResultado, entrar, expect, menu, perderRespuesta, saldoLote,
    selectorLote, test, vencerSesion,
} from './utils.ts'

const MOTIVO = 'El cliente pide el vencimiento más largo'

test('E2E-CAR-01: al recargar vuelven el lote elegido, la cantidad y el descuento; la receta se carga de nuevo', async ({ page }) => {
    const nombre = 'E2E Recarga'
    const art = await crearArticulo({
        sku: 'E2E-CAR-A', nombre, precio: 10000, condicionVenta: 'controlado_psicotropico',
        lotes: [{ numero: 'CAR-CORTO', diasVencimiento: 100, saldo: 10 }, { numero: 'CAR-LARGO', diasVencimiento: 400, saldo: 10 }],
    })
    const largo = art.lotes['CAR-LARGO']
    await entrar(page, 'regente')
    await agregar(page, nombre, nombre, 'Unidad', 3)
    page.once('dialog', (d) => void d.accept(MOTIVO))
    await selectorLote(page, nombre).selectOption(String(largo))
    page.once('dialog', (d) => void d.accept('500'))
    await page.getByRole('button', { name: `Descuento de ${nombre}` }).click()
    await page.getByRole('button', { name: 'Cargar', exact: true }).click()
    await cargarReceta(page, 'R-CAR-001')
    await expect(page.getByText('Receta N° R-CAR-001')).toBeVisible()

    const guardado = await page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]))
    for (const dato of ['Juan Paciente', '1234567', 'Dra. Ana Prueba', 'MP-4521', 'R-CAR-001']) expect(guardado).not.toContain(dato)

    const cobrarle = page.getByRole('button', { name: /^Cobrar/ })
    const comoEstaba = async () => {
        await expect(selectorLote(page, nombre)).toHaveValue(String(largo))
        await expect(page.getByText(`Cambio de lote: ${MOTIVO}`)).toBeVisible()
        await expect(page.getByText('Descuento Gs. 500 c/u')).toBeVisible()
        await expect(cobrarle).toContainText('28.500')
        await expect(page.getByText('Falta la receta')).toBeVisible()
    }
    await page.reload()
    await comoEstaba()
    // Ir a mirar otra sección tampoco la pierde.
    await menu(page, 'Kardex').click()
    await expect(page.getByRole('heading', { name: 'Movimientos de stock' })).toBeVisible()
    await menu(page, 'Punto de venta').click()
    await comoEstaba()

    await page.getByRole('button', { name: 'Cargar', exact: true }).click()
    await cargarReceta(page, 'R-CAR-001')
    await cobrar(page)
    await cerrarResultado(page)
    expect(await saldoLote(largo)).toBe(7)
    // Cobrada, no vuelve.
    await page.reload()
    await expect(page.getByLabel('Buscar producto')).toBeVisible()
    await expect(page.getByText('Tu venta comienza aquí')).toBeVisible()
    await expect(page.getByText('0 líneas')).toBeVisible()
})

test('E2E-CAR-02: no se sabe si el cobro entró y se recarga la página: cobrar de nuevo muestra la venta que ya estaba', async ({ page }) => {
    const nombre = 'E2E Recarga sin respuesta'
    const art = await crearArticulo({ sku: 'E2E-CAR-B', nombre, precio: 2000, lotes: [{ numero: 'CAR-R', diasVencimiento: 300, saldo: 10 }] })
    const ventas = async () => (await consultarBase<{ id: number }>('SELECT DISTINCT venta_id AS id FROM pos.venta_items WHERE articulo_id = $1 ORDER BY 1', [art.id])).map((v) => v.id)
    const error = (status: number, codigo: string, mensaje: string) => ({ status, json: { ok: false, error: { codigo, mensaje } } })

    /** Cobra con el servidor contestando así, recarga y vuelve a cobrar lo mismo: tiene que ser la misma venta. */
    async function sinSaber(contestar: (r: Route) => Promise<void>, antesDeRecargar: (cobro: Locator) => Promise<void>) {
        const antes = (await ventas()).length
        await agregar(page, nombre, nombre, 'Unidad')
        const cobro = await abrirCobro(page)
        await page.route('**/api/ventas', contestar, { times: 1 })
        await cobro.getByRole('button', { name: 'Confirmar cobro' }).click()
        await expect.poll(async () => (await ventas()).length, 'el servidor la registró').toBe(antes + 1)
        await antesDeRecargar(cobro)
        await page.reload()
        await expect(page.getByText('1 línea', { exact: true })).toBeVisible()
        expect(await cobrar(page)).toBe((await ventas())[antes])
        await expect(dialogoResultado(page)).toContainText('Este cobro ya estaba registrado: no se cobró otra vez')
        await cerrarResultado(page)
        expect(await ventas()).toHaveLength(antes + 1)
    }

    await entrar(page, 'cajero')
    await test.step('se corta la respuesta, y un segundo intento contesta algo que no lo aclara', () => sinSaber(
        async (r) => { await r.fetch(); await r.abort('connectionreset') },
        async (cobro) => {
            await expect(cobro.getByRole('alert')).toContainText('puede que la venta ya esté registrada')
            await page.route('**/api/ventas', (r) => r.fulfill(error(409, 'CONFLICTO', 'Otra caja está vendiendo este producto; reintentá')), { times: 1 })
            await cobro.getByRole('button', { name: 'Confirmar cobro' }).click()
            await expect(cobro.getByRole('alert')).toContainText('Otra caja está vendiendo')
        },
    ))
    await test.step('tarda, y el cajero recarga sin esperar', () => sinSaber(async (r) => { await r.fetch() }, async () => {}))
    await test.step('el servidor la registra y después falla', () => sinSaber(
        async (r) => { await r.fetch(); await r.fulfill(error(500, 'INTERNO', 'Error interno')) },
        async (cobro) => { await expect(cobro.getByRole('alert')).toContainText('Error interno') },
    ))
    expect(await saldoLote(art.lotes['CAR-R'])).toBe(7)
})

test('E2E-CAR-03: «Limpiar» pregunta antes de borrar, y quien entra después no encuentra la venta de otro', async ({ page }) => {
    const nombre = 'E2E Limpiar'
    await crearArticulo({ sku: 'E2E-CAR-C', nombre, precio: 3000, lotes: [{ numero: 'CAR-L', diasVencimiento: 300, saldo: 5 }] })
    await entrar(page, 'cajero')
    await agregar(page, nombre, nombre, 'Unidad', 2)
    const limpiar = page.getByRole('button', { name: 'Limpiar', exact: true })
    const preguntas: string[] = []
    page.once('dialog', (d) => { preguntas.push(d.message()); void d.dismiss() })
    await limpiar.click()
    await expect(page.getByText('1 línea', { exact: true })).toBeVisible()
    page.once('dialog', (d) => { preguntas.push(d.message()); void d.accept() })
    await limpiar.click()
    await expect(page.getByText('0 líneas')).toBeVisible()
    expect(preguntas).toEqual(['¿Quitar la línea de la venta?', '¿Quitar la línea de la venta?'])

    await agregar(page, nombre, nombre, 'Unidad')
    await expect(page.getByText('1 línea', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Salir' }).click()
    await expect(page).toHaveURL(/\/login/)
    await entrar(page, 'regente')
    await expect(page.getByText('Tu venta comienza aquí')).toBeVisible()
    await expect(page.getByText('0 líneas')).toBeVisible()
})

test('E2E-CAR-04: si al recargar no hay conexión se puede reintentar, y lo que ya no se vende sale con aviso', async ({ page }) => {
    const queda = 'E2E Recupera'
    const sale = 'E2E Recupera Inactivo'
    await crearArticulo({ sku: 'E2E-CAR-D', nombre: queda, precio: 3000, lotes: [{ numero: 'CAR-Q', diasVencimiento: 300, saldo: 5 }] })
    const inactivo = await crearArticulo({ sku: 'E2E-CAR-E', nombre: sale, precio: 4000, lotes: [{ numero: 'CAR-S', diasVencimiento: 300, saldo: 5 }] })
    await entrar(page, 'cajero')
    await agregar(page, 'E2E Recupera', queda, 'Unidad')
    await agregar(page, 'E2E Recupera', sale, 'Unidad')
    await expect(page.getByText('2 líneas')).toBeVisible()

    const fichas = /\/api\/articulos\/\d+$/
    await page.route(fichas, (r) => r.abort('connectionrefused'))
    await page.reload()
    await expect(page.getByText('No se pudo recuperar la venta')).toBeVisible()
    await expect(page.getByText('Quedó sin cobrar una venta de 2 líneas.')).toBeVisible()
    // Mientras tanto no se arma otra encima.
    await agregar(page, 'E2E Recupera', queda, 'Unidad')
    await expect(page.getByRole('status')).toContainText('Primero hay que recuperar o descartar la venta')

    await page.unroute(fichas)
    await consultarBase('UPDATE pos.articulos SET activo = false WHERE id = $1', [inactivo.id])
    await page.getByRole('button', { name: 'Reintentar' }).click()
    await expect(page.getByRole('status')).toContainText('1 línea de la venta ya no se puede vender: se quitó')
    await expect(page.getByText('1 línea', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: `Quitar ${queda}` })).toBeVisible()
})

test('E2E-CAR-05: dos pestañas (una duplicada de la otra) venden lo mismo y son dos ventas', async ({ page }) => {
    const nombre = 'E2E Pestañas'
    const art = await crearArticulo({ sku: 'E2E-CAR-F', nombre, precio: 2500, lotes: [{ numero: 'CAR-P', diasVencimiento: 300, saldo: 10 }] })
    await entrar(page, 'cajero')
    // «Duplicar pestaña» copia el sessionStorage, igual que una ventana que abre la propia página.
    const [otra] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => { window.open('/') })])
    await expect(otra.getByLabel('Buscar producto')).toBeVisible()
    const numeros: number[] = []
    for (const p of [page, otra]) {
        await agregar(p, nombre, nombre, 'Unidad')
        numeros.push(await cobrar(p))
        await expect(dialogoResultado(p)).not.toContainText('YA REGISTRADA')
    }
    expect(numeros[1]).not.toBe(numeros[0])
    expect(await saldoLote(art.lotes['CAR-P'])).toBe(8)
})

test('E2E-CAR-06: si la sesión vence al cobrar, la venta no queda; un cobro sin respuesta se reconoce al volver a entrar', async ({ page }) => {
    const nombre = 'E2E Sesión vencida'
    const art = await crearArticulo({ sku: 'E2E-CAR-G', nombre, precio: 1500, lotes: [{ numero: 'CAR-V', diasVencimiento: 300, saldo: 10 }] })
    const u = await entrar(page, 'cajero')
    const vencerAlCobrar = async () => {
        await vencerSesion(page, u)
        await page.getByRole('button', { name: 'Confirmar cobro' }).click()
        await expect(page).toHaveURL(/\/login\?motivo=expirada/)
        await entrar(page, 'cajero')
        await expect(page.getByText('Tu venta comienza aquí')).toBeVisible()
        await expect(page.getByText('0 líneas')).toBeVisible()
    }
    await agregar(page, nombre, nombre, 'Unidad', 2)
    await abrirCobro(page)
    await vencerAlCobrar()
    expect(await saldoLote(art.lotes['CAR-V'])).toBe(10)

    // El primer intento entra y su respuesta se pierde; el segundo encuentra la sesión vencida.
    await agregar(page, nombre, nombre, 'Unidad', 2)
    const cobro = await abrirCobro(page)
    await perderRespuesta(page, '**/api/ventas')
    await cobro.getByRole('button', { name: 'Confirmar cobro' }).click()
    await expect(cobro.getByRole('alert')).toContainText('puede que la venta ya esté registrada')
    await vencerAlCobrar()
    await agregar(page, nombre, nombre, 'Unidad', 2)
    await cobrar(page)
    await expect(dialogoResultado(page)).toContainText('YA REGISTRADA')
    expect(await saldoLote(art.lotes['CAR-V'])).toBe(8)
})

// E2E-CAJ: el arqueo de caja. Sin la caja abierta no se cobra; al cerrarla se compara el total de cada medio de pago con todo lo
// que pasó en ella: ventas, anulaciones, notas de crédito, ingresos y retiros. Cada prueba deja «Caja 1» abierta y sola.
import { randomUUID } from 'node:crypto'
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import {
    abrirCajaApi, abrirCobro, abrirVenta, agregar, apiComo, cajasApi, cerrarCajaApi, cerrarResultado, consultarBase, cortados, crearArticulo, datoDe, dialogoCobro, entrar,
    esperarFacturaAprobada, expect, menu, otroNavegador, revisarImpresion, test, ventaRegistrada,
} from './utils.ts'
import type { ArticuloCreado } from './utils.ts'

let admin: APIRequestContext
let caja1 = 0

test.beforeEach(async () => {
    admin = await apiComo('administrador')
    caja1 = (await cajasApi(admin)).find((k) => k.nombre === 'Caja 1')?.id ?? 0
})

test.afterEach(async () => {
    for (const k of await cajasApi(admin)) {
        if (k.id === caja1 && !k.arqueo) await abrirCajaApi(admin, k.id)
        if (k.id === caja1 || !k.activa) continue
        await cerrarCajaApi(admin, k.id)
        await datoDe(await admin.put(`/api/cajas/${k.id}`, { data: { activa: false } }))
    }
    await admin.dispose()
})

const PRECIO = 5000
const articulo = (sku: string, nombre: string) => crearArticulo({ sku, nombre, precio: PRECIO, lotes: [{ numero: `${sku}-L`, diasVencimiento: 300, saldo: 50 }] })

async function vender(api: APIRequestContext, a: ArticuloCreado, cantidad: number, pagos: Record<string, number> = { efectivo: cantidad * PRECIO }): Promise<number> {
    const [loteId] = Object.values(a.lotes)
    const r = await api.post('/api/ventas', {
        data: {
            idempotencia: randomUUID(), cajaId: caja1, cliente: { documento: '4567890', documentoTipo: 1, nombre: 'Cliente E2E Caja' },
            items: [{ presentacionId: a.presentacionId, loteId, cantidad }], pagos: Object.entries(pagos).map(([tipo, monto]) => ({ tipo, monto })),
        },
    })
    return (await datoDe<{ venta: { id: number } }>(r)).venta.id
}

const avisoCaja = (page: Page) => page.getByRole('status').filter({ hasText: 'Caja 1' })
const dialogo = (page: Page, nombre: string | RegExp) => page.getByRole('dialog', { name: nombre })
/** Los números de una fila de las cuentas: cada medio de pago y el total. */
async function fila(tabla: Locator, nombre: string): Promise<string[]> {
    const suya = tabla.getByRole('row').filter({ hasText: nombre })
    await expect(suya).toBeVisible()
    return (await suya.getByRole('cell').allInnerTexts()).map((t) => t.trim())
}

test('E2E-CAJ-01: el cajero abre la caja al cobrar, y la cierra contando sin ver lo que tiene que haber', async ({ page }) => {
    const nombre = 'E2E Caja Cajero'
    await articulo('E2E-CAJ-1', nombre)
    await cerrarCajaApi(admin, caja1)
    await entrar(page, 'cajero')
    await expect(avisoCaja(page)).toContainText('está cerrada')

    // Cobrar pide abrirla y sigue con el cobro.
    await agregar(page, nombre, nombre, 'Unidad', 2)
    await page.getByRole('button', { name: /^Cobrar/ }).click()
    const abrir = dialogo(page, 'Abrir la caja')
    await abrir.getByLabel('Fondo inicial').fill('100000')
    await expect(abrir.getByLabel('Fondo inicial')).toHaveValue('100.000')
    await abrir.getByRole('button', { name: 'Abrir caja' }).click()
    await dialogoCobro(page).getByRole('button', { name: 'Confirmar cobro' }).click()
    await ventaRegistrada(page)
    await cerrarResultado(page)
    await expect(avisoCaja(page)).toHaveCount(0)

    // Cuenta a ciegas: ve su fondo y lo que anotó, no cuánto se vendió ni cuánto tiene que haber.
    await menu(page, 'Caja').click()
    await expect(page.getByRole('heading', { name: 'Arqueo de caja' })).toBeVisible()
    await expect(page.getByText('Fondo inicial')).toBeVisible()
    await page.getByRole('button', { name: 'Retiro' }).click()
    const retiro = dialogo(page, 'Retiro de efectivo')
    await retiro.getByLabel('Importe').fill('30000')
    await retiro.getByLabel('Motivo').fill('Pago al repartidor')
    await retiro.getByRole('button', { name: 'Anotar retiro' }).click()
    await expect(retiro).toBeHidden()
    await expect(page.getByRole('row').filter({ hasText: 'Pago al repartidor' })).toContainText('30.000')
    await expect(page.getByText(/^Tiene que haber/)).toHaveCount(0)
    await expect(page.getByText(/10\.000|80\.000/)).toHaveCount(0)

    // Tiene que haber 100.000 + 10.000 − 30.000. Si no coincide, se entera de en qué medio, no de cuánto.
    await page.getByRole('button', { name: 'Cerrar caja' }).click()
    const cerrar = dialogo(page, 'Cerrar Caja 1')
    await cerrar.getByLabel('Efectivo').fill('79500')
    await cerrar.getByRole('button', { name: 'Cerrar caja' }).click()
    await expect(cerrar.getByRole('alert')).toContainText('no coincide')
    await expect(cerrar.getByRole('alert')).toContainText('Efectivo')
    await expect(cerrar.getByRole('alert')).not.toContainText(/\d/)
    await cerrar.getByLabel('Efectivo').fill('79000')
    await expect(cerrar.getByRole('alert'), 'cambió lo contado: hay que volver a comparar').toHaveCount(0)
    await cerrar.getByRole('button', { name: 'Cerrar caja' }).click()
    await cerrar.getByRole('button', { name: 'Cerrar igual' }).click()

    // El resultado, para imprimir y firmar.
    const arqueo = dialogo(page, /^Arqueo N° \d+$/)
    const cuentas = arqueo.getByRole('table', { name: 'Cuentas del arqueo' })
    expect(await fila(cuentas, 'Tiene que haber')).toEqual(expect.arrayContaining(['80.000']))
    await expect(cuentas.getByRole('row').filter({ hasText: 'Diferencia' })).toContainText('Faltan 1.000')
    await arqueo.getByRole('button', { name: 'Imprimir' }).click()
    await expect(page.getByLabel('Vista previa del ticket')).not.toContainText('Pago al repartidor')
    await dialogo(page, 'Imprimir el arqueo').getByLabel('Con el detalle de las operaciones').check()
    await expect(page.getByLabel('Vista previa del ticket')).toContainText('Pago al repartidor')
    await revisarImpresion(page, 'Faltan Gs. 1.000')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(arqueo).toHaveCount(0)
    await expect(page.getByText('Caja 1 está cerrada')).toBeVisible()
})

test('E2E-CAJ-02: el arqueo cuenta ventas, anulaciones, notas de crédito, ingresos y retiros, por medio de pago', async ({ page }) => {
    test.setTimeout(120_000)
    const nombre = 'E2E Caja Completa'
    const art = await articulo('E2E-CAJ-2', nombre)
    await cerrarCajaApi(admin, caja1)
    await abrirCajaApi(admin, caja1, 50000)
    const anulada = await vender(admin, art, 2)
    const devuelta = await vender(admin, art, 4, { efectivo: 5000, tarjeta_debito: 15000 })
    await esperarFacturaAprobada(admin, anulada)
    await esperarFacturaAprobada(admin, devuelta)

    await entrar(page, 'administrador')
    const primera = await abrirVenta(page, anulada)
    await expect(primera).toContainText('Caja 1')
    await primera.getByRole('button', { name: 'Anular' }).click()
    const anular = dialogo(page, 'Anular venta')
    await expect(anular, 'todo en efectivo: no hay nada que elegir').toContainText('Se le devuelven Gs. 10.000 en efectivo')
    await expect(anular.getByLabel(/^MOTIVO/), 'el campo se ve: tiene su marco').not.toHaveCSS('border-top-width', '0px')
    await anular.getByLabel(/^MOTIVO/).fill('El cliente se arrepintió')
    await anular.getByRole('button', { name: 'Confirmar anulación' }).click()
    await expect(primera.getByRole('status')).toContainText('Venta anulada', { timeout: 30_000 })
    await page.keyboard.press('Escape')

    // Pagó con dos medios: se devuelve como pagó, primero el efectivo, o todo en efectivo.
    const segunda = await abrirVenta(page, devuelta)
    await segunda.getByRole('button', { name: 'Devolver' }).click()
    const devolver = dialogo(page, 'Devolución')
    await devolver.getByLabel(`Cantidad a devolver de ${nombre}`).fill('2')
    await expect(devolver.getByRole('radio', { name: /^Como pagó/ })).toBeChecked()
    await expect(devolver.getByRole('radio', { name: 'Como pagó: Efectivo Gs. 5.000 y Tarjeta de débito Gs. 5.000' })).toBeVisible()
    await expect(devolver.getByRole('radio', { name: 'Todo en efectivo: Gs. 10.000' })).toBeVisible()
    await devolver.getByLabel('Motivo (queda en la bitácora)').fill('El cliente devuelve dos unidades')
    await devolver.getByRole('button', { name: 'Registrar devolución' }).click()
    await expect(segunda.getByRole('status')).toContainText('confirmada', { timeout: 30_000 })
    await page.keyboard.press('Escape')

    await menu(page, 'Caja').click()
    for (const [boton, titulo, importe, motivo, anotar] of [
        ['Ingreso', 'Ingreso de efectivo', '30000', 'Cambio que trajo la dueña', 'Anotar ingreso'],
        ['Retiro', 'Retiro de efectivo', '20000', 'Depósito en el banco', 'Anotar retiro'],
    ] as const) {
        await page.getByRole('button', { name: boton, exact: true }).click()
        await dialogo(page, titulo).getByLabel('Importe').fill(importe)
        await dialogo(page, titulo).getByLabel('Motivo').fill(motivo)
        await dialogo(page, titulo).getByRole('button', { name: anotar }).click()
        await expect(dialogo(page, titulo)).toHaveCount(0)
    }

    // Efectivo, débito, crédito, transferencia y total.
    const cuentas = page.getByRole('table', { name: 'Cuentas del arqueo' })
    await expect(cuentas.getByRole('row').filter({ hasText: 'Retiros (1)' })).toBeVisible()
    expect(await fila(cuentas, 'Fondo inicial')).toEqual(['50.000', '', '', '', '50.000'])
    expect(await fila(cuentas, 'Ventas (2)')).toEqual(['15.000', '15.000', '', '', '30.000'])
    expect(await fila(cuentas, 'Anulaciones (1)')).toEqual(['−10.000', '', '', '', '−10.000'])
    expect(await fila(cuentas, 'Notas de crédito (1)')).toEqual(['−5.000', '−5.000', '', '', '−10.000'])
    expect(await fila(cuentas, 'Ingresos (1)')).toEqual(['30.000', '', '', '', '30.000'])
    expect(await fila(cuentas, 'Retiros (1)')).toEqual(['−20.000', '', '', '', '−20.000'])
    expect(await fila(cuentas, 'Tiene que haber')).toEqual(['60.000', '10.000', '0', '0', '70.000'])

    // Cada operación, con lo que entró y lo que salió.
    const operaciones = page.getByRole('table', { name: 'Operaciones de la caja' })
    await expect(operaciones.getByRole('row').filter({ hasText: `Anulación de la venta N° ${anulada}` })).toContainText('−10.000')
    await expect(operaciones.getByRole('row').filter({ hasText: /Nota de crédito 001-001-\d{7}/ })).toHaveCount(2)
    await page.getByRole('button', { name: 'Ventas', exact: true }).last().click()
    await expect(operaciones.getByRole('row').filter({ hasText: `Venta N° ${devuelta}` })).toHaveCount(2)
    await expect(operaciones.getByRole('row').filter({ hasText: 'Anulación' })).toHaveCount(0)

    // Quien ve las cuentas ve también la diferencia mientras cuenta.
    await page.getByRole('button', { name: 'Cerrar caja' }).click()
    const cerrar = dialogo(page, 'Cerrar Caja 1')
    await cerrar.getByLabel('Efectivo').fill('60500')
    await expect(cerrar).toContainText('Sobran Gs. 500')
    await cerrar.getByLabel('Efectivo').fill('60000')
    await cerrar.getByLabel('Tarjeta de débito').fill('10000')
    await cerrar.getByLabel(/^Observación/).fill('Turno mañana')
    await cerrar.getByRole('button', { name: 'Cerrar caja' }).click()
    const arqueo = dialogo(page, /^Arqueo N° \d+$/)
    await expect(arqueo.getByRole('row').filter({ hasText: 'Diferencia' }).getByText('Coincide').first()).toBeVisible()
    await expect(arqueo).toContainText('Turno mañana')
    const numero = /\d+/.exec((await arqueo.getByRole('heading').first().innerText()))?.[0]
    await page.keyboard.press('Escape')

    // Queda en el historial, y ahí se vuelve a ver.
    await page.getByRole('tab', { name: 'Arqueos anteriores' }).click()
    const cerrado = page.getByRole('row').filter({ hasText: `N° ${numero}` })
    await expect(cerrado).toContainText('70.000')
    await expect(cerrado).toContainText('Coincide')
    await page.getByLabel('Solo los que no coincidieron').check()
    await expect(cerrado).toHaveCount(0)
    await page.getByLabel('Solo los que no coincidieron').uncheck()
    await cerrado.getByRole('button', { name: `Ver el arqueo ${numero}` }).click()
    expect(await fila(arqueo.getByRole('table', { name: 'Cuentas del arqueo' }), 'Contado')).toEqual(['60.000', '10.000', '0', '0', '70.000'])
})

test('E2E-CAJ-03: con más de una caja, cada terminal elige la suya y lo que cobra entra solo en esa', async ({ page, browser }) => {
    const nombre = 'E2E Caja Dos'
    await articulo('E2E-CAJ-3', nombre)
    await entrar(page, 'administrador')
    await menu(page, 'Caja').click()
    await page.getByRole('tab', { name: 'Cajas' }).click()
    await page.getByLabel('Nombre de la caja nueva').fill('Caja 2')
    await page.getByRole('button', { name: 'Agregar caja' }).click()
    await expect(page.getByRole('row').filter({ hasText: 'Caja 2' })).toContainText('Cerrada')

    const otra = await otroNavegador(browser, 'caja-2')
    const mostrador = await otra.newPage()
    await entrar(mostrador, 'cajero')
    await agregar(mostrador, nombre, nombre, 'Unidad')
    await mostrador.getByRole('button', { name: /^Cobrar/ }).click()
    const elegir = dialogo(mostrador, 'Elegir la caja')
    await elegir.getByRole('combobox', { name: 'Caja' }).selectOption({ label: 'Caja 2 · cerrada' })
    await dialogo(mostrador, 'Abrir la caja').getByLabel('Fondo inicial').fill('0')
    await dialogo(mostrador, 'Abrir la caja').getByRole('button', { name: 'Abrir caja' }).click()
    await dialogoCobro(mostrador).getByRole('button', { name: 'Confirmar cobro' }).click()
    const id = await ventaRegistrada(mostrador)
    await cerrarResultado(mostrador)

    // La terminal la recuerda, y se ve en cuál se está cobrando.
    await mostrador.reload()
    await expect(mostrador.getByRole('button', { name: 'Caja 2' })).toBeVisible()
    await agregar(mostrador, nombre, nombre, 'Unidad')
    await expect(await abrirCobro(mostrador)).toContainText('CAJA 2')
    await otra.close()

    const movimientos = await consultarBase<{ nombre: string }>('SELECT k.nombre FROM pos.movimientos_caja m JOIN pos.cajas k ON k.id = m.caja_id WHERE m.venta_id = $1', [id])
    expect(movimientos).toEqual([{ nombre: 'Caja 2' }])
    await expect(await abrirVenta(page, id)).toContainText('Caja 2')
    await page.keyboard.press('Escape')

    // Abierta no se puede desactivar; cerrada, sí.
    await menu(page, 'Caja').click()
    await page.getByRole('tab', { name: 'Cajas' }).click()
    const segunda = page.getByRole('row').filter({ hasText: 'Caja 2' })
    await segunda.getByRole('button', { name: 'Desactivar' }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'cerrala antes de desactivarla' })).toBeVisible()
    await cerrarCajaApi(admin, (await cajasApi(admin)).find((k) => k.nombre === 'Caja 2')?.id ?? 0)
    await segunda.getByRole('button', { name: 'Desactivar' }).click()
    await expect(segunda).toContainText('Desactivada')
})

test('E2E-CAJ-04: si cierran la caja con el cobro abierto, se abre de nuevo y la venta se cobra una sola vez', async ({ page }) => {
    const nombre = 'E2E Caja Cerrada'
    const art = await articulo('E2E-CAJ-4', nombre)
    const ventas = () => consultarBase('SELECT DISTINCT venta_id FROM pos.venta_items WHERE articulo_id = $1', [art.id])
    await entrar(page, 'cajero')
    await agregar(page, nombre, nombre, 'Unidad')
    const cobro = await abrirCobro(page)
    await cerrarCajaApi(admin, caja1)
    await cobro.getByRole('button', { name: 'Confirmar cobro' }).click()
    const abrir = dialogo(page, 'Abrir la caja')
    await expect(abrir).toBeVisible()
    expect(await ventas()).toHaveLength(0)
    // Esc cierra el de arriba, no el cobro.
    await page.keyboard.press('Escape')
    await expect(abrir).toHaveCount(0)
    await expect(cobro.getByRole('alert')).toContainText('está cerrada')

    await cobro.getByRole('button', { name: 'Confirmar cobro' }).click()
    await abrir.getByLabel('Fondo inicial').fill('0')
    await abrir.getByRole('button', { name: 'Abrir caja' }).click()
    await expect(cobro.getByRole('alert')).toHaveCount(0)
    await cobro.getByRole('button', { name: 'Confirmar cobro' }).click()
    await ventaRegistrada(page)
    expect(await ventas()).toHaveLength(1)
})

test('E2E-CAJ-07: una respuesta de antes de abrir la caja no la muestra cerrada de nuevo', async ({ page }) => {
    const nombre = 'E2E Caja Atrasada'
    await articulo('E2E-CAJ-7', nombre)
    await cerrarCajaApi(admin, caja1)
    await entrar(page, 'cajero')
    await expect(avisoCaja(page)).toContainText('está cerrada')
    await agregar(page, nombre, nombre, 'Unidad')

    // Al tocar «Cobrar» se pregunta cómo están las cajas: esa respuesta, con la caja cerrada, llega cuando ya se abrió.
    let soltar = () => {}
    const abierta = new Promise<void>((listo) => { soltar = listo })
    await page.route('**/api/cajas', async (ruta) => {
        const respuesta = await ruta.fetch()
        await abierta
        await ruta.fulfill({ response: respuesta })
    })
    await page.getByRole('button', { name: /^Cobrar/ }).click()
    const abrir = dialogo(page, 'Abrir la caja')
    await abrir.getByLabel('Fondo inicial').fill('0')
    await abrir.getByRole('button', { name: 'Abrir caja' }).click()
    await expect(dialogoCobro(page)).toBeVisible()
    const atrasada = page.waitForResponse('**/api/cajas')
    soltar()
    await atrasada

    await dialogoCobro(page).getByRole('button', { name: 'Confirmar cobro' }).click()
    await ventaRegistrada(page)
    await cerrarResultado(page)
    await expect(avisoCaja(page)).toHaveCount(0)
})

test('E2E-CAJ-05: el auditor ve las cuentas y no toca la caja; el auxiliar no la ve', async ({ page, browser }) => {
    await entrar(page, 'auditor')
    await menu(page, 'Caja').click()
    await expect(page.getByRole('table', { name: 'Cuentas del arqueo' })).toBeVisible()
    for (const boton of ['Ingreso', 'Retiro', 'Cerrar caja']) await expect(page.getByRole('button', { name: boton, exact: true })).toHaveCount(0)
    await expect(page.getByRole('tab', { name: 'Cajas' })).toHaveCount(0)

    const otro = await otroNavegador(browser, 'auxiliar')
    const deposito = await otro.newPage()
    await entrar(deposito, 'auxiliar')
    await expect(menu(deposito, 'Productos')).toBeVisible()
    await expect(menu(deposito, 'Caja')).toHaveCount(0)
    await otro.close()
})

test.describe('en un celular', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

    test('E2E-CAJ-06: los diálogos entran en la pantalla y los importes se ven sin desplazar las tablas', async ({ page }) => {
        const art = await articulo('E2E-CAJ-6', 'E2E Caja Celular')
        await cerrarCajaApi(admin, caja1)
        // Con el tamaño 125 % es donde menos lugar hay.
        await page.addInitScript(() => localStorage.setItem('farmacia.apariencia', JSON.stringify({ escala: '125' })))
        const entra = async (d: Locator) => {
            await expect(d).toBeVisible()
            expect(await cortados(d)).toEqual([])
            expect(await d.evaluate((e) => e.scrollWidth <= e.clientWidth), 'el diálogo no se desplaza de costado').toBe(true)
            expect(await d.locator('label').evaluateAll((todas) => todas.filter((l) => l.scrollWidth > l.clientWidth).map((l) => l.textContent)), 'nombres tapados por su campo').toEqual([])
        }
        const seVe = async (l: Locator) => {
            await expect(l.first()).toBeVisible()
            expect(await l.evaluateAll((todos) => todos.filter((e) => e.getBoundingClientRect().right > innerWidth).map((e) => e.textContent)), 'quedó fuera de la pantalla').toEqual([])
        }
        await entrar(page, 'administrador')
        await page.getByRole('button', { name: 'Menú', exact: true }).click()
        await page.getByRole('button', { name: 'Caja', exact: true }).click()
        await page.getByRole('button', { name: 'Abrir caja' }).click()
        await entra(dialogo(page, 'Abrir la caja'))
        await dialogo(page, 'Abrir la caja').getByLabel('Fondo inicial').fill('1250000')
        await dialogo(page, 'Abrir la caja').getByRole('button', { name: 'Abrir caja' }).click()
        await expect(dialogo(page, 'Abrir la caja')).toBeHidden()

        const venta = await vender(admin, art, 5, { efectivo: 2 * PRECIO, tarjeta_debito: PRECIO, tarjeta_credito: PRECIO, transferencia: PRECIO })
        await esperarFacturaAprobada(admin, venta)
        const { items: [vendido] } = await datoDe<{ items: { id: number }[] }>(await admin.get(`/api/ventas/${venta}`))
        const devolucion = { idempotencia: randomUUID(), cajaId: caja1, motivoSifen: 2, motivo: 'Producto equivocado', items: [{ ventaItemId: vendido.id, cantidad: 1 }] }
        await datoDe(await admin.post(`/api/ventas/${venta}/devoluciones`, { data: devolucion }))
        await page.getByRole('button', { name: 'Ingreso', exact: true }).click()
        const ingreso = dialogo(page, 'Ingreso de efectivo')
        await entra(ingreso)
        await ingreso.getByLabel('Importe').fill('45000')
        await ingreso.getByLabel('Motivo').fill('Cambio en monedas del banco')
        await ingreso.getByRole('button', { name: 'Anotar ingreso' }).click()
        const [cuentas, operaciones] = ['Cuentas del arqueo', 'Operaciones de la caja'].map((t) => page.getByRole('table', { name: t }))
        await expect(cuentas.getByRole('row').filter({ hasText: 'Ingresos' })).toContainText('45.000')
        await datoDe(await admin.post(`/api/cajas/${caja1}/movimientos`, { data: { idempotencia: randomUUID(), tipo: 'retiro', monto: 1150000, motivo: 'Depósito en el banco' } }))
        // La nota de crédito entra cuando SIFEN la aprueba.
        await expect(async () => {
            await page.getByRole('button', { name: 'Actualizar' }).click()
            await expect(operaciones.getByText(/^Nota de crédito 001-001-\d{7}$/)).toBeVisible({ timeout: 1000 })
        }).toPass({ timeout: 20_000 })
        await expect(operaciones.getByText('−1.150.000')).toBeVisible()
        await seVe(cuentas.locator('tr > :last-child'))
        await seVe(operaciones.locator('tr > :last-child'))

        await page.getByRole('button', { name: 'Cerrar caja' }).click()
        const cerrar = dialogo(page, 'Cerrar Caja 1')
        for (const medio of ['Tarjeta de débito', 'Tarjeta de crédito', 'Transferencia']) await cerrar.getByLabel(medio).fill(String(PRECIO))
        await cerrar.getByLabel('Efectivo').fill('100000')
        await entra(cerrar)
        await cerrar.getByRole('button', { name: 'Cerrar caja' }).click()
        await expect(cerrar.getByRole('alert')).toContainText('Faltan Gs. 50.000')
        await entra(cerrar)
        await cerrar.getByRole('button', { name: 'Cerrar igual' }).click()
        const arqueo = dialogo(page, /^Arqueo N° \d+$/)
        await expect(arqueo.getByRole('row').filter({ hasText: 'Diferencia' })).toContainText('Faltan 50.000')
        await entra(arqueo)
        const cerradas = arqueo.getByRole('table', { name: 'Cuentas del arqueo' })
        await seVe(cerradas.locator('tr > :last-child'))
        // Las columnas del nombre y del total quedan fijas a los costados: no pueden tapar la del efectivo.
        const [efectivo, total] = await Promise.all([2, 6].map((n) => cerradas.locator(`thead tr > :nth-child(${n})`).boundingBox()))
        expect((efectivo?.x ?? 0) + (efectivo?.width ?? 999), 'el efectivo se ve entero').toBeLessThanOrEqual(total?.x ?? 0)
        await arqueo.getByRole('button', { name: 'Volver' }).click()

        await page.getByRole('tab', { name: 'Arqueos anteriores' }).click()
        const anteriores = page.getByRole('table', { name: 'Arqueos anteriores' })
        await seVe(anteriores.getByText('Faltan Gs. 50.000 en efectivo'))
        await seVe(anteriores.getByRole('button', { name: /^Ver el arqueo/ }))
        await page.getByRole('tab', { name: 'Cajas' }).click()
        await seVe(page.getByRole('table', { name: 'Cajas' }).getByRole('button'))
    })
})

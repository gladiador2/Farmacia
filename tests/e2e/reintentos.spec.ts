// E2E-REI: con una conexión inestable el servidor guarda y la respuesta se pierde. Volver a apretar el botón no puede
// cargar la compra dos veces ni devolver dos veces. Y lo dudoso de una compra (comprobante ya cargado, lote vencido) se
// confirma antes de sumar el stock.
import type { Page } from '@playwright/test'
import {
    abrirCobro, abrirVenta, agregar, apiComo, cerrarResultado, cobrar, consultarBase, crearArticulo, datoDe, dialogoResultado, entrar, expect, idLote, menu, saldoLote,
    test, ventaRegistrada,
} from './utils.ts'

/** El próximo POST a la ruta llega al servidor y se guarda, pero su respuesta se pierde. */
async function perderRespuesta(page: Page, ruta: string): Promise<void> {
    await page.route(ruta, async (r) => {
        await r.fetch()
        await r.abort('connectionreset')
    }, { times: 1 })
}

const dentroDe = (dias: number) => new Date(Date.now() + dias * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'America/Asuncion' })

async function cargarIngreso(page: Page, nombre: string, i: { proveedor: string; comprobante: string; lote: string; vencimiento: string; cantidad: number }): Promise<void> {
    await page.getByLabel('Buscar artículo').fill(nombre)
    await page.getByRole('button', { name: 'Buscar', exact: true }).click()
    await page.getByRole('button', { name: nombre }).click()
    await page.getByLabel('Proveedor').fill(i.proveedor)
    await page.getByLabel('Comprobante').fill(i.comprobante)
    await page.getByLabel('Lote', { exact: true }).fill(i.lote)
    await page.getByLabel('Vencimiento (último día válido)').fill(i.vencimiento)
    await page.getByLabel('Cantidad').fill(String(i.cantidad))
}

const ingresosDe = async (comprobante: string) =>
    (await consultarBase<{ n: number }>('SELECT count(*)::int AS n FROM pos.ingresos WHERE comprobante = $1', [comprobante]))[0].n

test('E2E-REI-01: se pierde la respuesta de una compra y reintentar no la carga dos veces', async ({ page }) => {
    const nombre = 'E2E Reintento de compra'
    await crearArticulo({ sku: 'E2E-REI-C', nombre, precio: 1000, lotes: [] })
    await entrar(page, 'auxiliar')
    await menu(page, 'Compras').click()
    await cargarIngreso(page, nombre, { proveedor: 'Distribuidora E2E', comprobante: '001-001-0000701', lote: 'REI-1', vencimiento: dentroDe(400), cantidad: 10 })

    await perderRespuesta(page, '**/api/lotes')
    const registrar = page.getByRole('button', { name: 'Registrar ingreso' })
    await registrar.click()
    await expect(page.getByRole('alert').filter({ hasText: 'puede que el ingreso ya esté guardado' })).toBeVisible()
    expect(await ingresosDe('001-001-0000701'), 'el servidor ya lo había guardado').toBe(1)

    await registrar.click()
    await expect(page.getByRole('status').filter({ hasText: /^El ingreso N° \d+ ya estaba registrado/ })).toBeVisible()
    expect(await ingresosDe('001-001-0000701')).toBe(1)
    expect(await saldoLote(await idLote('REI-1'))).toBe(10)
})

test('E2E-REI-02: un comprobante ya cargado y un lote vencido piden confirmación', async ({ page }) => {
    const nombre = 'E2E Compra dudosa'
    const art = await crearArticulo({ sku: 'E2E-REI-D', nombre, precio: 1000, lotes: [] })
    const api = await apiComo('auxiliar')
    await datoDe(await api.post('/api/lotes', {
        data: { proveedor: 'Droguería E2E', comprobante: '001-001-0000702', items: [{ articuloId: art.id, presentacionId: art.presentacionId, cantidad: 5, costoUnitario: 0, lote: 'DUD-1', vencimiento: dentroDe(400) }] },
    }))
    await api.dispose()

    await entrar(page, 'auxiliar')
    await menu(page, 'Compras').click()
    await cargarIngreso(page, nombre, { proveedor: 'DROGUERIA E2E', comprobante: '001 001 0000702', lote: 'DUD-2', vencimiento: dentroDe(-30), cantidad: 3 })
    const registrar = page.getByRole('button', { name: 'Registrar ingreso' })
    await registrar.click()
    const avisos = page.getByRole('alert').filter({ hasText: 'Revisá antes de registrar' })
    await expect(avisos).toContainText('ya está cargado: ingreso N°')
    await expect(avisos).toContainText('El lote DUD-2 de E2E Compra dudosa venció el')
    expect(await consultarBase('SELECT 1 FROM pos.lotes WHERE numero = $1', ['DUD-2'])).toHaveLength(0)

    // Con cualquier cambio hay que volver a mirar los avisos.
    await page.getByLabel('Cantidad').fill('4')
    await expect(avisos).toBeHidden()
    await registrar.click()
    await expect(avisos).toBeVisible()
    await page.getByRole('button', { name: 'Registrar igual' }).click()
    await expect(page.getByRole('status').filter({ hasText: /^Ingreso N° \d+ registrado/ })).toBeVisible()
    expect(await saldoLote(await idLote('DUD-2'))).toBe(4)
})

test('E2E-REI-03: se pierde la respuesta de una devolución; reintentar no devuelve dos veces y al cerrar se ve lo ya devuelto', async ({ page }) => {
    const nombre = 'E2E Reintento de devolución'
    const art = await crearArticulo({ sku: 'E2E-REI-V', nombre, precio: 3000, lotes: [{ numero: 'REI-V', diasVencimiento: 300, saldo: 5 }] })
    const admin = await apiComo('administrador')
    let id = 0
    try {
        await datoDe(await admin.put('/api/ajustes', { data: { 'ventas.emitirFactura': false } }))
        await entrar(page, 'regente')
        await agregar(page, nombre, nombre, 'Unidad', 4)
        id = await cobrar(page)
        await cerrarResultado(page)
    } finally {
        await datoDe(await admin.put('/api/ajustes', { data: { 'ventas.emitirFactura': true } }))
        await admin.dispose()
    }
    const devoluciones = async () => (await consultarBase<{ n: number }>('SELECT count(*)::int AS n FROM pos.devoluciones WHERE venta_id = $1', [id]))[0].n
    const detalle = await abrirVenta(page, id)
    const dev = page.getByRole('dialog', { name: 'Devolución' })
    const pedirUna = async () => {
        await detalle.getByRole('button', { name: 'Devolver' }).click()
        await dev.getByRole('spinbutton').fill('1')
        await dev.getByLabel('Motivo (queda en la bitácora)').fill('El cliente devuelve una unidad')
        await perderRespuesta(page, `**/api/ventas/${id}/devoluciones`)
        await dev.getByRole('button', { name: 'Registrar devolución' }).click()
        await expect(dev.getByRole('alert')).toContainText('puede que la devolución ya esté registrada')
    }

    await pedirUna()
    expect(await devoluciones(), 'el servidor ya la había registrado').toBe(1)
    await dev.getByRole('button', { name: 'Registrar devolución' }).click()
    await expect(dev).toBeHidden()
    await expect(detalle.getByRole('status')).toContainText('confirmada')
    expect(await devoluciones()).toBe(1)
    expect(await saldoLote(art.lotes['REI-V'])).toBe(2)

    // Si en lugar de reintentar se cierra la ventana, la venta se vuelve a leer y muestra lo que ya se devolvió.
    await pedirUna()
    await dev.getByRole('button', { name: 'Cancelar' }).click()
    await expect(detalle.getByRole('row').filter({ hasText: 'REI-V' }).getByRole('cell').nth(3)).toHaveText('2')
    expect(await devoluciones()).toBe(2)
})

test('E2E-REI-04: se pierde la respuesta de un cobro: reintentar no cobra dos veces, y si cambió el carrito avisa cuál es la venta ya registrada', async ({ page }) => {
    const nombre = 'E2E Reintento de cobro'
    const art = await crearArticulo({ sku: 'E2E-REI-K', nombre, precio: 2000, lotes: [{ numero: 'REI-K', diasVencimiento: 300, saldo: 10 }] })
    const ventas = async () => (await consultarBase<{ id: number }>('SELECT DISTINCT venta_id AS id FROM pos.venta_items WHERE articulo_id = $1 ORDER BY 1', [art.id])).map((v) => v.id)
    await entrar(page, 'cajero')

    // El mismo cobro otra vez: muestra la venta que ya estaba.
    await agregar(page, nombre, nombre, 'Unidad')
    const cobro = await abrirCobro(page)
    const confirmar = cobro.getByRole('button', { name: 'Confirmar cobro' })
    await perderRespuesta(page, '**/api/ventas')
    await confirmar.click()
    await expect(cobro.getByRole('alert')).toContainText('puede que la venta ya esté registrada')
    const [primera] = await ventas()
    expect(primera, 'el servidor ya la había registrado').toBeDefined()
    await confirmar.click()
    expect(await ventaRegistrada(page)).toBe(primera)
    await expect(dialogoResultado(page)).toContainText('YA REGISTRADA')
    await cerrarResultado(page)
    expect(await ventas()).toEqual([primera])

    // Con otro carrito no es el mismo cobro: antes de registrar otra venta dice cuál quedó.
    await agregar(page, nombre, nombre, 'Unidad')
    await abrirCobro(page)
    await perderRespuesta(page, '**/api/ventas')
    await confirmar.click()
    await expect(cobro.getByRole('alert')).toContainText('puede que la venta ya esté registrada')
    const [, segunda] = await ventas()
    expect(segunda, 'el servidor ya la había registrado').toBeDefined()
    await cobro.getByRole('button', { name: 'Cerrar' }).click()
    await agregar(page, nombre, nombre, 'Unidad')
    await abrirCobro(page)
    await confirmar.click()
    await expect(cobro.getByRole('alert')).toContainText(`venta N° ${segunda}`)
    await expect(cobro.getByRole('alert')).toContainText('Si confirmás de nuevo, se registra otra venta')
    expect(await ventas()).toEqual([primera, segunda])
    expect(await saldoLote(art.lotes['REI-K'])).toBe(8)

    // Ya avisada, la caja no queda trabada: si vuelve a cobrar, es otra venta.
    await confirmar.click()
    const tercera = await ventaRegistrada(page)
    expect(await ventas()).toEqual([primera, segunda, tercera])
    expect(await saldoLote(art.lotes['REI-K'])).toBe(6)
})

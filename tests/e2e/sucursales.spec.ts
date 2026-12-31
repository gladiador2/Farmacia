// E2E-SUC: dos sucursales en la misma base. La pantalla dice en cuál está y lo que se vende queda ahí, aunque otra pestaña trabaje en
// otra; con un cobro en duda no se cambia; y a quien le sacan la sucursal mientras vende se le pide otra.
// Corre después de todas las demás (playwright.config.ts): ellas prueban con una sola y acá se abre la segunda. Sola, con
// corepack pnpm test:e2e -- sucursales --no-deps
import { execFileSync } from 'node:child_process'
import type { Locator, Page } from '@playwright/test'
import type { SucursalDePrueba } from '../../lib/pos/pruebas/fixtures.ts'
import {
    abrirCobro, agregar, apiComo, cerrarResultado, cobrar, consultarBase, contraste, cortados, crearArticulo, datoDe, dialogoCobro, dialogoResultado, entrar, expect, menu,
    perderRespuesta, saldoLote, test, usuario,
} from './utils.ts'
import type { ArticuloCreado, ClaveE2E } from './utils.ts'

let centro: SucursalDePrueba
let norte: SucursalDePrueba

const encabezado = (page: Page): Locator => page.locator('header')
/** Lo que se ve en el encabezado es exactamente ese nombre. */
const estaEn = (page: Page, nombre: string) => expect(encabezado(page).getByText(nombre, { exact: true })).toBeVisible()
const selector = (page: Page): Locator => encabezado(page).getByRole('button', { name: /^Sucursal / })
const dialogo = (page: Page): Locator => page.getByRole('dialog', { name: 'Elegir la sucursal' })
const opcion = (page: Page, nombre: string): Locator => dialogo(page).getByRole('button', { name: nombre })

async function cambiarA(page: Page, nombre: string): Promise<void> {
    await selector(page).click()
    await opcion(page, nombre).click()
    await estaEn(page, nombre)
    await expect(dialogo(page)).toHaveCount(0)
}

/** Lo que hace quien administra los usuarios: dónde trabaja y, si hace falta, un permiso de más. */
async function trabajaEn(clave: ClaveE2E, sucursales: SucursalDePrueba[], permiso?: string): Promise<void> {
    const admin = await apiComo('administrador')
    const data = { sucursales: sucursales.map((s) => s.id), excepciones: permiso ? [{ permiso, concedido: true }] : [] }
    await datoDe(await admin.put(`/api/usuarios/${usuario(clave).id}`, { data }))
    await admin.dispose()
}

/** Un producto con un lote en cada sucursal: `<sku>-C` y `<sku>-N`. */
const enLasDos = (sku: string, nombre: string): Promise<ArticuloCreado> => crearArticulo({
    sku, nombre, precio: 5000,
    lotes: [{ numero: `${sku}-C`, diasVencimiento: 300, saldo: 10, sucursalId: centro.id }, { numero: `${sku}-N`, diasVencimiento: 200, saldo: 10, sucursalId: norte.id }],
})

const ventasDe = (art: ArticuloCreado) => consultarBase<{ id: number; sucursal_id: number }>(
    'SELECT v.id, v.sucursal_id FROM pos.ventas v WHERE EXISTS (SELECT 1 FROM pos.venta_items i WHERE i.venta_id = v.id AND i.articulo_id = $1) ORDER BY v.id', [art.id]
)

test('E2E-SUC-01: con una sola sucursal nada dice que puede haber otras', async ({ page }) => {
    await entrar(page, 'cajero')
    await expect(encabezado(page)).toContainText('Casa central · punto 001')
    await expect(selector(page)).toHaveCount(0)
    await expect(dialogo(page)).toHaveCount(0)
    const secciones = page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button')
    await expect(secciones.first()).toBeVisible()
    for (const seccion of await secciones.all()) {
        await seccion.click()
        await expect(page.getByRole('heading', { level: 1 }).first()).toBeAttached()
        await expect(page.getByText(/sucursal/i), await seccion.innerText()).toHaveCount(0)
    }
})

test.describe('con Centro y Norte', () => {
    test.beforeAll(() => {
        const salida = execFileSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'tests/e2e/segunda-sucursal.ts', String(usuario('administrador').id)], { encoding: 'utf8' })
        ;({ centro, norte } = JSON.parse(salida.trim().split('\n').at(-1) ?? '') as { centro: SucursalDePrueba; norte: SucursalDePrueba })
    })

    test('E2E-SUC-02: dos pestañas en dos sucursales, y cada venta queda en la que dice su encabezado', async ({ page }) => {
        const nombre = 'E2E Dos Pestañas'
        const art = await enLasDos('E2E-SUC-2', nombre)
        await trabajaEn('cajero', [centro, norte])
        await entrar(page, 'cajero')
        // Trabaja en dos y la terminal todavía no sabe en cuál: antes que nada, se le pregunta.
        await expect(dialogo(page)).toContainText('Elegí en qué sucursal estás trabajando')
        await expect(page.getByLabel('Buscar producto')).toHaveCount(0)
        await opcion(page, 'Centro').click()
        await estaEn(page, 'Centro')

        const otra = await page.context().newPage()
        await otra.goto('/')
        await estaEn(otra, 'Centro')
        await cambiarA(otra, 'Norte')

        // La cookie ya dice Norte; esta pestaña sigue en Centro.
        for (const p of [page, otra]) await agregar(p, nombre, nombre, 'Unidad')
        const enCentro = await cobrar(page)
        const enNorte = await cobrar(otra)
        await estaEn(page, 'Centro')
        expect(await ventasDe(art)).toEqual([{ id: enCentro, sucursal_id: centro.id }, { id: enNorte, sucursal_id: norte.id }])
        expect([await saldoLote(art.lotes['E2E-SUC-2-C']), await saldoLote(art.lotes['E2E-SUC-2-N'])]).toEqual([9, 9])
    })

    test('E2E-SUC-02: en una que solo puede mirar, la venta dice por qué no se cobra y deja cambiar', async ({ page }) => {
        const nombre = 'E2E Solo Mirar'
        await enLasDos('E2E-SUC-M', nombre)
        await trabajaEn('regente', [centro], 'sucursales.ver_todas')
        await entrar(page, 'regente')
        await estaEn(page, 'Centro')
        await selector(page).click()
        await expect(opcion(page, 'Centro')).toBeDisabled()
        await expect(opcion(page, 'Norte')).toContainText('Solo ver')
        await opcion(page, 'Norte').click()
        await estaEn(page, 'Norte')
        const soloVer = encabezado(page).getByText('solo ver', { exact: true })
        expect(await contraste(soloVer)).toBeGreaterThanOrEqual(4.5)
        const motivo = 'No trabajás en «Norte»: solo podés ver sus datos'
        const aviso = page.getByRole('status').filter({ hasText: motivo })
        await expect(aviso).toBeVisible()
        await agregar(page, nombre, nombre, 'Unidad')
        await page.getByRole('button', { name: /^Cobrar/ }).click()
        await expect(aviso).toHaveCount(2)
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await page.getByRole('button', { name: 'Cambiar de sucursal' }).click()
        await opcion(page, 'Centro').click()
        await estaEn(page, 'Centro')
        await expect(aviso).toHaveCount(0)
    })

    test('E2E-SUC-02: guardar algo que vuelve a pedir la página no la pasa a la sucursal que eligió otra pestaña', async ({ page }) => {
        await entrar(page, 'administrador')
        await opcion(page, 'Centro').click()
        await estaEn(page, 'Centro')
        const otra = await page.context().newPage()
        await otra.goto('/')
        await cambiarA(otra, 'Norte')
        await otra.close()

        await page.getByRole('button', { name: 'Configuración', exact: true }).click()
        const identidad = page.getByRole('region', { name: 'Identidad del negocio' })
        const nombre = identidad.getByLabel('Nombre comercial')
        const anterior = await nombre.inputValue()
        for (const n of ['Farmacia Dos Pestañas', anterior]) {
            await nombre.fill(n)
            await identidad.getByRole('button', { name: 'Guardar nombre' }).click()
            // Hasta que el encabezado no lo muestra, la página todavía no volvió.
            await expect(encabezado(page)).toContainText(n)
            await estaEn(page, 'Centro')
        }
        const pedido = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/lotes' || new URL(r.url()).pathname === '/api/farmacia/alertas')
        await menu(page, 'Alertas de stock').click()
        expect((await pedido).headers()['x-sucursal']).toBe(String(centro.id))
    })

    test('E2E-SUC-02: el encabezado dice la sucursal en cualquier ancho y nada de él se sale de la pantalla', async ({ page }) => {
        const largo = 'Sucursal Shopping del Sol, local 214'
        await consultarBase('UPDATE pos.sucursales SET nombre = $2 WHERE id = $1', [norte.id, largo])
        try {
            await entrar(page, 'administrador')
            await opcion(page, largo).click()
            await estaEn(page, largo)
            await expect(encabezado(page).getByText('SIFEN', { exact: false }).first()).toBeVisible()
            const mal: string[] = []
            const revisar = async (nombre: string, entero: boolean) => {
                for (const ancho of [1920, 1366, 1121, 1120, 1024, 851, 850, 768, 651, 650, 390]) for (const escala of ['100', '125']) {
                    await page.setViewportSize({ width: ancho, height: 800 })
                    const sobra = await encabezado(page).evaluate((h, e) => {
                        document.documentElement.dataset.escala = e
                        return h.scrollWidth - h.clientWidth
                    }, escala)
                    const donde = `«${nombre}», ${ancho} px al ${escala} %`
                    if (sobra > 0) mal.push(`${donde}: al encabezado le sobran ${sobra} px`)
                    mal.push(...(await cortados(encabezado(page))).map((x) => `${donde}: ${x}`))
                    const [barra, caja] = [await encabezado(page).boundingBox(), await selector(page).boundingBox()]
                    if (!barra || !caja || caja.width < 90 || caja.y < barra.y || caja.y + caja.height > barra.y + barra.height) mal.push(`${donde}: no se lee: ${JSON.stringify(caja)}`)
                    const cortado = await encabezado(page).getByText(nombre, { exact: true }).evaluate((e) => e.scrollWidth > e.clientWidth)
                    if (entero && cortado) mal.push(`${donde}: sale cortado`)
                }
            }
            await revisar(largo, false)
            await consultarBase('UPDATE pos.sucursales SET nombre = $2 WHERE id = $1', [norte.id, norte.nombre])
            await page.reload()
            await estaEn(page, norte.nombre)
            await revisar(norte.nombre, true)
            expect(mal).toEqual([])
        } finally {
            await consultarBase('UPDATE pos.sucursales SET nombre = $2 WHERE id = $1', [norte.id, norte.nombre])
        }
    })

    test('E2E-SUC-03: con un cobro sin confirmar no se cambia; si la página vuelve en otra, ofrece volver, y es una sola venta', async ({ page }) => {
        const nombre = 'E2E Cobro En Duda'
        const art = await enLasDos('E2E-SUC-3', nombre)
        await trabajaEn('cajero', [centro, norte])
        await entrar(page, 'cajero')
        await opcion(page, 'Centro').click()
        await agregar(page, nombre, nombre, 'Unidad')
        const cobro = await abrirCobro(page)
        await perderRespuesta(page, '**/api/ventas')
        await cobro.getByRole('button', { name: 'Confirmar cobro' }).click()
        await expect(cobro.getByRole('alert')).toContainText('puede que la venta ya esté registrada')
        await cobro.getByRole('button', { name: 'Cerrar' }).click()

        const noDeja = async () => {
            await selector(page).click()
            await expect(dialogo(page).getByRole('alert')).toContainText('Quedó un cobro sin confirmar')
            await expect(opcion(page, 'Norte')).toHaveCount(0)
            await page.keyboard.press('Escape')
            await expect(dialogo(page)).toHaveCount(0)
        }
        await noDeja()

        // Otra pestaña pasa la terminal a Norte y esta se recarga.
        const otra = await page.context().newPage()
        await otra.goto('/')
        await cambiarA(otra, 'Norte')
        await otra.close()
        await page.reload()
        await estaEn(page, 'Norte')
        await expect(page.getByText('Quedó un cobro sin confirmar en «Centro»')).toBeVisible()
        await agregar(page, nombre, nombre, 'Unidad')
        await expect(page.getByRole('status')).toContainText('Primero hay que recuperar o descartar la venta')

        await page.getByRole('button', { name: 'Volver a «Centro»' }).click()
        await estaEn(page, 'Centro')
        await expect(page.getByText('1 línea', { exact: true })).toBeVisible()
        await noDeja()
        const venta = await cobrar(page)
        await expect(dialogoResultado(page)).toContainText('Este cobro ya estaba registrado: no se cobró otra vez')
        await cerrarResultado(page)
        expect(await ventasDe(art)).toEqual([{ id: venta, sucursal_id: centro.id }])
        expect([await saldoLote(art.lotes['E2E-SUC-3-C']), await saldoLote(art.lotes['E2E-SUC-3-N'])]).toEqual([9, 10])
        // Ya se sabe qué pasó: se puede cambiar.
        await cambiarA(page, 'Norte')
        await expect(page.getByText('Tu venta comienza aquí')).toBeVisible()
    })

    test('E2E-SUC-03: con el carrito ya vacío no hay cobro que confirmar: se puede cambiar y la otra sucursal lo recuerda', async ({ page }) => {
        const nombre = 'E2E Cobro Olvidado'
        const art = await enLasDos('E2E-SUC-O', nombre)
        await trabajaEn('cajero', [centro, norte])
        await entrar(page, 'cajero')
        await opcion(page, 'Centro').click()
        await agregar(page, nombre, nombre, 'Unidad')
        const cobro = await abrirCobro(page)
        await perderRespuesta(page, '**/api/ventas')
        await cobro.getByRole('button', { name: 'Confirmar cobro' }).click()
        await expect(cobro.getByRole('alert')).toContainText('puede que la venta ya esté registrada')
        await cobro.getByRole('button', { name: 'Cerrar' }).click()
        page.once('dialog', (d) => void d.accept())
        await page.getByRole('button', { name: 'Limpiar' }).click()
        await expect(page.getByText('Tu venta comienza aquí')).toBeVisible()

        await selector(page).click()
        await expect(dialogo(page)).toContainText('Quedó un cobro sin confirmar en «Centro»')
        await opcion(page, 'Norte').click()
        await estaEn(page, 'Norte')
        await expect(page.getByText('Quedó un cobro sin confirmar en «Centro»')).toBeVisible()
        await page.getByRole('button', { name: 'Descartar' }).click()
        await agregar(page, nombre, nombre, 'Unidad')
        const enNorte = await cobrar(page)
        await expect(dialogoResultado(page)).not.toContainText('YA REGISTRADA')
        const ventas = await ventasDe(art)
        expect(ventas.map((v) => v.sucursal_id)).toEqual([centro.id, norte.id])
        expect(ventas[1].id).toBe(enNorte)
    })

    test('E2E-SUC-03: una venta sin cobrar queda guardada en su sucursal; en la otra se vuelve a ella o se descarta', async ({ page }) => {
        const nombre = 'E2E Venta A Medias'
        await enLasDos('E2E-SUC-G', nombre)
        await trabajaEn('cajero', [centro, norte])
        await entrar(page, 'cajero')
        await opcion(page, 'Centro').click()
        await agregar(page, nombre, nombre, 'Unidad', 2)
        await selector(page).click()
        await expect(dialogo(page)).toContainText('La venta sin cobrar (1 línea) queda guardada')
        await opcion(page, 'Norte').click()
        await estaEn(page, 'Norte')
        await expect(page.getByText('Hay una venta sin cobrar en «Centro»')).toBeVisible()
        await page.getByRole('button', { name: 'Volver a «Centro»' }).click()
        await estaEn(page, 'Centro')
        await expect(page.getByRole('button', { name: /^Cobrar/ })).toContainText('10.000')

        await cambiarA(page, 'Norte')
        await page.getByRole('button', { name: 'Descartar' }).click()
        await expect(page.getByText('Tu venta comienza aquí')).toBeVisible()
        await agregar(page, nombre, nombre, 'Unidad')
        await expect(page.getByRole('button', { name: /^Cobrar/ })).toContainText('5.000')
        await page.reload()
        await expect(page.getByRole('button', { name: /^Cobrar/ })).toContainText('5.000')
    })

    test('E2E-SUC-04: le sacan la sucursal a quien está vendiendo: lo próximo que hace le pide otra, y puede salir', async ({ page }) => {
        const nombre = 'E2E Sin Sucursal'
        const art = await enLasDos('E2E-SUC-4', nombre)
        await trabajaEn('cajero', [norte])
        await entrar(page, 'cajero')
        // Trabaja en una sola: no hay nada que elegir.
        await estaEn(page, 'Norte')
        await expect(selector(page)).toHaveCount(0)
        await agregar(page, nombre, nombre, 'Unidad')
        const cobro = await abrirCobro(page)

        await trabajaEn('cajero', [centro])
        await cobro.getByRole('button', { name: 'Confirmar cobro' }).click()
        await expect(dialogo(page)).toContainText('Ya no podés ver esa sucursal: elegí otra')
        await expect(dialogo(page).getByRole('button', { name: 'Cerrar' })).toHaveCount(0)
        await page.keyboard.press('Escape')
        await expect(dialogo(page)).toBeVisible()
        await expect(opcion(page, 'Norte')).toHaveCount(0)
        await opcion(page, 'Centro').click()
        await estaEn(page, 'Centro')
        await expect(page.getByText('Hay una venta sin cobrar en otra sucursal')).toBeVisible()
        await expect(page.getByRole('button', { name: /^Volver/ })).toHaveCount(0)
        await page.getByRole('button', { name: 'Descartar' }).click()

        // Otra vez, y ahora sale.
        await trabajaEn('cajero', [norte])
        await menu(page, 'Productos').click()
        await expect(dialogo(page)).toBeVisible()
        await dialogo(page).getByRole('button', { name: 'Salir' }).click()
        await expect(page).toHaveURL(/\/login/)
        expect(await ventasDe(art)).toEqual([])

        // Sin ninguna asignada también entra, y lo único que puede hacer es salir.
        await consultarBase('DELETE FROM pos.usuario_sucursales WHERE usuario_id = $1', [usuario('cajero').id])
        await entrar(page, 'cajero')
        await expect(dialogo(page)).toContainText('No tenés ninguna sucursal asignada: pedile a quien administra los usuarios')
        await expect(dialogoCobro(page)).toHaveCount(0)
        await dialogo(page).getByRole('button', { name: 'Salir' }).click()
        await expect(page).toHaveURL(/\/login/)
    })
})

// E2E-SUC: dos sucursales en la misma base. La pantalla dice en cuál está y lo que se vende queda ahí, aunque otra pestaña trabaje en
// otra; con un cobro en duda no se cambia; a quien le sacan la sucursal mientras vende se le pide otra; quien ve más de una filtra las
// listas, y lo de otra lo mira sin botones; y se abre una tercera desde las pantallas, hasta vender en ella.
// Corre después de todas las demás (playwright.config.ts): ellas prueban con una sola y acá se abre la segunda. Sola, con
// corepack pnpm test:e2e -- sucursales --no-deps
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import type { SucursalDePrueba } from '../../lib/pos/pruebas/fixtures.ts'
import { recorrerPantallas } from './recorrido.ts'
import {
    abrirCajaApi, abrirCobro, abrirVenta, agregar, apiComo, cajasApi, cerrarCajaApi, cerrarResultado, cobrar, consultarBase, contraste, cortados, crearArticulo, datoDe, demorar,
    dialogoCobro, dialogoResultado, entrar, expect, menu, otroNavegador, perderRespuesta, saldoLote, sinPedidos, test, usuario, ventaRegistrada,
} from './utils.ts'
import type { ArticuloCreado, ClaveE2E } from './utils.ts'

let centro: SucursalDePrueba
let norte: SucursalDePrueba

/** El de la aplicación: Facturación tiene, además, el suyo. */
const encabezado = (page: Page): Locator => page.locator('header').first()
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

/** Lo que hace quien administra los usuarios: dónde trabaja y, si hace falta, permisos de más. */
async function trabajaEn(clave: ClaveE2E, sucursales: SucursalDePrueba[], ...permisos: string[]): Promise<void> {
    const admin = await apiComo('administrador')
    const data = { sucursales: sucursales.map((s) => s.id), excepciones: permisos.map((permiso) => ({ permiso, concedido: true })) }
    await datoDe(await admin.put(`/api/usuarios/${usuario(clave).id}`, { data }))
    await admin.dispose()
}

/** Un producto con un lote en cada sucursal: `<sku>-C` y `<sku>-N`. */
const enLasDos = (sku: string, nombre: string): Promise<ArticuloCreado> => crearArticulo({
    sku, nombre, precio: 5000,
    lotes: [{ numero: `${sku}-C`, diasVencimiento: 300, saldo: 10, sucursalId: centro.id }, { numero: `${sku}-N`, diasVencimiento: 200, saldo: 10, sucursalId: norte.id }],
})

/** De qué sucursal es una lista. Lo tiene solo quien ve más de una. */
const filtro = (page: Page): Locator => page.getByRole('combobox', { name: /^Sucursal/ })
const columna = (page: Page): Locator => page.getByRole('columnheader', { name: 'SUCURSAL', exact: true })
const conTexto = (page: Page, texto: string): Locator => page.getByRole('row').filter({ has: page.getByText(texto, { exact: true }) })
const secciones = (page: Page): Locator => page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button')

/** Lo que deja un día de trabajo en una sucursal: una venta de ese lote y un arqueo cerrado. La caja queda abierta de nuevo. */
async function diaDeTrabajo(s: SucursalDePrueba, art: ArticuloCreado, lote: string): Promise<{ venta: number; factura: string; arqueo: number }> {
    const api = await apiComo('administrador', s.id)
    const { venta } = await datoDe<{ venta: { id: number; documento: { numero: string } } }>(await api.post('/api/ventas', {
        data: {
            idempotencia: randomUUID(), cajaId: s.cajaId, cliente: { documento: '4567890', documentoTipo: 1, nombre: 'Cliente Filtrar' },
            items: [{ presentacionId: art.presentacionId, loteId: art.lotes[lote], cantidad: 1 }], pagos: [{ tipo: 'efectivo', monto: 5000 }],
        },
    }))
    const arqueo = (await cajasApi(api)).find((k) => k.id === s.cajaId)?.arqueo?.id ?? 0
    await cerrarCajaApi(api, s.cajaId)
    await abrirCajaApi(api, s.cajaId)
    await api.dispose()
    return { venta: venta.id, factura: venta.documento.numero, arqueo }
}

const ventasDe = (art: ArticuloCreado) => consultarBase<{ id: number; sucursal_id: number }>(
    'SELECT v.id, v.sucursal_id FROM pos.ventas v WHERE EXISTS (SELECT 1 FROM pos.venta_items i WHERE i.venta_id = v.id AND i.articulo_id = $1) ORDER BY v.id', [art.id]
)

test('E2E-SUC-01: con una sola sucursal nada dice que puede haber otras', async ({ page }) => {
    await entrar(page, 'cajero')
    await expect(encabezado(page)).toContainText('Casa central · punto 001')
    await expect(selector(page)).toHaveCount(0)
    await expect(dialogo(page)).toHaveCount(0)
    await expect(secciones(page).first()).toBeVisible()
    for (const seccion of await secciones(page).all()) {
        await seccion.click()
        await expect(page.getByRole('heading', { level: 1 }).first()).toBeAttached()
        await expect(page.getByText(/sucursal/i), await seccion.innerText()).toHaveCount(0)
    }
})

test('E2E-SUC-01: a quien las administra, «Sucursales» le dice que hay una sola y qué hace falta para abrir otra', async ({ page }) => {
    await entrar(page, 'administrador')
    await menu(page, 'Sucursales').click()
    await expect(page.getByRole('list', { name: 'Sucursales' }).getByText('Casa central', { exact: true })).toBeVisible()
    await expect(page.getByText('La farmacia tiene una sola: su nombre se muestra recién cuando hay otra.')).toBeVisible()
    await expect(page.getByText('Para agregar otra hace falta un establecimiento, con su punto de expedición, con el que no facture ninguna')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Cerrar', exact: true })).toHaveCount(0)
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

        await sinPedidos(page)
        await trabajaEn('cajero', [centro])
        await cobro.getByRole('button', { name: 'Confirmar cobro' }).click()
        await expect(dialogo(page)).toContainText('Ya no podés ver esa sucursal: elegí otra')
        // Mientras elige, la pantalla no vuelve a pedir una y otra vez lo que le negaron.
        await sinPedidos(page)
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
        await sinPedidos(page)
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

    test('E2E-SUC-05: quien administra usuarios pero no sucursales asigna solo la suya, y no toca lo que es de toda la empresa', async ({ page }) => {
        await trabajaEn('cajero', [norte])
        await trabajaEn('regente', [centro], 'usuarios.administrar', 'facturacion_electronica.configurar', 'ajustes.editar')
        await entrar(page, 'regente')
        await estaEn(page, 'Centro')
        await expect(menu(page, 'Usuarios')).toBeVisible()
        await expect(menu(page, 'Sucursales')).toHaveCount(0)
        await menu(page, 'Usuarios').click()
        const fila = (clave: ClaveE2E) => page.getByRole('row').filter({ has: page.getByText(usuario(clave).usuario, { exact: true }) })
        // El que trabaja solo en Norte no está; a quien puede más se lo ve, y no se lo toca.
        await expect(fila('auxiliar')).toContainText('Centro')
        await expect(fila('cajero')).toHaveCount(0)
        await expect(fila('administrador')).toContainText('Tiene permisos que vos no tenés')
        await expect(fila('administrador').getByRole('button').or(fila('administrador').getByRole('combobox')).and(page.locator(':enabled'))).toHaveCount(0)
        await fila('auxiliar').getByRole('button', { name: /^Cambiar las sucursales/ }).click()
        await expect(fila('auxiliar').getByRole('checkbox')).toHaveCount(1)
        await fila('auxiliar').getByRole('checkbox', { name: 'Centro' }).uncheck()
        await fila('auxiliar').getByRole('button', { name: 'Guardar' }).click()
        await expect(fila('auxiliar').getByRole('alert')).toHaveText('Elegí en qué sucursales trabaja')
        await fila('auxiliar').getByRole('button', { name: 'Cancelar' }).click()

        // Con la cuenta de quien también trabaja en otra se entra a esa: desde acá solo se lo saca de la propia.
        await trabajaEn('cajero', [centro, norte])
        await menu(page, 'Productos').click()
        await menu(page, 'Usuarios').click()
        await expect(fila('cajero')).toContainText('También trabaja en otra sucursal')
        await expect(fila('cajero')).not.toContainText('Norte')
        const habilitados = fila('cajero').getByRole('button').or(fila('cajero').getByRole('combobox')).and(page.locator(':enabled'))
        await expect(habilitados).toHaveText(['Cambiar'])
        await habilitados.click()
        await fila('cajero').getByRole('checkbox', { name: 'Centro' }).uncheck()
        await fila('cajero').getByRole('button', { name: 'Guardar' }).click()
        await expect(fila('cajero')).toHaveCount(0)
        expect(await consultarBase('SELECT sucursal_id FROM pos.usuario_sucursales WHERE usuario_id = $1', [usuario('cajero').id])).toEqual([{ sucursal_id: norte.id }])

        const nuevo = page.getByRole('form', { name: 'Nuevo usuario' })
        await nuevo.getByLabel('Usuario').fill('e2e_de_centro')
        await nuevo.getByLabel('Nombre').fill('E2E De Centro')
        await expect(nuevo.getByRole('checkbox')).toHaveCount(1)
        await expect(nuevo.getByRole('checkbox', { name: 'Centro' })).toBeChecked()
        await nuevo.getByLabel('Rol').selectOption({ label: 'Auxiliar de farmacia' })
        await nuevo.getByRole('button', { name: 'Crear usuario' }).click()
        await expect(page.getByRole('status').filter({ hasText: 'Usuario creado' })).toBeVisible()
        await expect(page.getByRole('row').filter({ hasText: 'e2e_de_centro' }).getByRole('cell').nth(2)).toHaveText(/^Centro/)

        await page.getByText('Son de toda la empresa: los cambia quien ve todas las sucursales.').scrollIntoViewIfNeeded()
        await page.locator('summary').filter({ hasText: 'Cajero' }).click()
        await expect(page.locator('details[open]').getByRole('checkbox').first()).toBeDisabled()

        await menu(page, 'Factura electrónica').click()
        await expect(page.getByText('Solo lectura: es la configuración de toda la empresa y la cambia quien ve todas las sucursales.')).toBeVisible()
        await expect(page.getByRole('button', { name: 'Guardar' }).first()).toBeDisabled()

        // Lo que el servidor le negaría no se le ofrece.
        await menu(page, 'Ajustes del POS').click()
        await expect(page.getByRole('button', { name: 'Guardar ajustes' })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Guardar seguridad' })).toHaveCount(0)
        await page.getByRole('button', { name: 'Configuración', exact: true }).click()
        const identidad = page.getByRole('region', { name: 'Identidad del negocio' })
        await expect(identidad.getByLabel('Nombre comercial')).toBeDisabled()
        await expect(identidad).toContainText('Es de toda la empresa: lo cambia quien ve todas las sucursales.')
        await expect(identidad.getByRole('button', { name: 'Guardar nombre' })).toHaveCount(0)
    })

    test('E2E-SUC-06: el auditor filtra cada lista por sucursal, y con «Todas» cada renglón dice de cuál es', async ({ page }) => {
        const nombre = 'E2E Filtrar'
        const art = await enLasDos('E2E-SUC-6', nombre)
        const c = await diaDeTrabajo(centro, art, 'E2E-SUC-6-C')
        const n = await diaDeTrabajo(norte, art, 'E2E-SUC-6-N')
        await entrar(page, 'auditor')
        await estaEn(page, 'Centro')

        /** Arranca en la que dice el encabezado; con otra se ve solo lo de esa, y con «Todas», lo de las dos. */
        const revisar = async (deCentro: Locator, deNorte: Locator) => {
            await expect(filtro(page).locator('option')).toHaveText(['Centro', 'Norte', 'Todas'])
            await expect(deCentro).toBeVisible()
            await expect(deNorte).toHaveCount(0)
            await expect(columna(page)).toHaveCount(0)
            await filtro(page).selectOption({ label: 'Norte' })
            await expect(deNorte).toBeVisible()
            await expect(deCentro).toHaveCount(0)
            await filtro(page).selectOption({ label: 'Todas' })
            await expect(deCentro.getByRole('cell', { name: 'Centro', exact: true })).toBeVisible()
            await expect(deNorte.getByRole('cell', { name: 'Norte', exact: true })).toBeVisible()
            await expect(columna(page)).toBeVisible()
        }

        await menu(page, 'Ventas').click()
        await revisar(conTexto(page, `N° ${c.venta}`), conTexto(page, `N° ${n.venta}`))

        await menu(page, 'Kardex').click()
        await page.getByLabel('Buscar en el kardex').fill(nombre)
        const salida = (lote: string) => page.getByRole('row').filter({ hasText: lote }).filter({ hasText: 'Salida' })
        await revisar(salida('E2E-SUC-6-C'), salida('E2E-SUC-6-N'))

        const deNorte = await apiComo('administrador', norte.id)
        const { id } = await datoDe<{ id: number }>(await deNorte.post('/api/cajas', { data: { nombre: 'Caja De Norte' } }))
        await datoDe(await deNorte.put(`/api/cajas/${id}`, { data: { activa: false } }))
        await deNorte.dispose()
        await menu(page, 'Caja').click()
        await page.getByRole('tab', { name: 'Arqueos anteriores' }).click()
        await revisar(conTexto(page, `N° ${c.arqueo}`), conTexto(page, `N° ${n.arqueo}`))
        // Las cajas para filtrar son las de la sucursal elegida; de varias a la vez se repetirían los nombres.
        const cajas = page.getByLabel('Caja', { exact: false }).and(page.getByRole('combobox'))
        await expect(cajas).toHaveCount(0)
        await filtro(page).selectOption({ label: 'Norte' })
        await cajas.selectOption({ label: 'Caja De Norte' })
        await expect(page.getByText('No hay arqueos cerrados con estos filtros.')).toBeVisible()
        await filtro(page).selectOption({ label: 'Centro' })
        await expect(conTexto(page, `N° ${c.arqueo}`)).toBeVisible()

        await menu(page, 'Bitácora').click()
        await page.getByLabel('Acción').selectOption('venta.crear')
        await revisar(conTexto(page, `venta ${c.venta}`), conTexto(page, `venta ${n.venta}`))
        // Entrar al sistema no es de ninguna sucursal: sale solo con «Todas», y elegirla no borró el otro filtro.
        await expect(page.getByLabel('Acción')).toHaveValue('venta.crear')
        await page.getByLabel('Acción').selectOption('sesion.iniciar')
        await expect(page.getByRole('row').filter({ hasText: usuario('auditor').nombre }).first().getByRole('cell', { name: 'Toda la empresa', exact: true })).toBeVisible()
        // Mientras llega lo de la otra sucursal, la acción elegida sigue a la vista.
        const seguir = await demorar(page, /\/api\/bitacora\?/)
        await filtro(page).selectOption({ label: 'Centro' })
        await expect(page.getByRole('row').filter({ hasText: 'sesion.iniciar' })).toHaveCount(0)
        await expect(page.getByLabel('Acción')).toHaveValue('sesion.iniciar')
        seguir()
        await expect(page.getByText('No hay registros con estos filtros.')).toBeVisible()

        await menu(page, 'Facturación').click()
        const emitidos = async (factura: string) => {
            await expect(conTexto(page, factura)).toBeVisible()
            return Number((await page.getByRole('article').filter({ hasText: 'Documentos emitidos' }).locator('strong').innerText()).replace(/\D/g, ''))
        }
        const enCentro = await emitidos(c.factura)
        await filtro(page).selectOption({ label: 'Norte' })
        const enNorte = await emitidos(n.factura)
        await expect(conTexto(page, c.factura)).toHaveCount(0)
        await filtro(page).selectOption({ label: 'Todas' })
        expect(await emitidos(c.factura)).toBe(enCentro + enNorte)
        await expect(conTexto(page, n.factura).getByRole('cell', { name: 'Norte', exact: true })).toBeVisible()
    })

    test('E2E-SUC-06: el libro de controlados se consulta, se verifica y se exporta de a una sucursal', async ({ page }) => {
        const nombre = 'E2E Libro De Cada Una'
        await crearArticulo({
            sku: 'E2E-SUC-K', nombre, precio: 5000, condicionVenta: 'controlado_psicotropico',
            lotes: [{ numero: 'E2E-SUC-K-C', diasVencimiento: 300, saldo: 10, sucursalId: centro.id }, { numero: 'E2E-SUC-K-N', diasVencimiento: 300, saldo: 7, sucursalId: norte.id }],
        })
        await entrar(page, 'auditor')
        await menu(page, 'Libro de controlados').click()
        await expect(filtro(page).locator('option')).toHaveText(['Centro', 'Norte'])
        await page.getByLabel('Artículo').selectOption({ label: `${nombre} · E2E-SUC-K` })
        const lote = (numero: string) => page.getByRole('row').filter({ hasText: numero })
        await expect(lote('E2E-SUC-K-C')).toBeVisible()
        await expect(lote('E2E-SUC-K-N')).toHaveCount(0)
        await filtro(page).selectOption({ label: 'Norte' })
        // El artículo sigue elegido: así se compara el mismo entre sucursales.
        await expect(lote('E2E-SUC-K-N')).toBeVisible()
        await expect(lote('E2E-SUC-K-C')).toHaveCount(0)
        await expect(page.getByText('Saldo final: 7')).toBeVisible()
        expect(await page.getByRole('link', { name: 'Exportar CSV' }).getAttribute('href')).toContain(`sucursal=${norte.id}`)
        for (const boton of ['Verificar este artículo', 'Verificar todo']) {
            const pedido = page.waitForRequest((r) => r.url().includes('/libro/verificar'))
            await page.getByRole('button', { name: boton }).click()
            expect(new URL((await pedido).url()).searchParams.get('sucursal')).toBe(String(norte.id))
            await expect(page.getByRole('status')).toContainText('Libro de «Norte» íntegro')
        }
        // Lo que se verificó era de Norte.
        await filtro(page).selectOption({ label: 'Centro' })
        await expect(page.getByRole('status')).toHaveCount(0)
    })

    test('E2E-SUC-06: quien trabaja en una sola no ve filtros ni columnas de sucursal', async ({ page }) => {
        await trabajaEn('cajero', [norte])
        await entrar(page, 'cajero')
        await estaEn(page, 'Norte')
        await expect(secciones(page).first()).toBeVisible()
        const ninguno = async () => {
            await expect(page.getByRole('heading', { level: 1 }).first()).toBeAttached()
            await expect(page.getByText(/^Cargando…$/)).toHaveCount(0)
            await expect(filtro(page)).toHaveCount(0)
            await expect(columna(page)).toHaveCount(0)
        }
        for (const seccion of await secciones(page).all()) {
            await seccion.click()
            await ninguno()
            for (const pestana of await page.getByRole('tab').all()) {
                await pestana.click()
                await ninguno()
            }
        }
    })

    test('E2E-SUC-06: lo de otra sucursal se mira sin botones y con el motivo; para tocarlo hay que pasar a ella', async ({ page }) => {
        const nombre = 'E2E De Lejos'
        const art = await crearArticulo({
            sku: 'E2E-SUC-L', nombre, precio: 5000,
            lotes: [{ numero: 'E2E-SUC-L-C', diasVencimiento: 20, saldo: 10, sucursalId: centro.id }, { numero: 'E2E-SUC-L-N', diasVencimiento: 20, saldo: 10, sucursalId: norte.id }],
        })
        const { venta } = await diaDeTrabajo(norte, art, 'E2E-SUC-L-N')
        await trabajaEn('regente', [centro, norte])
        await entrar(page, 'regente')
        await opcion(page, 'Centro').click()
        await estaEn(page, 'Centro')

        await menu(page, 'Ventas').click()
        await expect(filtro(page).locator('option')).toHaveText(['Centro', 'Norte', 'Todas las tuyas'])
        await filtro(page).selectOption({ label: 'Norte' })
        await page.getByRole('button', { name: `Ver la venta ${venta}`, exact: true }).click()
        const detalle = page.getByRole('dialog', { name: `Venta N° ${venta}` })
        await expect(detalle.getByRole('status')).toContainText('Es de «Norte»: cambiá a esa sucursal para seguir')
        await expect(detalle.getByRole('button', { name: /^(Anular|Devolver)$/ })).toHaveCount(0)
        await expect(detalle.getByRole('button', { name: 'Reimprimir ticket' })).toBeEnabled()
        await detalle.getByRole('button', { name: 'Cerrar', exact: true }).click()

        const miraNorte = page.getByRole('status').filter({ hasText: 'Estás mirando «Norte»: para operar en ella cambiá de sucursal' })
        const ajustar = page.getByRole('button', { name: 'Ajustar stock' })
        await menu(page, 'Kardex').click()
        for (const cual of ['Centro', 'Todas las tuyas']) {
            await filtro(page).selectOption({ label: cual })
            await expect(ajustar).toBeVisible()
            await expect(miraNorte).toHaveCount(0)
        }
        await filtro(page).selectOption({ label: 'Norte' })
        await expect(miraNorte).toBeVisible()
        await expect(ajustar).toHaveCount(0)

        await menu(page, 'Alertas de stock').click()
        const criticos = page.getByRole('region', { name: /^Críticos/ })
        const lote = (numero: string) => criticos.getByRole('row').filter({ hasText: numero })
        await filtro(page).selectOption({ label: 'Todas las tuyas' })
        await expect(lote('E2E-SUC-L-C').getByRole('button')).toHaveText(['Cuarentena', 'Baja por retiro'])
        await expect(lote('E2E-SUC-L-N')).toContainText('Norte')
        await expect(lote('E2E-SUC-L-N').getByRole('button')).toHaveCount(0)
        const campana = encabezado(page).getByRole('button', { name: /^Alertas de stock/ })
        const deCentro = await campana.getAttribute('aria-label')
        await filtro(page).selectOption({ label: 'Norte' })
        await expect(lote('E2E-SUC-L-N')).toBeVisible()
        await expect(lote('E2E-SUC-L-C')).toHaveCount(0)
        await expect(lote('E2E-SUC-L-N').getByRole('button')).toHaveCount(0)
        // La campana cuenta lo de la sucursal en la que está.
        await expect(campana).toHaveAttribute('aria-label', deCentro ?? '')
        await miraNorte.getByRole('button', { name: 'Cambiar de sucursal' }).click()
        await opcion(page, 'Norte').click()
        await estaEn(page, 'Norte')

        const enNorte = await abrirVenta(page, venta)
        await expect(enNorte.getByText(/ · Norte$/)).toBeVisible()
        await expect(enNorte.getByRole('status')).toHaveCount(0)
        await expect(enNorte.getByRole('button', { name: 'Devolver' })).toBeEnabled()
        await expect(enNorte.getByRole('button', { name: 'Anular' })).toBeEnabled()
        await enNorte.getByRole('button', { name: 'Cerrar', exact: true }).click()

        // Lo que cambia el stock o la caja dice dónde.
        await menu(page, 'Kardex').click()
        await ajustar.click()
        await expect(page.getByRole('dialog', { name: 'Ajustar stock' })).toContainText('KARDEX · NORTE')
        await page.keyboard.press('Escape')
        await menu(page, 'Compras').click()
        await expect(page.getByText('Cada ítem entra a un lote de «Norte»')).toBeVisible()
        await menu(page, 'Caja').click()
        await page.getByRole('button', { name: 'Cerrar caja' }).click()
        await expect(page.getByRole('dialog', { name: 'Cerrar Caja 1' })).toContainText(/ARQUEO N° \d+ · NORTE/)
        await page.keyboard.press('Escape')
    })

    test('E2E-SUC-06: en una que solo puede mirar no se le ofrece cargar, ajustar, dar de baja ni manejar la caja', async ({ page }) => {
        await crearArticulo({
            sku: 'E2E-SUC-V', nombre: 'E2E Solo Ver', precio: 5000,
            lotes: [{ numero: 'E2E-SUC-V-C', diasVencimiento: 20, saldo: 10, sucursalId: centro.id }, { numero: 'E2E-SUC-V-N', diasVencimiento: 20, saldo: 10, sucursalId: norte.id }],
        })
        await trabajaEn('regente', [centro], 'sucursales.ver_todas', 'ajustes.editar')
        await entrar(page, 'regente')
        const soloVer = page.getByRole('main').getByRole('status').filter({ hasText: 'No trabajás en «Norte»: solo podés ver sus datos' })
        /** En la propia están todos los botones; en la otra, ninguno, con el motivo una sola vez. */
        const revisar = async (propia: boolean, lote: string) => {
            const botones = async (donde: Locator, ...nombres: string[]) => {
                for (const name of nombres) await expect(donde.getByRole('button', { name, exact: true }), name).toHaveCount(propia ? 1 : 0)
                await expect(soloVer).toHaveCount(propia ? 0 : 1)
                if (!propia) await expect(soloVer.getByRole('button', { name: 'Cambiar de sucursal' })).toBeVisible()
            }
            const pantalla = page.getByRole('main')
            await menu(page, 'Compras').click()
            await expect(page.getByRole('heading', { name: 'Ingreso de mercadería' })).toBeVisible()
            await botones(pantalla, 'Registrar ingreso')
            await menu(page, 'Kardex').click()
            await expect(page.getByRole('row').filter({ hasText: lote })).toBeVisible()
            await botones(pantalla, 'Ajustar stock')
            await menu(page, 'Alertas de stock').click()
            const fila = page.getByRole('row').filter({ hasText: lote })
            await expect(fila).toBeVisible()
            await botones(fila, 'Cuarentena', 'Baja por retiro')
            await menu(page, 'Caja').click()
            await expect(page.getByText('Abierta', { exact: true })).toBeVisible()
            await botones(pantalla, 'Ingreso', 'Retiro', 'Cerrar caja')
            await page.getByRole('tab', { name: 'Cajas' }).click()
            const caja = page.getByRole('table', { name: 'Cajas' }).getByRole('row').filter({ hasText: 'Caja 1' })
            await expect(caja).toBeVisible()
            await botones(caja, 'Cambiar nombre', 'Desactivar')
            await botones(pantalla, 'Agregar caja')
        }
        await estaEn(page, 'Centro')
        await revisar(true, 'E2E-SUC-V-C')
        await cambiarA(page, 'Norte')
        await revisar(false, 'E2E-SUC-V-N')
    })

    test('E2E-SUC-06: lo que es de toda la empresa lo dice, y las cajas, de qué sucursal son', async ({ page }) => {
        await entrar(page, 'administrador')
        await opcion(page, 'Norte').click()
        await estaEn(page, 'Norte')
        await menu(page, 'Ajustes del POS').click()
        await expect(page.getByText('Valen para todas las sucursales.')).toBeVisible()
        await expect(page.getByRole('button', { name: 'Guardar seguridad' })).toBeVisible()
        await menu(page, 'Ticket y KuDE').click()
        await expect(page.getByText('Vale para todas las sucursales.')).toBeVisible()
        await page.getByRole('button', { name: 'Configuración', exact: true }).click()
        const identidad = page.getByRole('region', { name: 'Identidad del negocio' })
        await expect(identidad).toContainText('los mismos en todas las sucursales y terminales')
        await expect(identidad.getByLabel('Nombre comercial')).toBeEnabled()
        await menu(page, 'Caja').click()
        await page.getByRole('tab', { name: 'Cajas' }).click()
        await expect(page.getByText('Son las cajas de «Norte»: cada sucursal tiene las suyas.')).toBeVisible()
        await expect(page.getByRole('button', { name: 'Agregar caja' })).toBeVisible()
    })

    test('E2E-SUC-07: con dos sucursales y un nombre largo, ninguna pantalla se sale del celular ni deja un campo sin marco', async ({ page }) => {
        test.slow()
        const largo = 'Sucursal Shopping del Sol, local 214'
        const art = await enLasDos('E2E-SUC-7', 'E2E En El Celular')
        const { venta, arqueo } = await diaDeTrabajo(norte, art, 'E2E-SUC-7-N')
        await consultarBase('UPDATE pos.sucursales SET nombre = $2 WHERE id = $1', [norte.id, largo])
        try {
            await entrar(page, 'administrador')
            await opcion(page, 'Centro').click()
            await estaEn(page, 'Centro')
            const conFiltro: string[] = []
            const { fallas } = await recorrerPantallas(page, async (pantalla) => {
                if (await filtro(page).count() === 0) return
                conFiltro.push(pantalla)
                const opciones = await filtro(page).locator('option').allTextContents()
                await filtro(page).selectOption({ label: opciones.includes('Todas') ? 'Todas' : largo })
            })
            expect(fallas).toEqual([])
            expect(conFiltro.sort()).toEqual(['Alertas de stock', 'Bitácora', 'Caja › Arqueos anteriores', 'Facturación', 'Kardex', 'Libro de controlados', 'Ventas'])

            const pc = page.viewportSize() ?? { width: 1366, height: 768 }
            const entraEnElCelular = async (dialogo: Locator) => {
                await expect(dialogo.getByText(new RegExp(` · ${largo}$`, 'i'))).toBeVisible()
                await page.setViewportSize({ width: 390, height: 844 })
                for (const escala of ['125', '100']) {
                    await page.evaluate((e) => { document.documentElement.dataset.escala = e }, escala)
                    expect(await cortados(dialogo), `al ${escala} %`).toEqual([])
                }
                await page.setViewportSize(pc)
                await dialogo.getByRole('button', { name: 'Cerrar', exact: true }).click()
            }
            await menu(page, 'Ventas').click()
            await filtro(page).selectOption({ label: largo })
            await page.getByRole('button', { name: `Ver la venta ${venta}`, exact: true }).click()
            await entraEnElCelular(page.getByRole('dialog', { name: `Venta N° ${venta}` }))
            await menu(page, 'Caja').click()
            await page.getByRole('tab', { name: 'Arqueos anteriores' }).click()
            await filtro(page).selectOption({ label: largo })
            await page.getByRole('button', { name: `Ver el arqueo ${arqueo}`, exact: true }).click()
            await entraEnElCelular(page.getByRole('dialog', { name: `Arqueo N° ${arqueo}` }))
        } finally {
            await consultarBase('UPDATE pos.sucursales SET nombre = $2 WHERE id = $1', [norte.id, norte.nombre])
        }
    })

    test('E2E-SUC-05: se abre otra sucursal desde las pantallas: se completa lo que le falta, se le asigna un cajero, se activa y se vende en ella', async ({ page, browser }) => {
        const nombre = 'Sur'
        const admin = await apiComo('administrador')
        await datoDe(await admin.post('/api/sifen/configuracion/establecimientos', { data: { codigo: '003', denominacion: 'Sucursal Sur', direccion: 'Ruta Sur', numeroCasa: 55, ciudad: 1, telefono: '0982000000', email: 'sur@prueba.com.py' } }))
        await datoDe(await admin.post('/api/sifen/configuracion/establecimientos/003/puntos', { data: { codigo: '001', descripcion: 'Caja 1' } }))
        await admin.dispose()

        await entrar(page, 'administrador')
        await opcion(page, 'Centro').click()
        await menu(page, 'Sucursales').click()
        const lista = page.getByRole('list', { name: 'Sucursales' })
        await expect(lista.getByRole('listitem').filter({ hasText: 'Centro' })).toContainText('Factura con 001-001')
        await page.getByLabel('Nombre de la sucursal nueva').fill(nombre)
        await page.getByLabel('Con qué factura').selectOption({ label: '003-001 · Sucursal Sur' })
        await page.getByRole('button', { name: 'Agregar sucursal' }).click()
        const sur = lista.getByRole('listitem').filter({ has: page.getByText(nombre, { exact: true }) })
        await expect(sur).toContainText('Cerrada')
        const faltan = sur.getByRole('list', { name: 'Para activarla' }).getByRole('listitem')
        await expect(faltan).toHaveCount(3)
        await expect(faltan.last()).toContainText('se elige en «Usuarios»')
        // Ya no queda ningún establecimiento con el que abrir otra.
        await expect(page.getByLabel('Nombre de la sucursal nueva')).toHaveCount(0)
        await expect(page.getByText('Para agregar otra hace falta un establecimiento')).toBeVisible()
        await sur.getByRole('button', { name: 'Activar' }).click()
        await expect(sur.getByRole('alert')).toHaveText('«Sur» todavía no se puede activar: falta completarla')

        await menu(page, 'Factura electrónica').click()
        await expect(page.getByText('cada sucursal factura con el suyo')).toBeVisible()
        await page.getByRole('tab', { name: 'Timbrados y numeración' }).click()
        const numeraciones = page.locator('form').filter({ has: page.getByRole('button', { name: 'Agregar numeración' }) })
        for (const documento of ['Factura', 'Nota de crédito']) {
            await numeraciones.getByLabel('Documento').selectOption({ label: documento })
            await numeraciones.getByLabel('Establecimiento').fill('003')
            await numeraciones.getByLabel('Punto').fill('001')
            await numeraciones.getByRole('button', { name: 'Agregar numeración' }).click()
            await expect(page.getByRole('row').filter({ hasText: '003-001-0000001' }).filter({ hasText: new RegExp(`^${documento}`, 'i') })).toBeVisible()
        }

        await menu(page, 'Usuarios').click()
        const fila = page.getByRole('row').filter({ has: page.getByText(usuario('cajero').usuario, { exact: true }) })
        await fila.getByRole('button', { name: /^Cambiar las sucursales/ }).click()
        await expect(fila.getByRole('checkbox', { name: 'Puede ver todas' })).not.toBeChecked()
        for (const s of ['Centro', 'Norte']) await fila.getByRole('checkbox', { name: s }).uncheck()
        await fila.getByRole('checkbox', { name: nombre }).check()
        await fila.getByRole('button', { name: 'Guardar' }).click()
        await expect(fila.getByRole('checkbox')).toHaveCount(0)
        await expect(fila.getByRole('cell').nth(2)).toHaveText(new RegExp(`^${nombre}`))

        await menu(page, 'Sucursales').click()
        await expect(sur).toContainText('1 usuario asignado')
        await expect(faltan).toHaveCount(0)
        await sur.getByRole('button', { name: 'Activar' }).click()
        await expect(sur.getByRole('button', { name: 'Cerrar', exact: true })).toBeVisible()
        await expect(sur).toContainText('Activa')

        const [{ id }] = await consultarBase<{ id: number }>('SELECT s.id FROM pos.sucursales s WHERE s.nombre = $1', [nombre])
        const producto = 'E2E En Sur'
        const art = await crearArticulo({ sku: 'E2E-SUC-5', nombre: producto, precio: 5000, lotes: [{ numero: 'E2E-SUC-5-S', diasVencimiento: 300, saldo: 10, sucursalId: id }] })
        const mostrador = await otroNavegador(browser, 'sur')
        const cajero = await mostrador.newPage()
        await entrar(cajero, 'cajero')
        await estaEn(cajero, nombre)
        await agregar(cajero, producto, producto, 'Unidad')
        // Su «Caja 1» nació cerrada.
        await cajero.getByRole('button', { name: /^Cobrar/ }).click()
        const caja = cajero.getByRole('dialog', { name: 'Abrir la caja' })
        await caja.getByLabel(/^Fondo/).fill('100000')
        await caja.getByRole('button', { name: 'Abrir caja' }).click()
        await dialogoCobro(cajero).getByRole('button', { name: 'Confirmar cobro' }).click()
        const venta = await ventaRegistrada(cajero)
        await expect(dialogoResultado(cajero)).toContainText('003-001-0000001')
        expect(await ventasDe(art)).toEqual([{ id: venta, sucursal_id: id }])
        await mostrador.close()

        // Con la caja abierta no se cierra.
        await sur.getByRole('button', { name: 'Cerrar', exact: true }).click()
        await expect(sur.getByRole('alert')).toContainText('Tiene cajas abiertas: «Caja 1». Cerralas antes')
        await cambiarA(page, nombre)
    })
})

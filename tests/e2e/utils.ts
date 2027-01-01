// Ayudantes de las pruebas E2E: usuarios de prueba, entrar por la interfaz o por la API, SQL sobre la base *_test
// (artículos propios de cada prueba y «viajar en el tiempo», SPEC 10.1 «Reloj») y pasos comunes de la venta.
import { readFileSync } from 'node:fs'
import { test as base, expect, request } from '@playwright/test'
import type { APIRequestContext, Browser, BrowserContext, Locator, Page, Request, TestInfo } from '@playwright/test'
import pg from 'pg'
import type { ClaveE2E, RolE2E, UsuarioE2E } from './preparar-base.ts'

export type { ClaveE2E, RolE2E, UsuarioE2E }
export { expect }

interface DatosE2E {
    base: string
    usuarios: Record<ClaveE2E, UsuarioE2E>
}

let datos: DatosE2E | null = null

function leerDatos(): DatosE2E {
    if (datos) return datos
    const archivo = process.env.E2E_DATOS
    if (!archivo) throw new Error('Falta E2E_DATOS: correr con corepack pnpm test:e2e')
    datos = JSON.parse(readFileSync(archivo, 'utf8')) as DatosE2E
    return datos
}

export function usuario(clave: ClaveE2E): UsuarioE2E {
    return leerDatos().usuarios[clave]
}

/**
 * El login limita 30 intentos cada 15 min por IP (lib/auth/limite-intentos.ts), y la IP sale de X-Forwarded-For: las
 * pruebas hacen de proxy en la PC del servidor.
 * Cada prueba usa su propia «IP» para que la corrida completa no choque con ese límite ni una prueba con otra.
 */
function ipDePrueba(info: TestInfo, sufijo = ''): string {
    return `e2e-${info.testId}${sufijo}`.slice(0, 64)
}

export const test = base.extend<{ politicaDeContenido: void }>({
    extraHTTPHeaders: async ({}, use, testInfo) => {
        await use({ 'x-forwarded-for': ipDePrueba(testInfo) })
    },
    /** Ninguna pantalla puede chocar con la política de contenido (next.config.mjs): el navegador lo dice en la consola. */
    politicaDeContenido: [async ({ context }, use) => {
        const bloqueados: string[] = []
        context.on('console', (m) => { if (m.text().includes('Content Security Policy')) bloqueados.push(m.text()) })
        await use()
        expect(bloqueados, 'la política de contenido bloqueó algo').toEqual([])
    }, { auto: true }],
})

function urlBase(): string {
    const u = test.info().project.use.baseURL
    if (!u) throw new Error('playwright.config.ts no define baseURL')
    return u
}

/** Otro navegador (contexto aislado, otras cookies) con las mismas opciones que el de la prueba. */
export async function otroNavegador(browser: Browser, sufijo: string): Promise<BrowserContext> {
    return browser.newContext({
        baseURL: urlBase(),
        locale: 'es-PY',
        timezoneId: 'America/Asuncion',
        extraHTTPHeaders: { 'x-forwarded-for': ipDePrueba(test.info(), `-${sufijo}`) },
    })
}

/** Entra por el formulario de /login y espera a salir de él. */
export async function entrar(page: Page, clave: ClaveE2E): Promise<UsuarioE2E> {
    const u = usuario(clave)
    await page.goto('/login')
    await page.getByLabel('Usuario').fill(u.usuario)
    await page.getByLabel('Clave').fill(u.clave)
    await page.getByRole('button', { name: 'Ingresar' }).click()
    await expect(page).not.toHaveURL(/\/login/)
    return u
}

/**
 * Espera a que la pantalla no tenga nada en camino: ningún pedido por volver ni uno nuevo en medio segundo (lo que se busca sale un
 * instante después de escribirlo). Va antes de cambiarle algo por detrás: así el primero que se lo encuentra es lo que hace la prueba.
 */
export async function sinPedidos(page: Page): Promise<void> {
    const enCamino = new Set<Request>()
    let nuevos = 0
    const sale = (r: Request) => {
        if (!r.url().includes('/api/')) return
        enCamino.add(r)
        nuevos++
    }
    const vuelve = (r: Request) => void enCamino.delete(r)
    page.on('request', sale).on('requestfinished', vuelve).on('requestfailed', vuelve)
    await expect.poll(async () => {
        nuevos = 0
        await page.waitForTimeout(500)
        return nuevos + enCamino.size
    }, { message: 'la pantalla no deja de pedir cosas' }).toBe(0)
    page.off('request', sale).off('requestfinished', vuelve).off('requestfailed', vuelve)
}

/** Viaja en el tiempo: la última sesión del usuario nació hace un día (venció la absoluta y la de inactividad). */
export async function vencerSesion(page: Page, u: UsuarioE2E): Promise<void> {
    await sinPedidos(page)
    const cambiadas = await consultarBase(
        `UPDATE pos.sesiones s
         SET creada_en = s.creada_en - interval '1 day', expira_en = s.expira_en - interval '1 day',
             ultima_actividad_en = s.ultima_actividad_en - interval '1 day'
         WHERE s.id = (SELECT x.id FROM pos.sesiones x WHERE x.usuario_id = $1 AND x.revocada_en IS NULL ORDER BY x.creada_en DESC LIMIT 1)
         RETURNING s.id`,
        [u.id]
    )
    expect(cambiadas).toHaveLength(1)
}

/** Cliente de la API con su propia cookie (null: sin sesión), parado en esa sucursal si se dice. Cerrarlo con dispose() al terminar. */
export async function apiComo(clave: ClaveE2E | null, sucursalId?: number): Promise<APIRequestContext> {
    const sucursal: Record<string, string> = sucursalId === undefined ? {} : { 'x-sucursal': String(sucursalId) }
    const ctx = await request.newContext({ baseURL: urlBase(), extraHTTPHeaders: { 'x-forwarded-for': ipDePrueba(test.info(), '-api'), ...sucursal } })
    if (clave) {
        const u = usuario(clave)
        const r = await ctx.post('/api/auth/login', { data: { usuario: u.usuario, clave: u.clave } })
        expect(r.status(), await r.text()).toBe(200)
    }
    return ctx
}

/** Dato de una respuesta { ok: true, data } de la API del POS. */
export async function datoDe<T>(r: { ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string> }): Promise<T> {
    expect(r.ok(), `HTTP ${r.status()}: ${await r.text()}`).toBe(true)
    return ((await r.json()) as { data: T }).data
}

/** SQL parametrizado sobre la base de prueba. Se niega si DATABASE_URL no apunta a una base *_test. */
export async function consultarBase<T extends Record<string, unknown> = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const url = process.env.DATABASE_URL ?? ''
    if (!new URL(url).pathname.endsWith('_test')) throw new Error('consultarBase solo trabaja sobre una base *_test')
    const c = new pg.Client({ connectionString: url })
    await c.connect()
    try {
        return (await c.query(sql, params)).rows as T[]
    } finally {
        await c.end()
    }
}

export interface LoteNuevo {
    numero: string
    /** Días desde hoy hasta el vencimiento (negativo: vencido). */
    diasVencimiento: number
    saldo: number
    /** Motivo: deja el lote en cuarentena. */
    cuarentena?: string
    /** En qué sucursal está; si no se dice, en la primera. */
    sucursalId?: number
}

export interface ArticuloNuevo {
    sku: string
    nombre: string
    precio: number
    /** Precio de lista (caja): mayor que `precio`. */
    precioLista?: number
    condicionVenta?: 'venta_libre' | 'bajo_receta' | 'controlado_psicotropico'
    /** «Pruebas E2E» si no se dice. */
    categoria?: string
    /** En qué se cuenta el stock; «unidad» si no se dice. */
    unidad?: string
    /** Con este stock o menos, la tarjeta y las alertas avisan. */
    stockMinimo?: number
    lotes: LoteNuevo[]
}

export interface ArticuloCreado {
    id: number
    presentacionId: number
    /** Id de cada lote por número. */
    lotes: Record<string, number>
}

/**
 * Artículo propio de una prueba (una presentación «Unidad», controla lote), con sus lotes abiertos por
 * pos.registrar_movimiento como la semilla demo. Así cada spec no depende del stock que dejan los demás.
 */
export async function crearArticulo(a: ArticuloNuevo): Promise<ArticuloCreado> {
    const url = process.env.DATABASE_URL ?? ''
    if (!new URL(url).pathname.endsWith('_test')) throw new Error('crearArticulo solo trabaja sobre una base *_test')
    const c = new pg.Client({ connectionString: url })
    await c.connect()
    try {
        await c.query('BEGIN')
        const { rows: [art] } = await c.query<{ id: number }>(
            `INSERT INTO pos.articulos (sku, nombre_comercial, categoria, rubro, laboratorio, unidad_base, controla_lote, condicion_venta, es_controlado, stock_minimo, color, icono)
             VALUES ($1, $2, $5, 'farmacia', 'Laboratorio E2E', $6, true, $3, $4, $7, 'mint', '◈') RETURNING id`,
            [a.sku, a.nombre, a.condicionVenta ?? 'venta_libre', a.condicionVenta === 'controlado_psicotropico', a.categoria ?? 'Pruebas E2E', a.unidad ?? 'unidad', a.stockMinimo ?? 0]
        )
        const { rows: [pres] } = await c.query<{ id: number }>(
            `INSERT INTO pos.presentaciones (articulo_id, nombre, factor, precio, precio_lista, codigo_item, es_base, orden)
             VALUES ($1, 'Unidad', 1, $2, $3, $4, true, 1) RETURNING id`,
            [art.id, a.precio, a.precioLista ?? null, `${a.sku}-UN`]
        )
        const lotes: Record<string, number> = {}
        for (const l of a.lotes) {
            const { rows: [lote] } = await c.query<{ id: number }>(
                `INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento, costo_unitario, recibido_en)
                 VALUES ($1, $2, $3, pos.hoy() + $4::int, 100, now() - interval '30 days') RETURNING id`,
                [l.sucursalId ?? 1, art.id, l.numero, l.diasVencimiento]
            )
            await c.query("SELECT pos.registrar_movimiento('apertura', $1, $2, $3)", [lote.id, l.saldo, usuario('administrador').id])
            if (l.cuarentena) await c.query("UPDATE pos.lotes SET estado = 'cuarentena', motivo_estado = $2 WHERE id = $1", [lote.id, l.cuarentena])
            lotes[l.numero] = lote.id
        }
        await c.query('COMMIT')
        return { id: art.id, presentacionId: pres.id, lotes }
    } catch (e) {
        await c.query('ROLLBACK')
        throw e
    } finally {
        await c.end()
    }
}

/** Contraste WCAG entre el texto de un elemento y el fondo que tiene detrás, con los colores que pinta el navegador. */
export async function contraste(l: Locator): Promise<number> {
    return l.evaluate((el) => {
        const lienzo = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
        if (!lienzo) throw new Error('Sin canvas')
        const rgba = (color: string): number[] => {
            lienzo.clearRect(0, 0, 1, 1)
            lienzo.fillStyle = color
            lienzo.fillRect(0, 0, 1, 1)
            return [...lienzo.getImageData(0, 0, 1, 1).data]
        }
        const luz = (color: number[]): number => {
            const [r, g, b] = color.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
            return 0.2126 * r + 0.7152 * g + 0.0722 * b
        }
        let fondo = [255, 255, 255, 255]
        for (let n: Element | null = el; n; n = n.parentElement) {
            const color = rgba(getComputedStyle(n).backgroundColor)
            if (color[3] === 255) { fondo = color; break }
        }
        const [clara, oscura] = [luz(rgba(getComputedStyle(el).color)), luz(fondo)].sort((a, b) => b - a)
        return (clara + 0.05) / (oscura + 0.05)
    })
}

interface CajaApi {
    id: number
    nombre: string
    activa: boolean
    arqueo: { id: number } | null
}

export const cajasApi = async (api: APIRequestContext): Promise<CajaApi[]> => datoDe<CajaApi[]>(await api.get('/api/cajas'))

export async function abrirCajaApi(api: APIRequestContext, cajaId: number, fondoInicial = 0): Promise<number> {
    return (await datoDe<{ id: number }>(await api.post(`/api/cajas/${cajaId}/abrir`, { data: { fondoInicial } }))).id
}

/** Cierra la caja, si está abierta, contando lo que tiene que haber. */
export async function cerrarCajaApi(api: APIRequestContext, cajaId: number): Promise<void> {
    const arqueo = (await cajasApi(api)).find((k) => k.id === cajaId)?.arqueo
    if (!arqueo) return
    const a = await datoDe<{ ultimoMovimientoId: number; cuentas: { medios: { medio: string; esperado: number }[] } }>(await api.get(`/api/arqueos/${arqueo.id}`))
    const contado = Object.fromEntries(a.cuentas.medios.map((m) => [m.medio, m.medio === 'efectivo' ? Math.max(0, m.esperado) : m.esperado]))
    await datoDe(await api.post(`/api/arqueos/${arqueo.id}/cerrar`, { data: { contado, ultimoMovimientoId: a.ultimoMovimientoId, confirmar: true } }))
}

/** Botones y campos que el borde de la pantalla corta o deja afuera. */
export function cortados(dentroDe: Locator): Promise<string[]> {
    return dentroDe.evaluate((d) => [...d.querySelectorAll('button, input, select')].flatMap((e) => {
        const { left, right } = e.getBoundingClientRect()
        return left < 0 || right > innerWidth ? [`${e.getAttribute('aria-label') ?? (e.textContent || e.tagName)}: de ${Math.round(left)} a ${Math.round(right)}`] : []
    }))
}

export async function saldoLote(loteId: number): Promise<number> {
    const [f] = await consultarBase<{ saldo: number }>('SELECT l.saldo FROM pos.lotes l WHERE l.id = $1', [loteId])
    return f.saldo
}

export async function idLote(numero: string): Promise<number> {
    const [f] = await consultarBase<{ id: number }>('SELECT l.id FROM pos.lotes l WHERE l.numero = $1', [numero])
    if (!f) throw new Error(`No existe el lote ${numero}`)
    return f.id
}

/** Botón del menú lateral. */
export function menu(page: Page, nombre: string): Locator {
    return page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button', { name: nombre, exact: true })
}

/** Busca en el punto de venta y agrega la presentación `veces` veces (cada clic suma 1 al lote FEFO). */
export async function agregar(page: Page, busqueda: string, nombre: string, presentacion: string, veces = 1): Promise<void> {
    await page.getByLabel('Buscar producto').fill(busqueda)
    const boton = page.getByRole('button', { name: `Agregar ${nombre} ${presentacion}`, exact: true })
    for (let i = 0; i < veces; i++) await boton.click()
}

export function selectorLote(page: Page, nombre: string): Locator {
    return page.getByRole('combobox', { name: `Lote de ${nombre}` })
}

export function dialogoCobro(page: Page): Locator {
    return page.getByRole('dialog', { name: 'Cobrar venta' })
}

export function dialogoResultado(page: Page): Locator {
    return page.getByRole('dialog', { name: /^(Factura |Comprobante interno)/ })
}

/** Abre el cobro (con cliente opcional para la factura). */
export async function abrirCobro(page: Page, cliente?: { ci: string; nombre: string }): Promise<Locator> {
    await page.getByRole('button', { name: /^Cobrar/ }).click()
    const d = dialogoCobro(page)
    await expect(d).toBeVisible()
    if (cliente) {
        await d.getByLabel('Número', { exact: true }).fill(cliente.ci)
        await d.getByLabel('Nombre o razón social').fill(cliente.nombre)
    }
    return d
}

/** Completa «Datos de la receta» (el paciente es siempre el mismo). */
export async function cargarReceta(page: Page, numero: string): Promise<void> {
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

/**
 * Lo que se imprime sale solo, desde el borde del papel y en una hoja. Se mira el PDF que arma Chrome con papel de 80 mm, que es
 * lo que recibe la impresora.
 */
export async function revisarImpresion(page: Page, contiene: string): Promise<void> {
    const ticket = page.getByLabel('Vista previa del ticket')
    await expect(ticket).toContainText(contiene)
    const pdf = await page.pdf({ width: '80mm', height: '297mm', printBackground: true })
    expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g), 'hojas que salen de la impresora').toHaveLength(1)

    await page.emulateMedia({ media: 'print' })
    const lugar = await ticket.boundingBox()
    expect([lugar?.x, lugar?.y], 'el ticket empieza en la esquina del papel').toEqual([0, 0])
    await expect(page.getByRole('button'), 'no se imprime nada más').toHaveCount(0)
    await page.emulateMedia({ media: null })
}

/** Los pedidos a la ruta quedan esperando hasta llamar a lo que devuelve. */
export async function demorar(page: Page, ruta: string | RegExp): Promise<() => void> {
    let seguir = () => {}
    const espera = new Promise<void>((ok) => { seguir = ok })
    await page.route(ruta, async (r) => {
        await espera
        await r.continue()
    })
    return seguir
}

/** El próximo POST a la ruta llega al servidor y se guarda, pero su respuesta se pierde. */
export async function perderRespuesta(page: Page, ruta: string): Promise<void> {
    await page.route(ruta, async (r) => {
        await r.fetch()
        await r.abort('connectionreset')
    }, { times: 1 })
}

/** Espera el comprobante de la venta y devuelve su número. */
export async function ventaRegistrada(page: Page): Promise<number> {
    const d = dialogoResultado(page)
    await expect(d).toBeVisible({ timeout: 30_000 })
    const m = /VENTA N° (\d+)/.exec((await d.textContent()) ?? '')
    if (!m) throw new Error('El comprobante no muestra el número de venta')
    return Number(m[1])
}

/** Abrir el cobro, confirmar y devolver el número de venta (venta sin receta ni autorizaciones). */
export async function cobrar(page: Page, cliente?: { ci: string; nombre: string }): Promise<number> {
    const d = await abrirCobro(page, cliente)
    await d.getByRole('button', { name: 'Confirmar cobro' }).click()
    return ventaRegistrada(page)
}

export async function cerrarResultado(page: Page): Promise<void> {
    await dialogoResultado(page).getByRole('button', { name: 'Nueva venta' }).click()
    await expect(dialogoResultado(page)).toBeHidden()
}

/** Va al historial y abre el detalle de la venta. */
export async function abrirVenta(page: Page, id: number): Promise<Locator> {
    await menu(page, 'Ventas').click()
    await page.getByRole('button', { name: `Ver la venta ${id}`, exact: true }).click()
    const d = page.getByRole('dialog', { name: `Venta N° ${id}` })
    await expect(d.getByRole('table').first()).toBeVisible()
    return d
}

interface VentaApi {
    id: number
    estado: string
    documento: { estado: string; numero: string; cdc: string } | null
    items: { id: number; cantidad: number; devuelto: number; numeroLote: string }[]
}

export async function ventaApi(api: APIRequestContext, id: number): Promise<VentaApi> {
    return datoDe<VentaApi>(await api.get(`/api/ventas/${id}`))
}

/** Espera a que SIFEN (simulado) apruebe la factura de la venta. */
export async function esperarFacturaAprobada(api: APIRequestContext, id: number): Promise<void> {
    await expect.poll(async () => (await ventaApi(api, id)).documento?.estado, { timeout: 60_000, intervals: [500, 1000, 2000] }).toBe('aprobado')
}

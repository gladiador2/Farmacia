// Capturas de pantalla para la revisión visual del diseño (no afirman nada: sacan fotos).
// Las imágenes quedan en datos/capturas/<resolución>/<pantalla>.png. Correr con `corepack pnpm capturas`.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import { agregar, expect, test, usuario } from '../e2e/utils.ts'

const RAIZ_CAPTURAS = join(process.cwd(), 'datos', 'capturas')

interface Resolucion {
    nombre: string
    ancho: number
    alto: number
    /** true: todas las pantallas; false: solo las principales. */
    completa: boolean
}

const RESOLUCIONES: Resolucion[] = [
    { nombre: '1920x1080-escritorio', ancho: 1920, alto: 1080, completa: false },
    { nombre: '1440x900-notebook', ancho: 1440, alto: 900, completa: true },
    { nombre: '1366x768-notebook-chico', ancho: 1366, alto: 768, completa: false },
    { nombre: '1024x768-tablet-horizontal', ancho: 1024, alto: 768, completa: false },
    { nombre: '768x1024-tablet-vertical', ancho: 768, alto: 1024, completa: false },
    { nombre: '390x844-celular', ancho: 390, alto: 844, completa: false },
]

/** Secciones del menú: etiqueta del botón lateral y nombre del archivo. */
const SECCIONES: { menu: string; archivo: string; principal: boolean }[] = [
    { menu: 'Facturación', archivo: '10-facturacion', principal: true },
    { menu: 'Punto de venta', archivo: '03-venta', principal: true },
    { menu: 'Caja', archivo: '07-caja', principal: true },
    { menu: 'Productos', archivo: '11-productos', principal: true },
    { menu: 'Ventas', archivo: '12-ventas-historial', principal: true },
    { menu: 'Compras', archivo: '13-compras', principal: false },
    { menu: 'Kardex', archivo: '14-kardex', principal: false },
    { menu: 'Alertas de stock', archivo: '15-alertas', principal: false },
    { menu: 'Libro de controlados', archivo: '16-libro', principal: false },
    { menu: 'Factura electrónica', archivo: '17-sifen', principal: false },
    { menu: 'Estado de SIFEN', archivo: '18-semaforo', principal: false },
    { menu: 'Ticket y KuDE', archivo: '19-ticket', principal: false },
    { menu: 'Ajustes del POS', archivo: '20-ajustes', principal: false },
    { menu: 'Usuarios', archivo: '22-usuarios', principal: false },
    { menu: 'Bitácora', archivo: '23-bitacora', principal: false },
    { menu: 'Configuración', archivo: '24-apariencia', principal: true },
]

async function foto(page: Page, carpeta: string, nombre: string): Promise<void> {
    const destino = join(RAIZ_CAPTURAS, carpeta)
    mkdirSync(destino, { recursive: true })
    await page.waitForTimeout(350)
    await page.screenshot({ path: join(destino, `${nombre}.png`) })
}

/** Entra por el formulario sin depender de los ayudantes de E2E (acá el diseño cambia y no se afirma nada). */
async function entrarComo(page: Page, clave: 'administrador' | 'cajero'): Promise<void> {
    const u = usuario(clave)
    await page.goto('/login')
    await page.getByLabel('Usuario').fill(u.usuario)
    await page.getByLabel('Clave', { exact: true }).fill(u.clave)
    await page.getByRole('button', { name: 'Ingresar' }).click()
    await expect(page).not.toHaveURL(/\/login/)
}

async function abrirSeccion(page: Page, etiqueta: string): Promise<boolean> {
    const boton = page.getByRole('button', { name: etiqueta, exact: true }).first()
    if ((await boton.count()) === 0) return false
    await boton.click({ timeout: 10_000 }).catch(() => {})
    await page.waitForTimeout(500)
    return true
}

/** La misma venta en Clásico (grillas). Vuelve a Táctil para las fotos que siguen. */
async function fotoClasico(page: Page, carpeta: string): Promise<void> {
    await page.getByRole('button', { name: 'Clásico' }).click({ timeout: 10_000 }).catch(() => {})
    await foto(page, carpeta, '06-venta-clasico')
    await page.getByRole('button', { name: 'Táctil' }).click({ timeout: 10_000 }).catch(() => {})
}

async function capturarResolucion(browser: Browser, r: Resolucion): Promise<void> {
    const contexto = await browser.newContext({
        viewport: { width: r.ancho, height: r.alto },
        baseURL: `http://127.0.0.1:${process.env.CAPTURAS_PUERTO ?? 3300}`,
        locale: 'es-PY',
        timezoneId: 'America/Asuncion',
        extraHTTPHeaders: { 'x-forwarded-for': `capturas-${r.nombre}` },
    })
    const page = await contexto.newPage()
    try {
        await page.goto('/login')
        await foto(page, r.nombre, '01-login')

        // Login con error, para ver el aviso.
        await page.getByLabel('Usuario').fill('demo_cajero')
        await page.getByLabel('Clave', { exact: true }).fill('clave-que-no-es')
        await page.getByRole('button', { name: 'Ingresar' }).click()
        await page.waitForTimeout(700)
        await foto(page, r.nombre, '02-login-error')

        // Modo oscuro desde el control de apariencia del propio ingreso.
        const modoOscuro = page.getByRole('button', { name: 'Modo oscuro' })
        if ((await modoOscuro.count()) > 0) {
            await modoOscuro.click()
            await page.waitForTimeout(400)
            await foto(page, r.nombre, '02b-login-oscuro')
            await page.getByRole('button', { name: 'Modo claro' }).click()
            await page.waitForTimeout(300)
        }

        await entrarComo(page, 'administrador')
        await page.waitForTimeout(900)

        for (const seccion of SECCIONES) {
            if (!r.completa && !seccion.principal) continue
            if (!(await abrirSeccion(page, seccion.menu))) continue
            await foto(page, r.nombre, seccion.archivo)

            // En el punto de venta, además: con carrito y con el cobro abierto.
            if (seccion.menu === 'Punto de venta') {
                await agregar(page, 'paracet', 'Paracetamol 500 mg', 'Caja x 20').catch(() => {})
                await agregar(page, 'ibupro', 'Ibuprofeno 400 mg', 'Caja x 10').catch(() => {})
                await page.waitForTimeout(400)
                await foto(page, r.nombre, '04-venta-carrito')
                const cobrar = page.getByRole('button', { name: /^Cobrar/ })
                if ((await cobrar.count()) > 0) {
                    await cobrar.first().click().catch(() => {})
                    await page.waitForTimeout(600)
                    await foto(page, r.nombre, '05-venta-cobro')
                    await page.keyboard.press('Escape')
                    await page.waitForTimeout(300)
                }
                await fotoClasico(page, r.nombre)
            }
        }
    } finally {
        await contexto.close()
    }
}

/** Variantes de apariencia: se siembran en localStorage antes de cargar, como las guarda una terminal. */
const VARIANTES: { nombre: string; apariencia: Record<string, string> }[] = [
    { nombre: 'variante-oscuro', apariencia: { modo: 'oscuro' } },
    { nombre: 'variante-oceano-oscuro', apariencia: { tema: 'oceano', modo: 'oscuro' } },
    { nombre: 'variante-arcilla', apariencia: { tema: 'arcilla' } },
    { nombre: 'variante-pizarra-compacta', apariencia: { tema: 'pizarra', densidad: 'compacta', bordes: 'recto' } },
    { nombre: 'variante-amplia-125', apariencia: { densidad: 'amplia', escala: '125', tipografia: 'legible' } },
    { nombre: 'variante-contraste-alto', apariencia: { contraste: 'alto', tema: 'indigo' } },
]

async function capturarVariante(browser: Browser, v: { nombre: string; apariencia: Record<string, string> }): Promise<void> {
    const contexto = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        baseURL: `http://127.0.0.1:${process.env.CAPTURAS_PUERTO ?? 3300}`,
        locale: 'es-PY',
        timezoneId: 'America/Asuncion',
        extraHTTPHeaders: { 'x-forwarded-for': `capturas-${v.nombre}` },
    })
    await contexto.addInitScript((apariencia: Record<string, string>) => {
        const base = { tema: 'bosque', modo: 'claro', densidad: 'comoda', escala: '100', bordes: 'redondeado', tipografia: 'sistema', contraste: 'normal' }
        localStorage.setItem('farmacia.apariencia', JSON.stringify({ ...base, ...apariencia }))
    }, v.apariencia)
    const page = await contexto.newPage()
    try {
        await page.goto('/login')
        await foto(page, v.nombre, '01-login')
        await entrarComo(page, 'administrador')
        await page.waitForTimeout(900)
        await foto(page, v.nombre, '03-venta')
        await agregar(page, 'paracet', 'Paracetamol 500 mg', 'Caja x 20').catch(() => {})
        await agregar(page, 'ibupro', 'Ibuprofeno 400 mg', 'Caja x 10').catch(() => {})
        await page.waitForTimeout(400)
        await foto(page, v.nombre, '04-venta-carrito')
        const cobrar = page.getByRole('button', { name: /^Cobrar/ })
        if ((await cobrar.count()) > 0) {
            await cobrar.first().click().catch(() => {})
            await page.waitForTimeout(600)
            await foto(page, v.nombre, '05-venta-cobro')
            await page.keyboard.press('Escape')
            await page.waitForTimeout(300)
        }
        await fotoClasico(page, v.nombre)
        for (const [etiqueta, archivo] of [['Facturación', '10-facturacion'], ['Ventas', '12-ventas-historial'], ['Productos', '11-productos'], ['Configuración', '24-apariencia']] as const) {
            if (await abrirSeccion(page, etiqueta)) await foto(page, v.nombre, archivo)
        }
        // Lo impreso tiene que salir en blanco y negro aunque la terminal esté en oscuro o en 125 %.
        if (await abrirSeccion(page, 'Ticket y KuDE')) {
            await page.emulateMedia({ media: 'print' })
            await foto(page, v.nombre, '30-impresion')
            await page.emulateMedia({ media: 'screen' })
        }
    } finally {
        await contexto.close()
    }
}

test.describe.configure({ mode: 'serial' })

for (const r of RESOLUCIONES) {
    test(`capturas ${r.nombre}`, async ({ browser }) => {
        test.setTimeout(180_000)
        await capturarResolucion(browser, r)
    })
}

for (const v of VARIANTES) {
    test(`capturas ${v.nombre}`, async ({ browser }) => {
        test.setTimeout(180_000)
        await capturarVariante(browser, v)
    })
}

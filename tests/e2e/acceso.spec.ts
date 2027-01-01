// E2E-ACC-01..03 (SPEC 10.4): login, bloqueo por intentos, salir, expiración de la sesión y pantallas por permiso.
// E2E-ACC-05 (fuera de la spec): la referencia a quien desarrolló el sistema (el 04 está en permisos-api.spec.ts). E2E-ACC-06: la
// sesión vence por la hora del servidor, no por la de la PC. E2E-ACC-07: la pantalla que quedó abierta mientras se entraba en otra pestaña.
import type { Page } from '@playwright/test'
import { agregar, consultarBase, entrar, expect, menu, otroNavegador, test, usuario, vencerSesion } from './utils.ts'

// El aviso del formulario (Next también tiene un role="alert" vacío: el anunciador de rutas).
const aviso = (page: Page) => page.getByRole('alert').filter({ hasText: /\S/ })

test('E2E-ACC-01: sin sesión → /login; clave mal → mensaje; × N → bloqueado; entrar → POS; «Salir» → /login', async ({ page }) => {
    await page.goto('/')
    await expect(page).toHaveURL(/\/login/)

    const b = usuario('bloqueo')
    const [{ max }] = await consultarBase<{ max: number }>(
        "SELECT coalesce((SELECT (c.valor #>> '{}')::int FROM sifen.configuracion c WHERE c.clave = 'seguridad.maxIntentosLogin'), 5) AS max"
    )
    for (let i = 1; i <= max; i++) {
        await page.getByLabel('Usuario').fill(b.usuario)
        await page.getByLabel('Clave').fill(`clave-mal-${i}`)
        await page.getByRole('button', { name: 'Ingresar' }).click()
        await expect(aviso(page)).toHaveText('Usuario o clave incorrectos.')
        await expect(page.getByRole('button', { name: 'Ingresar' })).toBeEnabled()
    }
    // Bloqueado: ni con la clave correcta.
    await page.getByLabel('Clave').fill(b.clave)
    await page.getByRole('button', { name: 'Ingresar' }).click()
    await expect(aviso(page)).toContainText('Usuario bloqueado por intentos fallidos')
    await expect(page).toHaveURL(/\/login/)

    await entrar(page, 'cajero')
    await expect(menu(page, 'Punto de venta')).toBeVisible()
    await expect(page.getByLabel('Buscar producto')).toBeVisible()
    await expect(page.getByRole('button', { name: /^Cobrar/ })).toBeVisible()

    await page.getByRole('button', { name: 'Salir' }).click()
    await expect(page).toHaveURL(/\/login/)
    await page.goto('/')
    await expect(page).toHaveURL(/\/login/)
})

test('E2E-ACC-02: la sesión vence con la pantalla abierta → «Tu sesión terminó» y el carrito queda vacío', async ({ page }) => {
    const u = await entrar(page, 'cajero')
    await agregar(page, 'ibuprofeno', 'Ibuprofeno 400 mg', 'Comprimido')
    await expect(page.getByText('1 línea', { exact: true })).toBeVisible()

    await vencerSesion(page, u)
    // La siguiente acción (buscar) recibe 401 y la interfaz lleva al login.
    await page.getByLabel('Buscar producto').fill('paracetamol')
    await expect(page).toHaveURL(/\/login\?motivo=expirada/)
    await expect(page.getByRole('status')).toHaveText('Tu sesión terminó. Volvé a ingresar.')

    await entrar(page, 'cajero')
    await expect(page.getByText('Tu venta comienza aquí')).toBeVisible()
    await expect(page.getByText('0 líneas')).toBeVisible()
})

test('E2E-ACC-06: con la hora de la PC adelantada o atrasada se entra igual, el aviso de inactividad sale a tiempo y cambiarla no pierde la venta', async ({ browser }) => {
    for (const horas of [2, -2]) {
        const otro = await otroNavegador(browser, `reloj${horas}`)
        try {
            const page = await otro.newPage()
            await page.clock.install({ time: Date.now() + horas * 3_600_000 })
            const u = await entrar(page, 'cajero')
            const alIngreso: string[] = []
            page.on('framenavigated', (f) => { if (f.url().includes('/login')) alIngreso.push(f.url()) })
            const venta = page.getByText('1 línea', { exact: true }), porCerrarse = page.getByRole('alertdialog')
            await agregar(page, 'ibuprofeno', 'Ibuprofeno 400 mg', 'Comprimido')
            await page.clock.runFor(3_000)
            await expect(venta).toBeVisible()
            await expect(porCerrarse).toBeHidden()

            // Casi media hora sin tocar nada: avisa, y se puede seguir.
            await page.clock.fastForward('29:20')
            await expect(porCerrarse).toContainText('por inactividad')
            await page.getByRole('button', { name: 'Seguir conectado' }).click()
            await expect(porCerrarse).toBeHidden()

            // Con el POS abierto le cambian la hora a la PC: la sesión sigue, porque lo decide el servidor.
            const pregunta = page.waitForResponse('**/api/auth/sesion', { timeout: 10_000 })
            await page.clock.fastForward('03:00:00')
            await pregunta
            await page.clock.runFor(2_000)
            await expect(venta).toBeVisible()
            await expect(porCerrarse).toBeHidden()
            expect(alIngreso, `${horas} h`).toEqual([])

            // Cuando vence de verdad, se cierra sin que nadie toque nada.
            await vencerSesion(page, u)
            await page.clock.fastForward('31:00')
            await expect(page).toHaveURL(/\/login\?motivo=expirada/)
        } finally {
            await otro.close()
        }
    }
})

test('E2E-ACC-07: si en otra pestaña entró otra persona, la pantalla que quedó abierta no sigue a nombre de la anterior', async ({ page, context }) => {
    await page.clock.install()
    const cajero = await entrar(page, 'cajero')
    await agregar(page, 'ibuprofeno', 'Ibuprofeno 400 mg', 'Comprimido')
    await expect(page.getByText(cajero.nombre, { exact: true })).toBeVisible()

    const otra = await context.newPage()
    await otra.goto('/')
    await otra.getByRole('button', { name: 'Salir' }).click()
    await expect(otra).toHaveURL(/\/login/)
    const regente = await entrar(otra, 'regente')

    await page.clock.fastForward('31:00')
    await expect(page.getByText(regente.nombre, { exact: true })).toBeVisible()
    await expect(page.getByText(cajero.nombre, { exact: true })).toBeHidden()
    await expect(page.getByText('0 líneas')).toBeVisible()
})

test('E2E-ACC-07: si volvió a entrar la misma, la pantalla que quedó abierta sigue, y se cierra cuando vence la sesión nueva', async ({ page, context }) => {
    await page.clock.install()
    const u = await entrar(page, 'cajero')
    // A la sesión con la que se abre le quedan unos segundos; enseguida hay otra.
    await consultarBase("UPDATE pos.sesiones SET expira_en = now() + interval '5 seconds' WHERE usuario_id = $1 AND revocada_en IS NULL AND expira_en > now()", [u.id])
    await page.reload()
    const pregunta = page.waitForResponse('**/api/auth/sesion', { timeout: 15_000 })
    expect((await context.request.post('/api/auth/login', { data: { usuario: u.usuario, clave: u.clave } })).status()).toBe(200)
    await agregar(page, 'ibuprofeno', 'Ibuprofeno 400 mg', 'Comprimido')
    await pregunta
    await page.clock.runFor(2_000)
    await expect(page.getByText('1 línea', { exact: true })).toBeVisible()

    await vencerSesion(page, u)
    await page.clock.fastForward('31:00')
    await expect(page).toHaveURL(/\/login\?motivo=expirada/)
})

test('E2E-ACC-03: el cajero no ve ni usa pantallas sin permiso; el auditor ve el libro y no cobra', async ({ page }) => {
    await entrar(page, 'cajero')
    await expect(menu(page, 'Punto de venta')).toBeVisible()
    for (const nombre of ['Usuarios', 'Libro de controlados', 'Bitácora', 'Ticket y KuDE']) await expect(menu(page, nombre)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Configuración', exact: true })).toHaveCount(0)
    // «Factura electrónica»: el cajero la ve en solo lectura (facturacion_electronica.ver); configurarla no.
    await menu(page, 'Factura electrónica').click()
    await expect(page.getByText(/^Solo lectura/)).toBeVisible()

    // Por URL o por la API: 403 con mensaje.
    const porUrl = await page.goto('/api/usuarios')
    expect(porUrl?.status()).toBe(403)
    expect(await porUrl?.json()).toMatchObject({ ok: false, error: { codigo: 'SIN_PERMISO', mensaje: 'No tiene permiso para esta acción' } })
    for (const [metodo, ruta] of [['GET', '/api/farmacia/libro'], ['GET', '/api/bitacora'], ['PUT', '/api/sifen/configuracion/sifen'], ['PUT', '/api/comprobantes/plantilla']] as const) {
        const r = await page.request.fetch(ruta, { method: metodo, ...(metodo === 'PUT' ? { data: {} } : {}) })
        expect(r.status(), `${metodo} ${ruta}`).toBe(403)
        const cuerpo = (await r.json()) as { ok: boolean; error: { mensaje: string } }
        expect(cuerpo.ok).toBe(false)
        expect(cuerpo.error.mensaje.length).toBeGreaterThan(0)
    }

    await page.goto('/')
    await page.getByRole('button', { name: 'Salir' }).click()
    await expect(page).toHaveURL(/\/login/)

    await entrar(page, 'auditor')
    await expect(menu(page, 'Libro de controlados')).toBeVisible()
    await expect(menu(page, 'Punto de venta')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Cobrar/ })).toHaveCount(0)
    await menu(page, 'Libro de controlados').click()
    await expect(page.getByRole('heading', { name: 'Libro de controlados' })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Cobrar/ })).toHaveCount(0)
})

test('E2E-ACC-05: el ingreso dice quién desarrolló el sistema, también en el celular, y su sitio abre en otra pestaña', async ({ page, context }) => {
    // El sitio real no se visita: alcanza con ver a dónde lleva el enlace.
    await context.route('https://sistemasparaguay.com.py/**', (r) => r.fulfill({ contentType: 'text/html', body: 'Sitio de prueba' }))
    // Con este ancho el panel de la marca no se muestra: la referencia no puede estar solo ahí.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/login')
    await expect(page.getByText('Desarrollado por Sistemas Paraguay')).toBeVisible()

    const otraPestana = page.waitForEvent('popup')
    await page.getByRole('link', { name: 'Sistemas Paraguay' }).click()
    await expect(await otraPestana).toHaveURL('https://sistemasparaguay.com.py/')
    await expect(page).toHaveURL(/\/login/)
})

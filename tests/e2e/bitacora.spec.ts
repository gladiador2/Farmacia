// E2E-BIT-01: la bitácora dice qué cambió en un producto: quien audita ve el precio anterior y el nuevo. Y editar desde
// la pantalla no toca lo que el formulario no muestra (color, ícono y unidad de medida de la factura electrónica).
// E2E-BIT-02: la dirección que se guarda es la de la conexión.
import { consultarBase, crearArticulo, entrar, expect, menu, otroNavegador, test, usuario } from './utils.ts'

test('E2E-BIT-01: cambiar un precio queda en la bitácora con el valor anterior y el nuevo, y no cambia nada más', async ({ page, browser }) => {
    const nombre = 'E2E Bitácora'
    const { id, presentacionId } = await crearArticulo({ sku: 'E2E-BIT', nombre, precio: 10000, lotes: [{ numero: 'BIT-1', diasVencimiento: 300, saldo: 5 }] })
    await consultarBase("UPDATE pos.articulos SET color = 'violet', icono = '●' WHERE id = $1", [id])
    await consultarBase('UPDATE pos.presentaciones SET unidad_medida_sifen = 87 WHERE id = $1', [presentacionId])

    await entrar(page, 'administrador')
    await menu(page, 'Productos').click()
    await page.getByLabel('Buscar productos').fill(nombre)
    await page.getByRole('row').filter({ hasText: nombre }).getByRole('button', { name: 'Editar' }).click()
    const formulario = page.getByRole('dialog', { name: nombre })
    await formulario.getByLabel('Precio presentación 1').fill('12500')
    await formulario.getByRole('button', { name: 'Guardar' }).click()
    await expect(formulario).toBeHidden()

    const otro = await otroNavegador(browser, 'auditor')
    const paginaAuditor = await otro.newPage()
    await entrar(paginaAuditor, 'auditor')
    await menu(paginaAuditor, 'Bitácora').click()
    await paginaAuditor.getByLabel('Acción').selectOption('articulo.editar')
    const fila = paginaAuditor.getByRole('row').filter({ hasText: `articulo ${id}` })
    await expect(fila.getByRole('listitem')).toHaveText(['presentación Unidad: precio: 10.000 → 12.500'])
    await otro.close()
})

test('E2E-BIT-02: una IP inventada por el navegador no llega a la bitácora', async ({ playwright, baseURL }, info) => {
    // Acá la prueba hace de proxy (SIFEN_PROXIES_CONFIABLES=1): lo último que manda es quien se conectó a ella. El
    // servidor tiene que agregar después la dirección de la prueba; si no lo hiciera, quedaría la inventada.
    const real = `e2e-${info.testId}-ip`
    const { id, usuario: nombre, clave } = usuario('auxiliar')
    const ctx = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { 'x-forwarded-for': `1.2.3.4, ${real}` } })
    expect((await ctx.post('/api/auth/login', { data: { usuario: nombre, clave } })).status()).toBe(200)
    const [ingreso] = await consultarBase<{ ip: string }>("SELECT ip FROM pos.bitacora WHERE accion = 'sesion.iniciar' AND usuario_id = $1 ORDER BY id DESC LIMIT 1", [id])
    expect(ingreso?.ip).toBe(real)
    await ctx.dispose()
})

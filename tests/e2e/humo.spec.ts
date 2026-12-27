// Prueba de humo de la infraestructura E2E (T51): sin sesión lleva a /login; un cajero entra y ve el punto de venta.
import { consultarBase, entrar, expect, test, usuario } from './utils.ts'

test('humo: sin sesión → /login; el cajero entra y ve el punto de venta con el catálogo de la semilla', async ({ page }) => {
    await page.goto('/')
    await expect(page).toHaveURL(/\/login/)
    await expect(page.getByRole('heading', { name: 'Ingresar' })).toBeVisible()

    const u = await entrar(page, 'cajero')
    await expect(page.getByRole('button', { name: 'Punto de venta' })).toBeVisible()
    await expect(page.getByLabel('Buscar producto')).toBeVisible()
    await expect(page.getByText('Clonazepam 2 mg', { exact: true })).toBeVisible()

    const [s] = await consultarBase<{ n: number }>('SELECT count(*)::int AS n FROM pos.sesiones s WHERE s.usuario_id = $1', [u.id])
    expect(s.n).toBeGreaterThan(0)
    expect(usuario('cajero').usuario).toBe('e2e_cajero')
})

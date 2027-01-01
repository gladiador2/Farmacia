// «Factura electrónica»: lo que se cambia en la pantalla queda guardado y no se lleva otros datos por delante.
import { apiComo, consultarBase, datoDe, entrar, expect, menu, test } from './utils.ts'

test('E2E-SIF-01: un establecimiento y un punto se desactivan y se vuelven a activar sin perder ningún dato', async ({ page }) => {
    const RUTA = '/api/sifen/configuracion/establecimientos'
    const guardado = async () => (await consultarBase(
        `SELECT to_jsonb(e) - 'actualizado_en' AS establecimiento, to_jsonb(p) AS punto
           FROM sifen.establecimientos e JOIN sifen.puntos_expedicion p ON p.establecimiento = e.codigo WHERE e.codigo = '009'`
    ))[0] as Record<'establecimiento' | 'punto', Record<string, unknown>>
    const admin = await apiComo('administrador')
    try {
        await datoDe(await admin.post(RUTA, { data: {
            codigo: '009', denominacion: 'Depósito E2E', direccion: 'Avda. Artigas', numeroCasa: 1234, complementoDireccion1: 'Edificio Sur', complementoDireccion2: 'Planta baja',
            ciudad: 1, telefono: '021555666', email: 'deposito@example.com',
        } }))
        await datoDe(await admin.post(`${RUTA}/009/puntos`, { data: { codigo: '001', descripcion: 'Caja de prueba' } }))
        const antes = await guardado()

        await entrar(page, 'administrador')
        await menu(page, 'Factura electrónica').click()
        await page.getByRole('tab', { name: 'Empresa' }).click()
        const avisos: string[] = []
        page.on('dialog', (d) => { avisos.push(d.message()); void d.accept() })
        for (const [cosa, nombre] of [['establecimiento', 'Establecimiento 009'], ['punto', 'Punto 009-001']] as const) {
            const cual = `el ${nombre.toLowerCase()}`
            const fila = page.getByRole('row').filter({ has: page.getByRole('button', { name: cual }) })
            await expect(fila).toContainText(cosa === 'punto' ? 'Caja de prueba' : 'Avda. Artigas 1234')
            await fila.getByRole('button', { name: `Desactivar ${cual}`, exact: true }).click()
            await expect(page.getByText(`${nombre} desactivado`)).toBeVisible()
            await expect(fila.getByRole('cell', { name: 'inactivo', exact: true })).toBeVisible()
            expect(await guardado()).toEqual({ ...antes, [cosa]: { ...antes[cosa], activo: false } })

            await fila.getByRole('button', { name: `Activar ${cual}`, exact: true }).click()
            await expect(page.getByText(`${nombre} activado`)).toBeVisible()
            await expect(fila.getByRole('cell', { name: 'activo', exact: true })).toBeVisible()
            expect(await guardado()).toEqual(antes)
        }
        // Dejar de facturar se pregunta; volver a hacerlo, no.
        expect(avisos).toEqual([
            '¿Desactivar el establecimiento 009? Con él no se va a poder facturar hasta que se active de nuevo.',
            '¿Desactivar el punto 009-001? Con él no se va a poder facturar hasta que se active de nuevo.',
        ])

        // En el celular los botones también se ven: la tabla no se desplaza de costado.
        await page.setViewportSize({ width: 390, height: 844 })
        for (const escala of ['100', '125']) {
            await page.evaluate((e) => { document.documentElement.dataset.escala = e }, escala)
            await expect(page.getByRole('table')).toHaveCount(2)
            const anchas = await page.getByRole('table').evaluateAll((todas) => todas.flatMap((t) => {
                const { scrollWidth, clientWidth } = t.parentElement!
                return scrollWidth > clientWidth ? [`${t.querySelector('th')!.textContent}: ${scrollWidth} en ${clientWidth}`] : []
            }))
            expect(anchas, `al ${escala} %`).toEqual([])
        }
    } finally {
        // Uno de más, sin sucursal, cambiaría lo que ven las pruebas que siguen.
        await admin.delete(`${RUTA}/009`)
        await admin.dispose()
    }
})

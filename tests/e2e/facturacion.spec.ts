// «Facturación» hace las cuentas con todos los comprobantes del período elegido. Antes sumaba los últimos cien de la lista:
// con más ventas que esas, el total quedaba corto y nada lo decía.
import type { Page } from '@playwright/test'
import { agregar, cerrarResultado, cobrar, consultarBase, crearArticulo, entrar, expect, menu, test } from './utils.ts'

/** Una venta facturada: sirve de molde para tener muchos comprobantes sin hacer cientos de ventas. */
async function vender(page: Page, sku: string): Promise<void> {
    const nombre = `E2E Facturación ${sku}`
    await crearArticulo({ sku: `E2E-${sku}`, nombre, precio: 4500, lotes: [{ numero: `${sku}-1`, diasVencimiento: 300, saldo: 9 }] })
    await entrar(page, 'administrador')
    await agregar(page, nombre, nombre, 'Unidad')
    await cobrar(page)
    await cerrarResultado(page)
}

/** Copias de un comprobante con otra fecha (`null`: hoy), otro estado y otro total. */
const copiar = (cuantas: number, fecha: string | null, total: number, estado = 'aprobado', tipo = 1) => consultarBase(
    `INSERT INTO sifen.documentos (ambiente, tipo_documento, numeracion_id, establecimiento, punto, numero, cdc, fecha_emision, origen, formato_entrada,
            estado, modo_envio, receptor_tipo, receptor_nombre, total, json_entrada, json_completo, xml_firmado, firmado_en, aprobado_en, rechazado_en)
     SELECT d.ambiente, m.tipo_documento, m.id, m.establecimiento, m.punto, x.ultimo + n, lpad((x.ultimo + n)::text, 44, m.tipo_documento::text),
            coalesce($2::timestamp, now() AT TIME ZONE 'America/Asuncion'), d.origen, d.formato_entrada, $4, d.modo_envio, 'innominado', 'Sin Nombre', $3,
            d.json_entrada, d.json_completo, d.xml_firmado, now(), now(), now()
     FROM (SELECT * FROM sifen.documentos WHERE tipo_documento = 1 ORDER BY id LIMIT 1) d
     JOIN sifen.numeraciones m ON m.tipo_documento = $5
     CROSS JOIN (SELECT greatest(max(numero), 900000) AS ultimo FROM sifen.documentos) x
     CROSS JOIN generate_series(1, $1::int) n`,
    [cuantas, fecha, total, estado, tipo],
)

const numeros = async (page: Page): Promise<{ emitidos: number; facturado: number }> => {
    const valor = async (tarjeta: string) =>
        Number((await page.getByRole('article').filter({ hasText: tarjeta }).locator('strong').innerText()).replace(/\D/g, ''))
    return { emitidos: await valor('Documentos emitidos'), facturado: await valor('Total facturado') }
}

test('E2E-FAC-01: con más de cien comprobantes, el total los cuenta a todos', async ({ page }) => {
    await vender(page, 'FACA')
    await menu(page, 'Facturación').click()
    const antes = await numeros(page)
    await copiar(120, null, 1_000)
    await menu(page, 'Productos').click()
    await menu(page, 'Facturación').click()
    expect(await numeros(page)).toEqual({ emitidos: antes.emitidos + 120, facturado: antes.facturado + 120_000 })
    // La lista de abajo sigue siendo la de los últimos.
    await expect(page.getByRole('region', { name: 'Comprobantes recientes' }).getByRole('row')).toHaveCount(11)
})

test('E2E-FAC-02: el período cambia los números y el gráfico, y la barra dice cuánto fue', async ({ page }) => {
    await vender(page, 'FACB')
    await copiar(2, '2026-03-15 09:00:00', 10_000)
    await copiar(1, '2026-03-10 23:59:00', 50_000)
    await copiar(1, '2026-03-10 18:00:00', 20_000, 'aprobado', 5)
    await copiar(3, '2026-02-20 08:00:00', 100_000)
    await copiar(1, '2026-02-20 08:00:00', 7_000, 'rechazado')
    await copiar(1, '2026-01-05 08:00:00', 1_000_000)
    // Las 22 del 15 de marzo en Paraguay: en Londres ya es 16.
    await page.clock.setFixedTime('2026-03-16T01:00:00Z')
    await menu(page, 'Facturación').click()
    const periodo = page.getByLabel('Período')
    const grafico = page.getByRole('img', { name: /^Facturas aprobadas por/ })
    await expect(periodo.locator('option:checked')).toHaveText('Últimos 30 días')
    for (const [cual, fechas, emitidos, facturado] of [
        ['Últimos 30 días', '14/02/2026 al 15/03/2026', 8, 350_000],
        ['Últimos 7 días', '09/03/2026 al 15/03/2026', 4, 50_000],
        ['Este mes', '01/03/2026 al 15/03/2026', 4, 50_000],
        ['Mes pasado', '01/02/2026 al 28/02/2026', 4, 300_000],
        ['Este año', '01/01/2026 al 15/03/2026', 9, 1_350_000],
    ] as const) {
        await periodo.selectOption(cual)
        await expect(periodo, cual).toHaveAccessibleDescription(fechas)
        await expect.poll(() => numeros(page), cual).toEqual({ emitidos, facturado })
        await expect(grafico, cual).toBeVisible()
    }
    await expect(grafico).toHaveAccessibleName('Facturas aprobadas por mes. enero de 2026: Gs. 1.000.000 en 1 factura; febrero de 2026: Gs. 300.000 en 3 facturas; marzo de 2026: Gs. 70.000 en 3 facturas')
    await expect(page.getByText('Mejor mes: enero de 2026, Gs. 1.000.000 en 1 factura')).toBeVisible()
    await grafico.getByText('feb').hover()
    await expect(page.getByText('febrero de 2026: Gs. 300.000 en 3 facturas')).toBeVisible()

    // Un solo día no es una evolución: van los números, sin gráfico.
    await periodo.selectOption('Hoy')
    await expect(periodo).toHaveAccessibleDescription('15/03/2026')
    await expect.poll(() => numeros(page)).toEqual({ emitidos: 2, facturado: 20_000 })
    await expect(grafico).toHaveCount(0)
    // La barra de estados no dibuja un trozo rojo si no hubo ninguno rechazado.
    await expect(page.getByRole('img', { name: 'Aprobados: 2, En proceso: 0, Rechazados: 0, Anulados: 0' }).locator('span')).toHaveCount(1)

    await page.clock.setFixedTime('2025-06-15T15:00:00Z')
    await periodo.selectOption('Últimos 7 días')
    await expect(page.getByText('Sin facturas aprobadas en este período.')).toBeVisible()
    expect(await numeros(page)).toEqual({ emitidos: 0, facturado: 0 })
})

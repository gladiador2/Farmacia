// Las listas del stock dicen lo mismo que hace el sistema: la condición de venta con su nombre, el kardex por producto,
// código o lote, y en las alertas qué lote no se puede vender, cuál sale por vencimiento o por retiro y cuál está apartado.
import type { Page } from '@playwright/test'
import { agregar, consultarBase, crearArticulo, entrar, expect, menu, otroNavegador, saldoLote, test } from './utils.ts'

const FECHA = /\d{2}\/\d{2}\/\d{4}/

test('E2E-STK-01: cada condición de venta se llama igual en Productos y en el punto de venta', async ({ page }) => {
    await entrar(page, 'regente')
    const buscador = page.getByLabel('Buscar producto')
    for (const [producto, condicion] of [['Amoxicilina 500 mg', 'Receta archivada'], ['Insulina humana NPH 100 UI/ml', 'Bajo receta'], ['Clonazepam 2 mg', 'Psicotrópico']]) {
        await buscador.fill(producto.slice(0, 9))
        await expect(page.getByRole('article').filter({ hasText: producto })).toContainText(condicion)
    }
    await menu(page, 'Productos').click()
    const fila = (producto: string) => page.getByRole('row').filter({ hasText: producto })
    await expect(fila('Amoxicilina 500 mg').getByText('Receta archivada', { exact: true })).toBeVisible()
    await expect(fila('Insulina humana NPH').getByText('Bajo receta', { exact: true })).toBeVisible()
    await expect(fila('Clonazepam 2 mg').getByText('Psicotrópico', { exact: true })).toBeVisible()
    await expect(fila('Clonazepam 2 mg').getByText('Controlado', { exact: true })).toBeVisible()
    await expect(fila('Paracetamol 500 mg').getByText('Venta libre', { exact: true })).toBeVisible()
})

test('E2E-KAR-01: el kardex se busca por producto, código o lote', async ({ page }) => {
    const uno = 'E2E Kárdex Uno'
    const otro = 'E2E Kárdex Otro'
    await crearArticulo({ sku: 'E2E-KDX-1', nombre: uno, precio: 1000, lotes: [{ numero: 'KDX-A', diasVencimiento: 300, saldo: 7 }, { numero: 'KDX-B', diasVencimiento: 400, saldo: 4 }] })
    await crearArticulo({ sku: 'E2E-KDX-2', nombre: otro, precio: 1000, lotes: [{ numero: 'KDX-C', diasVencimiento: 300, saldo: 9 }] })
    await entrar(page, 'auxiliar')
    await menu(page, 'Kardex').click()
    const buscar = page.getByLabel('Buscar en el kardex')
    const filas = page.getByRole('row').filter({ hasText: 'Apertura' })
    for (const [texto, cuantas, producto] of [['kardex uno', 2, uno], ['e2e-kdx-2', 1, otro], ['KDX-B', 1, uno]] as const) {
        await buscar.fill(texto)
        await expect(filas, `buscando «${texto}»`).toHaveCount(cuantas)
        await expect(filas.first()).toContainText(producto)
    }
    await expect(filas).toContainText('Lote KDX-B')
    await expect(filas.getByRole('cell').first()).toContainText(FECHA)
    await expect(filas.getByRole('cell').nth(2)).toContainText(FECHA)
    await buscar.fill('no hay nada así')
    await expect(page.getByText('Sin movimientos para este filtro.')).toBeVisible()
})

test('E2E-ALE-01: un lote que no se puede vender no figura disponible, y solo lo vencido sale por vencimiento', async ({ page }) => {
    const nombre = 'E2E Alertas'
    const art = await crearArticulo({
        sku: 'E2E-ALE', nombre, precio: 1000,
        lotes: [{ numero: 'ALE-VENC', diasVencimiento: -5, saldo: 3 }, { numero: 'ALE-PRONTO', diasVencimiento: 12, saldo: 4 }, { numero: 'ALE-CUAR', diasVencimiento: 14, saldo: 5, cuarentena: 'Caja mojada' }],
    })
    await entrar(page, 'regente')
    await menu(page, 'Alertas de stock').click()
    // El que está en cuarentena sale además entre los apartados: acá se mira la franja de su vencimiento.
    const franjas = page.getByRole('region', { name: /^(Vencidos|Críticos)/ })
    const fila = (lote: string) => franjas.getByRole('row').filter({ hasText: nombre }).filter({ hasText: lote })
    const estado = (lote: string) => fila(lote).getByRole('cell').nth(5)
    await expect(estado('ALE-VENC')).toHaveText('vencidono se puede vender')
    await expect(estado('ALE-CUAR')).toHaveText('en cuarentenano se puede vender')
    await expect(estado('ALE-PRONTO')).toHaveText('disponible')
    await expect(fila('ALE-PRONTO').getByRole('cell').nth(2)).toHaveText(FECHA)

    // Todavía no venció: no sale «por vencimiento», y hay que decir por qué se retira.
    await expect(fila('ALE-PRONTO').getByRole('button', { name: 'Baja por vencimiento' })).toHaveCount(0)
    let pregunta = ''
    page.once('dialog', (d) => { pregunta = d.message(); void d.accept('Envases aplastados en el estante') })
    await fila('ALE-PRONTO').getByRole('button', { name: 'Baja por retiro' }).click()
    await expect(page.getByRole('status')).toContainText('Baja registrada del lote ALE-PRONTO')
    expect(pregunta).toContain('todavía no corresponde la baja por vencimiento')
    expect(pregunta).toContain('4 unidades del lote ALE-PRONTO')
    await expect(fila('ALE-PRONTO')).toHaveCount(0)

    page.once('dialog', (d) => void d.accept())
    await fila('ALE-VENC').getByRole('button', { name: 'Baja por vencimiento' }).click()
    await expect(page.getByRole('status')).toContainText('Baja registrada del lote ALE-VENC')
    const bajas = await consultarBase<{ lote_id: number; tipo: string; cantidad: number; motivo: string }>(
        "SELECT lote_id, tipo, cantidad, motivo FROM pos.movimientos_stock WHERE lote_id = ANY($1::int[]) AND tipo LIKE 'baja%' ORDER BY id", [Object.values(art.lotes)],
    )
    expect(bajas).toEqual([
        { lote_id: art.lotes['ALE-PRONTO'], tipo: 'baja_retiro', cantidad: -4, motivo: 'Envases aplastados en el estante' },
        { lote_id: art.lotes['ALE-VENC'], tipo: 'baja_vencimiento', cantidad: -3, motivo: expect.stringMatching(/^Baja por vencimiento \(\d{2}\/\d{2}\/\d{4}\)$/) },
    ])
    expect(await saldoLote(art.lotes['ALE-CUAR'])).toBe(5)
})

test('E2E-ALE-02: un lote apartado se ve aunque falte mucho para que venza, y se habilita desde la pantalla', async ({ page, browser }) => {
    const nombre = 'E2E Apartado'
    const art = await crearArticulo({ sku: 'E2E-APR', nombre, precio: 1000, lotes: [{ numero: 'APR-LEJOS', diasVencimiento: 400, saldo: 6, cuarentena: 'Caja mojada' }] })
    const apartado = (p: Page) => p.getByRole('region', { name: 'Apartados de la venta' }).getByRole('row').filter({ hasText: nombre })

    // Quien no puede cambiar el estado de un lote lo ve, con su motivo, y no tiene nada para apretar.
    const otro = await otroNavegador(browser, 'auxiliar')
    try {
        const auxiliar = await otro.newPage()
        await entrar(auxiliar, 'auxiliar')
        await menu(auxiliar, 'Alertas de stock').click()
        await expect(apartado(auxiliar)).toContainText('Caja mojada')
        await expect(apartado(auxiliar).getByRole('button')).toHaveCount(0)
    } finally {
        await otro.close()
    }

    await entrar(page, 'regente')
    await menu(page, 'Alertas de stock').click()
    for (const texto of ['APR-LEJOS', 'en cuarentena', 'Caja mojada']) await expect(apartado(page)).toContainText(texto)
    let pregunta = ''
    page.once('dialog', (d) => { pregunta = d.message(); void d.accept('Envases revisados uno por uno') })
    await apartado(page).getByRole('button', { name: 'Habilitar' }).click()
    await expect(page.getByRole('status')).toContainText('Lote APR-LEJOS habilitado para la venta')
    expect(pregunta).toContain('«Caja mojada»')
    await expect(apartado(page)).toHaveCount(0)

    // Ya se vende, y queda anotado cómo se resolvió.
    await menu(page, 'Punto de venta').click()
    await agregar(page, nombre, nombre, 'Unidad')
    await expect(page.getByText('1 línea', { exact: true })).toBeVisible()
    const cambios = await consultarBase("SELECT detalle FROM pos.bitacora WHERE accion = 'lote.cambiar_estado' AND entidad_id = $1", [String(art.lotes['APR-LEJOS'])])
    expect(cambios).toEqual([{ detalle: { de: 'cuarentena', a: 'disponible', motivo: 'Envases revisados uno por uno' } }])
})

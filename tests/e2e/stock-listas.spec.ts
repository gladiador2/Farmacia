// Las listas del stock dicen lo mismo que hace el sistema: la condición de venta con su nombre, el kardex por producto,
// código o lote, y en las alertas qué lote no se puede vender, cuál sale por vencimiento o por retiro y cuál está apartado.
import type { Locator, Page } from '@playwright/test'
import { agregar, consultarBase, contraste, crearArticulo, entrar, expect, menu, otroNavegador, saldoLote, test, usuario } from './utils.ts'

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
    // El vencimiento del lote y cuándo se movió.
    await expect(await celda(filas, 'ARTÍCULO / LOTE')).toContainText(FECHA)
    await expect(await celda(filas, 'FECHA')).toContainText(FECHA)
    await buscar.fill('no hay nada así')
    await expect(page.getByText('Sin movimientos para este filtro.')).toBeVisible()
})

/** La celda de una fila en la columna con ese título. */
async function celda(fila: Locator, columna: string): Promise<Locator> {
    const titulos = (await fila.page().getByRole('columnheader').allTextContents()).map((t) => t.trim())
    expect(titulos).toContain(columna)
    return fila.getByRole('cell').nth(titulos.indexOf(columna))
}

const mover = (tipo: string, loteId: number, cantidad: number, veces = 1) =>
    consultarBase('SELECT pos.registrar_movimiento($1, $2, $3, $4) FROM generate_series(1, $5)', [tipo, loteId, cantidad, usuario('administrador').id, veces])

test('E2E-KAR-02: el kardex dice con una palabra, la columna y el signo qué entró y qué salió, y deja ver solo uno', async ({ page }) => {
    const nombre = 'E2E Entra y sale'
    const { lotes } = await crearArticulo({ sku: 'E2E-EYS', nombre, precio: 1000, lotes: [{ numero: 'EYS-1', diasVencimiento: 300, saldo: 30 }] })
    await mover('ingreso_compra', lotes['EYS-1'], 24)
    await mover('venta', lotes['EYS-1'], -2)
    await entrar(page, 'auxiliar')
    await menu(page, 'Kardex').click()
    await page.getByLabel('Buscar en el kardex').fill(nombre)
    const filas = page.getByRole('row').filter({ hasText: nombre })
    await expect(filas).toHaveCount(3)
    const [venta, compra] = [filas.filter({ hasText: 'Venta' }), filas.filter({ hasText: 'Compra' })]
    for (const [fila, palabra, llena, vacia, cantidad] of [[compra, 'Ingreso', 'INGRESO', 'SALIDA', '+24'], [venta, 'Salida', 'SALIDA', 'INGRESO', '−2']] as const) {
        const chip = fila.getByText(palabra, { exact: true })
        await expect(chip).toBeVisible()
        await expect(await celda(fila, llena)).toContainText(cantidad)
        await expect(await celda(fila, vacia)).toHaveText('')
        for (const modo of ['claro', 'oscuro']) {
            await page.evaluate((m) => document.documentElement.setAttribute('data-apariencia', m), modo)
            expect(await contraste(chip), `${palabra} en ${modo}`).toBeGreaterThanOrEqual(4.5)
            expect(await contraste((await celda(fila, llena)).getByText(cantidad)), `${cantidad} en ${modo}`).toBeGreaterThanOrEqual(4.5)
        }
    }
    await expect(await celda(venta, 'SALDO LOTE')).toHaveText('52')

    const ver = page.getByRole('group', { name: 'Ver ingresos o salidas' })
    await ver.getByRole('button', { name: 'Ingresos' }).click()
    await expect(filas).toHaveCount(2)
    await expect(filas.getByText('Salida', { exact: true })).toHaveCount(0)
    await ver.getByRole('button', { name: 'Salidas' }).click()
    await expect(filas).toHaveCount(1)
    await expect(filas).toContainText('Venta')
    await ver.getByRole('button', { name: 'Todos' }).click()
    await expect(filas).toHaveCount(3)
})

test('E2E-KAR-03: el kardex va por páginas: dice cuántos movimientos hay y se llega hasta el primero', async ({ page }) => {
    const nombre = 'E2E Kárdex Largo'
    const { lotes } = await crearArticulo({ sku: 'E2E-KLG', nombre, precio: 1000, lotes: [{ numero: 'KLG-1', diasVencimiento: 300, saldo: 500 }] })
    await mover('venta', lotes['KLG-1'], -1, 69)
    await entrar(page, 'auxiliar')
    await menu(page, 'Kardex').click()
    const buscar = page.getByLabel('Buscar en el kardex')
    await buscar.fill(nombre)
    const filas = page.getByRole('row').filter({ hasText: nombre })
    await expect(page.getByText('70 movimientos · página 1 de 2')).toBeVisible()
    await expect(filas).toHaveCount(50)
    await page.getByRole('button', { name: 'Página siguiente' }).click()
    await expect(page.getByText('70 movimientos · página 2 de 2')).toBeVisible()
    await expect(filas).toHaveCount(20)
    await expect(filas.last()).toContainText('Apertura')
    // Con otro filtro se vuelve a la primera página: en la segunda no habría nada.
    await buscar.fill('E2E Entra y sale nada')
    await expect(page.getByText('Sin movimientos para este filtro.')).toBeVisible()
    await buscar.fill(nombre)
    await expect(page.getByText('70 movimientos · página 1 de 2')).toBeVisible()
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

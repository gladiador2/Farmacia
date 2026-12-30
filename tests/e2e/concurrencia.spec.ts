// E2E-CONC-01 (SPEC 10.4): dos navegadores con la última unidad del lote cobran a la vez → uno vende; el otro ve
// que no hay stock y su carrito se actualiza (la línea queda marcada para revisar).
import { abrirCobro, agregar, consultarBase, crearArticulo, dialogoResultado, entrar, expect, otroNavegador, saldoLote, test } from './utils.ts'

const NOMBRE = 'E2E Última unidad'

test('E2E-CONC-01: la última unidad la vende uno solo', async ({ page, browser }) => {
    const art = await crearArticulo({ sku: 'E2E-CONC', nombre: NOMBRE, precio: 3000, lotes: [{ numero: 'UU-1', diasVencimiento: 200, saldo: 1 }] })
    const contexto = await otroNavegador(browser, 'b')
    try {
        const otra = await contexto.newPage()
        await entrar(page, 'cajero')
        await entrar(otra, 'regente')
        const paginas = [page, otra]
        for (const p of paginas) {
            await agregar(p, NOMBRE, NOMBRE, 'Unidad')
            await expect(p.getByText('1 línea', { exact: true })).toBeVisible()
        }
        const cobros = []
        for (const p of paginas) cobros.push(await abrirCobro(p))

        await Promise.all(cobros.map((c) => c.getByRole('button', { name: 'Confirmar cobro' }).click()))

        // Uno muestra el comprobante; el otro, el aviso de stock con el carrito marcado.
        await expect.poll(async () => {
            const vendio = await Promise.all(paginas.map((p) => dialogoResultado(p).isVisible()))
            const avisado = await Promise.all(paginas.map((p) => p.getByText('Se actualizaron los lotes').isVisible()))
            return vendio.filter(Boolean).length === 1 && avisado.filter(Boolean).length === 1
        }, { timeout: 30_000 }).toBe(true)

        const perdedora = (await dialogoResultado(page).isVisible()) ? otra : page
        await expect(perdedora.getByRole('dialog', { name: 'Cobrar venta' })).toBeHidden()
        await expect(perdedora.getByRole('alert').filter({ hasText: 'UU-1' })).toContainText('sin saldo')

        expect(await saldoLote(art.lotes['UU-1'])).toBe(0)
        const [{ n }] = await consultarBase<{ n: number }>(
            'SELECT count(DISTINCT i.venta_id)::int AS n FROM pos.venta_items i WHERE i.lote_id = $1',
            [art.lotes['UU-1']]
        )
        expect(n).toBe(1)
    } finally {
        await contexto.close()
    }
})

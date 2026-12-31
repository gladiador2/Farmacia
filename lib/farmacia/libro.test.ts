// Libro de controlados (SPEC 6.4, T49): período con saldos, CSV para Excel, exportación en la bitácora y verificación.
// La escritura del libro (folios, hash, I-LIB-01..03) la prueba lib/inventario/movimientos.test.ts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { consultar, pool } from '../pos/db.ts'
import { hoyParaguay } from '../pos/fechas.ts'
import { articuloConLote, CASA_CENTRAL, crearUsuarioConRol } from '../pos/pruebas/fixtures.ts'
import { registrarMovimiento } from '../inventario/movimientos.ts'
import { COLUMNAS_CSV, articulosConLibro, campoCsv, consultarLibro, exportarLibro, libroCsv, normalizarPeriodo, verificarLibro } from './libro.ts'

const esCodigo = (codigo: string) => (e: unknown) => {
    const c = (e as { codigo?: string }).codigo
    if (c !== codigo) throw new Error(`Se esperaba ${codigo} y vino ${c ?? String(e)}: ${(e as Error).message}`)
    return true
}

const RECETA = { recetaNumero: 'R-77', prescriptorNombre: 'Dra. Pérez; Clínica Sur', prescriptorRegistro: 'MP 123', pacienteNombre: '=HACK()', pacienteDocumento: '4455667' }
const diaMas = (n: number) => hoyParaguay(new Date(Date.now() + n * 86_400_000))

async function libroDePrueba() {
    const u = await crearUsuarioConRol('regente')
    const { articulo, loteId } = await articuloConLote({ usuarioId: u.id, extra: { condicionVenta: 'controlado_psicotropico' }, cantidad: 30 })
    const mover = (tipo: Parameters<typeof registrarMovimiento>[1], cantidad: number, datos = {}) => registrarMovimiento(pool, tipo, loteId, cantidad, u.id, datos)
    const venta = await mover('venta', -10, { libro: RECETA })
    await mover('anulacion_venta', 10, { revierteId: venta, libro: RECETA })
    const venta2 = await mover('venta', -5, { libro: RECETA })
    await mover('devolucion_venta', 5, { revierteId: venta2, libro: RECETA })
    await mover('venta', -4, { libro: RECETA })
    return { u, articulo }
}

test('U-LIB-01: período por defecto y fechas inválidas', () => {
    assert.deepEqual(normalizarPeriodo(null, null, '2026-12-22'), { desde: '2026-12-01', hasta: '2026-12-22' })
    assert.throws(() => normalizarPeriodo('2026-02-30', null, '2026-12-22'), esCodigo('VALIDACION'))
    assert.throws(() => normalizarPeriodo('2026-12-10', '2026-12-01'), esCodigo('VALIDACION'))
})

test('U-LIB-02: campos CSV con «;», comillas, saltos y textos que parecen fórmulas', () => {
    assert.equal(campoCsv(null), '')
    assert.equal(campoCsv(-5), '-5')
    assert.equal(campoCsv('simple'), 'simple')
    assert.equal(campoCsv('a;b'), '"a;b"')
    assert.equal(campoCsv('dijo "hola"'), '"dijo ""hola"""')
    assert.equal(campoCsv('=SUMA(A1)'), "'=SUMA(A1)")
    assert.equal(campoCsv('-1;x'), `"'-1;x"`)
})

test('I-LIB-04: consultar el período → saldo inicial, entradas, salidas y saldo final; otro período arrastra el saldo', async () => {
    const { u, articulo } = await libroDePrueba()
    const hoy = hoyParaguay()
    const l = await consultarLibro(articulo.id, { desde: hoy, hasta: hoy }, CASA_CENTRAL)
    assert.deepEqual(l.renglones.map((r) => [r.folio, r.tipo, r.entrada, r.salida, r.saldoArticulo]), [
        [1, 'apertura', 30, 0, 30], [2, 'salida_dispensacion', 0, 10, 20], [3, 'anulacion_dispensacion', 10, 0, 30],
        [4, 'salida_dispensacion', 0, 5, 25], [5, 'entrada_devolucion', 5, 0, 30], [6, 'salida_dispensacion', 0, 4, 26],
    ])
    assert.deepEqual([l.saldoInicial, l.entradas, l.salidas, l.saldoFinal], [0, 45, 19, 26])
    assert.equal(l.saldoInicial + l.entradas - l.salidas, l.saldoFinal)
    assert.equal(l.renglones[1].pacienteDocumento, '4455667')
    assert.equal(l.renglones[1].usuario, `Usuario ${u.usuario}`)
    assert.match(l.renglones[0].fechaLocal, new RegExp(`^${hoy} \\d{2}:\\d{2}:\\d{2}$`))

    const despues = await consultarLibro(articulo.id, { desde: diaMas(1), hasta: diaMas(2) }, CASA_CENTRAL)
    assert.deepEqual([despues.saldoInicial, despues.entradas, despues.salidas, despues.saldoFinal, despues.renglones.length], [26, 0, 0, 26, 0])
    const antes = await consultarLibro(articulo.id, { desde: diaMas(-3), hasta: diaMas(-1) }, CASA_CENTRAL)
    assert.deepEqual([antes.saldoInicial, antes.saldoFinal, antes.renglones.length], [0, 0, 0])

    const lista = await articulosConLibro(CASA_CENTRAL)
    const item = lista.find((a) => a.id === articulo.id)
    assert.deepEqual([item?.folios, item?.saldo, item?.esControlado], [6, 26, true])
})

test('I-LIB-05: artículo sin libro → NO_ENCONTRADO', async () => {
    const u = await crearUsuarioConRol('regente')
    const { articulo } = await articuloConLote({ usuarioId: u.id, cantidad: 3 })
    await assert.rejects(() => consultarLibro(articulo.id, {}, CASA_CENTRAL), esCodigo('NO_ENCONTRADO'))
    await assert.rejects(() => consultarLibro(99_999_999, {}, CASA_CENTRAL), esCodigo('NO_ENCONTRADO'))
})

test('I-LIB-06: exportar → CSV con BOM, «;» y CRLF; bitácora libro.exportar sin datos del paciente', async () => {
    const { u, articulo } = await libroDePrueba()
    const hoy = hoyParaguay()
    const r = await exportarLibro(articulo.id, { desde: hoy, hasta: hoy }, CASA_CENTRAL, u.id, '127.0.0.1')
    assert.ok(r.csv.startsWith('\uFEFF'))
    assert.equal(r.nombreArchivo, `libro-controlados-${articulo.sku}-${hoy}-a-${hoy}.csv`)
    const lineas = r.csv.slice(1).split('\r\n')
    assert.equal(lineas.pop(), '')
    assert.equal(lineas[0], COLUMNAS_CSV.join(';'))
    assert.equal(lineas.length, 7)
    assert.ok(lineas[2].includes(`"Dra. Pérez; Clínica Sur (MP 123)"`), lineas[2])
    assert.ok(lineas[2].includes(`'=HACK() (4455667)`), lineas[2])
    assert.equal(lineas[2].split(';')[0], '2')
    assert.equal(r.csv, libroCsv(await consultarLibro(articulo.id, { desde: hoy, hasta: hoy }, CASA_CENTRAL), false))

    const [b] = await consultar<{ detalle: unknown; ip: string | null; usuario_id: number }>(
        "SELECT detalle, ip, usuario_id FROM pos.bitacora WHERE accion = 'libro.exportar' AND entidad_id = $1",
        [String(articulo.id)]
    )
    assert.deepEqual(b.detalle, { desde: hoy, hasta: hoy, folios: 6 })
    assert.equal(b.usuario_id, u.id)
    assert.ok(!JSON.stringify(b.detalle).includes('4455667'))
})

test('I-LIB-07: verificar un artículo íntegro', async () => {
    const { articulo } = await libroDePrueba()
    const v = await verificarLibro([CASA_CENTRAL], articulo.id)
    assert.deepEqual([v.integro, v.articulosVerificados, v.problemas], [true, 1, []])
    const todos = await verificarLibro([CASA_CENTRAL])
    assert.ok(todos.articulosVerificados >= 1)
    assert.ok(!todos.problemas.some((p) => p.articuloId === articulo.id))
})

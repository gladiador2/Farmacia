// La pantalla «Facturación»: qué días abarca cada período, las cuentas que hace con lo que agrupa la base (U-FAC) y que la
// base cuente todos los comprobantes del período, no los últimos cien (I-FAC).
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { leerSesion } from '../auth/sesiones.ts'
import { pool } from '../pos/db.ts'
import { crearUsuarioConRol, usuarioConSesion } from '../pos/pruebas/fixtures.ts'
import { emitirFacturaEnTransaccion } from '../sifen/pos-puente.ts'
import { configurarSifenPrueba } from '../sifen/pruebas/configurar.ts'
import { resumirDocumentos } from '../sifen/repositorios/resumen.ts'
import type { RenglonResumen } from '../sifen/repositorios/resumen.ts'
import { atenderPedidoSifen } from '../sifen/rutas/index.ts'
import { etiquetaPeriodo, llevaEtiqueta, nombrePeriodo, PERIODOS, rangoDe, resumirFacturacion } from './facturacion.ts'

let usuarioId = 0

before(async () => {
    usuarioId = (await crearUsuarioConRol('administrador')).id
    await configurarSifenPrueba(usuarioId)
})

test('U-FAC-01: qué días abarca cada período', () => {
    const rangos = Object.fromEntries(PERIODOS.map(({ valor }) => [valor, Object.values(rangoDe(valor, '2026-03-05')).join(' ')]))
    assert.deepEqual(rangos, {
        hoy: '2026-03-05 2026-03-05 dia',
        ultimos_7: '2026-02-27 2026-03-05 dia',
        ultimos_30: '2026-02-04 2026-03-05 dia',
        este_mes: '2026-03-01 2026-03-05 dia',
        mes_pasado: '2026-02-01 2026-02-28 dia',
        este_anio: '2026-01-01 2026-03-05 mes',
    })
    // El 31, el mes pasado puede ser más corto; en enero es del año anterior.
    assert.deepEqual(rangoDe('mes_pasado', '2028-03-31'), { desde: '2028-02-01', hasta: '2028-02-29', por: 'dia' })
    assert.deepEqual(rangoDe('mes_pasado', '2027-01-31'), { desde: '2026-12-01', hasta: '2026-12-31', por: 'dia' })
    assert.deepEqual(rangoDe('ultimos_7', '2027-01-02'), { desde: '2026-12-27', hasta: '2027-01-02', por: 'dia' })
})

const renglon = (periodo: string, tipoDocumento: number, estado: RenglonResumen['estado'], cantidad: number, total: number): RenglonResumen =>
    ({ periodo, tipoDocumento, estado, cantidad, total })

test('U-FAC-02: lo facturado son las facturas aprobadas menos las notas de crédito aprobadas', () => {
    const r = resumirFacturacion([
        renglon('2026-03-01', 1, 'aprobado', 10, 500_000), renglon('2026-03-01', 1, 'aprobado_observacion', 1, 20_000),
        renglon('2026-03-01', 1, 'cancelado', 2, 70_000), renglon('2026-03-01', 1, 'rechazado', 1, 9_000),
        renglon('2026-03-03', 1, 'aprobado', 3, 60_000), renglon('2026-03-03', 1, 'pendiente', 1, 5_000),
        renglon('2026-03-03', 1, 'error', 1, 1_000), renglon('2026-03-03', 1, 'inutilizado', 1, 4_000),
        renglon('2026-03-03', 5, 'aprobado', 2, 80_000), renglon('2026-03-03', 5, 'rechazado', 1, 3_000),
    ], { desde: '2026-03-01', hasta: '2026-03-04', por: 'dia' })
    assert.deepEqual([r.facturas, r.notasCredito, r.facturado], [580_000, 80_000, 500_000])
    assert.deepEqual([r.emitidos, r.cantidadFacturas, r.cantidadNotas], [23, 20, 3])
    assert.deepEqual(r.porGrupo, { approved: 16, contingency: 1, rejected: 3, annulled: 3 })
    // Un día sin ventas es un cero en el gráfico: salteado, dos fechas lejanas quedarían una al lado de la otra.
    assert.deepEqual(r.serie, [
        { periodo: '2026-03-01', cantidad: 11, total: 520_000 }, { periodo: '2026-03-02', cantidad: 0, total: 0 },
        { periodo: '2026-03-03', cantidad: 3, total: 60_000 }, { periodo: '2026-03-04', cantidad: 0, total: 0 },
    ])
})

test('U-FAC-03: el año va por mes, y cada barra con su nombre', () => {
    const r = resumirFacturacion([renglon('2026-01', 1, 'aprobado', 4, 100), renglon('2026-11', 1, 'aprobado', 1, 50)], rangoDe('este_anio', '2026-11-20'))
    assert.deepEqual(r.serie.map((p) => p.total), [100, 0, 0, 0, 0, 0, 0, 0, 0, 0, 50])
    assert.deepEqual([r.serie[0].periodo, r.serie[10].periodo], ['2026-01', '2026-11'])
    assert.deepEqual(['2026-01', '2026-09', '2026-03-05'].map(etiquetaPeriodo), ['ene', 'sep', '05/03'])
    assert.deepEqual(['2026-01', '2026-09', '2026-03-05'].map(nombrePeriodo), ['enero de 2026', 'septiembre de 2026', '05/03/2026'])
})

test('U-FAC-04: con muchas barras no todas llevan la fecha abajo; la última, siempre', () => {
    for (const n of [1, 7, 8, 28, 30, 31]) {
        const con = Array.from({ length: n }, (_, i) => i).filter((i) => llevaEtiqueta(i, n))
        assert.ok(con.length <= 8 && con.length >= Math.min(n, 4), `${n} barras, ${con.length} con fecha`)
        assert.equal(con.at(-1), n - 1)
    }
})

test('I-FAC-01: el resumen cuenta todos los comprobantes del período, no los últimos cien', async () => {
    const c = await pool.connect()
    try {
        await c.query('BEGIN')
        const { documentoId } = await emitirFacturaEnTransaccion(c, {
            referencia: 'V-RESUMEN', items: [{ codigo: 'RES-1', descripcion: 'Artículo del resumen', cantidad: 1, precioUnitario: 1000, iva: 10 }],
        }, { usuarioId, tokenId: null })
        let numero = 900_000
        const copiar = async (cuantos: number, fecha: string, estado: string, total: number, tipo = 1, ambiente = 'test') => {
            await c.query(
                `INSERT INTO sifen.documentos (ambiente, tipo_documento, numeracion_id, establecimiento, punto, numero, cdc, fecha_emision, origen,
                        formato_entrada, estado, modo_envio, receptor_tipo, receptor_nombre, total, json_entrada, json_completo, xml_firmado, firmado_en,
                        aprobado_en, cancelado_en, rechazado_en)
                 SELECT $1, m.tipo_documento, m.id, m.establecimiento, m.punto, $2::int + n, lpad(($2::int + n)::text, 44, '9'), $3::timestamp, d.origen,
                        d.formato_entrada, $4, d.modo_envio, d.receptor_tipo, d.receptor_nombre, $5, d.json_entrada, d.json_completo, d.xml_firmado, now(),
                        now(), now(), now()
                 FROM sifen.documentos d JOIN sifen.numeraciones m ON m.tipo_documento = $6, generate_series(1, $7::int) n
                 WHERE d.id = $8`,
                [ambiente, numero, fecha, estado, total, tipo, cuantos, documentoId],
            )
            numero += cuantos
        }
        await copiar(130, '2026-02-10 10:00:00', 'aprobado', 1_000)
        await copiar(1, '2026-02-10 23:59:59.9', 'aprobado', 500.5)
        await copiar(3, '2026-02-10 11:00:00', 'aprobado', 2_000, 5)
        await copiar(4, '2026-02-10 12:00:00', 'cancelado', 7_000)
        await copiar(9, '2026-02-10 12:00:00', 'aprobado', 1_000, 1, 'prod')
        await copiar(1, '2026-02-11 00:00:00', 'aprobado', 40)
        await copiar(1, '2026-02-09 23:59:59', 'aprobado', 30)

        const pedido = { ambiente: 'test', establecimientos: null, desde: '2026-02-10', hasta: '2026-02-10', por: 'dia' } as const
        assert.deepEqual(await resumirDocumentos(c, pedido), [
            renglon('2026-02-10', 1, 'aprobado', 131, 130_500.5),
            renglon('2026-02-10', 1, 'cancelado', 4, 28_000),
            renglon('2026-02-10', 5, 'aprobado', 3, 6_000),
        ])
        assert.deepEqual(await resumirDocumentos(c, { ...pedido, desde: '2026-02-01', hasta: '2026-02-28', por: 'mes' }), [
            renglon('2026-02', 1, 'aprobado', 133, 130_570.5),
            renglon('2026-02', 1, 'cancelado', 4, 28_000),
            renglon('2026-02', 5, 'aprobado', 3, 6_000),
        ])
        assert.deepEqual(await resumirDocumentos(c, { ...pedido, desde: '2026-02-12', hasta: '2026-02-13' }), [])
    } finally {
        await c.query('ROLLBACK')
        c.release()
    }
})

test('I-FAC-02: la ruta pide las dos fechas y no toma «resumen» por el número de un documento', async () => {
    const s = await leerSesion((await usuarioConSesion('cajero')).token)
    const pedir = async (q: string): Promise<{ status: number; cuerpo: { ok: boolean; data?: unknown; error?: { codigo: string } } }> => {
        const r = await atenderPedidoSifen(new Request(`http://localhost:3000/api/sifen/documentos/resumen${q}`, { headers: { host: 'localhost:3000' } }),
            { usuarioId: s.usuarioId, permisos: s.permisos, debeCambiarClave: false, alcance: null })
        return { status: r.status, cuerpo: await r.json() }
    }
    for (const por of ['', '&por=dia', '&por=mes']) assert.deepEqual(await pedir(`?desde=2026-02-10&hasta=2026-02-11${por}`), { status: 200, cuerpo: { ok: true, data: [] } })
    for (const mala of ['', '?desde=2026-02-10', '?desde=2026-02-31&hasta=2026-03-01', '?desde=2026-02-10&hasta=2026-13-01', '?desde=2026-02-10&hasta=2026-02-11&por=semana', '?desde=2026-02-10&hasta=2026-02-11&estado=aprobado']) {
        const r = await pedir(mala)
        assert.deepEqual([r.status, r.cuerpo.error?.codigo], [400, 'VALIDACION'], mala)
    }
})

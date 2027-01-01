// Cada sucursal lleva su propio libro de controlados y tiene sus propias alertas.
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { consultar, pool } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { hoyParaguay } from '../pos/fechas.ts'
import { articuloConLote, crearUsuarioConRol, dosSucursales, usuarioConSesion } from '../pos/pruebas/fixtures.ts'
import type { SucursalDePrueba, UsuarioDePrueba } from '../pos/pruebas/fixtures.ts'
import { abrirStock, registrarMovimiento } from '../inventario/movimientos.ts'
import { actorDeProceso } from '../sucursales/sucursales.ts'
import type { Alertas } from './alertas.ts'
import { articulosConLibro, COLUMNAS_CSV, consultarLibro, exportarLibro, verificarLibro } from './libro.ts'
import type { ArticuloControlado, LibroPeriodo } from './libro.ts'
import * as rutas from './rutas.ts'

const RECETA = { recetaNumero: 'R-88', prescriptorNombre: 'Dra. Pérez', prescriptorRegistro: 'MP 123', pacienteNombre: 'Paciente de Centro', pacienteDocumento: '5566778' }
const HOY = { desde: hoyParaguay(), hasta: hoyParaguay() }

let admin: UsuarioDePrueba
let centro: SucursalDePrueba
let norte: SucursalDePrueba

before(async () => {
    admin = await crearUsuarioConRol('administrador')
    ;({ centro, norte } = await dosSucursales(admin.id))
})

/** Suma a ese producto un lote con stock en esa sucursal. */
async function loteEn(sucursal: SucursalDePrueba, articuloId: number, cantidad: number, vencimiento = '2099-12-31'): Promise<number> {
    const [lote] = await consultar<{ id: number }>(
        "INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento) VALUES ($1, $2, 'DE-' || upper($3), $4) RETURNING id", [sucursal.id, articuloId, sucursal.nombre, vencimiento]
    )
    await abrirStock(lote.id, cantidad, await actorDeProceso(admin.id, sucursal.id))
    return lote.id
}

/** Un controlado con libro en las dos: en Centro, apertura de 30 y una venta; en Norte, apertura de 8. */
async function controladoEnLasDos(): Promise<{ articuloId: number; sku: string }> {
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, sucursalId: centro.id, extra: { condicionVenta: 'controlado_psicotropico' }, cantidad: 30 })
    await registrarMovimiento(pool, 'venta', loteId, -10, admin.id, { libro: RECETA })
    await loteEn(norte, articulo.id, 8)
    return { articuloId: articulo.id, sku: articulo.sku }
}

const pedido = (token: string, ruta: string) => new Request(`http://localhost:3000${ruta}`, { headers: { host: 'localhost:3000', cookie: `farmacia_sesion=${token}` } })

test('I-SUC-25: el libro de cada sucursal empieza en el folio 1 y su saldo es el de esa sucursal', async () => {
    const { articuloId, sku } = await controladoEnLasDos()
    const resumen = (l: LibroPeriodo) => [l.sucursal, l.saldoInicial, l.saldoFinal, l.renglones.map((r) => [r.folio, r.tipo, r.saldoArticulo])]
    assert.deepEqual(resumen(await consultarLibro(articuloId, HOY, centro.id)), [{ id: centro.id, nombre: 'Centro' }, 0, 20, [[1, 'apertura', 30], [2, 'salida_dispensacion', 20]]])
    assert.deepEqual(resumen(await consultarLibro(articuloId, HOY, norte.id)), [{ id: norte.id, nombre: 'Norte' }, 0, 8, [[1, 'apertura', 8]]])
    const deLaLista = async (id: number) => (await articulosConLibro(id)).filter((a) => a.id === articuloId).map((a) => [a.folios, a.saldo])
    assert.deepEqual([await deLaLista(centro.id), await deLaLista(norte.id)], [[[2, 20]], [[1, 8]]])
    // El período que sigue empieza con lo que le quedó a cada una.
    const manana = hoyParaguay(new Date(Date.now() + 86_400_000))
    const inicial = async (id: number) => (await consultarLibro(articuloId, { desde: manana, hasta: manana }, id)).saldoInicial
    assert.deepEqual([await inicial(centro.id), await inicial(norte.id)], [20, 8])

    // Con más de una sucursal, el CSV y su nombre dicen de cuál es.
    const { csv, nombreArchivo } = await exportarLibro(articuloId, HOY, norte.id, admin.id)
    const lineas = csv.slice(1).split('\r\n')
    assert.equal(nombreArchivo, `libro-controlados-norte-${sku}-${HOY.desde}-a-${HOY.hasta}.csv`)
    assert.equal(lineas[0], ['sucursal', ...COLUMNAS_CSV].join(';'))
    assert.deepEqual(lineas[1].split(';').slice(0, 2), ['Norte', '1'])
    assert.equal(lineas.length, 3)
})

test('I-SUC-25: por la API, el auditor de una sucursal lee solo el libro de la suya', async () => {
    const { articuloId } = await controladoEnLasDos()
    const { token } = await usuarioConSesion('regente', new Date(), [norte.id])
    const r = await rutas.libro(pedido(token, `/api/farmacia/libro?articuloId=${articuloId}`), {})
    const { data } = (await r.json()) as { data: { articulos: ArticuloControlado[]; libro: LibroPeriodo } }
    assert.deepEqual([data.libro.sucursal.nombre, data.libro.renglones.length, data.articulos.find((a) => a.id === articuloId)?.saldo], ['Norte', 1, 8])
    const csv = await (await rutas.exportar(pedido(token, `/api/farmacia/libro/exportar?articuloId=${articuloId}`), {})).text()
    for (const texto of [JSON.stringify(data), csv]) assert.ok(!texto.includes(RECETA.pacienteDocumento) && !texto.includes('Centro'), texto)
    for (const ruta of ['libro', 'exportar', 'verificar'] as const) {
        const ajena = await rutas[ruta](pedido(token, `/api/farmacia/libro?articuloId=${articuloId}&sucursal=${centro.id}`), {})
        assert.equal(ajena.status, 403, ruta)
    }

    // El libro se lee de a uno: los folios de dos sucursales mezclados no se siguen.
    const { token: deAdmin } = await usuarioConSesion('administrador')
    const mezclados = await rutas.libro(pedido(deAdmin, `/api/farmacia/libro?articuloId=${articuloId}&sucursal=todas`), {})
    assert.equal(mezclados.status, 400)
    assert.match(((await mezclados.json()) as { error: { mensaje: string } }).error.mensaje, /de a una sucursal/)
    const deCentro = await rutas.libro(pedido(deAdmin, `/api/farmacia/libro?articuloId=${articuloId}&sucursal=${centro.id}`), {})
    assert.equal(((await deCentro.json()) as { data: { libro: LibroPeriodo } }).data.libro.renglones.length, 2)
})

test('I-SUC-26: alterar el libro de una sucursal no ensucia el de la otra', async () => {
    assert.match(new URL(process.env.DATABASE_URL ?? '').pathname, /_test$/)
    const { articuloId } = await controladoEnLasDos()
    assert.deepEqual((await verificarLibro([centro.id, norte.id], articuloId)).problemas, [])
    const c = await pool.connect()
    try {
        await c.query('BEGIN')
        await c.query('ALTER TABLE pos.libro_controlados DISABLE TRIGGER USER')
        await c.query('UPDATE pos.libro_controlados SET cantidad = -9 WHERE sucursal_id = $1 AND articulo_id = $2 AND folio = 2', [centro.id, articuloId])
        await c.query('ALTER TABLE pos.libro_controlados ENABLE TRIGGER USER')
        await c.query('COMMIT')
    } finally {
        c.release()
    }
    const deNorte = await verificarLibro([norte.id], articuloId)
    assert.deepEqual([deNorte.integro, deNorte.articulosVerificados, deNorte.problemas], [true, 1, []])
    for (const donde of [[centro.id], [centro.id, norte.id]]) {
        const v = await verificarLibro(donde, articuloId)
        assert.deepEqual([v.integro, v.articulosVerificados], [false, 1])
        assert.ok(v.problemas.some((p) => p.folio === 2 && /alterado/.test(p.problema)), JSON.stringify(v.problemas))
        assert.ok(v.problemas.every((p) => p.sucursal.nombre === 'Centro'))
    }
    // Lo que dejó de ser controlado tiene libro solo donde quedaron folios.
    const { articulo } = await articuloConLote({ usuarioId: admin.id, sucursalId: norte.id, cantidad: 0 })
    await assert.rejects(() => verificarLibro([centro.id, norte.id], articulo.id), (e: unknown) => e instanceof ErrorPos && e.codigo === 'NO_ENCONTRADO')
})

test('I-SUC-27: lo que vence y lo que falta en Centro no aparece entre las alertas de Norte', async () => {
    const { articulo, loteId: vencidoEnCentro } = await articuloConLote({ usuarioId: admin.id, sucursalId: centro.id, vencimiento: '2026-01-31', extra: { stockMinimo: 5 }, cantidad: 60 })
    const vigenteEnNorte = await loteEn(norte, articulo.id, 9)
    const { articulo: escaso } = await articuloConLote({ usuarioId: admin.id, sucursalId: centro.id, extra: { stockMinimo: 5 }, cantidad: 50 })
    const venceEnNorte = await loteEn(norte, escaso.id, 3, '2026-02-28')

    const ver = async (token: string, filtro = '') => {
        const r = await rutas.alertas(pedido(token, `/api/farmacia/alertas${filtro}`), {})
        const { data, error } = (await r.json()) as { data?: Alertas; error?: { codigo: string } }
        if (!data) return error?.codigo
        const interesan = [articulo.id, escaso.id]
        return {
            vencidos: data.vencidos.filter((l) => interesan.includes(l.articuloId)).map((l) => [l.sucursal.nombre, l.loteId]),
            // El mínimo es uno por producto y se compara con lo que se puede vender en cada sucursal.
            stockBajo: data.stockBajo.filter((s) => interesan.includes(s.articuloId)).map((s) => [s.sucursal.nombre, s.articuloId, s.saldoVendible]),
        }
    }
    const { token } = await usuarioConSesion('auxiliar', new Date(), [norte.id])
    const deNorte = { vencidos: [['Norte', venceEnNorte]], stockBajo: [['Norte', escaso.id, 0]] }
    const deCentro = { vencidos: [['Centro', vencidoEnCentro]], stockBajo: [['Centro', articulo.id, 0]] }
    assert.deepEqual(await ver(token), deNorte)
    assert.deepEqual(await ver(token, '?sucursal=todas'), deNorte)
    assert.equal(await ver(token, `?sucursal=${centro.id}`), 'SIN_PERMISO')
    assert.ok(vigenteEnNorte > 0)

    const { token: deAdmin } = await usuarioConSesion('administrador')
    assert.deepEqual(await ver(deAdmin, `?sucursal=${centro.id}`), deCentro)
    const juntas = await ver(deAdmin, '?sucursal=todas')
    assert.ok(juntas && typeof juntas === 'object')
    assert.deepEqual([juntas.vencidos.length, juntas.stockBajo.length], [2, 2])
})

test('I-SUC-27: una sucursal cerrada no repone: su stock bajo no se avisa', async () => {
    const { articulo } = await articuloConLote({ usuarioId: admin.id, sucursalId: norte.id, extra: { stockMinimo: 5 }, cantidad: 1 })
    const { obtenerAlertas } = await import('./alertas.ts')
    const falta = async (sucursalId: number) => (await obtenerAlertas([sucursalId])).stockBajo.some((s) => s.articuloId === articulo.id)
    assert.equal(await falta(norte.id), true)
    await consultar('UPDATE pos.sucursales SET activa = false WHERE id = $1', [norte.id])
    try {
        assert.deepEqual([await falta(norte.id), await falta(centro.id)], [false, true])
    } finally {
        await consultar('UPDATE pos.sucursales SET activa = true WHERE id = $1', [norte.id])
    }
})

// El producto es de la empresa; el stock y los lotes, de la sucursal desde la que se mira.
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { consultar, pool } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { articuloConLote, crearUsuarioConRol, datosArticulo, dosSucursales, usuarioConSesion } from '../pos/pruebas/fixtures.ts'
import type { SucursalDePrueba } from '../pos/pruebas/fixtures.ts'
import type { ArticuloCatalogo } from '../pos-types.ts'
import { abrirStock } from '../inventario/movimientos.ts'
import { actorDeProceso } from '../sucursales/sucursales.ts'
import { asegurarLotesGenericos, crearArticulo, editarArticulo } from './articulos.ts'
import * as rutas from './rutas.ts'

let adminId = 0
let centro: SucursalDePrueba
let norte: SucursalDePrueba

before(async () => {
    adminId = (await crearUsuarioConRol('administrador')).id
    ;({ centro, norte } = await dosSucursales(adminId))
})

const pedido = (token: string, ruta: string, mas: { sucursal?: number; cuerpo?: unknown } = {}) =>
    new Request(`http://localhost:3000${ruta}`, {
        method: mas.cuerpo === undefined ? 'GET' : 'POST',
        headers: {
            host: 'localhost:3000', 'content-type': 'application/json', cookie: `farmacia_sesion=${token}`,
            ...(mas.sucursal === undefined ? {} : { 'X-Sucursal': String(mas.sucursal) }),
        },
        body: mas.cuerpo === undefined ? undefined : JSON.stringify(mas.cuerpo),
    })

const datosDe = async <T>(respuesta: Response): Promise<T> => {
    assert.equal(respuesta.status, 200)
    return ((await respuesta.json()) as { data: T }).data
}

test('I-SUC-18: la lista, la búsqueda, el detalle y las alternativas dicen el stock de la sucursal desde la que se mira', async () => {
    const principios = [{ nombre: `Dosucursalina ${Date.now()}` }]
    const barras = `76${Date.now().toString().slice(-11)}`
    const { articulo } = await articuloConLote({ usuarioId: adminId, sucursalId: centro.id, cantidad: 10, numero: 'DE-CENTRO', vencimiento: '2031-01-31', extra: { principios } })
    await consultar('INSERT INTO pos.codigos_barra (codigo, presentacion_id) VALUES ($1, $2)', [barras, articulo.presentaciones[0].id])
    const [enNorte] = await consultar<{ id: number }>(
        "INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento) VALUES ($1, $2, 'DE-NORTE', '2032-01-31') RETURNING id", [norte.id, articulo.id]
    )
    await abrirStock(enNorte.id, 3, await actorDeProceso(adminId, norte.id))
    const otro = await crearArticulo(datosArticulo({ principios, controlaLote: true }), await actorDeProceso(adminId, centro.id))

    const ver = async (token: string, sucursal?: number) => {
        const ctx = (id: number) => ({ params: Promise.resolve({ id: String(id) }) })
        const buscar = async (q: string) => datosDe<{ articulos: ArticuloCatalogo[]; coincidencia: { articulo: ArticuloCatalogo } | null }>(await rutas.buscar(pedido(token, `/api/articulos/buscar?q=${q}`, { sucursal }), {}))
        const vistos: Record<string, ArticuloCatalogo | undefined> = {
            lista: (await datosDe<{ items: ArticuloCatalogo[] }>(await rutas.listar(pedido(token, `/api/articulos?q=${articulo.sku}`, { sucursal }), {}))).items[0],
            búsqueda: (await buscar(articulo.sku)).articulos[0],
            escaneado: (await buscar(barras)).coincidencia?.articulo,
            detalle: await datosDe<ArticuloCatalogo>(await rutas.obtener(pedido(token, `/api/articulos/${articulo.id}`, { sucursal }), ctx(articulo.id))),
            alternativas: (await datosDe<ArticuloCatalogo[]>(await rutas.listarAlternativas(pedido(token, `/api/articulos/${otro.id}/alternativas`, { sucursal }), ctx(otro.id))))[0],
        }
        return Object.fromEntries(Object.entries(vistos).map(([donde, a]) => [donde, [a?.id, a?.saldoTotal, a?.saldoVendible, a?.proximoVencimiento, a?.lotes.map((l) => l.numero)]]))
    }
    const enTodos = (...visto: unknown[]) => ({ lista: visto, búsqueda: visto, escaneado: visto, detalle: visto, alternativas: visto })

    const cajero = await usuarioConSesion('cajero', new Date(), [norte.id])
    assert.deepEqual(await ver(cajero.token), enTodos(articulo.id, 3, 3, '2032-01-31', ['DE-NORTE']))
    const admin = await usuarioConSesion('administrador')
    assert.deepEqual(await ver(admin.token, centro.id), enTodos(articulo.id, 10, 10, '2031-01-31', ['DE-CENTRO']))
    assert.deepEqual(await ver(admin.token, norte.id), enTodos(articulo.id, 3, 3, '2032-01-31', ['DE-NORTE']))
})

const sucursalesConGenerico = async (articuloId: number) =>
    (await consultar<{ sucursal_id: number }>('SELECT sucursal_id FROM pos.lotes WHERE articulo_id = $1 AND es_generico ORDER BY sucursal_id', [articuloId])).map((l) => l.sucursal_id)

test('I-SUC-19: lo que no controla lote tiene su «S/L» en cada sucursal, y una sucursal nueva los recibe', async () => {
    const actor = await actorDeProceso(adminId, norte.id)
    const suelto = await crearArticulo(datosArticulo(), actor)
    assert.deepEqual(await sucursalesConGenerico(suelto.id), [centro.id, norte.id])
    assert.deepEqual(suelto.lotes.map((l) => [l.numero, l.saldo]), [['S/L', 0]])

    // El que deja de controlar lote, también.
    const datos = datosArticulo({ controlaLote: true })
    const conLote = await crearArticulo(datos, actor)
    assert.deepEqual(await sucursalesConGenerico(conLote.id), [])
    await editarArticulo(conLote.id, { ...datos, controlaLote: false }, actor)
    assert.deepEqual(await sucursalesConGenerico(conLote.id), [centro.id, norte.id])

    // Adentro de una transacción que se deshace: una tercera sucursal molestaría a las demás pruebas de esta base.
    const c = await pool.connect()
    try {
        await c.query('BEGIN')
        const { rows: [sur] } = await c.query<{ id: number }>("INSERT INTO pos.sucursales (nombre) VALUES ('Sur') RETURNING id")
        const mal = async () => {
            const { rows } = await c.query<{ n: number }>(
                `SELECT count(*)::int AS n FROM pos.articulos a
                 WHERE a.controla_lote = EXISTS (SELECT 1 FROM pos.lotes l WHERE l.sucursal_id = $1 AND l.articulo_id = a.id AND l.es_generico)`,
                [sur.id]
            )
            return rows[0].n
        }
        assert.ok((await mal()) > 0)
        await asegurarLotesGenericos(c, { sucursalId: sur.id })
        assert.equal(await mal(), 0)
        await asegurarLotesGenericos(c, { sucursalId: sur.id })
        const { rows: [repetidos] } = await c.query<{ n: number }>('SELECT (count(*) - count(DISTINCT articulo_id))::int AS n FROM pos.lotes WHERE sucursal_id = $1', [sur.id])
        assert.equal(repetidos.n, 0)
    } finally {
        await c.query('ROLLBACK')
        c.release()
    }
})

test('I-SUC-19: para cambiar cómo se controla un producto no tiene que quedar stock en ninguna sucursal, y el error lo dice', async () => {
    const { articulo } = await articuloConLote({ usuarioId: adminId, sucursalId: norte.id, cantidad: 2 })
    const desdeCentro = await actorDeProceso(adminId, centro.id)
    const cambiar = () => editarArticulo(articulo.id, { ...datosArticulo({ sku: articulo.sku, controlaLote: false }), presentaciones: articulo.presentaciones }, desdeCentro)
    await assert.rejects(cambiar, (e) => e instanceof ErrorPos && e.codigo === 'ESTADO_NO_PERMITE'
        && e.message === 'Para cambiar el control de lote o de controlados, el stock del artículo debe estar en 0 en todas las sucursales')
})

test('I-SUC-19: sin elegir la sucursal no se da de alta el producto a medias', async () => {
    const { token } = await usuarioConSesion('administrador')
    const datos = datosArticulo()
    const r = await rutas.crear(pedido(token, '/api/articulos', { cuerpo: datos }), {})
    assert.equal(r.status, 409)
    assert.equal(((await r.json()) as { error: { codigo: string } }).error.codigo, 'REQUIERE_SUCURSAL')
    assert.deepEqual(await consultar('SELECT id FROM pos.articulos WHERE sku = $1', [datos.sku]), [])
})

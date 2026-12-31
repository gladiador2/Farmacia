import type { PoolClient } from 'pg'
import { consultar, enTransaccion, pool } from '../pos/db.ts'
import type { Ejecutor } from '../pos/db.ts'
import { ErrorPos, traducirErrorPg } from '../pos/errores.ts'
import { registrarBitacora } from '../pos/bitacora.ts'
import type { ArticuloCatalogo, CondicionVenta, EstadoLote, LoteCatalogo, PresentacionCatalogo, PrincipioCatalogo } from '../pos-types.ts'
import { sucursalVista, unaSola } from '../sucursales/alcance.ts'
import type { ActorPos, AlcanceSucursales } from '../sucursales/alcance.ts'
import { cambiosDeArticulo } from './cambios.ts'
import { esquemaArticulo } from './esquemas.ts'
import type { ArticuloEntrada, ArticuloValidado } from './esquemas.ts'

const MENSAJES_UNICOS: Record<string, string> = {
    articulos_sku_unico: 'Ya existe un artículo con ese SKU',
    presentaciones_codigo_unico: 'Ya existe una presentación con ese código de ítem',
    presentaciones_nombre_unico: 'El artículo ya tiene una presentación con ese nombre',
    codigos_barra_pkey: 'Ese código de barras ya está asignado a otra presentación',
}

function validar(datos: unknown): ArticuloValidado {
    const r = esquemaArticulo.safeParse(datos)
    if (!r.success) {
        throw new ErrorPos(
            'VALIDACION',
            r.error.issues.map((i) => i.message).join('; '),
            r.error.issues.map((i) => ({ ruta: i.path.join('.'), mensaje: i.message }))
        )
    }
    return r.data
}

function traducir(e: unknown, alcance: AlcanceSucursales): never {
    if (e instanceof ErrorPos) throw e
    const pg = e as { code?: string; constraint?: string; where?: string }
    if (pg.code === '23505' && pg.constraint && MENSAJES_UNICOS[pg.constraint]) throw new ErrorPos('CONFLICTO', MENSAJES_UNICOS[pg.constraint])
    const error = traducirErrorPg(e)
    // La base mira el stock de todas: el que falta sacar puede ser de otra sucursal, y acá se ve en 0.
    if (pg.where?.includes('articulos_control_sin_stock') && !unaSola(alcance)) throw new ErrorPos(error.codigo, `${error.message} en todas las sucursales`)
    throw error
}

async function guardarPrincipios(c: PoolClient, articuloId: number, principios: ArticuloValidado['principios']): Promise<void> {
    await c.query('DELETE FROM pos.articulo_principios WHERE articulo_id = $1', [articuloId])
    let orden = 1
    for (const p of principios) {
        // Alta implícita por nombre normalizado.
        const [fila] = await consultar<{ id: number }>(
            `INSERT INTO pos.principios_activos (nombre) VALUES ($1)
             ON CONFLICT (nombre_normalizado) DO UPDATE SET nombre = pos.principios_activos.nombre
             RETURNING id`,
            [p.nombre],
            c
        )
        await c.query('INSERT INTO pos.articulo_principios (articulo_id, principio_id, concentracion, orden) VALUES ($1, $2, $3, $4)', [
            articuloId,
            fila.id,
            p.concentracion,
            orden++,
        ])
    }
}

async function guardarPresentaciones(c: PoolClient, articuloId: number, presentaciones: ArticuloValidado['presentaciones']): Promise<void> {
    const existentes = await consultar<{ id: number; codigo_item: string }>('SELECT id, codigo_item FROM pos.presentaciones WHERE articulo_id = $1', [articuloId], c)
    const porId = new Map(existentes.map((e) => [e.id, e]))
    const porCodigo = new Map(existentes.map((e) => [e.codigo_item.toUpperCase(), e]))
    // La base es única por artículo: se apaga antes de reasignarla.
    await c.query('UPDATE pos.presentaciones SET es_base = false WHERE articulo_id = $1 AND es_base', [articuloId])
    const usadas = new Set<number>()
    let orden = 1
    for (const p of presentaciones) {
        let id = p.id
        if (id !== undefined && !porId.has(id)) throw new ErrorPos('VALIDACION', `La presentación ${id} no es de este artículo`)
        id ??= porCodigo.get(p.codigoItem.toUpperCase())?.id
        if (id === undefined) {
            const [fila] = await consultar<{ id: number }>(
                `INSERT INTO pos.presentaciones (articulo_id, nombre, factor, precio, precio_lista, codigo_item, unidad_medida_sifen, es_base, vendible, orden, activo)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
                [articuloId, p.nombre, p.factor, p.precio, p.precioLista, p.codigoItem, p.unidadMedidaSifen, p.esBase && p.activo, p.vendible, orden, p.activo],
                c
            )
            id = fila.id
        } else {
            await c.query(
                `UPDATE pos.presentaciones SET nombre = $2, factor = $3, precio = $4, precio_lista = $11, codigo_item = $5, unidad_medida_sifen = $6,
                     es_base = $7, vendible = $8, orden = $9, activo = $10
                 WHERE id = $1`,
                [id, p.nombre, p.factor, p.precio, p.codigoItem, p.unidadMedidaSifen, p.esBase && p.activo, p.vendible, orden, p.activo, p.precioLista]
            )
        }
        usadas.add(id)
        orden++
        await c.query('DELETE FROM pos.codigos_barra WHERE presentacion_id = $1', [id])
        if (p.codigosBarra.length > 0) {
            await c.query('INSERT INTO pos.codigos_barra (codigo, presentacion_id) SELECT unnest($1::text[]), $2', [p.codigosBarra, id])
        }
    }
    // Las que ya no vienen no se borran (las ventas las referencian): se desactivan.
    const sobrantes = existentes.filter((e) => !usadas.has(e.id)).map((e) => e.id)
    if (sobrantes.length > 0) {
        await c.query('UPDATE pos.presentaciones SET activo = false, vendible = false WHERE id = ANY($1::int[])', [sobrantes])
        await c.query('DELETE FROM pos.codigos_barra WHERE presentacion_id = ANY($1::int[])', [sobrantes])
    }
}

const COLUMNAS = `sku, nombre_comercial, categoria, rubro, laboratorio, unidad_base, controla_lote, condicion_venta, es_controlado,
    lista_control, max_unidades_por_receta, requiere_cadena_frio, temperatura_min, temperatura_max, iva_tipo, iva_tasa,
    iva_base, stock_minimo, color, icono, activo`

function valores(a: ArticuloValidado): unknown[] {
    return [
        a.sku, a.nombreComercial, a.categoria, a.rubro, a.laboratorio, a.unidadBase, a.controlaLote, a.condicionVenta, a.esControlado,
        a.listaControl, a.maxUnidadesPorReceta, a.requiereCadenaFrio, a.temperaturaMin, a.temperaturaMax, a.ivaTipo, a.ivaTasa,
        a.ivaBase, a.stockMinimo, a.color, a.icono, a.activo,
    ]
}

/**
 * Lo que no controla lote tiene un lote genérico «S/L» en cada sucursal: los de un artículo en todas (también en las cerradas,
 * que se pueden volver a abrir) o los de todos los artículos en una sucursal nueva. Los que ya están no se tocan.
 */
export async function asegurarLotesGenericos(c: PoolClient, de: { articuloId: number } | { sucursalId: number }): Promise<void> {
    const [filtro, id] = 'articuloId' in de ? ['a.id = $1', de.articuloId] : ['s.id = $1', de.sucursalId]
    await c.query(
        `INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento, es_generico)
         SELECT s.id, a.id, 'S/L', NULL, true FROM pos.sucursales s CROSS JOIN pos.articulos a WHERE NOT a.controla_lote AND ${filtro}
         ORDER BY a.id, s.id
         ON CONFLICT (sucursal_id, articulo_id) WHERE es_generico DO NOTHING`,
        [id]
    )
}

export async function crearArticulo(datos: ArticuloEntrada, actor: ActorPos): Promise<ArticuloCatalogo> {
    const a = validar(datos)
    const { usuarioId, alcance } = actor
    const sucursalId = sucursalVista(alcance)
    try {
        const id = await enTransaccion(async (c) => {
            const [fila] = await consultar<{ id: number }>(
                `INSERT INTO pos.articulos (${COLUMNAS}) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING id`,
                valores(a),
                c
            )
            await guardarPrincipios(c, fila.id, a.principios)
            await guardarPresentaciones(c, fila.id, a.presentaciones)
            if (!a.controlaLote) await asegurarLotesGenericos(c, { articuloId: fila.id })
            await registrarBitacora(c, { accion: 'articulo.crear', exito: true, sucursalId: null, usuarioId, entidad: 'articulo', entidadId: String(fila.id), detalle: { sku: a.sku } })
            return fila.id
        })
        return await obtenerArticulo(id, sucursalId)
    } catch (e) {
        return traducir(e, alcance)
    }
}

export async function editarArticulo(id: number, datos: ArticuloEntrada, actor: ActorPos): Promise<ArticuloCatalogo> {
    const a = validar(datos)
    const { usuarioId, alcance } = actor
    const sucursalId = sucursalVista(alcance)
    try {
        return await enTransaccion(async (c) => {
            // Mismo orden de bloqueo que las ventas: primero el artículo.
            const [actual] = await consultar<{ id: number }>('SELECT id FROM pos.articulos WHERE id = $1 FOR UPDATE', [id], c)
            if (!actual) throw new ErrorPos('NO_ENCONTRADO', 'No existe el artículo')
            const antes = await obtenerArticulo(id, sucursalId, c)
            const asignaciones = COLUMNAS.split(',').map((col, i) => `${col.trim()} = $${i + 2}`).join(', ')
            await c.query(`UPDATE pos.articulos SET ${asignaciones} WHERE id = $1`, [id, ...valores(a)])
            await guardarPrincipios(c, id, a.principios)
            await guardarPresentaciones(c, id, a.presentaciones)
            if (!a.controlaLote) await asegurarLotesGenericos(c, { articuloId: id })
            const despues = await obtenerArticulo(id, sucursalId, c)
            await registrarBitacora(c, {
                accion: 'articulo.editar', exito: true, sucursalId: null, usuarioId, entidad: 'articulo', entidadId: String(id),
                detalle: { sku: a.sku, cambios: cambiosDeArticulo(antes, despues) },
            })
            return despues
        })
    } catch (e) {
        return traducir(e, alcance)
    }
}

interface FilaArticulo {
    id: number; sku: string; nombre_comercial: string; categoria: string; rubro: ArticuloCatalogo['rubro']; laboratorio: string | null
    unidad_base: string; controla_lote: boolean; condicion_venta: CondicionVenta; es_controlado: boolean; lista_control: string | null
    max_unidades_por_receta: number | null; requiere_cadena_frio: boolean; temperatura_min: string | null; temperatura_max: string | null
    iva_tipo: 1 | 2 | 3 | 4; iva_tasa: 0 | 5 | 10; iva_base: number; stock_minimo: number; color: string; icono: string; activo: boolean
    saldo_total: number; saldo_vendible: number; proximo_vencimiento: string | null
}

/** El producto es de la empresa; su stock y sus lotes, de una sucursal: $1. */
const SELECT_ARTICULOS = `
    SELECT a.*, s.saldo_total, s.saldo_vendible, to_char(s.proximo_vencimiento, 'YYYY-MM-DD') AS proximo_vencimiento
    FROM pos.articulos a JOIN pos.v_stock_sucursales s ON s.articulo_id = a.id AND s.sucursal_id = $1`

/** Arma ArticuloCatalogo con presentaciones, principios y los lotes con saldo (o el genérico) de esa sucursal. */
async function armarArticulos(filas: FilaArticulo[], sucursalId: number, ejecutor: Ejecutor = pool): Promise<ArticuloCatalogo[]> {
    if (filas.length === 0) return []
    const ids = filas.map((f) => f.id)
    const presentaciones = await consultar<{
        id: number; articulo_id: number; nombre: string; factor: number; precio: number; precio_lista: number | null; codigo_item: string
        unidad_medida_sifen: number; es_base: boolean; vendible: boolean; activo: boolean; orden: number; codigos: string[]
    }>(
        `SELECT p.*, coalesce((SELECT array_agg(cb.codigo ORDER BY cb.codigo) FROM pos.codigos_barra cb WHERE cb.presentacion_id = p.id), '{}') AS codigos
         FROM pos.presentaciones p WHERE p.articulo_id = ANY($1::int[]) ORDER BY p.articulo_id, p.activo DESC, p.orden, p.id`,
        [ids],
        ejecutor
    )
    const principios = await consultar<{ articulo_id: number; id: number; nombre: string; concentracion: string | null }>(
        `SELECT ap.articulo_id, pa.id, pa.nombre, ap.concentracion FROM pos.articulo_principios ap
         JOIN pos.principios_activos pa ON pa.id = ap.principio_id WHERE ap.articulo_id = ANY($1::int[]) ORDER BY ap.articulo_id, ap.orden`,
        [ids],
        ejecutor
    )
    const lotes = await consultar<{
        id: number; articulo_id: number; numero: string; vencimiento: string | null; saldo: number; estado: EstadoLote
        motivo_estado: string | null; es_generico: boolean; recibido_en: Date; costo_unitario: string
    }>(
        `SELECT l.id, l.articulo_id, l.numero, to_char(l.vencimiento, 'YYYY-MM-DD') AS vencimiento, l.saldo, l.estado, l.motivo_estado,
                l.es_generico, l.recibido_en, l.costo_unitario
         FROM pos.lotes l WHERE l.articulo_id = ANY($1::int[]) AND l.sucursal_id = $2 AND (l.saldo > 0 OR l.es_generico)
         ORDER BY l.articulo_id, l.vencimiento NULLS LAST, l.recibido_en, l.id`,
        [ids, sucursalId],
        ejecutor
    )
    const agrupar = <T extends { articulo_id: number }>(xs: T[]) => {
        const m = new Map<number, T[]>()
        for (const x of xs) m.set(x.articulo_id, [...(m.get(x.articulo_id) ?? []), x])
        return m
    }
    const pres = agrupar(presentaciones)
    const prin = agrupar(principios)
    const lots = agrupar(lotes)
    const numero = (v: string | null) => (v === null ? null : Number(v))
    return filas.map((f) => ({
        id: f.id,
        sku: f.sku,
        nombreComercial: f.nombre_comercial,
        categoria: f.categoria,
        rubro: f.rubro,
        laboratorio: f.laboratorio,
        unidadBase: f.unidad_base,
        controlaLote: f.controla_lote,
        condicionVenta: f.condicion_venta,
        esControlado: f.es_controlado,
        listaControl: f.lista_control,
        maxUnidadesPorReceta: f.max_unidades_por_receta,
        requiereCadenaFrio: f.requiere_cadena_frio,
        temperaturaMin: numero(f.temperatura_min),
        temperaturaMax: numero(f.temperatura_max),
        ivaTipo: f.iva_tipo,
        ivaTasa: f.iva_tasa,
        ivaBase: f.iva_base,
        stockMinimo: f.stock_minimo,
        color: f.color,
        icono: f.icono,
        activo: f.activo,
        saldoTotal: f.saldo_total,
        saldoVendible: f.saldo_vendible,
        proximoVencimiento: f.proximo_vencimiento,
        principios: (prin.get(f.id) ?? []).map((p): PrincipioCatalogo => ({ id: p.id, nombre: p.nombre, concentracion: p.concentracion })),
        presentaciones: (pres.get(f.id) ?? []).map(
            (p): PresentacionCatalogo => ({
                id: p.id,
                nombre: p.nombre,
                factor: p.factor,
                precio: p.precio,
                precioLista: p.precio_lista,
                codigoItem: p.codigo_item,
                unidadMedidaSifen: p.unidad_medida_sifen,
                esBase: p.es_base,
                vendible: p.vendible,
                activo: p.activo,
                orden: p.orden,
                codigosBarra: p.codigos,
            })
        ),
        lotes: (lots.get(f.id) ?? []).map(
            (l): LoteCatalogo => ({
                id: l.id,
                numero: l.numero,
                vencimiento: l.vencimiento,
                saldo: l.saldo,
                estado: l.estado,
                motivoEstado: l.motivo_estado,
                esGenerico: l.es_generico,
                recibidoEn: l.recibido_en.toISOString(),
                costoUnitario: Number(l.costo_unitario),
            })
        ),
    }))
}

export async function obtenerArticulo(id: number, sucursalId: number, ejecutor: Ejecutor = pool): Promise<ArticuloCatalogo> {
    const filas = await consultar<FilaArticulo>(`${SELECT_ARTICULOS} WHERE a.id = $2`, [sucursalId, id], ejecutor)
    if (filas.length === 0) throw new ErrorPos('NO_ENCONTRADO', 'No existe el artículo')
    const [articulo] = await armarArticulos(filas, sucursalId, ejecutor)
    return articulo
}

export async function obtenerArticulos(ids: readonly number[], sucursalId: number, ejecutor: Ejecutor = pool): Promise<ArticuloCatalogo[]> {
    if (ids.length === 0) return []
    const filas = await consultar<FilaArticulo>(`${SELECT_ARTICULOS} WHERE a.id = ANY($2::int[])`, [sucursalId, [...ids]], ejecutor)
    const porId = new Map((await armarArticulos(filas, sucursalId, ejecutor)).map((a) => [a.id, a]))
    return ids.map((id) => porId.get(id)).filter((a): a is ArticuloCatalogo => a !== undefined)
}

export interface Listado<T> {
    items: T[]
    total: number
    pagina: number
    porPagina: number
}

/** GET /api/articulos?q&pagina: listado paginado (para la administración del catálogo). */
export async function listarArticulos(opciones: { q?: string; pagina?: number; porPagina?: number; incluirInactivos?: boolean }, sucursalId: number): Promise<Listado<ArticuloCatalogo>> {
    const pagina = Math.max(1, Math.floor(opciones.pagina ?? 1))
    const porPagina = Math.min(100, Math.max(1, Math.floor(opciones.porPagina ?? 50)))
    const q = (opciones.q ?? '').trim()
    const filtro = q === '' ? '' : `AND a.id IN (SELECT articulo_id FROM pos.v_articulos_busqueda WHERE texto LIKE '%' || pos.normalizar($4) || '%' ESCAPE '\\')`
    const activos = opciones.incluirInactivos ? '' : 'AND a.activo'
    const params: unknown[] = [sucursalId, porPagina, (pagina - 1) * porPagina]
    if (q !== '') params.push(q.replace(/[\\%_]/g, (c) => `\\${c}`))
    const filas = await consultar<FilaArticulo & { total: number }>(
        `${SELECT_ARTICULOS.replace('SELECT a.*', 'SELECT a.*, count(*) OVER ()::int AS total')} WHERE true ${activos} ${filtro}
         ORDER BY pos.normalizar(a.nombre_comercial), a.id LIMIT $2 OFFSET $3`,
        params
    )
    return { items: await armarArticulos(filas, sucursalId), total: filas[0]?.total ?? 0, pagina, porPagina }
}

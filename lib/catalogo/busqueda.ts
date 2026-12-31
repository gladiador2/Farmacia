// Búsqueda rápida del catálogo (SPEC 6.2).
import { consultar, pool } from '../pos/db.ts'
import type { Ejecutor } from '../pos/db.ts'
import type { ArticuloCatalogo } from '../pos-types.ts'
import { obtenerArticulos } from './articulos.ts'
import { CODIGO_BARRAS } from './codigo-barras.ts'

export const LIMITE_BUSQUEDA = 30

/** Misma regla que pos.normalizar (db/pos/0001_base.sql): sin tildes ni diéresis, ñ → n, en minúsculas. */
export function normalizar(texto: string): string {
    return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

/** Escapa %, _ y \ para usar el texto dentro de LIKE ... ESCAPE '\'. */
export function escaparLike(texto: string): string {
    return texto.replace(/[\\%_]/g, (c) => `\\${c}`)
}

export interface ResultadoBusqueda {
    /** Coincidencia exacta por código de barras: la presentación escaneada. */
    coincidencia: { articulo: ArticuloCatalogo; presentacionId: number } | null
    /** Los primeros LIMITE_BUSQUEDA. */
    articulos: ArticuloCatalogo[]
    /** Cuántos hay en total. */
    total: number
}

/** Con el stock y los lotes de esa sucursal. */
export async function buscarArticulos(qCruda: string, sucursalId: number, ejecutor: Ejecutor = pool): Promise<ResultadoBusqueda> {
    const q = qCruda.trim()
    if (CODIGO_BARRAS.test(q)) {
        const [fila] = await consultar<{ articulo_id: number; presentacion_id: number }>(
            `SELECT p.articulo_id, p.id AS presentacion_id FROM pos.codigos_barra cb
             JOIN pos.presentaciones p ON p.id = cb.presentacion_id
             JOIN pos.articulos a ON a.id = p.articulo_id
             WHERE cb.codigo = $1 AND p.activo AND a.activo`,
            [q],
            ejecutor
        )
        if (fila) {
            const [articulo] = await obtenerArticulos([fila.articulo_id], sucursalId, ejecutor)
            if (articulo) return { coincidencia: { articulo, presentacionId: fila.presentacion_id }, articulos: [articulo], total: 1 }
        }
    }
    const n = normalizar(q)
    if (n.length < 2) return { coincidencia: null, articulos: [], total: 0 }
    const filas = await consultar<{ articulo_id: number; total: number }>(
        `SELECT b.articulo_id, count(*) OVER ()::int AS total
         FROM pos.v_articulos_busqueda b
         JOIN pos.articulos a ON a.id = b.articulo_id
         WHERE b.texto LIKE '%' || $1 || '%' ESCAPE '\\'
         ORDER BY (pos.normalizar(a.nombre_comercial) LIKE $1 || '%' ESCAPE '\\'
                   OR EXISTS (SELECT 1 FROM pos.articulo_principios ap JOIN pos.principios_activos pa ON pa.id = ap.principio_id
                              WHERE ap.articulo_id = a.id AND pa.nombre_normalizado LIKE $1 || '%' ESCAPE '\\')) DESC,
                  pos.normalizar(a.nombre_comercial), a.id
         LIMIT $2`,
        [escaparLike(n), LIMITE_BUSQUEDA],
        ejecutor
    )
    return { coincidencia: null, articulos: await obtenerArticulos(filas.map((f) => f.articulo_id), sucursalId, ejecutor), total: filas[0]?.total ?? 0 }
}

/** Alternativas con el mismo principio activo (GET /api/articulos/{id}/alternativas). */
export async function alternativas(articuloId: number, sucursalId: number, ejecutor: Ejecutor = pool): Promise<ArticuloCatalogo[]> {
    const filas = await consultar<{ id: number }>(
        `SELECT DISTINCT a.id, a.nombre_comercial FROM pos.articulo_principios ap
         JOIN pos.articulo_principios otro ON otro.principio_id = ap.principio_id AND otro.articulo_id <> ap.articulo_id
         JOIN pos.articulos a ON a.id = otro.articulo_id AND a.activo
         WHERE ap.articulo_id = $1
         ORDER BY a.nombre_comercial, a.id LIMIT $2`,
        [articuloId, LIMITE_BUSQUEDA],
        ejecutor
    )
    return obtenerArticulos(filas.map((f) => f.id), sucursalId, ejecutor)
}

// Recetas que ya se usaron. Un controlado se puede vender otra vez con la misma receta (por ejemplo, para completar una
// entrega parcial), pero el regente tiene que saberlo y autorizarlo: la regla está en ventas/preparar-venta.ts.
import type { PoolClient } from 'pg'
import { consultar } from '../pos/db.ts'
import { bloquearClave } from '../pos/idempotencia.ts'
import { enCual, idsVisibles } from '../sucursales/alcance.ts'
import type { AlcanceSucursales } from '../sucursales/alcance.ts'
import type { RecetaEntrada } from './recetas.ts'

export interface RecetaUsada {
    /** El número, como se escribió en esta venta. */
    receta: string
    /** Las ventas anteriores de esta sucursal (de las últimas 5), la más nueva primero. */
    ventas: number[]
    /** Las de otra, solo cuándo fueron: esto va a la bitácora, que la lee quien quizás no las ve. */
    enOtras: string[]
    /** Todas en texto, para quien vende: cuándo y qué se llevó. De una sucursal que no ve, solo cuándo. */
    usos: string[]
}

/** Lo que ve quien la autoriza (los `detalles` del error). */
export type AvisoReceta = Pick<RecetaUsada, 'receta' | 'usos'>

/**
 * Las ventas en las que ya se entregó algo con esta receta, o null. Es la misma si coincide el número y además la
 * matrícula del prescriptor o el documento del paciente; sin número («S/N»), también tiene que coincidir la fecha.
 * No cuentan las ventas anuladas ni lo que se devolvió entero. Se busca en todas las sucursales: la receta es una sola.
 */
export async function recetaUsada(c: PoolClient, r: RecetaEntrada, alcance: AlcanceSucursales): Promise<RecetaUsada | null> {
    // De a una venta por vez hasta que termine: si dos cajas usan la misma receta, la segunda ve a la primera.
    await bloquearClave(c, 'receta-controlado')
    const ventas = await consultar<{ id: number; sucursal_id: number; fecha: string; items: string }>(
        `SELECT v.id, v.sucursal_id, to_char(v.fecha AT TIME ZONE 'America/Asuncion', 'DD/MM/YYYY') AS fecha,
                string_agg(vi.cantidad || '× ' || vi.descripcion || ' (' || vi.presentacion_nombre || ')', ', ' ORDER BY vi.linea) AS items
         FROM pos.recetas r
         JOIN pos.venta_items vi ON vi.receta_id = r.id
         JOIN pos.ventas v ON v.id = vi.venta_id
         WHERE (pos.digitos(r.numero) = pos.digitos($1)
                OR (pos.digitos(r.numero) IS NULL AND pos.digitos($1) IS NULL AND r.fecha_emision = $2::date))
           AND (pos.digitos(r.prescriptor_registro) = pos.digitos($3) OR pos.digitos(r.paciente_documento) = pos.digitos($4))
           AND v.estado <> 'anulada'
           AND vi.cantidad_base > coalesce((SELECT sum(di.cantidad_base) FROM pos.devolucion_items di
                                            JOIN pos.devoluciones d ON d.id = di.devolucion_id
                                            WHERE di.venta_item_id = vi.id AND d.estado = 'confirmada'), 0)
         GROUP BY v.id ORDER BY v.id DESC LIMIT 5`,
        [r.numero, r.fechaEmision, r.prescriptor.registro ?? null, r.paciente?.documento ?? null],
        c
    )
    if (ventas.length === 0) return null
    const visibles = idsVisibles(alcance)
    const usos = ventas.map((v) => {
        if (!visibles.includes(v.sucursal_id)) return `En otra sucursal, el ${v.fecha}`
        const donde = v.sucursal_id === alcance.actual ? '' : ` ${enCual(alcance, v.sucursal_id)}`
        return `Venta N° ${v.id}${donde} del ${v.fecha}: ${v.items}`
    })
    const deAca = (v: { sucursal_id: number }) => v.sucursal_id === alcance.actual
    return { receta: r.numero, ventas: ventas.filter(deAca).map((v) => v.id), enOtras: ventas.filter((v) => !deAca(v)).map((v) => v.fecha), usos }
}

/** `La receta N° 55 ya se usó. Venta N° 12 del 29/12/2026: 1× Clonazepam 2 mg (Caja x 30).` */
export const textoRecetaUsada = (r: RecetaUsada): string => `La receta N° ${r.receta} ya se usó. ${r.usos.join('. ')}.`

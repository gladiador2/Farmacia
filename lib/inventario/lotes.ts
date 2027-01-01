// Lotes: estado y vista para la venta (SPEC 5.1, 5.3, 6.5).
import { z } from 'zod'
import { consultar, enTransaccion, pool } from '../pos/db.ts'
import type { Ejecutor } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { registrarBitacora } from '../pos/bitacora.ts'
import { leerAjustes } from '../pos/ajustes.ts'
import { hoyParaguay } from '../pos/fechas.ts'
import { bajaPorVencimiento, motivoNoVendible, ordenarFefo } from '../farmacia/fefo.ts'
import type { ContextoFefo, EstadoLote, LoteFefo, MotivoNoVendible } from '../farmacia/fefo.ts'
import { nivelVencimiento } from '../farmacia/vencimientos.ts'
import type { NivelVencimiento } from '../farmacia/vencimientos.ts'
import { exigirActual } from '../sucursales/alcance.ts'
import type { ActorPos } from '../sucursales/alcance.ts'
import { exigirSucursalAbierta } from '../sucursales/sucursales.ts'

export interface ContextoLotes extends ContextoFefo {
    umbrales: readonly [number, number, number]
}

export interface LoteVenta extends LoteFefo {
    articuloId: number
    esGenerico: boolean
    motivoEstado: string | null
    motivoNoVendible: MotivoNoVendible | null
    nivelVencimiento: NivelVencimiento
    dias: number | null
}

/** hoy (Asunción), días de bloqueo previo y umbrales de alerta, desde los ajustes del POS. */
export async function contextoLotes(ejecutor: Ejecutor = pool, ahora: Date = new Date()): Promise<ContextoLotes> {
    const a = await leerAjustes(ejecutor)
    const umbrales = a['farmacia.alertasVencimientoDias'] as [number, number, number]
    return { hoy: hoyParaguay(ahora), diasBloqueo: Number(a['farmacia.bloqueoVentaDiasAntesVencimiento']), umbrales }
}

/** Lotes de los artículos en esa sucursal (con saldo o genéricos), en orden FEFO, con motivo de no vendible y nivel de vencimiento. */
export async function lotesDeArticulos(c: Ejecutor, articuloIds: readonly number[], ctx: ContextoLotes, sucursalId: number): Promise<Map<number, LoteVenta[]>> {
    const resultado = new Map<number, LoteVenta[]>(articuloIds.map((id) => [id, []]))
    if (articuloIds.length === 0) return resultado
    const filas = await consultar<{
        id: number; articulo_id: number; numero: string; vencimiento: string | null; saldo: number; estado: EstadoLote
        recibido_en: Date; es_generico: boolean; motivo_estado: string | null; controla_lote: boolean
    }>(
        `SELECT l.id, l.articulo_id, l.numero, to_char(l.vencimiento, 'YYYY-MM-DD') AS vencimiento, l.saldo, l.estado, l.recibido_en,
                l.es_generico, l.motivo_estado, a.controla_lote
         FROM pos.lotes l JOIN pos.articulos a ON a.id = l.articulo_id
         WHERE l.articulo_id = ANY($1::int[]) AND l.sucursal_id = $2 AND (l.saldo > 0 OR (l.es_generico AND NOT a.controla_lote))`,
        [[...articuloIds], sucursalId],
        c
    )
    for (const f of filas) {
        // Un artículo que pasó a controlar lote no vende de su lote genérico.
        if (f.es_generico && f.controla_lote) continue
        const base: LoteFefo = { id: f.id, numero: f.numero, vencimiento: f.vencimiento, saldo: f.saldo, estado: f.estado, recibidoEn: f.recibido_en.toISOString() }
        const nivel = nivelVencimiento(f.vencimiento, ctx.hoy, ctx.umbrales)
        resultado.get(f.articulo_id)?.push({
            ...base,
            articuloId: f.articulo_id,
            esGenerico: f.es_generico,
            motivoEstado: f.motivo_estado,
            motivoNoVendible: motivoNoVendible(base, ctx),
            nivelVencimiento: nivel.nivel,
            dias: nivel.dias,
        })
    }
    for (const [id, lotes] of resultado) resultado.set(id, ordenarFefo(lotes))
    return resultado
}

export interface LoteAjuste extends LoteFefo {
    esGenerico: boolean
    motivoNoVendible: MotivoNoVendible | null
    /** Ya no se vende por su fecha: si sale por eso es una baja por vencimiento, no un ajuste. */
    bajaPorVencimiento: boolean
    /** El último movimiento del lote (0 si no tuvo ninguno): va con el ajuste como `despuesDe`. */
    ultimoMovimientoId: number
}

/**
 * Los lotes de esa sucursal que se pueden ajustar: también los agotados (puede aparecer una caja de uno que figuraba en cero).
 * Primero los que tienen saldo, en el orden en que se venden; después los agotados, del último recibido al primero.
 */
export async function lotesParaAjustar(articuloId: number, sucursalId: number, ejecutor: Ejecutor = pool): Promise<LoteAjuste[]> {
    const [articulo] = await consultar<{ id: number }>('SELECT id FROM pos.articulos WHERE id = $1', [articuloId], ejecutor)
    if (!articulo) throw new ErrorPos('NO_ENCONTRADO', 'No existe el artículo')
    const ctx = await contextoLotes(ejecutor)
    const filas = await consultar<Omit<LoteAjuste, 'recibidoEn' | 'motivoNoVendible' | 'bajaPorVencimiento'> & { recibido_en: Date }>(
        `SELECT l.id, l.numero, to_char(l.vencimiento, 'YYYY-MM-DD') AS vencimiento, l.saldo, l.estado, l.recibido_en, l.es_generico AS "esGenerico",
                coalesce((SELECT max(m.id) FROM pos.movimientos_stock m WHERE m.lote_id = l.id), 0) AS "ultimoMovimientoId"
         FROM pos.lotes l JOIN pos.articulos a ON a.id = l.articulo_id
         WHERE l.articulo_id = $1 AND l.sucursal_id = $2 AND (l.saldo > 0 OR l.es_generico = NOT a.controla_lote)
         ORDER BY l.recibido_en DESC, l.id DESC`,
        [articuloId, sucursalId],
        ejecutor
    )
    const lotes = filas.map(({ recibido_en, ...f }): LoteAjuste => {
        const l = { ...f, recibidoEn: recibido_en.toISOString() }
        return { ...l, motivoNoVendible: motivoNoVendible(l, ctx), bajaPorVencimiento: bajaPorVencimiento(l.vencimiento, ctx) }
    })
    return [...ordenarFefo(lotes.filter((l) => l.saldo > 0)), ...lotes.filter((l) => l.saldo === 0)]
}

export const esquemaEstadoLote = z
    .object({
        estado: z.enum(['disponible', 'cuarentena', 'bloqueado', 'retirado']),
        motivo: z.string().trim().max(200).nullish(),
    })
    .refine((d) => d.estado === 'disponible' || (d.motivo !== null && d.motivo !== undefined && d.motivo.length >= 5), {
        message: 'Indique el motivo (5 a 200 caracteres)',
        path: ['motivo'],
    })

/** PUT /api/lotes/{id}/estado: cuarentena, bloqueo, retiro o volver a disponible. */
export async function cambiarEstadoLote(loteId: number, datos: z.input<typeof esquemaEstadoLote>, actor: ActorPos): Promise<void> {
    const r = esquemaEstadoLote.safeParse(datos)
    if (!r.success) throw new ErrorPos('VALIDACION', r.error.issues.map((i) => i.message).join('; '))
    const d = r.data
    await enTransaccion(async (c) => {
        const [lote] = await consultar<{ estado: EstadoLote; articulo_id: number; sucursal_id: number }>('SELECT estado, articulo_id, sucursal_id FROM pos.lotes WHERE id = $1', [loteId], c)
        if (!lote) throw new ErrorPos('NO_ENCONTRADO', 'No existe el lote')
        exigirActual(actor.alcance, lote.sucursal_id, 'No existe el lote')
        await exigirSucursalAbierta(c, lote.sucursal_id)
        // Mismo orden de bloqueo que las ventas.
        await c.query('SELECT id FROM pos.articulos WHERE id = $1 FOR UPDATE', [lote.articulo_id])
        // sucursal: por id, y ya se comprobó que es de la actual
        await c.query('UPDATE pos.lotes SET estado = $2, motivo_estado = $3 WHERE id = $1', [loteId, d.estado, d.estado === 'disponible' ? null : d.motivo])
        await registrarBitacora(c, {
            accion: 'lote.cambiar_estado',
            exito: true,
            sucursalId: lote.sucursal_id,
            usuarioId: actor.usuarioId,
            entidad: 'lote',
            entidadId: String(loteId),
            detalle: { de: lote.estado, a: d.estado, motivo: d.motivo ?? null },
        })
    })
}

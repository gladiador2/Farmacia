// Anulación de ventas (SPEC 5.5): reversión exacta de cada lote y, si hay factura, cancelación o inutilización en SIFEN.
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { anotarAnulacion, exigirCajaAbierta } from '../caja/movimientos.ts'
import { MODOS_REINTEGRO } from '../caja/reintegro.ts'
import { bloquearArticulosYLotes, registrarMovimiento } from '../inventario/movimientos.ts'
import { registrarBitacora } from '../pos/bitacora.ts'
import { consultar, enTransaccion } from '../pos/db.ts'
import { ErrorPos, traducirErrorPg } from '../pos/errores.ts'
import type { EstadoVenta } from '../pos-types.ts'
import { ErrorApi } from '../sifen/domain/errores.ts'
import { cancelarFactura, estadoDocumento, inutilizarFactura } from '../sifen/pos-puente.ts'
import { exigirActual } from '../sucursales/alcance.ts'
import type { ActorPos } from '../sucursales/alcance.ts'
import { NO_EXISTE_VENTA } from './consultas.ts'

export const esquemaAnulacion = z
    .object({
        motivo: z.string().trim().min(5, 'Motivo: de 5 a 500 caracteres').max(500, 'Motivo: de 5 a 500 caracteres'),
        /** De qué caja sale la plata. Hace falta solo si hay más de una activa. */
        cajaId: z.number().int().positive().optional(),
        /** Cómo se devuelve: como se pagó (por defecto) o todo en efectivo. */
        reintegro: z.enum(MODOS_REINTEGRO).default('mismo'),
    })
    .strict()

/** La venta vuelve a estar confirmada: SIFEN no aceptó anularla. */
export async function deshacerAnulacionPedida(ventaId: number, error: string): Promise<void> {
    await consultar(
        // sucursal: por id, la de la venta que se estaba anulando
        `UPDATE pos.ventas SET estado = 'confirmada', motivo_anulacion = NULL, anulada_por = NULL, anulacion_caja_id = NULL, anulacion_reintegro = NULL, anulacion_error = $2
         WHERE id = $1 AND estado = 'anulacion_pendiente'`,
        [ventaId, error.slice(0, 500)]
    )
}

interface ItemReversion {
    id: number
    articulo_id: number
    lote_id: number
    movimiento_id: number
    cantidad_base: number
    devuelto: number
    es_controlado: boolean
    receta_id: number | null
    receta_numero: string | null
    prescriptor_nombre: string | null
    prescriptor_registro: string | null
    paciente_nombre: string | null
    paciente_documento: string | null
}

/**
 * Devuelve a cada lote lo que salió (menos lo ya devuelto con nota de crédito), saca la plata de la caja y deja la venta
 * anulada. Idempotente: si la venta ya está anulada no hace nada y devuelve false. `usuarioId` null = la anuló el conciliador.
 * No mira desde qué sucursal se pide (eso lo comprueba `anularVenta`): todo vuelve a la que vendió, aunque ya haya cerrado.
 */
export async function revertirVenta(c: PoolClient, ventaId: number, motivo: string, usuarioId: number | null): Promise<boolean> {
    const [v] = await consultar<{ estado: EstadoVenta; usuario_id: number; anulada_por: number | null }>(
        // sucursal: por id; el stock vuelve a su lote, y la plata, a una caja de la que vendió
        'SELECT estado, usuario_id, anulada_por FROM pos.ventas WHERE id = $1 FOR UPDATE',
        [ventaId],
        c
    )
    if (!v) throw new ErrorPos('NO_ENCONTRADO', NO_EXISTE_VENTA)
    if (v.estado === 'anulada') return false
    const items = await consultar<ItemReversion>(
        // sucursal: los de una venta
        `SELECT vi.id, vi.articulo_id, vi.lote_id, vi.movimiento_id, vi.cantidad_base, vi.es_controlado, vi.receta_id,
                r.numero AS receta_numero, r.prescriptor_nombre, r.prescriptor_registro, r.paciente_nombre, r.paciente_documento,
                coalesce((SELECT sum(di.cantidad_base) FROM pos.devolucion_items di JOIN pos.devoluciones d ON d.id = di.devolucion_id
                          WHERE di.venta_item_id = vi.id AND d.estado = 'confirmada'), 0)::int AS devuelto
         FROM pos.venta_items vi LEFT JOIN pos.recetas r ON r.id = vi.receta_id
         WHERE vi.venta_id = $1 ORDER BY vi.articulo_id, vi.lote_id, vi.linea`,
        [ventaId],
        c
    )
    await bloquearArticulosYLotes(c, items.map((i) => i.articulo_id), items.map((i) => i.lote_id))
    // El libro exige un responsable: quien anuló o, si fue el conciliador, quien anuló antes o el cajero de la venta.
    const responsable = usuarioId ?? v.anulada_por ?? v.usuario_id
    for (const i of items) {
        const restante = i.cantidad_base - i.devuelto
        if (restante <= 0) continue
        await registrarMovimiento(c, 'anulacion_venta', i.lote_id, restante, responsable, {
            ventaId,
            revierteId: i.movimiento_id,
            motivo,
            libro: i.es_controlado
                ? {
                      recetaId: i.receta_id,
                      recetaNumero: i.receta_numero,
                      prescriptorNombre: i.prescriptor_nombre,
                      prescriptorRegistro: i.prescriptor_registro,
                      pacienteNombre: i.paciente_nombre,
                      pacienteDocumento: i.paciente_documento,
                      observacion: motivo,
                  }
                : undefined,
        })
    }
    await consultar(
        // sucursal: por id
        `UPDATE pos.ventas SET estado = 'anulada', anulada_en = now(), anulada_por = CASE WHEN $3::int IS NULL THEN anulada_por ELSE $3 END,
             motivo_anulacion = coalesce(motivo_anulacion, $2), anulacion_error = NULL
         WHERE id = $1`,
        [ventaId, motivo, usuarioId],
        c
    )
    await anotarAnulacion(c, ventaId, responsable)
    await registrarBitacora(c, { accion: 'venta.anular', exito: true, usuarioId: usuarioId ?? undefined, entidad: 'venta', entidadId: String(ventaId), detalle: { motivo } })
    return true
}

type Paso = { tipo: 'listo' } | { tipo: 'sifen'; documentoId: number; accion: 'cancelar' | 'inutilizar' }

function lanzar(e: unknown): never {
    if (e instanceof ErrorPos || e instanceof ErrorApi) throw e
    throw traducirErrorPg(e)
}

/** POST /api/ventas/{id}/anular, desde la sucursal que vendió. Devuelve el estado en que quedó la venta. */
export async function anularVenta(ventaId: number, datos: unknown, { usuarioId, alcance }: ActorPos): Promise<EstadoVenta> {
    const r = esquemaAnulacion.safeParse(datos)
    if (!r.success) throw new ErrorPos('VALIDACION', r.error.issues.map((i) => i.message).join('; '), r.error.issues.map((i) => ({ ruta: i.path.join('.'), mensaje: i.message })))
    const { motivo, cajaId, reintegro } = r.data
    const actor = { usuarioId, tokenId: null }

    let paso: Paso
    try {
        paso = await enTransaccion<Paso>(async (c) => {
            // Primero el bloqueo y después, en otra sentencia, las devoluciones: en READ COMMITTED las subconsultas de la
            // misma sentencia FOR UPDATE usan la foto anterior a la espera y no verían una devolución recién confirmada.
            const [bloqueada] = await consultar<{ estado: EstadoVenta; documento_id: number | null; sucursal_id: number }>(
                'SELECT estado, documento_id, sucursal_id FROM pos.ventas WHERE id = $1 FOR UPDATE',
                [ventaId],
                c
            )
            if (!bloqueada) throw new ErrorPos('NO_ENCONTRADO', NO_EXISTE_VENTA)
            exigirActual(alcance, bloqueada.sucursal_id, NO_EXISTE_VENTA)
            const [cuenta] = await consultar<{ confirmadas: number; borradores: number }>(
                // sucursal: las de la venta, que ya se comprobó
                `SELECT count(*) FILTER (WHERE estado = 'confirmada')::int AS confirmadas, count(*) FILTER (WHERE estado = 'borrador')::int AS borradores
                 FROM pos.devoluciones WHERE venta_id = $1`,
                [ventaId],
                c
            )
            const v = { ...bloqueada, ...cuenta }
            // De qué caja y cómo se devuelve queda en la venta: la confirmación puede llegar más tarde, con la respuesta de SIFEN.
            const elegirCaja = async () => {
                const caja = await exigirCajaAbierta(c, cajaId, v.sucursal_id)
                // sucursal: por id, y ya se comprobó
                await consultar('UPDATE pos.ventas SET anulacion_caja_id = $2, anulacion_reintegro = $3 WHERE id = $1', [ventaId, caja.cajaId, reintegro], c)
            }
            if (v.estado === 'anulada') return { tipo: 'listo' }
            if (v.estado === 'anulacion_pendiente') throw new ErrorPos('ESTADO_NO_PERMITE', 'La anulación ya está pedida: espera la respuesta de SIFEN')
            if (v.borradores > 0) throw new ErrorPos('ESTADO_NO_PERMITE', 'Hay una devolución en curso: reintentala antes de anular')
            if (v.documento_id === null) {
                if (v.confirmadas > 0) throw new ErrorPos('ESTADO_NO_PERMITE', 'La venta tiene devoluciones: devolvé lo que queda en lugar de anular')
                await elegirCaja()
                await revertirVenta(c, ventaId, motivo, usuarioId)
                return { tipo: 'listo' }
            }
            const estado = await estadoDocumento(v.documento_id)
            if (estado === 'pendiente' || estado === 'enviando' || estado === 'en_lote') {
                throw new ErrorPos('ESTADO_NO_PERMITE', 'Esperá la respuesta de SIFEN antes de anular')
            }
            await elegirCaja()
            if (estado === 'cancelado' || estado === 'inutilizado') {
                await revertirVenta(c, ventaId, motivo, usuarioId)
                return { tipo: 'listo' }
            }
            // Se marca antes de llamar a SIFEN: mientras tanto no se puede devolver ni volver a anular.
            await consultar(
                // sucursal: por id, y ya se comprobó
                "UPDATE pos.ventas SET estado = 'anulacion_pendiente', motivo_anulacion = $2, anulada_por = $3, anulacion_error = NULL WHERE id = $1",
                [ventaId, motivo, usuarioId],
                c
            )
            return { tipo: 'sifen', documentoId: v.documento_id, accion: estado === 'aprobado' || estado === 'aprobado_observacion' ? 'cancelar' : 'inutilizar' }
        })
    } catch (e) {
        return lanzar(e)
    }
    if (paso.tipo === 'listo') return 'anulada'

    // Fuera de la transacción: el motor abre la suya y llama a SIFEN.
    let estadoFinal
    try {
        estadoFinal = paso.accion === 'cancelar' ? await cancelarFactura(paso.documentoId, motivo, actor) : await inutilizarFactura(paso.documentoId, motivo, actor)
    } catch (e) {
        await deshacerAnulacionPedida(ventaId, e instanceof Error ? e.message : String(e))
        return lanzar(e)
    }
    if (estadoFinal === 'cancelado' || estadoFinal === 'inutilizado') {
        await enTransaccion((c) => revertirVenta(c, ventaId, motivo, usuarioId)).catch(lanzar)
        return 'anulada'
    }
    // El evento quedó pendiente: lo termina el conciliador.
    return 'anulacion_pendiente'
}

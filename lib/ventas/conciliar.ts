// Conciliador de ventas con SIFEN (SPEC 5.5). Corre cada 60 s (instrumentation.ts) y al consultar una venta.
//  1. anulación pendiente y documento cancelado o inutilizado → revierte;
//  2. anulación pendiente y el último evento rechazado → vuelve a confirmada con el error;
//  3. venta confirmada y documento cancelado o inutilizado por /api/sifen → revierte con «Cancelada en SIFEN».
import { consultar, enTransaccion } from '../pos/db.ts'
import { detalleDocumento } from '../sifen/pos-puente.ts'
import { revertirVenta } from './anular-venta.ts'

export const MOTIVO_CANCELADA_EN_SIFEN = 'Cancelada en SIFEN'
const INTERVALO_MS = 60_000

interface Pendiente {
    id: number
    estado: 'confirmada' | 'anulacion_pendiente'
    documento_id: number
    estado_documento: string
    motivo_anulacion: string | null
}

// Solo lectura del esquema sifen (estado del documento), en la misma consulta para no pedir documento por documento.
const SELECT_PENDIENTES = `
    SELECT v.id, v.estado, v.documento_id, d.estado AS estado_documento, v.motivo_anulacion
    FROM pos.ventas v JOIN sifen.documentos d ON d.id = v.documento_id
    WHERE (v.estado = 'anulacion_pendiente' OR (v.estado = 'confirmada' AND d.estado IN ('cancelado', 'inutilizado')))`

async function conciliarFila(f: Pendiente): Promise<boolean> {
    if (f.estado_documento === 'cancelado' || f.estado_documento === 'inutilizado') {
        const motivo = f.estado === 'anulacion_pendiente' ? (f.motivo_anulacion ?? MOTIVO_CANCELADA_EN_SIFEN) : MOTIVO_CANCELADA_EN_SIFEN
        return enTransaccion((c) => revertirVenta(c, f.id, motivo, null))
    }
    if (f.estado === 'anulacion_pendiente') {
        const d = await detalleDocumento(f.documento_id)
        const ultimo = d.eventos.filter((e) => e.tipo === 'cancelacion' || e.tipo === 'inutilizacion').sort((a, b) => b.id - a.id)[0]
        if (ultimo && ultimo.estado === 'rechazado') {
            const error = `SIFEN rechazó la anulación: ${ultimo.mensajeRespuesta ?? ultimo.codigoRespuesta ?? 'sin detalle'}`
            await consultar(
                "UPDATE pos.ventas SET estado = 'confirmada', motivo_anulacion = NULL, anulada_por = NULL, anulacion_error = $2 WHERE id = $1 AND estado = 'anulacion_pendiente'",
                [f.id, error.slice(0, 500)]
            )
            return true
        }
    }
    return false
}

/** Concilia una venta (al consultarla). Devuelve true si cambió. Nunca lanza. */
export async function conciliarVenta(ventaId: number): Promise<boolean> {
    try {
        const [f] = await consultar<Pendiente>(`${SELECT_PENDIENTES} AND v.id = $1`, [ventaId])
        return f ? await conciliarFila(f) : false
    } catch (e) {
        console.error(`[farmacia] no se pudo conciliar la venta ${ventaId}:`, e)
        return false
    }
}

/** Concilia todas las ventas pendientes. Devuelve cuántas cambiaron. */
export async function conciliarVentas(): Promise<number> {
    const filas = await consultar<Pendiente>(`${SELECT_PENDIENTES} ORDER BY v.id LIMIT 200`)
    let cambiadas = 0
    for (const f of filas) {
        try {
            if (await conciliarFila(f)) cambiadas++
        } catch (e) {
            console.error(`[farmacia] no se pudo conciliar la venta ${f.id}:`, e)
        }
    }
    return cambiadas
}

type Global = typeof globalThis & { __farmaciaConciliador?: ReturnType<typeof setInterval> }

/** Arranca el conciliador una sola vez por proceso (lo llama instrumentation.ts). */
export function arrancarConciliador(): void {
    const g = globalThis as Global
    if (g.__farmaciaConciliador) return
    let corriendo = false
    g.__farmaciaConciliador = setInterval(() => {
        if (corriendo) return
        corriendo = true
        conciliarVentas()
            .catch((e: unknown) => console.error('[farmacia] conciliador de ventas:', e))
            .finally(() => {
                corriendo = false
            })
    }, INTERVALO_MS)
    g.__farmaciaConciliador.unref?.()
}

export function detenerConciliador(): void {
    const g = globalThis as Global
    if (g.__farmaciaConciliador) clearInterval(g.__farmaciaConciliador)
    g.__farmaciaConciliador = undefined
}

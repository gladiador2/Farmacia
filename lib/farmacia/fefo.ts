// FEFO y vendibilidad de lotes (SPEC 5.1 y 5.2). Puro.
import { diasHasta } from './vencimientos.ts'

export type EstadoLote = 'disponible' | 'cuarentena' | 'bloqueado' | 'retirado'
export type MotivoNoVendible = 'vencido' | 'bloqueo_previo_vencimiento' | 'cuarentena' | 'bloqueado' | 'retirado' | 'sin_saldo'
export interface LoteFefo {
    id: number
    numero: string
    vencimiento: string | null
    saldo: number
    estado: EstadoLote
    recibidoEn: string
}
export interface ContextoFefo {
    hoy: string
    diasBloqueo: number
}
export interface Asignacion {
    loteId: number
    unidades: number
}

export function motivoNoVendible(lote: LoteFefo, ctx: ContextoFefo): MotivoNoVendible | null {
    if (lote.estado !== 'disponible') return lote.estado
    if (lote.vencimiento !== null) {
        const dias = diasHasta(lote.vencimiento, ctx.hoy)
        if (dias < 0) return 'vencido'
        if (dias < ctx.diasBloqueo) return 'bloqueo_previo_vencimiento'
    }
    if (lote.saldo <= 0) return 'sin_saldo'
    return null
}

/** Un lote sale «por vencimiento» cuando la fecha ya no deja venderlo: venció o entró en el plazo de bloqueo previo. */
export function bajaPorVencimiento(vencimiento: string | null, ctx: ContextoFefo): boolean {
    return vencimiento !== null && diasHasta(vencimiento, ctx.hoy) < ctx.diasBloqueo
}

function compararFefo(a: LoteFefo, b: LoteFefo): number {
    if (a.vencimiento !== b.vencimiento) {
        if (a.vencimiento === null) return 1
        if (b.vencimiento === null) return -1
        return a.vencimiento < b.vencimiento ? -1 : 1
    }
    if (a.recibidoEn !== b.recibidoEn) return a.recibidoEn < b.recibidoEn ? -1 : 1
    return a.id - b.id
}

/** Vencimiento ascendente (NULL al final), después recibidoEn, después id. */
export function ordenarFefo<T extends LoteFefo>(lotes: readonly T[]): T[] {
    return [...lotes].sort(compararFefo)
}

export function lotesVendibles(lotes: readonly LoteFefo[], ctx: ContextoFefo): LoteFefo[] {
    return ordenarFefo(lotes.filter((l) => motivoNoVendible(l, ctx) === null))
}

/** floor((saldo − reservado) / factor): una presentación sale entera de un lote. */
export function disponiblePara(lote: LoteFefo, factor: number, reservado: ReadonlyMap<number, number>): number {
    return Math.max(0, Math.floor((lote.saldo - (reservado.get(lote.id) ?? 0)) / factor))
}

export function loteSugerido(lotes: readonly LoteFefo[], factor: number, reservado: ReadonlyMap<number, number>, ctx: ContextoFefo): number | null {
    return lotesVendibles(lotes, ctx).find((l) => disponiblePara(l, factor, reservado) >= 1)?.id ?? null
}

export function asignarFefo(
    lotes: readonly LoteFefo[],
    factor: number,
    unidadesPedidas: number,
    reservado: ReadonlyMap<number, number>,
    ctx: ContextoFefo
): { asignaciones: Asignacion[]; faltante: number } {
    const asignaciones: Asignacion[] = []
    let faltante = unidadesPedidas
    for (const l of lotesVendibles(lotes, ctx)) {
        if (faltante <= 0) break
        const unidades = Math.min(faltante, disponiblePara(l, factor, reservado))
        if (unidades > 0) {
            asignaciones.push({ loteId: l.id, unidades })
            faltante -= unidades
        }
    }
    return { asignaciones, faltante }
}

/** Cambio de lote (definición exacta de 5.1): existe otro lote vendible que vence antes y tiene disponible. */
export function esCambioDeLote(
    loteElegidoId: number,
    lotes: readonly LoteFefo[],
    factor: number,
    reservadoEnLaVenta: ReadonlyMap<number, number>,
    ctx: ContextoFefo
): { cambio: boolean; loteSugeridoId: number | null } {
    const elegido = lotes.find((l) => l.id === loteElegidoId)
    const venceAntes = (a: LoteFefo) => {
        if (!elegido) return false
        if (a.vencimiento === null) return false
        if (elegido.vencimiento === null) return true
        return a.vencimiento < elegido.vencimiento
    }
    const anterior = lotesVendibles(lotes, ctx).find((l) => l.id !== loteElegidoId && venceAntes(l) && disponiblePara(l, factor, reservadoEnLaVenta) >= 1)
    return anterior ? { cambio: true, loteSugeridoId: anterior.id } : { cambio: false, loteSugeridoId: null }
}

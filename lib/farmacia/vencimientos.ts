// Niveles de vencimiento (SPEC 5.2). Puro: `hoy` llega como 'AAAA-MM-DD' (hoyParaguay()).
export type NivelVencimiento = 'vencido' | 'critico' | 'alerta' | 'aviso' | 'ok' | 'sin_vencimiento'

const MS_DIA = 86_400_000

function diaUtc(fecha: string): number {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha)
    if (!m) throw new Error(`Fecha inválida: ${fecha}`)
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
}

/** Días calendario de `hoy` a `vencimiento` (negativo si ya pasó). Sin horas ni zona horaria. */
export function diasHasta(vencimiento: string, hoy: string): number {
    return Math.round((diaUtc(vencimiento) - diaUtc(hoy)) / MS_DIA)
}

/** dias < 0 → vencido · ≤ umbrales[2] → critico · ≤ umbrales[1] → alerta · ≤ umbrales[0] → aviso · si no → ok */
export function nivelVencimiento(
    vencimiento: string | null,
    hoy: string,
    umbrales: readonly [number, number, number]
): { nivel: NivelVencimiento; dias: number | null } {
    if (vencimiento === null) return { nivel: 'sin_vencimiento', dias: null }
    const dias = diasHasta(vencimiento, hoy)
    if (dias < 0) return { nivel: 'vencido', dias }
    if (dias <= umbrales[2]) return { nivel: 'critico', dias }
    if (dias <= umbrales[1]) return { nivel: 'alerta', dias }
    if (dias <= umbrales[0]) return { nivel: 'aviso', dias }
    return { nivel: 'ok', dias }
}

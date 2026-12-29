import { ErrorPos } from './errores.ts'

export function hoyParaguay(ahora?: Date): string {
    const fecha = ahora ?? new Date()
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Asuncion' }).format(fecha)
}

/** Un día que existe en el calendario, escrito AAAA-MM-DD (2026-02-31 no existe y PostgreSQL lo rechaza). */
export function esDia(s: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
    const d = new Date(`${s}T00:00:00Z`)
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/** Filtro por día de una consulta: null si no vino; si vino, tiene que existir. */
export function diaDeFiltro(nombre: string, valor: string | null | undefined): string | null {
    const dia = valor?.trim()
    if (!dia) return null
    if (!esDia(dia)) throw new ErrorPos('VALIDACION', `La fecha «${nombre}» no existe o no está escrita AAAA-MM-DD`, [{ ruta: nombre, mensaje: 'Fecha inválida (AAAA-MM-DD)' }])
    return dia
}

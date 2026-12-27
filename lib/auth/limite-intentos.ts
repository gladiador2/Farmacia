// Límite de intentos de login por IP, en memoria del proceso (sección 7.2).
export const MAX_INTENTOS_POR_IP = 30
export const VENTANA_MS = 15 * 60 * 1000

type Registro = Map<string, number[]>
const global = globalThis as typeof globalThis & { __farmaciaLimiteIntentos?: Registro }

function registro(): Registro {
    global.__farmaciaLimiteIntentos ??= new Map()
    return global.__farmaciaLimiteIntentos
}

/** Anota un intento y dice si está permitido (false = superó el límite en la ventana). */
export function registrarIntento(clave: string, ahora: Date = new Date()): boolean {
    const r = registro()
    const desde = ahora.getTime() - VENTANA_MS
    const recientes = (r.get(clave) ?? []).filter((t) => t > desde)
    if (recientes.length >= MAX_INTENTOS_POR_IP) {
        r.set(clave, recientes)
        return false
    }
    recientes.push(ahora.getTime())
    r.set(clave, recientes)
    if (r.size > 10_000) {
        for (const [k, v] of r) if (v.every((t) => t <= desde)) r.delete(k)
    }
    return true
}

export function reiniciarLimiteIntentos(): void {
    registro().clear()
}

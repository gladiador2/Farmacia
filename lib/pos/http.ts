// Utilidades de los handlers del POS (lib/*/rutas.ts).
import { ErrorPos } from './errores.ts'
import type { SesionPos } from '../auth/sesiones.ts'

export type ConId = { params: Promise<{ id: string }> }

export async function cuerpo(req: Request): Promise<Record<string, unknown>> {
    try {
        const datos: unknown = await req.json()
        if (datos && typeof datos === 'object' && !Array.isArray(datos)) return datos as Record<string, unknown>
    } catch {
        // cae abajo
    }
    throw new ErrorPos('VALIDACION', 'El cuerpo debe ser un objeto JSON')
}

export function enteroPositivo(valor: unknown, nombre = 'Identificador'): number {
    const n = typeof valor === 'number' ? valor : Number(valor)
    if (!Number.isSafeInteger(n) || n <= 0) throw new ErrorPos('VALIDACION', `${nombre} inválido`)
    return n
}

export async function idDeRuta(ctx: ConId): Promise<number> {
    const { id } = await ctx.params
    return enteroPositivo(id)
}

export function usuarioDe(s: SesionPos | null): number {
    if (!s) throw new ErrorPos('NO_AUTENTICADO', 'Inicie sesión')
    return s.usuarioId
}

export function parametro(req: Request, nombre: string): string | null {
    return new URL(req.url).searchParams.get(nombre)
}

// Utilidades de los handlers del POS (lib/*/rutas.ts).
import { ErrorPos } from './errores.ts'
import type { SesionPos } from '../auth/sesiones.ts'
import { idsVisibles, sucursalVista } from '../sucursales/alcance.ts'
import type { ActorPos, AlcanceSucursales } from '../sucursales/alcance.ts'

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

/** Quién hace el pedido, con qué permisos y desde qué sucursal. */
export function actorDe(s: SesionPos | null): ActorPos {
    if (!s) throw new ErrorPos('NO_AUTENTICADO', 'Inicie sesión')
    return s
}

export const usuarioDe = (s: SesionPos | null): number => actorDe(s).usuarioId

export function parametro(req: Request, nombre: string): string | null {
    return new URL(req.url).searchParams.get(nombre)
}

// Filtros de una consulta (los días, con diaDeFiltro de fechas.ts): null si no vinieron o vinieron vacíos. Un valor que no
// existe es un error: ignorarlo devolvería la lista entera como si fuera la respuesta a lo que se pidió.

function filtroInvalido(nombre: string, valor: string, admite: string): ErrorPos {
    return new ErrorPos('VALIDACION', `El filtro «${nombre}» no admite «${valor.slice(0, 40)}»: ${admite}`, [{ ruta: nombre, mensaje: admite }])
}

export function opcionDeFiltro<T extends string>(req: Request, nombre: string, opciones: readonly T[]): T | null {
    const valor = parametro(req, nombre)?.trim()
    if (!valor) return null
    const opcion = opciones.find((o) => o === valor)
    if (opcion === undefined) throw filtroInvalido(nombre, valor, `use ${new Intl.ListFormat('es', { type: 'disjunction' }).format(opciones)}`)
    return opcion
}

export function enteroDeFiltro(req: Request, nombre: string): number | null {
    const valor = parametro(req, nombre)?.trim()
    if (!valor) return null
    if (!/^[1-9]\d{0,8}$/.test(valor)) throw filtroInvalido(nombre, valor, 'use un número entero mayor que cero')
    return Number(valor)
}

/** Interruptor de una consulta: «1» lo prende; «0», vacío o ausente, no. */
export const marcaDeFiltro = (req: Request, nombre: string): boolean => opcionDeFiltro(req, nombre, ['0', '1']) === '1'

/** De qué sucursales es una lista: la actual o, con `?sucursal=`, otra que ve («todas»: las que ve). */
export function sucursalesDeFiltro(req: Request, a: AlcanceSucursales): number[] {
    const visibles = idsVisibles(a)
    const todas = parametro(req, 'sucursal')?.trim() === 'todas'
    const pedida = todas ? null : enteroDeFiltro(req, 'sucursal')
    if (todas && visibles.length > 0) return visibles
    if (pedida === null) return [sucursalVista(a)]
    if (!visibles.includes(pedida)) throw new ErrorPos('SIN_PERMISO', 'No podés ver esa sucursal')
    return [pedida]
}

/** Como `sucursalesDeFiltro`, para lo que se lee de a una sucursal (el libro de controlados): «todas» no sirve si son varias. */
export function sucursalDeFiltro(req: Request, a: AlcanceSucursales): number {
    const [id, ...otras] = sucursalesDeFiltro(req, a)
    if (otras.length > 0) throw filtroInvalido('sucursal', 'todas', 'esto se consulta de a una sucursal')
    return id
}

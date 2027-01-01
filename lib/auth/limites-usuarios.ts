// Hasta dónde llega quien administra usuarios cuando hay varias sucursales. Sin esto, el encargado de una se abriría las demás:
// dándose un permiso, asignándoselas o entrando con la cuenta de alguien que puede más. Con una sola sucursal no hay límites, y
// tampoco para quien administra las sucursales.
import { ErrorPos } from '../pos/errores.ts'
import { idsVisibles, unaSola } from '../sucursales/alcance.ts'
import type { ActorPos } from '../sucursales/alcance.ts'
import { PERMISOS } from './catalogo-permisos.ts'
import type { Permiso } from './catalogo-permisos.ts'

/** Abren más sucursales: tener uno no alcanza para darlo. */
const DE_SUCURSALES: readonly Permiso[] = ['sucursales.ver_todas', 'sucursales.administrar']

const sinLimites = (actor: ActorPos): boolean => unaSola(actor.alcance) || actor.permisos.has('sucursales.administrar')

/** Quien ve todas no necesita que le asignen ninguna. */
export const veTodas = (permisos: ReadonlySet<Permiso>): boolean => DE_SUCURSALES.some((p) => permisos.has(p))

/** Si puede cambiarle los datos o la clave a alguien con esos permisos. */
export const alcanzaA = (actor: ActorPos, permisos: ReadonlySet<Permiso>): boolean => sinLimites(actor) || [...permisos].every((p) => actor.permisos.has(p))

export function exigirAlcanzaA(actor: ActorPos, permisos: ReadonlySet<Permiso>): void {
    if (!alcanzaA(actor, permisos)) throw new ErrorPos('SIN_PERMISO', 'Tiene permisos que vos no tenés: lo cambia alguien que también los tenga')
}

/**
 * Si trabaja también en alguna que el actor no ve. Con su cuenta se entra a esa, y lo que se le cambie vale allá: el actor solo lo pone o
 * lo saca de las suyas.
 */
export const trabajaEnOtra = (actor: ActorPos, sucursales: readonly number[]): boolean => {
    const visibles = idsVisibles(actor.alcance)
    return !actor.alcance.todas && sucursales.some((id) => !visibles.includes(id))
}

export function exigirPuedeDar(actor: ActorPos, antes: ReadonlySet<Permiso>, despues: ReadonlySet<Permiso>): void {
    if (sinLimites(actor)) return
    const nuevos = [...despues].filter((p) => !antes.has(p))
    const ajeno = nuevos.find((p) => !actor.permisos.has(p))
    if (ajeno) throw new ErrorPos('SIN_PERMISO', `No podés dar un permiso que no tenés: «${PERMISOS[ajeno]}»`)
    const deTodas = nuevos.find((p) => DE_SUCURSALES.includes(p))
    if (deTodas) throw new ErrorPos('SIN_PERMISO', `Lo puede dar solo quien administra las sucursales: «${PERMISOS[deTodas]}»`)
}

/** Los roles son los mismos en todas: cambiar uno les cambia los permisos a personas que quizá no ve. */
export function exigirVeTodas(actor: ActorPos): void {
    if (!actor.alcance.todas) throw new ErrorPos('SIN_PERMISO', 'Los roles son de toda la empresa: los cambia quien ve todas las sucursales')
}

/** En qué sucursales queda: las pedidas y las que ya tenía donde el actor no trabaja, que ni se quitan ni se le muestran. */
export function sucursalesQueQuedan(actor: ActorPos | null, actuales: readonly number[], pedidas: readonly number[]): number[] {
    if (actor === null || actor.permisos.has('sucursales.administrar')) return [...new Set(pedidas)]
    const propias = actor.alcance.sucursales.filter((s) => s.propia).map((s) => s.id)
    const visibles = idsVisibles(actor.alcance)
    const yaEstaba = (id: number) => visibles.includes(id) && actuales.includes(id)
    if (pedidas.some((id) => !propias.includes(id) && !yaEstaba(id))) throw new ErrorPos('SIN_PERMISO', 'Solo podés asignar las sucursales donde trabajás')
    return [...new Set([...pedidas, ...actuales.filter((id) => !propias.includes(id))])]
}

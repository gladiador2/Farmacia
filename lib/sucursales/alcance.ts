// Qué sucursales alcanza quien hace un pedido: cuáles ve y en cuál trabaja. Son cosas distintas: ver todas no habilita a
// vender, anular ni ajustar en una que no se tiene asignada. Puro: las sucursales y los permisos los lee sucursales.ts.
import type { Permiso } from '../auth/catalogo-permisos.ts'
import { ErrorPos } from '../pos/errores.ts'
import type { AlcanceSifen } from '../sifen/http/express.ts'
import { sucursalDeTexto } from './terminal.ts'

export interface SucursalRef {
    id: number
    nombre: string
}

export interface SucursalVisible extends SucursalRef {
    activa: boolean
    /** Puede trabajar en ella. */
    propia: boolean
    /** Con qué establecimiento factura; null = el de «Emisión por defecto». */
    establecimiento: string | null
}

export interface AlcanceSucursales {
    /** La sucursal de este pedido; null = falta elegirla. */
    actual: number | null
    /** Pidió una que no puede ver, o la perdió mientras trabajaba. */
    ajena: boolean
    /** Ve todas y también lo que es de toda la empresa. */
    todas: boolean
    /** Solo las que ve. */
    sucursales: readonly SucursalVisible[]
}

/** Quién pide y desde dónde. No es el `Actor` del motor (lib/sifen/domain/actor.ts). */
export interface ActorPos {
    usuarioId: number
    permisos: ReadonlySet<Permiso>
    alcance: AlcanceSucursales
}

export interface FilaSucursal extends SucursalRef {
    activa: boolean
    asignada: boolean
    establecimiento: string | null
}

/** Recibe todas las sucursales, también las cerradas: cerrar una no puede devolverle a nadie el alcance de cuando había una sola. */
export function armarAlcance(filas: readonly FilaSucursal[], permisos: ReadonlySet<Permiso>): AlcanceSucursales {
    const unica = filas.length === 1
    const administra = permisos.has('sucursales.administrar')
    const todas = unica || administra || permisos.has('sucursales.ver_todas')
    return {
        actual: null,
        ajena: false,
        todas,
        sucursales: filas
            .filter((f) => todas || f.asignada)
            .map((f) => ({ id: f.id, nombre: f.nombre, activa: f.activa, propia: f.activa && (unica || administra || f.asignada), establecimiento: f.establecimiento })),
    }
}

const siLaVe = (a: AlcanceSucursales, id: number | null): number | null => (a.sucursales.some((s) => s.id === id) ? id : null)

/**
 * La sucursal de este pedido: la que dice la pantalla, la de la terminal o la única posible. No lanza: salir o cambiar la clave
 * tienen que andar aunque la sucursal ya no sirva.
 */
export function elegirSucursal(a: AlcanceSucursales, pedida: { cabecera: string | null; cookie: string | null }): AlcanceSucursales {
    if (pedida.cabecera !== null) {
        const actual = siLaVe(a, sucursalDeTexto(pedida.cabecera))
        return { ...a, actual, ajena: actual === null }
    }
    const propias = a.sucursales.filter((s) => s.propia)
    const posibles = propias.length === 1 ? propias : a.sucursales
    return { ...a, actual: siLaVe(a, sucursalDeTexto(pedida.cookie)) ?? (posibles.length === 1 ? posibles[0].id : null), ajena: false }
}

/** Hay una sola en toda la empresa: nadie tiene que elegir ni enterarse de que existen. */
export const unaSola = (a: AlcanceSucursales): boolean => a.todas && a.sucursales.length === 1

export const idsVisibles = (a: AlcanceSucursales): number[] => a.sucursales.map((s) => s.id)

/**
 * Como si viera solo la sucursal donde está: para lo que se guarda escrito y va a leer alguien que quizás ve menos que quien lo
 * hizo (la bitácora).
 */
export const soloLaActual = (a: AlcanceSucursales): AlcanceSucursales => ({ ...a, todas: false, sucursales: a.sucursales.filter((s) => s.id === a.actual) })

/** El mismo alcance para la API de facturación, que sabe de establecimientos y no de sucursales. null = sin límite: hay una sola. */
export function alcanceSifen(a: AlcanceSucursales): AlcanceSifen | null {
    if (unaSola(a)) return null
    const actual = a.sucursales.find((s) => s.id === a.actual)
    return {
        todas: a.todas,
        visibles: a.sucursales.flatMap((s) => s.establecimiento ?? []),
        actual: actual?.establecimiento ?? null,
        opera: actual?.propia ? actual.establecimiento : null,
    }
}

/** Dónde pasó algo que se cuenta a quien quizás no ve esa sucursal: «en «Centro»» o «en otra sucursal». */
export function enCual(a: AlcanceSucursales, sucursalId: number): string {
    const s = a.sucursales.find((x) => x.id === sucursalId)
    return s ? `en «${s.nombre}»` : 'en otra sucursal'
}

function requiere(mensaje: string, opciones: readonly SucursalRef[]): ErrorPos {
    return new ErrorPos('REQUIERE_SUCURSAL', mensaje, opciones.map(({ id, nombre }) => ({ id, nombre })))
}

/** Por qué hay que elegir una sucursal. Lo dicen igual el servidor y las pantallas. */
export function textoFaltaElegir(a: AlcanceSucursales): string {
    if (a.sucursales.length === 0) return 'No tenés ninguna sucursal asignada: pedile a quien administra los usuarios'
    return a.ajena ? 'Ya no podés ver esa sucursal: elegí otra' : 'Elegí en qué sucursal estás trabajando'
}

/** Por qué en esa sucursal se mira y no se opera. */
export const textoSoloMira = (s: Pick<SucursalVisible, 'nombre' | 'activa'>): string =>
    s.activa ? `No trabajás en «${s.nombre}»: solo podés ver sus datos` : `«${s.nombre}» está cerrada: solo podés ver sus datos`

const faltaElegir = (a: AlcanceSucursales): ErrorPos => requiere(textoFaltaElegir(a), a.sucursales)

const soloMira = (s: SucursalVisible): ErrorPos => new ErrorPos('SIN_PERMISO', textoSoloMira(s))

/** Para mirar: la actual. */
export function sucursalVista(a: AlcanceSucursales): number {
    if (a.actual === null) throw faltaElegir(a)
    return a.actual
}

/** Para operar: la actual, si trabaja en ella. */
export function sucursalDe(a: AlcanceSucursales): number {
    const id = sucursalVista(a)
    const s = a.sucursales.find((x) => x.id === id)
    if (!s) throw faltaElegir(a)
    if (!s.propia) throw soloMira(s)
    return id
}

/** Lo de una sucursal que no ve se contesta igual que lo que no existe: `noExiste` es ese mismo texto. */
export function exigirVisible(a: AlcanceSucursales, sucursalId: number, noExiste: string): void {
    if (siLaVe(a, sucursalId) === null) throw new ErrorPos('NO_ENCONTRADO', noExiste)
}

/**
 * Qué impide tocar lo de una sucursal; null si nada. Se opera solo en la que muestra la pantalla: para tocar lo de otra propia
 * hay que cambiarse antes.
 */
export function impedimento(a: AlcanceSucursales, sucursalId: number, noExiste: string): ErrorPos | null {
    const s = a.sucursales.find((x) => x.id === sucursalId)
    if (!s) return new ErrorPos('NO_ENCONTRADO', noExiste)
    if (!s.propia) return soloMira(s)
    return a.actual === sucursalId ? null : requiere(`Es de «${s.nombre}»: cambiá a esa sucursal para seguir`, [s])
}

export function exigirActual(a: AlcanceSucursales, sucursalId: number, noExiste: string): void {
    const e = impedimento(a, sucursalId, noExiste)
    if (e) throw e
}

/** Lo que muestra una lista: una sucursal, o todas las que ve quien mira. */
export type SucursalElegida = number | 'todas'

/** Por qué no se puede operar con lo que muestra una lista; null si se puede. Con «todas» se opera en los renglones de la actual. */
export function motivoDeSoloVer(a: AlcanceSucursales, elegida: SucursalElegida): string | null {
    const id = elegida === 'todas' ? a.actual : elegida
    const s = a.sucursales.find((x) => x.id === id)
    if (!s) return textoFaltaElegir(a)
    if (!s.propia) return textoSoloMira(s)
    return s.id === a.actual ? null : `Estás mirando «${s.nombre}»: para operar en ella cambiá de sucursal`
}

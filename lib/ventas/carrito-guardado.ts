// La venta sin cobrar, guardada en la pestaña para que recargar la página (F5) no la pierda. Puro: quien guarda y lee es la
// pantalla de venta. Solo van números de artículo, lote y cantidad: los precios y los saldos se piden de nuevo, y la receta,
// el paciente, el cliente y la autorización de la dispensa no se guardan nunca en el navegador.
import type { PermisoAutorizable } from '../auth/autorizaciones.ts'
import type { ContextoFefo } from '../farmacia/fefo.ts'
import type { ArticuloCatalogo } from '../pos-types.ts'
import { nuevoIdLinea, presentacionDe, refrescarArticulos } from './carrito.ts'
import type { LineaCarrito } from './carrito.ts'

const VERSION = 1
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export interface AutorizacionVenta {
    id: string
    permiso: PermisoAutorizable
    articuloIds: number[]
}

export interface VentaEnCurso {
    /** Clave de un cobro que se mandó y no se sabe si entró: con ella el servidor reconoce la venta en lugar de cobrarla otra
     *  vez. Null si no hay ninguno en duda: al duplicar una pestaña el navegador copia lo guardado, y dos pestañas con la
     *  misma clave registrarían una sola venta. */
    idempotencia: string | null
    lineas: readonly LineaCarrito[]
    autorizaciones: readonly AutorizacionVenta[]
}

export interface LineaGuardada {
    articuloId: number
    presentacionId: number
    cantidad: number
    loteId: number
    numeroLote: string
    loteSugeridoId: number | null
    motivoCambioLote?: string
    autorizacionCambioLote?: string
    descuento?: number
}

export interface CarritoGuardado {
    /** Donde quedó: es la única en la que se puede reponer y cobrar. */
    sucursalId: number
    idempotencia: string | null
    lineas: LineaGuardada[]
    autorizaciones: AutorizacionVenta[]
}

export function escribirCarrito(usuarioId: number, sucursalId: number, venta: VentaEnCurso): string {
    return JSON.stringify({
        version: VERSION,
        usuarioId,
        sucursalId,
        idempotencia: venta.idempotencia,
        lineas: venta.lineas.map((l): LineaGuardada => ({
            articuloId: l.articulo.id,
            presentacionId: l.presentacionId,
            cantidad: l.cantidad,
            loteId: l.loteId,
            numeroLote: l.articulo.lotes.find((x) => x.id === l.loteId)?.numero ?? '',
            loteSugeridoId: l.loteSugeridoId,
            motivoCambioLote: l.motivoCambioLote,
            autorizacionCambioLote: l.autorizacionCambioLote,
            descuento: l.descuento,
        })),
        autorizaciones: venta.autorizaciones.filter((a) => a.permiso === 'ventas.cambiar_lote'),
    })
}

const esObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const esId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0
const esUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)
const esTextoONada = (v: unknown) => v === undefined || typeof v === 'string'

function esLinea(v: unknown): v is LineaGuardada {
    return (
        esObjeto(v) && esId(v.articuloId) && esId(v.presentacionId) && esId(v.cantidad) && esId(v.loteId) && typeof v.numeroLote === 'string' &&
        (v.loteSugeridoId === null || esId(v.loteSugeridoId)) && esTextoONada(v.motivoCambioLote) &&
        (v.autorizacionCambioLote === undefined || esUuid(v.autorizacionCambioLote)) && (v.descuento === undefined || esId(v.descuento))
    )
}

function esAutorizacion(v: unknown): v is AutorizacionVenta {
    return esObjeto(v) && esUuid(v.id) && v.permiso === 'ventas.cambiar_lote' && Array.isArray(v.articuloIds) && v.articuloIds.every(esId)
}

/** Lo guardado por este usuario, o null si es de otra persona, de otra versión o está dañado. */
export function leerCarrito(texto: string | null, usuarioId: number): CarritoGuardado | null {
    let v: unknown
    try {
        v = JSON.parse(texto ?? 'null')
    } catch {
        return null
    }
    if (!esObjeto(v) || v.version !== VERSION || v.usuarioId !== usuarioId || (v.idempotencia !== null && !esUuid(v.idempotencia))) return null
    if (!Array.isArray(v.lineas) || !v.lineas.every(esLinea) || !Array.isArray(v.autorizaciones) || !v.autorizaciones.every(esAutorizacion)) return null
    // Lo que guardó el programa de antes no dice la sucursal: había una sola.
    const { sucursalId = 1 } = v
    if (!esId(sucursalId)) return null
    return { sucursalId, idempotencia: v.idempotencia, lineas: v.lineas, autorizaciones: v.autorizaciones }
}

/** Arma las líneas con los artículos recién pedidos. Las que ya no cierran quedan marcadas; `perdidas` cuenta las que ya no
 *  se pueden vender (artículo o presentación que no está). */
export function reponerCarrito(guardado: CarritoGuardado, articulos: readonly ArticuloCatalogo[], ctx: ContextoFefo): { lineas: LineaCarrito[]; perdidas: number } {
    const porId = new Map(articulos.map((a) => [a.id, a]))
    const numeros = new Map<string, string>()
    const lineas: LineaCarrito[] = []
    for (const g of guardado.lineas) {
        const articulo = porId.get(g.articuloId)
        const p = articulo ? presentacionDe(articulo, g.presentacionId) : undefined
        if (!articulo?.activo || !p?.activo || !p.vendible) continue
        const idLinea = nuevoIdLinea()
        numeros.set(idLinea, g.numeroLote)
        lineas.push({
            idLinea, articulo, presentacionId: g.presentacionId, cantidad: g.cantidad, loteId: g.loteId, loteSugeridoId: g.loteSugeridoId,
            ...(g.motivoCambioLote !== undefined ? { motivoCambioLote: g.motivoCambioLote } : {}),
            ...(g.autorizacionCambioLote !== undefined ? { autorizacionCambioLote: g.autorizacionCambioLote } : {}),
            ...(g.descuento !== undefined ? { descuento: g.descuento } : {}),
        })
    }
    // Un lote sin saldo no viene en el artículo: el número sale de lo guardado.
    const revisadas = refrescarArticulos(lineas, articulos, ctx).map((l) =>
        l.articulo.lotes.some((x) => x.id === l.loteId) ? l : { ...l, revisar: `Lote ${numeros.get(l.idLinea)} sin saldo` }
    )
    return { lineas: revisadas, perdidas: guardado.lineas.length - lineas.length }
}

// Carrito con un lote por línea (SPEC 5.3). Puro: lo usa la pantalla de venta; el servidor vuelve a validar todo.
import { liquidar } from '../comprobantes/impuestos.ts'
import type { Liquidacion } from '../comprobantes/impuestos.ts'
import { disponiblePara, esCambioDeLote, loteSugerido, motivoNoVendible, ordenarFefo } from '../farmacia/fefo.ts'
import type { ContextoFefo, LoteFefo, MotivoNoVendible } from '../farmacia/fefo.ts'
import type { ArticuloCatalogo, PresentacionCatalogo } from '../pos-types.ts'

export interface LineaCarrito {
    idLinea: string
    articulo: ArticuloCatalogo
    presentacionId: number
    cantidad: number
    loteId: number
    /** Lote FEFO cuando se eligió otro (cambio de lote); null si la línea usa el sugerido. */
    loteSugeridoId: number | null
    motivoCambioLote?: string
    autorizacionCambioLote?: string
    recetaRef?: string
    /** Descuento manual por unidad en guaraníes (permiso `ventas.descuento`; el servidor vuelve a validar el tope).
     *  El predeterminado (precio de lista) no va acá: sale de la presentación. */
    descuento?: number
    /** El servidor rechazó la línea (stock o lote): hay que revisarla antes de cobrar. */
    revisar?: string
}

export interface ResultadoCarrito {
    lineas: LineaCarrito[]
    aviso?: string
}

export const TEXTO_MOTIVO: Record<MotivoNoVendible, string> = {
    vencido: 'vencido',
    bloqueo_previo_vencimiento: 'por vencer',
    cuarentena: 'en cuarentena',
    bloqueado: 'bloqueado',
    retirado: 'retirado',
    sin_saldo: 'sin saldo',
}

let secuencia = 0
export const nuevoIdLinea = () => `l${Date.now().toString(36)}${(secuencia++).toString(36)}`

export function presentacionDe(a: ArticuloCatalogo, presentacionId: number): PresentacionCatalogo | undefined {
    return a.presentaciones.find((p) => p.id === presentacionId)
}

export function factorDe(l: LineaCarrito): number {
    return presentacionDe(l.articulo, l.presentacionId)?.factor ?? 1
}

/** Lotes del artículo para FEFO (sin el genérico si el artículo controla lote). */
export function lotesFefo(a: ArticuloCatalogo): LoteFefo[] {
    return ordenarFefo(
        a.lotes
            .filter((l) => !(l.esGenerico && a.controlaLote))
            .map((l) => ({ id: l.id, numero: l.numero, vencimiento: l.vencimiento, saldo: l.saldo, estado: l.estado, recibidoEn: l.recibidoEn }))
    )
}

/** Unidades base que ocupa el carrito en cada lote (sin la línea indicada). */
export function reservado(lineas: readonly LineaCarrito[], excepto?: string): Map<number, number> {
    const m = new Map<number, number>()
    for (const l of lineas) {
        if (l.idLinea === excepto) continue
        m.set(l.loteId, (m.get(l.loteId) ?? 0) + l.cantidad * factorDe(l))
    }
    return m
}

/** «L-123 vencido, L-456 en cuarentena» para el aviso de sin stock vendible. */
export function motivosBloqueo(a: ArticuloCatalogo, ctx: ContextoFefo): string {
    return lotesFefo(a)
        .map((l) => ({ l, m: motivoNoVendible(l, ctx) }))
        .filter((x) => x.m !== null && x.m !== 'sin_saldo')
        .map((x) => `${x.l.numero} ${TEXTO_MOTIVO[x.m as MotivoNoVendible]}`)
        .join(', ')
}

function sumar(lineas: readonly LineaCarrito[], a: ArticuloCatalogo, presentacionId: number, loteId: number, cantidad: number): LineaCarrito[] {
    const existente = lineas.find((l) => l.presentacionId === presentacionId && l.loteId === loteId)
    if (existente) return lineas.map((l) => (l === existente ? { ...l, cantidad: l.cantidad + cantidad, revisar: undefined } : l))
    return [...lineas, { idLinea: nuevoIdLinea(), articulo: a, presentacionId, cantidad, loteId, loteSugeridoId: null }]
}

/** Clic o escaneo de una presentación: suma 1 al lote FEFO con disponible (o avisa por qué no se puede). */
export function agregarPresentacion(lineas: readonly LineaCarrito[], a: ArticuloCatalogo, presentacionId: number, ctx: ContextoFefo): ResultadoCarrito {
    const p = presentacionDe(a, presentacionId)
    if (!p) return { lineas: [...lineas], aviso: 'La presentación no existe' }
    const lote = loteSugerido(lotesFefo(a), p.factor, reservado(lineas), ctx)
    if (lote === null) {
        const motivos = motivosBloqueo(a, ctx)
        return { lineas: [...lineas], aviso: `Sin stock vendible de ${a.nombreComercial} (${p.nombre})${motivos ? `: ${motivos}` : ''}` }
    }
    return { lineas: sumar(lineas, a, presentacionId, lote, 1) }
}

/** +1 / −1. Si el lote sugerido no alcanza, completa con el siguiente FEFO; si fue elegido a mano, avisa. */
export function cambiarCantidad(lineas: readonly LineaCarrito[], idLinea: string, delta: number, ctx: ContextoFefo): ResultadoCarrito {
    const linea = lineas.find((l) => l.idLinea === idLinea)
    if (!linea) return { lineas: [...lineas] }
    if (delta < 0) {
        return { lineas: lineas.map((l) => (l.idLinea === idLinea ? { ...l, cantidad: l.cantidad + delta } : l)).filter((l) => l.cantidad > 0) }
    }
    const factor = factorDe(linea)
    const lotes = lotesFefo(linea.articulo)
    const lote = lotes.find((l) => l.id === linea.loteId)
    const libre = lote ? disponiblePara(lote, factor, reservado(lineas)) : 0
    if (libre >= delta) return { lineas: lineas.map((l) => (l.idLinea === idLinea ? { ...l, cantidad: l.cantidad + delta, revisar: undefined } : l)) }
    if (linea.loteSugeridoId !== null) return { lineas: [...lineas], aviso: `El lote ${lote?.numero ?? ''} no tiene más saldo` }
    const siguiente = loteSugerido(lotes, factor, reservado(lineas), ctx)
    if (siguiente === null) return { lineas: [...lineas], aviso: `No hay más stock vendible de ${linea.articulo.nombreComercial}` }
    const numero = lotes.find((l) => l.id === siguiente)?.numero ?? ''
    return { lineas: sumar(lineas, linea.articulo, linea.presentacionId, siguiente, delta), aviso: `Se completó con el lote ${numero}` }
}

export type EleccionLote =
    | { tipo: 'aplicado'; lineas: LineaCarrito[] }
    | { tipo: 'no_alcanza'; aviso: string }
    | { tipo: 'cambio'; loteSugeridoId: number }

/** Elegir otro lote en una línea. Un cambio de lote (5.1) no se aplica: la pantalla pide motivo y, si hace falta, autorización. */
export function elegirLote(lineas: readonly LineaCarrito[], idLinea: string, loteId: number, ctx: ContextoFefo): EleccionLote {
    const linea = lineas.find((l) => l.idLinea === idLinea)
    if (!linea) return { tipo: 'no_alcanza', aviso: 'La línea ya no está' }
    const factor = factorDe(linea)
    const lotes = lotesFefo(linea.articulo)
    const lote = lotes.find((l) => l.id === loteId)
    const motivo = lote ? motivoNoVendible(lote, ctx) : 'sin_saldo'
    if (!lote || motivo !== null) return { tipo: 'no_alcanza', aviso: `El lote ${lote?.numero ?? ''} no se puede vender${motivo ? ` (${TEXTO_MOTIVO[motivo]})` : ''}` }
    const otros = reservado(lineas, idLinea)
    if (disponiblePara(lote, factor, otros) < linea.cantidad) return { tipo: 'no_alcanza', aviso: `El lote ${lote.numero} no alcanza para ${linea.cantidad}` }
    // Lo que ocupa esta misma línea no cuenta en los lotes anteriores (se mueve entera al lote elegido).
    const cambio = esCambioDeLote(loteId, lotes, factor, otros, ctx)
    if (cambio.cambio && cambio.loteSugeridoId !== null) return { tipo: 'cambio', loteSugeridoId: cambio.loteSugeridoId }
    return { tipo: 'aplicado', lineas: aplicarLote(lineas, idLinea, loteId, null) }
}

/** Mueve la línea al lote; con cambio de lote guarda el sugerido, el motivo y la autorización. */
export function aplicarLote(
    lineas: readonly LineaCarrito[],
    idLinea: string,
    loteId: number,
    cambio: { loteSugeridoId: number; motivo: string; autorizacion?: string } | null
): LineaCarrito[] {
    return lineas.map((l) =>
        l.idLinea === idLinea
            ? {
                  ...l,
                  loteId,
                  loteSugeridoId: cambio ? cambio.loteSugeridoId : null,
                  motivoCambioLote: cambio?.motivo,
                  autorizacionCambioLote: cambio?.autorizacion,
                  revisar: undefined,
              }
            : l
    )
}

/** Reemplaza el artículo de las líneas (lotes recargados después de un conflicto) y marca las que ya no cierran. */
export function refrescarArticulos(lineas: readonly LineaCarrito[], articulos: readonly ArticuloCatalogo[], ctx: ContextoFefo): LineaCarrito[] {
    const porId = new Map(articulos.map((a) => [a.id, a]))
    // Un lote que se quedó sin saldo ya no viene en el artículo recargado: el número sale del artículo anterior.
    const numeroPrevio = new Map(lineas.map((l) => [l.idLinea, l.articulo.lotes.find((x) => x.id === l.loteId)?.numero ?? '']))
    let r = lineas.map((l) => ({ ...l, articulo: porId.get(l.articulo.id) ?? l.articulo, revisar: undefined as string | undefined }))
    for (const l of r) {
        const lote = lotesFefo(l.articulo).find((x) => x.id === l.loteId)
        const motivo = lote ? motivoNoVendible(lote, ctx) : 'sin_saldo'
        const otros = reservado(r, l.idLinea)
        if (!lote || motivo !== null) r = r.map((x) => (x.idLinea === l.idLinea ? { ...x, revisar: `Lote ${lote?.numero ?? numeroPrevio.get(l.idLinea)} ${TEXTO_MOTIVO[motivo ?? 'sin_saldo']}` } : x))
        else if (disponiblePara(lote, factorDe(l), otros) < l.cantidad) r = r.map((x) => (x.idLinea === l.idLinea ? { ...x, revisar: `El lote ${lote.numero} ya no alcanza` } : x))
    }
    return r
}

export function totalLinea(l: LineaCarrito): number {
    return ((presentacionDe(l.articulo, l.presentacionId)?.precio ?? 0) - (l.descuento ?? 0)) * l.cantidad
}

/** Precio por unidad antes de descuentos: el de lista (caja) si la presentación lo tiene; si no, el de venta. */
export function precioListaLinea(l: LineaCarrito): number {
    const p = presentacionDe(l.articulo, l.presentacionId)
    return p ? (p.precioLista ?? p.precio) : 0
}

/** Descuento predeterminado por unidad: precio de lista − precio de venta (0 sin precio de lista). */
export function descuentoListaLinea(l: LineaCarrito): number {
    const p = presentacionDe(l.articulo, l.presentacionId)
    return p && p.precioLista !== null && p.precioLista > p.precio ? p.precioLista - p.precio : 0
}

/** Descuento total por unidad de la línea (predeterminado más manual), como lo graba el servidor. */
export function descuentoLinea(l: LineaCarrito): number {
    return descuentoListaLinea(l) + (l.descuento ?? 0)
}

/** Suma de los descuentos del carrito (predeterminados y manuales), en guaraníes. */
export function descuentosCarrito(lineas: readonly LineaCarrito[]): number {
    return lineas.reduce((s, l) => s + descuentoLinea(l) * l.cantidad, 0)
}

/** Descuento manual máximo por unidad, en guaraníes, con la misma regla del servidor (preparar-venta.ts): sobre el precio de venta. */
export function descuentoMaximo(l: LineaCarrito, maxPorcentaje: number): number {
    return Math.floor(((presentacionDe(l.articulo, l.presentacionId)?.precio ?? 0) * maxPorcentaje) / 100)
}

/** Pone (o quita, con 0) el descuento por unidad de una línea, dentro del tope de los ajustes. */
export function aplicarDescuento(lineas: readonly LineaCarrito[], idLinea: string, descuento: number, maxPorcentaje: number): ResultadoCarrito {
    const linea = lineas.find((l) => l.idLinea === idLinea)
    if (!linea) return { lineas: [...lineas] }
    if (!Number.isSafeInteger(descuento) || descuento < 0) return { lineas: [...lineas], aviso: 'El descuento es un monto entero en guaraníes' }
    const maximo = descuentoMaximo(linea, maxPorcentaje)
    if (descuento > maximo) return { lineas: [...lineas], aviso: `El descuento máximo es el ${maxPorcentaje} % del precio (Gs. ${maximo} por unidad)` }
    return { lineas: lineas.map((l) => (l.idLinea === idLinea ? { ...l, descuento: descuento > 0 ? descuento : undefined } : l)) }
}

export function totalCarrito(lineas: readonly LineaCarrito[]): number {
    return lineas.reduce((s, l) => s + totalLinea(l), 0)
}

/** IVA del carrito con la misma regla del servidor y de xmlgen (lib/comprobantes/impuestos.ts). */
export function liquidacionCarrito(lineas: readonly LineaCarrito[]): Liquidacion {
    return liquidar(
        lineas.map((l) => ({
            ivaTipo: l.articulo.ivaTipo, ivaTasa: l.articulo.ivaTasa, ivaBase: l.articulo.ivaBase, cantidad: l.cantidad,
            precioUnit: precioListaLinea(l), total: totalLinea(l),
        }))
    )
}

/** Artículos del carrito que se venden con receta (cada uno necesita una receta del pedido). */
export function articulosConReceta(lineas: readonly LineaCarrito[]): ArticuloCatalogo[] {
    const m = new Map<number, ArticuloCatalogo>()
    for (const l of lineas) if (l.articulo.condicionVenta !== 'venta_libre') m.set(l.articulo.id, l.articulo)
    return [...m.values()]
}

/** Ítems del pedido de venta (lib/ventas/esquemas.ts). */
export function itemsPedido(lineas: readonly LineaCarrito[], recetaDe: (articuloId: number) => string | undefined) {
    return lineas.map((l) => ({
        presentacionId: l.presentacionId,
        cantidad: l.cantidad,
        loteId: l.loteId,
        ...(l.descuento ? { descuento: l.descuento } : {}),
        ...(l.motivoCambioLote ? { motivoCambioLote: l.motivoCambioLote } : {}),
        ...(recetaDe(l.articulo.id) ? { recetaRef: recetaDe(l.articulo.id) } : {}),
    }))
}

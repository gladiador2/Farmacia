// De la venta al documento mínimo del motor (SPEC 8.7). Puro.
import type { ClienteMinimo, DocumentoMinimo } from '../sifen/domain/esquemas.ts'
import type { Emision } from '../sifen/pos-puente.ts'

export interface ItemParaDocumento {
    codigoItem: string
    descripcion: string
    presentacionNombre: string
    cantidad: number
    precioUnitario: number
    /** Por unidad. */
    descuento: number
    ivaTipo: number
    ivaTasa: number
    ivaBase: number
    unidadMedidaSifen: number
    numeroLote: string
    vencimiento: string | null
    loteGenerico: boolean
}

export interface PagoParaDocumento {
    tipo: string
    /** Lo aplicado a la venta, no lo entregado. */
    monto: number
    descripcion?: string | null
    tarjeta?: Record<string, string> | null
}

export interface VentaParaDocumento {
    referencia: string
    /** Con qué factura la sucursal que vende. */
    emision: Emision | null
    cliente: ClienteMinimo | null
    items: readonly ItemParaDocumento[]
    pagos: readonly PagoParaDocumento[]
}

type ItemMinimo = DocumentoMinimo['items'][number]
type PagoMinimo = NonNullable<DocumentoMinimo['pagos']>[number]

function item(i: ItemParaDocumento): ItemMinimo {
    const r: ItemMinimo = {
        codigo: i.codigoItem,
        descripcion: `${i.descripcion} ${i.presentacionNombre}`.trim(),
        cantidad: i.cantidad,
        precioUnitario: i.precioUnitario,
        iva: i.ivaTasa as 0 | 5 | 10,
        ivaTipo: i.ivaTipo as 1 | 2 | 3 | 4,
        unidadMedida: i.unidadMedidaSifen,
    }
    if (i.descuento > 0) r.descuento = i.descuento
    if (i.ivaTipo === 4) r.ivaBase = i.ivaBase
    if (!i.loteGenerico) {
        r.lote = i.numeroLote
        if (i.vencimiento) r.vencimiento = i.vencimiento
    }
    return r
}

function pago(p: PagoParaDocumento): PagoMinimo {
    const r: PagoMinimo = { tipo: p.tipo as PagoMinimo['tipo'], monto: p.monto }
    if (p.descripcion) r.descripcion = p.descripcion
    if (p.tarjeta && Object.keys(p.tarjeta).length > 0) r.tarjeta = p.tarjeta as PagoMinimo['tarjeta']
    return r
}

export function ventaADocumentoMinimo(v: VentaParaDocumento): DocumentoMinimo {
    const doc: DocumentoMinimo = {
        referencia: v.referencia,
        condicion: 'contado',
        items: v.items.map(item),
        pagos: v.pagos.map(pago),
    }
    if (v.cliente) doc.cliente = v.cliente
    if (v.emision) Object.assign(doc, v.emision)
    return doc
}

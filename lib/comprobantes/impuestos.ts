// IVA por ítem (SPEC 8.5). Port de karuRestaureante src/lib/impuestos.ts (FASE 19), adaptado al estilo de farmacia.
// Replica el cálculo de facturacionelectronicapy-xmlgen después de la Nota Técnica 13 (base gravada
// [100·T·P]/[10000+tasa·P]) y su reparto del descuento global (proporcional al bruto de cada ítem), con el redondeo
// recién en los totales: así lo que dice el ticket coincide con el XML. Los precios en Paraguay llevan el IVA incluido.
// Puro: lo usan el servidor (liquidación de la venta) y el carrito.

export interface Impuesto {
    /** 1 Gravado · 2 Exonerado · 3 Exento · 4 Gravado parcial (catálogo de SIFEN). */
    ivaTipo: number
    /** 10, 5 o 0. */
    ivaTasa: number
    /** Proporción gravada (100 = todo; solo cuenta en el gravado parcial). */
    ivaBase: number
}

export const IMPUESTO_POR_DEFECTO: Impuesto = { ivaTipo: 1, ivaTasa: 10, ivaBase: 100 }

export function textoIva(i: Impuesto): string {
    if (i.ivaTipo === 2) return 'Exonerado'
    if (i.ivaTipo === 3 || i.ivaTasa === 0) return 'Exento'
    if (i.ivaTipo === 4) return `IVA ${i.ivaTasa}% sobre el ${i.ivaBase}%`
    return `IVA ${i.ivaTasa}%`
}

/** Normaliza lo que llega (formulario o API). null si no es una combinación válida para SIFEN. */
export function validarImpuesto(entrada: Partial<Impuesto>): Impuesto | null {
    const ivaTipo = Number(entrada.ivaTipo ?? 1)
    if (![1, 2, 3, 4].includes(ivaTipo)) return null
    if (ivaTipo === 2 || ivaTipo === 3) return { ivaTipo, ivaTasa: 0, ivaBase: 0 }
    const ivaTasa = Number(entrada.ivaTasa ?? 10)
    if (ivaTasa !== 10 && ivaTasa !== 5) return null
    const ivaBase = ivaTipo === 4 ? Number(entrada.ivaBase) : 100
    if (!Number.isInteger(ivaBase) || ivaBase < 1 || ivaBase > 100) return null
    return { ivaTipo, ivaTasa, ivaBase }
}

export interface LineaConImpuesto extends Impuesto {
    cantidad: number
    precioUnit: number
    /** Total de la línea con su descuento ya aplicado. */
    total: number
}

export interface Liquidacion {
    /** Base gravada al 10% (sin el IVA) y su IVA. */
    gravada10: number
    iva10: number
    gravada5: number
    iva5: number
    /** Exentas y exoneradas (y la parte no gravada del gravado parcial). */
    exenta: number
    /** IVA total. */
    iva: number
}

/** Desglose de un total con IVA incluido (sin redondear, como los ítems del XML). */
export function desglosar(total: number, i: Impuesto): { tasa: 0 | 5 | 10; gravada: number; iva: number; exenta: number } {
    if (i.ivaTipo === 2 || i.ivaTipo === 3 || i.ivaTasa === 0) return { tasa: 0, gravada: 0, iva: 0, exenta: total }
    const p = i.ivaTipo === 4 ? i.ivaBase : 100
    const tasa = i.ivaTasa === 5 ? 5 : 10
    const den = 10000 + tasa * p
    const gravada = (100 * total * p) / den
    return { tasa, gravada, iva: (gravada * tasa) / 100, exenta: i.ivaTipo === 4 ? (100 * total * (100 - p)) / den : 0 }
}

/** Liquidación de IVA: el descuento global se reparte como lo hace xmlgen (por el bruto de cada línea) y se redondea al final. */
export function liquidar(lineas: readonly LineaConImpuesto[], descuentoGlobal = 0): Liquidacion {
    const bruto = lineas.reduce((s, l) => s + l.cantidad * l.precioUnit, 0)
    const acc = { gravada10: 0, iva10: 0, gravada5: 0, iva5: 0, exenta: 0 }
    for (const l of lineas) {
        const parte = bruto > 0 ? (descuentoGlobal * l.cantidad * l.precioUnit) / bruto : 0
        const d = desglosar(l.total - parte, l)
        if (d.tasa === 10) {
            acc.gravada10 += d.gravada
            acc.iva10 += d.iva
        } else if (d.tasa === 5) {
            acc.gravada5 += d.gravada
            acc.iva5 += d.iva
        }
        acc.exenta += d.exenta
    }
    const r = {
        gravada10: Math.round(acc.gravada10),
        iva10: Math.round(acc.iva10),
        gravada5: Math.round(acc.gravada5),
        iva5: Math.round(acc.iva5),
        exenta: Math.round(acc.exenta),
    }
    return { ...r, iva: r.iva10 + r.iva5 }
}

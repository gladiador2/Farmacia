// Con qué medios se devuelve la plata de una venta anulada o de una devolución. Puro: lo usan el servidor y las pantallas.
import { gs, NOMBRE_PAGO } from '../comprobantes/ticket.ts'
import type { ImporteMedio, MedioCaja } from '../pos-types.ts'

/** «mismo»: como se pagó (primero el efectivo y después los otros). «efectivo»: todo en efectivo. */
export const MODOS_REINTEGRO = ['mismo', 'efectivo'] as const
export type ModoReintegro = (typeof MODOS_REINTEGRO)[number]

/** Un importe por medio, el efectivo primero y sin los que quedaron en cero. */
function agrupar(importes: readonly ImporteMedio[]): ImporteMedio[] {
    const porMedio = new Map<MedioCaja, number>([['efectivo', 0]])
    for (const i of importes) porMedio.set(i.medio, (porMedio.get(i.medio) ?? 0) + i.monto)
    return [...porMedio].map(([medio, monto]) => ({ medio, monto })).filter((i) => i.monto > 0)
}

/** Saca `monto` de los importes, en orden. Devuelve lo que sacó de cada uno y lo que no alcanzó. */
function sacar(importes: readonly ImporteMedio[], monto: number): { sacado: ImporteMedio[]; falta: number } {
    let falta = monto
    const sacado = importes.map((i) => {
        const parte = Math.min(i.monto, falta)
        falta -= parte
        return { medio: i.medio, monto: parte }
    })
    return { sacado, falta }
}

/**
 * Lo que falta devolver de cada medio: lo pagado menos lo ya devuelto. Lo que se devolvió por un medio con el que no se
 * pagó, o por uno que no se sabe (las devoluciones de antes de las cajas), descuenta de los otros en orden.
 */
export function porDevolver(pagos: readonly ImporteMedio[], devueltos: readonly { medio: MedioCaja | null; monto: number }[]): ImporteMedio[] {
    let quedan = agrupar(pagos)
    let sinMedio = 0
    for (const d of devueltos) {
        const suyo = quedan.find((q) => q.medio === d.medio)?.monto ?? 0
        const propio = Math.min(suyo, d.monto)
        quedan = quedan.map((q) => (q.medio === d.medio ? { ...q, monto: q.monto - propio } : q))
        sinMedio += d.monto - propio
    }
    const { sacado } = sacar(quedan, sinMedio)
    return agrupar(quedan.map((q, i) => ({ medio: q.medio, monto: q.monto - sacado[i].monto })))
}

/** Los medios por los que sale `monto`. Siempre suma `monto`: lo que pase de lo que quedaba por devolver va al primer medio. */
export function reintegroDe(quedan: readonly ImporteMedio[], monto: number, modo: ModoReintegro): ImporteMedio[] {
    if (monto <= 0) return []
    if (modo === 'efectivo' || quedan.length === 0) return [{ medio: 'efectivo', monto }]
    const { sacado, falta } = sacar(quedan, monto)
    return agrupar([...sacado, { medio: quedan[0].medio, monto: falta }])
}

/** «Efectivo Gs. 5.000 y Tarjeta de débito Gs. 20.000». */
export const textoReintegro = (importes: readonly ImporteMedio[]): string =>
    new Intl.ListFormat('es').format(importes.map((i) => `${NOMBRE_PAGO[i.medio]} ${gs(i.monto)}`))

// Pagos del cobro (SPEC 5.3). Puro: lo usa la pantalla de venta; el servidor controla que la suma dé el total.
import { NOMBRE_PAGO } from '../comprobantes/ticket.ts'
import { money } from '../format.ts'
import type { PagoPedido } from './esquemas.ts'

export type MedioPago = 'efectivo' | 'tarjeta_debito' | 'tarjeta_credito' | 'transferencia'

/** Un medio de pago además del principal, con el monto como lo escribió el cajero. El efectivo es siempre el principal:
 *  es el que da vuelto. */
export interface OtroPago {
    clave: string
    medio: Exclude<MedioPago, 'efectivo'>
    monto: string
}

export interface PagosCobro {
    pagos: PagoPedido[]
    /** Lo que paga el medio principal: el total menos los otros. */
    resto: number
    vuelto: number
    error: string | null
}

/** Arma los pagos del pedido: los otros medios pagan lo escrito y el principal, lo que falta. */
export function pagosDelCobro(total: number, principal: MedioPago, entregado: string, otros: readonly OtroPago[]): PagosCobro {
    const resto = Math.max(0, total - otros.reduce((s, o) => s + (Number(o.monto) || 0), 0))
    const recibido = principal === 'efectivo' ? Number(entregado) || 0 : 0
    const vuelto = Math.max(0, recibido - resto)
    const pagos: PagoPedido[] = [
        { tipo: principal, monto: resto, ...(vuelto > 0 ? { entregado: recibido } : {}) },
        ...otros.map((o): PagoPedido => ({ tipo: o.medio, monto: Number(o.monto) || 0 })),
    ]
    const sinMonto = otros.find((o) => !(Number(o.monto) > 0))
    let error: string | null = null
    if (sinMonto) error = `Falta el monto de ${NOMBRE_PAGO[sinMonto.medio]}`
    else if (otros.length > 0 && resto === 0) error = 'Los otros medios de pago ya cubren el total: bajá un monto o quitá uno'
    else if (principal === 'efectivo' && entregado !== '' && recibido < resto) {
        error = otros.length > 0 ? `Lo entregado no cubre la parte en efectivo (Gs. ${money(resto)})` : 'Lo entregado no cubre el total'
    }
    return { pagos, resto, vuelto, error }
}

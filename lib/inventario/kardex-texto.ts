// Cómo se lee un movimiento en el kardex. Si entró o salió lo dice el signo de la cantidad, que la base exige según el tipo.
import type { MovimientoKardex, SentidoMovimiento, TipoMovimiento } from './movimientos.ts'

export const NOMBRE_MOVIMIENTO: Record<TipoMovimiento, string> = {
    apertura: 'Apertura',
    ingreso_compra: 'Compra',
    venta: 'Venta',
    anulacion_venta: 'Anulación de venta',
    devolucion_venta: 'Devolución',
    ajuste_positivo: 'Ajuste de stock',
    ajuste_negativo: 'Ajuste de stock',
    baja_vencimiento: 'Baja por vencimiento',
    baja_retiro: 'Baja por retiro',
}

export const sentidoDe = (cantidad: number): SentidoMovimiento => (cantidad > 0 ? 'entrada' : 'salida')

/** De dónde viene: la compra con su comprobante, la venta o el motivo que se escribió. */
export function origenDeMovimiento(m: Pick<MovimientoKardex, 'tipo' | 'ventaId' | 'ingresoId' | 'proveedor' | 'comprobante' | 'motivo'>): string | null {
    const partes = [
        m.proveedor,
        m.proveedor && (m.comprobante ?? `ingreso N° ${m.ingresoId}`),
        m.ventaId && (m.tipo === 'venta' ? `N° ${m.ventaId}` : `Venta N° ${m.ventaId}`),
        m.motivo,
    ].filter(Boolean)
    return partes.length > 0 ? partes.join(' · ') : null
}

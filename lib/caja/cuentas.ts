// Las cuentas del arqueo. Puro: lo usan el servidor, la pantalla de «Caja» y el arqueo impreso.
import { gs, NOMBRE_PAGO } from '../comprobantes/ticket.ts'
import type { CuentaMedio, CuentasArqueo, FilaArqueo, ImporteMedio, MedioCaja, OperacionCaja, TipoMovimientoCaja } from '../pos-types.ts'

/** Los que ofrece la pantalla de venta: están siempre en el arqueo. Los demás, solo si se usaron. */
const DE_LA_VENTA: readonly MedioCaja[] = ['efectivo', 'tarjeta_debito', 'tarjeta_credito', 'transferencia']
export const MEDIOS_CAJA: readonly MedioCaja[] = [...DE_LA_VENTA, 'billetera', 'pago_electronico', 'otro']

export const TIPOS_MOVIMIENTO_CAJA: readonly TipoMovimientoCaja[] = ['venta', 'anulacion', 'devolucion', 'ingreso', 'retiro']

export const NOMBRE_FILA: Record<FilaArqueo['tipo'], string> = {
    fondo: 'Fondo inicial', venta: 'Ventas', anulacion: 'Anulaciones', devolucion: 'Notas de crédito', ingreso: 'Ingresos', retiro: 'Retiros',
}

/** Movimientos sumados por tipo y medio. Con `medio` null, todos los del tipo: una venta con dos medios se cuenta una vez. */
export interface GrupoCaja {
    tipo: TipoMovimientoCaja
    medio: MedioCaja | null
    cantidad: number
    monto: number
}

export const mediosDelArqueo = (usados: readonly MedioCaja[]): MedioCaja[] => MEDIOS_CAJA.filter((m) => DE_LA_VENTA.includes(m) || usados.includes(m))

const suma = (n: readonly number[]) => n.reduce((s, x) => s + x, 0)

/** `contado` null: la caja sigue abierta. Un medio que no se contó vale cero. */
export function cuentasDelArqueo(fondoInicial: number, grupos: readonly GrupoCaja[], contado: readonly ImporteMedio[] | null): CuentasArqueo {
    const filas: FilaArqueo[] = [
        { tipo: 'fondo', cantidad: null, montos: { efectivo: fondoInicial }, total: fondoInicial },
        ...TIPOS_MOVIMIENTO_CAJA.map((tipo): FilaArqueo => {
            const delTipo = grupos.filter((g) => g.tipo === tipo)
            const todos = delTipo.find((g) => g.medio === null)
            const montos = Object.fromEntries(delTipo.flatMap((g) => (g.medio === null ? [] : [[g.medio, g.monto]])))
            return { tipo, cantidad: todos?.cantidad ?? 0, montos, total: todos?.monto ?? 0 }
        }),
    ]
    const usados = [...grupos, ...(contado ?? [])].flatMap((g) => (g.medio === null ? [] : [g.medio]))
    const medios = mediosDelArqueo(usados).map((medio): CuentaMedio => {
        const esperado = suma(filas.map((f) => f.montos[medio] ?? 0))
        if (contado === null) return { medio, esperado, contado: null, diferencia: null }
        const suyo = contado.find((c) => c.medio === medio)?.monto ?? 0
        return { medio, esperado, contado: suyo, diferencia: suyo - esperado }
    })
    const esperado = suma(medios.map((m) => m.esperado))
    const total = contado === null ? null : suma(medios.map((m) => m.contado ?? 0))
    return { filas, medios, esperado, contado: total, diferencia: total === null ? null : total - esperado }
}

/** Los medios que no coincidieron. Se miran uno por uno: lo que falta en uno y sobra en otro no se compensa. */
export const diferenciasDe = (medios: readonly CuentaMedio[]): ImporteMedio[] =>
    medios.flatMap((m) => (m.diferencia === null || m.diferencia === 0 ? [] : [{ medio: m.medio, monto: m.diferencia }]))

export const textoDiferencia = (n: number): string => (n === 0 ? 'Coincide' : `${n < 0 ? 'Faltan' : 'Sobran'} ${gs(Math.abs(n))}`)
export const diferenciaEn = (d: ImporteMedio): string => `${textoDiferencia(d.monto)} en ${NOMBRE_PAGO[d.medio].toLocaleLowerCase('es')}`

const unir = (...partes: (string | null)[]) => partes.filter(Boolean).join(' · ')
const ventaN = (o: OperacionCaja) => `enta N° ${o.ventaId}`

/** Qué fue la operación. */
export function tituloOperacion(o: OperacionCaja): string {
    if (o.tipo === 'venta') return `V${ventaN(o)}`
    if (o.tipo === 'anulacion') return `Anulación de la v${ventaN(o)}`
    if (o.tipo === 'devolucion') return o.notaCredito ? `Nota de crédito ${o.notaCredito}` : `Devolución de la v${ventaN(o)}`
    return o.tipo === 'ingreso' ? 'Ingreso de efectivo' : 'Retiro de efectivo'
}

/** De dónde sale: su factura, la venta que corrige, el cliente o el motivo. */
export function detalleOperacion(o: OperacionCaja): string {
    const factura = o.factura && `Factura ${o.factura}`
    if (o.tipo === 'venta') return unir(factura, o.cliente)
    if (o.tipo === 'anulacion') return unir(factura, o.motivo)
    if (o.tipo === 'devolucion') return unir(o.notaCredito && `V${ventaN(o)}`, o.motivo)
    return o.motivo ?? ''
}

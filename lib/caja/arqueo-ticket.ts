// El arqueo en papel, con los mismos renglones del ticket de venta. Puro: lo dibuja pos-ticket-preview.tsx.
import { gs, NOMBRE_PAGO } from '../comprobantes/ticket.ts'
import type { Renglon } from '../comprobantes/ticket.ts'
import { fechaHora } from '../format.ts'
import type { Negocio } from '../pos/negocio.ts'
import type { ArqueoDetalle, OperacionCaja } from '../pos-types.ts'
import { detalleOperacion, NOMBRE_FILA, textoDiferencia, tituloOperacion } from './cuentas.ts'

const sep: Renglon = { t: 'separador' }
const texto = (t: string, extra: Partial<Extract<Renglon, { t: 'texto' }>> = {}): Renglon => ({ t: 'texto', texto: t, ...extra })
const par = (izq: string, n: number, negrita = false): Renglon => ({ t: 'par', izq, der: gs(n), negrita })

function renglonesDetalle(operaciones: readonly OperacionCaja[]): Renglon[] {
    let anterior = ''
    return operaciones.flatMap((o) => {
        const operacion = `${o.tipo} ${o.devolucionId ?? o.ventaId ?? o.id}`
        const detalle = detalleOperacion(o)
        const nombre = operacion === anterior ? [] : [texto(`${fechaHora(o.fecha)} ${tituloOperacion(o)}`), ...(detalle ? [texto(`  ${detalle}`)] : [])]
        anterior = operacion
        return [...nombre, par(`  ${NOMBRE_PAGO[o.medio]}`, o.monto)]
    })
}

/**
 * `operaciones` null: solo los totales. Las de una misma operación (dos medios de pago) tienen que venir juntas. Con una sola
 * sucursal (`hayVarias` falso) no se la nombra.
 */
export function renglonesArqueo(a: ArqueoDetalle, operaciones: readonly OperacionCaja[] | null, negocio: Negocio, hayVarias: boolean): Renglon[] {
    const { filas = [], medios = [], esperado = 0, contado, diferencia } = a.cuentas ?? {}
    const usados = medios.filter((m) => m.medio === 'efectivo' || m.esperado !== 0 || m.contado)
    const r: Renglon[] = []
    if (negocio.nombre) r.push(texto(negocio.nombre, { alinear: 'centro', negrita: true }))
    if (negocio.ruc) r.push(texto(`RUC: ${negocio.ruc}`, { alinear: 'centro' }))
    r.push(texto(`ARQUEO DE CAJA N° ${a.id}`, { alinear: 'centro', negrita: true }))
    if (hayVarias) r.push(texto(`Sucursal: ${a.sucursal.nombre}`, { alinear: 'centro' }))
    r.push(texto(a.caja, { alinear: 'centro' }), sep)
    r.push(texto(`Abrió: ${a.abiertoPor}, ${fechaHora(a.abiertoEn)}`))
    if (a.cerradoEn) r.push(texto(`Cerró: ${a.cerradoPor}, ${fechaHora(a.cerradoEn)}`))
    r.push(sep, ...filas.map((f) => par(f.cantidad === null ? NOMBRE_FILA[f.tipo] : `${NOMBRE_FILA[f.tipo]} (${f.cantidad})`, f.total)), sep)
    for (const m of usados) {
        r.push(texto(NOMBRE_PAGO[m.medio], { negrita: true }), par('  Tiene que haber', m.esperado), par('  Contado', m.contado ?? 0), texto(`  ${textoDiferencia(m.diferencia ?? 0)}`))
    }
    if (usados.length > 1) r.push(sep, par('Total que tiene que haber', esperado, true), par('Total contado', contado ?? 0, true), par('Diferencia', diferencia ?? 0, true))
    if (a.observacion) r.push(sep, texto(`Observación: ${a.observacion}`))
    if (operaciones) r.push(sep, texto('DETALLE', { negrita: true }), ...renglonesDetalle(operaciones))
    r.push({ t: 'espacio', lineas: 3 }, texto('______________________________', { alinear: 'centro' }), texto('Firma', { alinear: 'centro' }), { t: 'corte' })
    return r
}

// Renglones del ticket (SPEC 8.3). Adaptado de renglonesFactura y personalizar de karu (src/lib/ticketsTermicos.ts).
// Puro y sin React: lo dibuja pos-ticket-preview.tsx y, más adelante, un servicio ESC/POS.
// Nunca imprime datos del paciente: de la receta solo el número.
import { fechaDia, fechaHora, mesAnio } from '../format.ts'
import type { CondicionVenta, EstadoVenta } from '../pos-types.ts'
import type { SnapshotEmisor } from '../sifen/pos-puente.ts'
import type { Liquidacion } from './impuestos.ts'
import type { ConfigTicket } from './plantillas.ts'

export type Renglon =
    | { t: 'texto'; texto: string; alinear?: 'izq' | 'centro' | 'der'; negrita?: boolean; grande?: boolean }
    | { t: 'par'; izq: string; der: string; negrita?: boolean }
    | { t: 'separador' }
    | { t: 'espacio'; lineas?: number }
    | { t: 'qr'; datos: string }
    | { t: 'logo'; sha256: string }
    | { t: 'corte' }

export interface ItemTicket {
    cantidad: number
    descripcion: string
    presentacion: string
    total: number
    /** Precio por unidad antes del descuento (el de lista si la presentación lo tiene). */
    precioUnitario?: number
    /** Descuento por unidad (predeterminado más manual). */
    descuento?: number
    lote: string | null              // null = lote genérico
    vencimiento: string | null       // AAAA-MM-DD
    principios: string | null
    condicionVenta: CondicionVenta
    esControlado: boolean
    requiereCadenaFrio: boolean
    recetaNumero: string | null
}

export interface PagoTicket {
    tipo: string
    monto: number
    entregado?: number | null
    vuelto?: number | null
}

export interface DatosTicket {
    ventaId: number
    fecha: string                    // ISO
    cajero: string | null
    cliente: { nombre: string; documento: string | null } | null
    emisor: SnapshotEmisor
    logoSha256: string | null
    items: ItemTicket[]
    descuentoTotal: number
    /** Lo que el redondeo le bajó al total (lib/ventas/redondeo.ts). */
    redondeo?: number
    total: number
    liquidacion: Liquidacion
    pagos: PagoTicket[]
    documento?: { numero: string; cdc: string; qr: string | null }
    /** La venta se anuló (o se está anulando): el ticket reimpreso lo tiene que decir. */
    anulacion?: { estado: Exclude<EstadoVenta, 'confirmada'>; fecha: string | null } | null
}

/** Marca de una venta anulada, igual en el ticket y en el KuDE; null si la venta vale. */
export function marcaDeAnulacion(estado: EstadoVenta): 'ANULADA' | 'ANULACIÓN EN TRÁMITE' | null {
    return estado === 'anulada' ? 'ANULADA' : estado === 'anulacion_pendiente' ? 'ANULACIÓN EN TRÁMITE' : null
}

export const LEYENDA_CONSULTA = 'Consulte la validez de esta Factura Electrónica con el número de CDC impreso abajo en:'
const URL_CONSULTA: Record<SnapshotEmisor['ambiente'], string> = {
    prod: 'https://ekuatia.set.gov.py/consultas',
    test: 'https://ekuatia.set.gov.py/consultas-test',
}
/** Lo mismo que dice el KuDE en lugar del nombre del emisor. */
export const AMBIENTE_DE_PRUEBA = 'Documento generado en ambiente de prueba: sin valor comercial ni fiscal'
export const LEYENDA_KUDE = 'ESTE DOCUMENTO ES UNA REPRESENTACIÓN GRÁFICA DE UN DOCUMENTO ELECTRÓNICO (XML)'
export const SIN_VALOR_FISCAL = 'SIN VALOR FISCAL - No es una factura'
export const AVISO_CADENA_FRIO = 'Conservar refrigerado entre 2 °C y 8 °C'
export const SALUDO_FINAL = '¡Gracias por su compra!'

const CONDICION: Record<CondicionVenta, string> = {
    venta_libre: 'Venta libre',
    bajo_receta: 'Venta bajo receta',
    receta_archivada: 'Venta bajo receta archivada',
    controlado_psicotropico: 'Psicotrópico · receta archivada',
    controlado_estupefaciente: 'Estupefaciente · receta archivada',
}

export const NOMBRE_PAGO: Record<string, string> = {
    efectivo: 'Efectivo', tarjeta_debito: 'Tarjeta de débito', tarjeta_credito: 'Tarjeta de crédito',
    transferencia: 'Transferencia', billetera: 'Billetera', pago_electronico: 'Pago electrónico', otro: 'Otro',
}

const campo = (v: string | null | undefined) => (v && v.trim() !== '' ? v : '[CAMPO]')
const sep: Renglon = { t: 'separador' }
const texto = (t: string, extra: Partial<Extract<Renglon, { t: 'texto' }>> = {}): Renglon => ({ t: 'texto', texto: t, ...extra })

export function gs(n: number): string {
    const s = Math.abs(Math.round(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
    return `${n < 0 ? '-' : ''}Gs. ${s}`
}

/** El sitio donde se consulta la factura: el mismo de su QR, como en el KuDE; si todavía no lo tiene, el del ambiente. */
const sitioDeConsulta = (qr: string | null, ambiente: SnapshotEmisor['ambiente']) => /^(https:\/\/.+)\/qr\?/.exec(qr ?? '')?.[1] ?? URL_CONSULTA[ambiente]

/** Solo las tasas con monto (renglonesLiquidacion de karu). */
export function renglonesLiquidacion(l: Liquidacion): Array<{ izq: string; der: number }> {
    const r: Array<{ izq: string; der: number }> = []
    if (l.gravada10 > 0 || l.iva10 > 0) r.push({ izq: 'Gravada 10%', der: l.gravada10 }, { izq: 'IVA 10%', der: l.iva10 })
    if (l.gravada5 > 0 || l.iva5 > 0) r.push({ izq: 'Gravada 5%', der: l.gravada5 }, { izq: 'IVA 5%', der: l.iva5 })
    if (l.exenta > 0) r.push({ izq: 'Exentas', der: l.exenta })
    r.push({ izq: 'Total IVA', der: l.iva })
    return r
}

function renglonesItems(items: readonly ItemTicket[], c: ConfigTicket): Renglon[] {
    const r: Renglon[] = []
    for (const it of items) {
        r.push({ t: 'par', izq: `${it.cantidad}× ${it.descripcion} (${it.presentacion})`, der: gs(it.total) })
        if (it.descuento && it.precioUnitario) r.push(texto(`  Precio ${gs(it.precioUnitario)} - Desc. ${gs(it.descuento)} c/u`))
        if (c.mostrarLoteVencimiento && it.lote !== null) {
            r.push(texto(`  Lote ${it.lote}${it.vencimiento ? ` · Vto ${mesAnio(it.vencimiento)}` : ''}`))
        }
        if (c.mostrarPrincipioActivo && it.principios) r.push(texto(`  ${it.principios}`))
        if (c.mostrarCondicionVenta && it.condicionVenta !== 'venta_libre') r.push(texto(`  ${CONDICION[it.condicionVenta]}`))
        if (it.recetaNumero) r.push(texto(`  Receta N° ${it.recetaNumero}`))
    }
    return r
}

export function renglonesTicket(d: DatosTicket, c: ConfigTicket): Renglon[] {
    const electronica = d.documento !== undefined
    const e = d.emisor
    const marca = d.anulacion ? marcaDeAnulacion(d.anulacion.estado) : null
    const renglonMarca = texto(`*** ${marca} ***`, { alinear: 'centro', negrita: true, grande: true })
    const r: Renglon[] = []
    if (d.anulacion && marca) {
        const aclaracion = d.anulacion.estado === 'anulada'
            ? `Venta anulada${d.anulacion.fecha ? ` el ${fechaHora(d.anulacion.fecha)}` : ''}: este comprobante no tiene validez`
            : 'La anulación de esta venta espera la respuesta de SIFEN'
        r.push(renglonMarca, texto(aclaracion, { alinear: 'centro' }))
    }
    if (c.mostrarLogo && d.logoSha256) r.push({ t: 'logo', sha256: d.logoSha256 })
    r.push(texto(campo(e.nombreFantasia ?? e.razonSocial), { alinear: 'centro', negrita: true }))
    if (e.nombreFantasia && e.razonSocial) r.push(texto(e.razonSocial, { alinear: 'centro' }))
    r.push(texto(`RUC: ${campo(e.ruc)}`, { alinear: 'centro' }))
    if (electronica) {
        const t = e.timbrado
        r.push(texto(`Timbrado: ${campo(t?.numero)} · Vig: ${t ? `${fechaDia(t.fechaInicio)}${t.fechaFin ? ` al ${fechaDia(t.fechaFin)}` : ''}` : '[CAMPO]'}`, { alinear: 'centro' }))
    }
    const est = e.establecimiento
    r.push(texto(campo(est ? [est.direccion, est.ciudad].filter(Boolean).join(' - ') : null), { alinear: 'centro' }))
    if (est?.telefono) r.push(texto(`Tel. ${est.telefono}`, { alinear: 'centro' }))
    for (const l of c.encabezado) r.push(texto(l, { alinear: 'centro' }))

    r.push(sep)
    if (d.documento) {
        if (e.ambiente === 'test') r.push(texto(AMBIENTE_DE_PRUEBA, { alinear: 'centro', negrita: true }))
        r.push(texto(`Factura electrónica ${d.documento.numero}`, { negrita: true }), texto('CONTADO'))
    } else {
        r.push(texto(`COMPROBANTE INTERNO N° ${String(d.ventaId).padStart(7, '0')}`, { negrita: true }))
    }
    if (c.mostrarFechaHora || electronica) r.push(texto(`Fecha: ${fechaHora(d.fecha)}`))
    if (c.mostrarCajero && d.cajero) r.push(texto(`Cajero: ${d.cajero}`))
    if (c.mostrarCliente || electronica) {
        r.push(texto(`Cliente: ${d.cliente?.nombre ?? 'Sin nombre'}`), texto(`RUC/CI: ${d.cliente?.documento ?? 'Innominado'}`))
    }

    r.push(sep, ...renglonesItems(d.items, c))
    if (c.mostrarCantidadArticulos) r.push(texto(`Cantidad de artículos: ${d.items.reduce((s, i) => s + i.cantidad, 0)}`))
    r.push(sep)
    const rebajas = [{ izq: 'Descuento', monto: d.descuentoTotal }, { izq: 'Redondeo', monto: d.redondeo ?? 0 }].filter((x) => x.monto > 0)
    if (rebajas.length > 0) {
        r.push({ t: 'par', izq: 'Subtotal', der: gs(rebajas.reduce((s, x) => s + x.monto, d.total)) }, ...rebajas.map((x): Renglon => ({ t: 'par', izq: x.izq, der: gs(-x.monto) })))
    }
    r.push({ t: 'par', izq: 'TOTAL', der: gs(d.total), negrita: true })
    for (const p of d.pagos) {
        r.push({ t: 'par', izq: NOMBRE_PAGO[p.tipo] ?? p.tipo, der: gs(p.monto) })
        if (p.entregado != null) r.push({ t: 'par', izq: '  Entregado', der: gs(p.entregado) })
        if (p.vuelto != null) r.push({ t: 'par', izq: '  Vuelto', der: gs(p.vuelto) })
    }
    r.push(sep, texto('LIQUIDACIÓN IVA', { negrita: true }), ...renglonesLiquidacion(d.liquidacion).map((x): Renglon => ({ t: 'par', izq: x.izq, der: gs(x.der) })), sep)

    if (c.mostrarAvisoCadenaFrio && d.items.some((i) => i.requiereCadenaFrio)) r.push(texto(AVISO_CADENA_FRIO, { alinear: 'centro', negrita: true }))
    if (c.leyendaControlados && d.items.some((i) => i.esControlado)) r.push(texto(c.leyendaControlados, { alinear: 'centro' }))

    if (d.documento) {
        r.push(texto(LEYENDA_CONSULTA, { alinear: 'centro' }), texto(sitioDeConsulta(d.documento.qr, e.ambiente), { alinear: 'centro' }))
        if (d.documento.qr) r.push({ t: 'qr', datos: d.documento.qr })
        r.push(texto(`CDC: ${d.documento.cdc}`, { alinear: 'centro' }), texto(LEYENDA_KUDE, { alinear: 'centro' }))
    } else {
        r.push(texto(SIN_VALOR_FISCAL, { alinear: 'centro', negrita: true }))
    }
    const pie = c.mensajeFinal.length > 0 ? c.mensajeFinal : [SALUDO_FINAL]
    r.push({ t: 'espacio' }, ...pie.map((l) => texto(l, { alinear: 'centro' })))
    if (marca) r.push(renglonMarca)
    r.push({ t: 'corte' })
    return r
}

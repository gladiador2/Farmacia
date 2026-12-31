// Consultas de ventas (SPEC 9): lista, detalle con acciones, ticket y KuDE históricos (solo con la copia guardada).
import { porDevolverDeVenta } from '../caja/movimientos.ts'
import { marcaDeAnulacion, renglonesTicket } from '../comprobantes/ticket.ts'
import type { DatosTicket, Renglon } from '../comprobantes/ticket.ts'
import { validarConfigTicket } from '../comprobantes/plantillas.ts'
import type { ConfigTicket } from '../comprobantes/plantillas.ts'
import { generarKudeHistorico } from '../comprobantes/kude-historico.ts'
import { consultar, pool } from '../pos/db.ts'
import type { Ejecutor } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { diaDeFiltro } from '../pos/fechas.ts'
import type {
    AccionVenta, CondicionVenta, DevolucionResumen, DocumentoVenta, EstadoVenta, VentaDetalle, VentaItemDetalle, VentaPagoDetalle, VentaResumen,
} from '../pos-types.ts'
import type { ClienteMinimo } from '../sifen/domain/esquemas.ts'
import type { SnapshotEmisor } from '../sifen/pos-puente.ts'
import { detalleDocumento, qrDeDocumento, redondeoActivo, resumenDocumento, resumenesBreves, xmlFirmadoDe } from '../sifen/pos-puente.ts'
import { exigirVisible, impedimento } from '../sucursales/alcance.ts'
import type { ActorPos } from '../sucursales/alcance.ts'

export const NO_EXISTE_VENTA = 'No existe la venta'

interface FilaVenta {
    id: number
    sucursal_id: number
    sucursal: string
    fecha: Date
    estado: EstadoVenta
    total: number
    cantidad_items: number
    usuario: string
    cliente: ClienteMinimo | null
    referencia_sifen: string | null
    documento_id: number | null
}

const SELECT_RESUMEN = `
    SELECT v.id, v.sucursal_id, s.nombre AS sucursal, v.fecha, v.estado, v.total, v.cliente, v.referencia_sifen, v.documento_id, u.nombre AS usuario,
           (SELECT coalesce(sum(vi.cantidad), 0)::int FROM pos.venta_items vi WHERE vi.venta_id = v.id) AS cantidad_items
    FROM pos.ventas v JOIN pos.sucursales s ON s.id = v.sucursal_id JOIN sifen.usuarios u ON u.id = v.usuario_id`

export async function documentoVenta(documentoId: number): Promise<DocumentoVenta> {
    const d = await resumenDocumento(documentoId)
    return {
        id: d.id, numero: d.numero, cdc: d.cdc, estado: d.estado, estadoEtiqueta: d.estadoEtiqueta, total: d.total,
        mensajeRespuesta: d.mensajeRespuesta, aprobadoEn: d.aprobadoEn,
    }
}

async function aResumen(f: FilaVenta, conDocumento: boolean): Promise<VentaResumen> {
    let documento: DocumentoVenta | null = null
    if (conDocumento && f.documento_id !== null) documento = await documentoVenta(f.documento_id).catch(() => null)
    return {
        id: f.id,
        sucursal: { id: f.sucursal_id, nombre: f.sucursal },
        fecha: f.fecha.toISOString(),
        estado: f.estado,
        total: f.total,
        cantidadItems: f.cantidad_items,
        usuario: f.usuario,
        cliente: f.cliente?.nombre ?? null,
        referencia: f.referencia_sifen,
        documentoId: f.documento_id,
        documento,
    }
}

async function filaVenta(id: number, c: Ejecutor = pool): Promise<FilaVenta> {
    const [f] = await consultar<FilaVenta>(`${SELECT_RESUMEN} WHERE v.id = $1`, [id], c)
    if (!f) throw new ErrorPos('NO_ENCONTRADO', NO_EXISTE_VENTA)
    return f
}

/** Para lo que se hace antes de leer la venta: la de otra sucursal se contesta igual que una que no existe. */
export async function exigirVentaVisible(id: number, actor: ActorPos): Promise<void> {
    exigirVisible(actor.alcance, (await filaVenta(id)).sucursal_id, NO_EXISTE_VENTA)
}

/** La venta recién registrada, para quien la hizo. */
export async function resumenVenta(id: number): Promise<VentaResumen> {
    return aResumen(await filaVenta(id), true)
}

export const ESTADOS_VENTA = ['confirmada', 'anulacion_pendiente', 'anulada'] as const satisfies readonly EstadoVenta[]

export interface FiltroVentas {
    /** Las de estas sucursales. */
    sucursales: readonly number[]
    desde?: string | null
    hasta?: string | null
    estado?: EstadoVenta | null
    q?: string | null
    pagina?: number
    porPagina?: number
}

export interface ListadoVentas {
    items: VentaResumen[]
    total: number
    pagina: number
    porPagina: number
}

const TRAMO_CDC = 20 // menos dígitos (el RUC del emisor, la fecha) están en todos los CDC

/** Lo que puede ser el texto además de un nombre: número de factura, documento del cliente o CDC, escritos con o sin puntos, guiones y espacios. */
function datosBuscados(q: string | null): { factura: string | null; receptor: string | null; cdc: string | null } {
    const t = (q ?? '').replace(/[\s.-]/g, '').toUpperCase()
    const soloDigitos = /^\d+$/.test(t)
    return {
        factura: soloDigitos && t.length <= 13 ? t.padStart(7, '0') : null, // el final de 001-001-0000005
        receptor: /^(?=.*\d)[0-9A-Z]{5,20}$/.test(t) ? t : null, // el principio: el RUC se busca con o sin su dígito verificador
        cdc: soloDigitos && t.length >= TRAMO_CDC ? t : null,
    }
}

/** GET /api/ventas: por fecha (días de Asunción), estado y texto (número de venta o de factura, cliente, RUC o cédula, CDC o referencia). */
export async function listarVentas(f: FiltroVentas): Promise<ListadoVentas> {
    const porPagina = Math.min(100, Math.max(1, f.porPagina ?? 50))
    const pagina = Math.max(1, f.pagina ?? 1)
    const q = f.q?.trim() ? f.q.trim().slice(0, 60) : null
    const { factura, receptor, cdc } = datosBuscados(q)
    const donde = `
        WHERE ($1::date IS NULL OR v.fecha >= ($1::date::timestamp AT TIME ZONE 'America/Asuncion'))
          AND ($2::date IS NULL OR v.fecha < (($2::date + 1)::timestamp AT TIME ZONE 'America/Asuncion'))
          AND ($3::text IS NULL OR v.estado = $3)
          AND ($4::text IS NULL OR v.id::text = $4 OR v.referencia_sifen ILIKE '%' || $4 || '%' OR v.cliente ->> 'nombre' ILIKE '%' || $4 || '%'
               OR regexp_replace(upper(coalesce(v.cliente ->> 'ruc', v.cliente ->> 'documento')), '[^0-9A-Z]', '', 'g') LIKE $6::text || '%'
               OR EXISTS (SELECT 1 FROM sifen.documentos d WHERE d.id = v.documento_id
                          AND (replace(d.numero_completo, '-', '') LIKE '%' || $5::text OR d.cdc LIKE '%' || $7::text || '%'
                               OR d.receptor_nombre ILIKE '%' || $4 || '%'
                               OR regexp_replace(upper(d.receptor_documento), '[^0-9A-Z]', '', 'g') LIKE $6::text || '%')))
          AND v.sucursal_id = ANY($8::int[])`
    const params = [diaDeFiltro('desde', f.desde), diaDeFiltro('hasta', f.hasta), f.estado ?? null, q, factura, receptor, cdc, f.sucursales]
    // sucursal: la filtra `donde`
    const [{ total }] = await consultar<{ total: number }>(`SELECT count(*)::int AS total FROM pos.ventas v ${donde}`, params)
    const filas = await consultar<FilaVenta>(`${SELECT_RESUMEN} ${donde} ORDER BY v.id DESC LIMIT $9 OFFSET $10`, [...params, porPagina, (pagina - 1) * porPagina])
    // La lista no consulta cada documento (sería un pedido por fila): trae número y estado en una sola consulta.
    const docs = await resumenesBreves(filas.map((x) => x.documento_id).filter((x): x is number => x !== null))
    const items = await Promise.all(filas.map(async (x) => ({ ...(await aResumen(x, false)), documento: x.documento_id === null ? null : (docs.get(x.documento_id) ?? null) })))
    return { items, total, pagina, porPagina }
}

// ---------- Detalle ----------

interface FilaDetalle {
    descuento_total: number; gravada10: number; iva10: number; gravada5: number; iva5: number; exenta: number; total_iva: number
    anulada_en: Date | null; motivo_anulacion: string | null; anulacion_error: string | null
}

interface FilaItem {
    id: number; linea: number; articulo_id: number; presentacion_id: number; lote_id: number; codigo_item: string; descripcion: string
    presentacion_nombre: string; numero_lote: string; vencimiento: string | null; factor: number; cantidad: number; cantidad_base: number
    precio_unitario: number; descuento: number; descuento_lista: number; total: number; iva_tipo: number; iva_tasa: number; iva_base: number
    condicion_venta: CondicionVenta; es_controlado: boolean; requiere_cadena_frio: boolean; principios: string | null
    receta_numero: string | null; lote_sugerido_id: number | null; lote_sugerido_numero: string | null; motivo_cambio_lote: string | null
    autorizado_cambio_lote_por: string | null; autorizado_dispensa_por: string | null; devuelto_base: number; es_generico: boolean
}

async function itemsDeVenta(ventaId: number, c: Ejecutor = pool): Promise<(VentaItemDetalle & { loteGenerico: boolean })[]> {
    const filas = await consultar<FilaItem>(
        // sucursal: los de una venta, que ya se comprobó
        `SELECT vi.id, vi.linea, vi.articulo_id, vi.presentacion_id, vi.lote_id, vi.codigo_item, vi.descripcion, vi.presentacion_nombre,
                vi.numero_lote, to_char(vi.vencimiento, 'YYYY-MM-DD') AS vencimiento, vi.factor, vi.cantidad, vi.cantidad_base,
                vi.precio_unitario, vi.descuento, vi.descuento_lista, vi.total, vi.iva_tipo, vi.iva_tasa, vi.iva_base, vi.condicion_venta, vi.es_controlado,
                vi.requiere_cadena_frio, vi.principios, r.numero AS receta_numero, vi.lote_sugerido_id, ls.numero AS lote_sugerido_numero,
                vi.motivo_cambio_lote, ucl.nombre AS autorizado_cambio_lote_por, udi.nombre AS autorizado_dispensa_por, l.es_generico,
                coalesce((SELECT sum(di.cantidad_base) FROM pos.devolucion_items di JOIN pos.devoluciones d ON d.id = di.devolucion_id
                          WHERE di.venta_item_id = vi.id AND d.estado IN ('borrador', 'confirmada')), 0)::int AS devuelto_base
         FROM pos.venta_items vi
         JOIN pos.lotes l ON l.id = vi.lote_id
         LEFT JOIN pos.recetas r ON r.id = vi.receta_id
         LEFT JOIN pos.lotes ls ON ls.id = vi.lote_sugerido_id
         LEFT JOIN pos.autorizaciones acl ON acl.id = vi.autorizacion_cambio_lote
         LEFT JOIN sifen.usuarios ucl ON ucl.id = acl.autorizado_por
         LEFT JOIN pos.autorizaciones adi ON adi.id = vi.autorizacion_dispensa
         LEFT JOIN sifen.usuarios udi ON udi.id = adi.autorizado_por
         WHERE vi.venta_id = $1 ORDER BY vi.linea`,
        [ventaId],
        c
    )
    return filas.map((f) => ({
        id: f.id, linea: f.linea, articuloId: f.articulo_id, presentacionId: f.presentacion_id, loteId: f.lote_id, codigoItem: f.codigo_item,
        descripcion: f.descripcion, presentacionNombre: f.presentacion_nombre, numeroLote: f.numero_lote, vencimiento: f.vencimiento,
        factor: f.factor, cantidad: f.cantidad, cantidadBase: f.cantidad_base, precioUnitario: f.precio_unitario, descuento: f.descuento, descuentoLista: f.descuento_lista,
        total: f.total, ivaTipo: f.iva_tipo, ivaTasa: f.iva_tasa, ivaBase: f.iva_base, condicionVenta: f.condicion_venta,
        esControlado: f.es_controlado, requiereCadenaFrio: f.requiere_cadena_frio, principios: f.principios, recetaNumero: f.receta_numero,
        loteSugeridoId: f.lote_sugerido_id, loteSugeridoNumero: f.lote_sugerido_numero, motivoCambioLote: f.motivo_cambio_lote,
        autorizadoCambioLotePor: f.autorizado_cambio_lote_por, autorizadoDispensaPor: f.autorizado_dispensa_por,
        devuelto: Math.floor(f.devuelto_base / f.factor), loteGenerico: f.es_generico,
    }))
}

/** No se guarda aparte: es lo que el total tiene de menos que la suma de los ítems. */
const redondeoDeVenta = (total: number, items: readonly VentaItemDetalle[]): number => items.reduce((s, i) => s + i.total, 0) - total

async function pagosDeVenta(ventaId: number, c: Ejecutor = pool): Promise<VentaPagoDetalle[]> {
    const filas = await consultar<{ tipo: string; monto: number; entregado: number | null; vuelto: number | null; descripcion: string | null }>(
        'SELECT tipo, monto, entregado, vuelto, descripcion FROM pos.venta_pagos WHERE venta_id = $1 ORDER BY id',
        [ventaId],
        c
    )
    return filas
}

async function devolucionesDeVenta(ventaId: number, c: Ejecutor = pool): Promise<DevolucionResumen[]> {
    const filas = await consultar<{ id: number; estado: DevolucionResumen['estado']; motivo: string; total: number; creada_en: Date; documento_nc_id: number | null; error: string | null }>(
        // sucursal: las de una venta, que ya se comprobó
        'SELECT id, estado, motivo, total, creada_en, documento_nc_id, error FROM pos.devoluciones WHERE venta_id = $1 ORDER BY id',
        [ventaId],
        c
    )
    return filas.map((d) => ({ id: d.id, estado: d.estado, motivo: d.motivo, total: d.total, creadaEn: d.creada_en.toISOString(), documentoNcId: d.documento_nc_id, error: d.error }))
}

/** La caja y el arqueo en que se cobró; null en las ventas de antes de las cajas. */
async function cajaDeVenta(ventaId: number): Promise<VentaDetalle['caja']> {
    const [caja] = await consultar<{ nombre: string; arqueoId: number }>(
        // sucursal: la de una venta, que ya se comprobó
        `SELECT k.nombre, m.arqueo_id AS "arqueoId" FROM pos.movimientos_caja m JOIN pos.cajas k ON k.id = m.caja_id
         WHERE m.venta_id = $1 AND m.tipo = 'venta' ORDER BY m.id LIMIT 1`,
        [ventaId]
    )
    return caja ?? null
}

const si: AccionVenta = { permitido: true, motivo: null }
const no = (motivo: string): AccionVenta => ({ permitido: false, motivo })

/** Por qué no se cancela una factura aprobada, dicho para el mostrador: el motor habla de documentos y sugiere pasos que acá no van. */
function motivoSinCancelar(motivo: string | null): string {
    if (motivo === null) return 'SIFEN no permite cancelar la factura: hacé una devolución total'
    return motivo.startsWith('Pasó el plazo') ? `${motivo.split(';')[0]}: hacé una devolución total` : motivo
}

/** Qué se puede hacer con la venta (tabla de 5.5). La interfaz muestra los botones según esto. */
async function accionesDe(
    v: VentaResumen,
    items: readonly VentaItemDetalle[],
    devoluciones: readonly DevolucionResumen[]
): Promise<VentaDetalle['acciones']> {
    const reimprimir = si
    const kude = v.documentoId === null ? no('La venta no tiene factura electrónica') : v.documento?.estado === 'rechazado' || v.documento?.estado === 'inutilizado' ? no('La factura no es válida') : si
    const quedaPorDevolver = items.some((i) => i.cantidad - i.devuelto > 0)
    const hayDevolucionConfirmada = devoluciones.some((d) => d.estado === 'confirmada')
    const hayDevolucionEnCurso = devoluciones.some((d) => d.estado === 'borrador')
    if (v.estado === 'anulada') return { reimprimir, kude, anular: no('La venta ya está anulada'), devolver: no('La venta está anulada') }
    if (v.estado === 'anulacion_pendiente') {
        return { reimprimir, kude, anular: no('La anulación espera la respuesta de SIFEN'), devolver: no('La venta se está anulando') }
    }
    if (hayDevolucionEnCurso) return { reimprimir, kude, anular: no('Hay una devolución en curso'), devolver: no('Hay una devolución en curso: reintentala') }
    const devolver = quedaPorDevolver ? si : no('Ya se devolvió todo')
    // Lo que queda después de devolver una parte sale con otra devolución; si no queda nada, no hay qué anular.
    const conDevoluciones = no(quedaPorDevolver ? 'La venta tiene devoluciones: devolvé lo que queda' : 'Ya se devolvió todo: no queda nada por anular')
    if (v.documentoId === null) return { reimprimir, kude, anular: hayDevolucionConfirmada ? conDevoluciones : si, devolver }
    const estado = v.documento?.estado
    if (estado === 'pendiente' || estado === 'enviando' || estado === 'en_lote') {
        return { reimprimir, kude, anular: no('Esperá la respuesta de SIFEN'), devolver: no('Esperá la respuesta de SIFEN') }
    }
    if (estado === 'rechazado' || estado === 'error') return { reimprimir, kude, anular: si, devolver: no('La factura no fue aprobada: anulá la venta') }
    if (estado === 'aprobado' || estado === 'aprobado_observacion') {
        const d = await detalleDocumento(v.documentoId)
        // Con las notas de crédito ya canceladas en SIFEN, el motor vuelve a permitir la cancelación de la factura.
        const anular = d.acciones.cancelar.permitido ? si : hayDevolucionConfirmada ? conDevoluciones : no(motivoSinCancelar(d.acciones.cancelar.motivo))
        return { reimprimir, kude, anular, devolver: d.acciones.notaCredito.permitido ? devolver : no(d.acciones.notaCredito.motivo ?? 'No admite nota de crédito') }
    }
    return { reimprimir, kude, anular: no('La factura ya está anulada en SIFEN; se está conciliando'), devolver: no('La factura está anulada') }
}

/** GET /api/ventas/{id}. La de otra sucursal se mira, con sus comprobantes; para anularla o devolverla hay que estar en ella. */
export async function obtenerVenta(id: number, actor: ActorPos): Promise<VentaDetalle> {
    const f = await filaVenta(id)
    exigirVisible(actor.alcance, f.sucursal_id, NO_EXISTE_VENTA)
    const resumen = await aResumen(f, true)
    const [d] = await consultar<FilaDetalle>(
        // sucursal: por id, y ya se comprobó
        'SELECT descuento_total, gravada10, iva10, gravada5, iva5, exenta, total_iva, anulada_en, motivo_anulacion, anulacion_error FROM pos.ventas WHERE id = $1',
        [id]
    )
    const items = (await itemsDeVenta(id)).map(({ loteGenerico: _g, ...i }) => i)
    const devoluciones = await devolucionesDeVenta(id)
    const acciones = await accionesDe(resumen, items, devoluciones)
    const ajena = impedimento(actor.alcance, f.sucursal_id, NO_EXISTE_VENTA)
    return {
        ...resumen,
        redondeo: redondeoDeVenta(resumen.total, items),
        redondeoActivo: await redondeoActivo(),
        descuentoTotal: d.descuento_total, gravada10: d.gravada10, iva10: d.iva10, gravada5: d.gravada5, iva5: d.iva5, exenta: d.exenta, totalIva: d.total_iva,
        items,
        pagos: await pagosDeVenta(id),
        caja: await cajaDeVenta(id),
        porDevolver: await porDevolverDeVenta(id),
        devoluciones,
        anuladaEn: d.anulada_en?.toISOString() ?? null,
        motivoAnulacion: d.motivo_anulacion,
        anulacionError: d.anulacion_error,
        acciones: ajena ? { ...acciones, anular: no(ajena.message), devolver: no(ajena.message) } : acciones,
    }
}

// ---------- Ticket y KuDE históricos ----------

interface FilaCopia {
    sucursal_id: number
    estado: EstadoVenta; anulada_en: Date | null
    fecha: Date; usuario: string; cliente: ClienteMinimo | null; total: number; descuento_total: number
    gravada10: number; iva10: number; gravada5: number; iva5: number; exenta: number; total_iva: number
    documento_id: number | null; logo_sha256: string | null; kude_formato: 'A4' | 'Ticket' | null; snapshot_emisor: SnapshotEmisor; config: unknown
}

async function copiaDeVenta(id: number, actor: ActorPos): Promise<FilaCopia> {
    const [f] = await consultar<FilaCopia>(
        `SELECT v.sucursal_id, v.estado, v.anulada_en, v.fecha, u.nombre AS usuario, v.cliente, v.total, v.descuento_total, v.gravada10, v.iva10, v.gravada5, v.iva5, v.exenta, v.total_iva,
                v.documento_id, v.logo_sha256, v.kude_formato, v.snapshot_emisor, p.config
         FROM pos.ventas v JOIN sifen.usuarios u ON u.id = v.usuario_id JOIN pos.plantillas_comprobante p ON p.id = v.plantilla_ticket_id
         WHERE v.id = $1`,
        [id]
    )
    if (!f) throw new ErrorPos('NO_ENCONTRADO', NO_EXISTE_VENTA)
    exigirVisible(actor.alcance, f.sucursal_id, NO_EXISTE_VENTA)
    return f
}

/** GET /api/ventas/{id}/ticket: los renglones con la plantilla, el logo y los datos de cuando se vendió. */
export async function ticketDeVenta(id: number, actor: ActorPos): Promise<{ renglones: Renglon[]; config: ConfigTicket }> {
    const f = await copiaDeVenta(id, actor)
    const v = validarConfigTicket(f.config)
    if (!v.ok) throw new ErrorPos('INTERNO', `La plantilla de la venta no es válida: ${v.error}`)
    const items = await itemsDeVenta(id)
    let documento: DatosTicket['documento']
    if (f.documento_id !== null) {
        const d = await resumenDocumento(f.documento_id)
        documento = { numero: d.numero, cdc: d.cdc, qr: await qrDeDocumento(f.documento_id) }
    }
    const datos: DatosTicket = {
        ventaId: id,
        fecha: f.fecha.toISOString(),
        cajero: f.usuario,
        cliente: f.cliente ? { nombre: f.cliente.nombre, documento: f.cliente.ruc ?? f.cliente.documento ?? null } : null,
        emisor: f.snapshot_emisor,
        logoSha256: f.logo_sha256,
        items: items.map((i) => ({
            cantidad: i.cantidad, descripcion: i.descripcion, presentacion: i.presentacionNombre, total: i.total,
            precioUnitario: i.precioUnitario, descuento: i.descuento,
            lote: i.loteGenerico ? null : i.numeroLote, vencimiento: i.vencimiento, principios: i.principios, condicionVenta: i.condicionVenta,
            esControlado: i.esControlado, requiereCadenaFrio: i.requiereCadenaFrio, recetaNumero: i.recetaNumero,
        })),
        descuentoTotal: f.descuento_total,
        redondeo: redondeoDeVenta(f.total, items),
        total: f.total,
        liquidacion: { gravada10: f.gravada10, iva10: f.iva10, gravada5: f.gravada5, iva5: f.iva5, exenta: f.exenta, iva: f.total_iva },
        pagos: await pagosDeVenta(id),
        documento,
        anulacion: f.estado === 'confirmada' ? null : { estado: f.estado, fecha: f.anulada_en?.toISOString() ?? null },
    }
    return { renglones: renglonesTicket(datos, v.datos), config: v.datos }
}

/** GET /api/ventas/{id}/kude: PDF del XML firmado con el formato y el logo de la venta. */
export async function kudeDeVenta(id: number, actor: ActorPos): Promise<Buffer> {
    const f = await copiaDeVenta(id, actor)
    if (f.documento_id === null) throw new ErrorPos('ESTADO_NO_PERMITE', 'La venta no tiene factura electrónica')
    const xml = await xmlFirmadoDe(f.documento_id)
    if (xml === null) throw new ErrorPos('NO_ENCONTRADO', 'No existe el documento de la venta')
    return generarKudeHistorico(xml, f.kude_formato ?? 'A4', f.logo_sha256, marcaDeAnulacion(f.estado))
}

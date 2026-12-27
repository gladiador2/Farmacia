// Libro de medicamentos controlados (SPEC 6.4): consulta por período, CSV para Excel y verificación de integridad.
// Lo escribe solo pos.registrar_movimiento; aquí únicamente se lee. Los datos del paciente son de salud: las rutas
// exigen farmacia.controlados.auditar y nunca van a la bitácora ni a los logs (R9).
import { consultar, pool } from '../pos/db.ts'
import { registrarBitacora } from '../pos/bitacora.ts'
import { ErrorPos } from '../pos/errores.ts'
import { hoyParaguay } from '../pos/fechas.ts'
import type { CondicionVenta } from '../pos-types.ts'

export type TipoLibro =
    | 'apertura' | 'entrada_compra' | 'entrada_devolucion' | 'salida_dispensacion' | 'anulacion_dispensacion'
    | 'salida_baja' | 'ajuste_positivo' | 'ajuste_negativo'

export const ETIQUETA_TIPO_LIBRO: Record<TipoLibro, string> = {
    apertura: 'Apertura',
    entrada_compra: 'Entrada por compra',
    entrada_devolucion: 'Entrada por devolución',
    salida_dispensacion: 'Dispensación',
    anulacion_dispensacion: 'Anulación de dispensación',
    salida_baja: 'Baja',
    ajuste_positivo: 'Ajuste positivo',
    ajuste_negativo: 'Ajuste negativo',
}

export interface ArticuloControlado {
    id: number
    sku: string
    nombre: string
    condicionVenta: CondicionVenta
    esControlado: boolean
    unidadBase: string
    folios: number
    saldo: number
    ultimoMovimiento: string | null
}

export interface RenglonLibro {
    folio: number
    fecha: string
    /** Fecha y hora de Asunción, AAAA-MM-DD HH:MM:SS (la del CSV). */
    fechaLocal: string
    tipo: TipoLibro
    tipoEtiqueta: string
    loteId: number
    numeroLote: string
    vencimiento: string | null
    entrada: number
    salida: number
    saldoLote: number
    saldoArticulo: number
    ventaId: number | null
    recetaNumero: string | null
    prescriptorNombre: string | null
    prescriptorRegistro: string | null
    pacienteNombre: string | null
    pacienteDocumento: string | null
    usuario: string
    autorizadoPor: string | null
    observacion: string | null
    hash: string
}

export interface LibroPeriodo {
    articulo: ArticuloControlado
    desde: string
    hasta: string
    saldoInicial: number
    entradas: number
    salidas: number
    saldoFinal: number
    renglones: RenglonLibro[]
}

export interface ProblemaLibro {
    articuloId: number
    articulo: string
    folio: number | null
    problema: string
}

export interface VerificacionLibro {
    integro: boolean
    articulosVerificados: number
    problemas: ProblemaLibro[]
    verificadoEn: string
}

const DIA = /^\d{4}-\d{2}-\d{2}$/

function esDiaValido(s: string): boolean {
    if (!DIA.test(s)) return false
    const d = new Date(`${s}T00:00:00Z`)
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/** Período por defecto: del primero del mes en curso a hoy (Asunción). */
export function normalizarPeriodo(desde: string | null | undefined, hasta: string | null | undefined, hoy = hoyParaguay()): { desde: string; hasta: string } {
    const d = desde?.trim() || `${hoy.slice(0, 8)}01`
    const h = hasta?.trim() || hoy
    const detalles = [
        ...(esDiaValido(d) ? [] : [{ ruta: 'desde', mensaje: 'Fecha inválida (AAAA-MM-DD)' }]),
        ...(esDiaValido(h) ? [] : [{ ruta: 'hasta', mensaje: 'Fecha inválida (AAAA-MM-DD)' }]),
    ]
    if (detalles.length) throw new ErrorPos('VALIDACION', 'El período no es válido', detalles)
    if (d > h) throw new ErrorPos('VALIDACION', 'La fecha «desde» es posterior a «hasta»', [{ ruta: 'desde', mensaje: 'Debe ser anterior o igual a «hasta»' }])
    return { desde: d, hasta: h }
}

interface FilaArticulo {
    id: number; sku: string; nombre_comercial: string; condicion_venta: CondicionVenta; es_controlado: boolean; unidad_base: string
    folios: number; saldo: number; ultimo: Date | null
}

const SELECT_ARTICULO = `
    SELECT a.id, a.sku, a.nombre_comercial, a.condicion_venta, a.es_controlado, a.unidad_base,
           count(l.id)::int AS folios,
           coalesce((SELECT l2.saldo_articulo FROM pos.libro_controlados l2 WHERE l2.articulo_id = a.id ORDER BY l2.folio DESC LIMIT 1), 0)::int AS saldo,
           max(l.fecha) AS ultimo
    FROM pos.articulos a LEFT JOIN pos.libro_controlados l ON l.articulo_id = a.id`

function aArticulo(f: FilaArticulo): ArticuloControlado {
    return {
        id: f.id, sku: f.sku, nombre: f.nombre_comercial, condicionVenta: f.condicion_venta, esControlado: f.es_controlado,
        unidadBase: f.unidad_base, folios: f.folios, saldo: f.saldo, ultimoMovimiento: f.ultimo ? f.ultimo.toISOString() : null,
    }
}

/** Artículos con libro: los controlados hoy y los que lo fueron (tienen folios). */
export async function articulosConLibro(): Promise<ArticuloControlado[]> {
    const filas = await consultar<FilaArticulo>(
        `${SELECT_ARTICULO}
         WHERE a.es_controlado OR EXISTS (SELECT 1 FROM pos.libro_controlados x WHERE x.articulo_id = a.id)
         GROUP BY a.id ORDER BY a.nombre_comercial, a.id`
    )
    return filas.map(aArticulo)
}

async function articuloConLibro(articuloId: number): Promise<ArticuloControlado> {
    const [f] = await consultar<FilaArticulo>(`${SELECT_ARTICULO} WHERE a.id = $1 GROUP BY a.id`, [articuloId])
    if (!f) throw new ErrorPos('NO_ENCONTRADO', 'No existe el artículo')
    if (!f.es_controlado && f.folios === 0) throw new ErrorPos('NO_ENCONTRADO', 'El artículo no es controlado y no tiene libro')
    return aArticulo(f)
}

interface FilaRenglon {
    folio: number; fecha: Date; fecha_local: string; tipo: TipoLibro; lote_id: number; numero_lote: string; vencimiento: string | null
    cantidad: number; saldo_lote: number; saldo_articulo: number; venta_id: number | null; receta_numero: string | null
    prescriptor_nombre: string | null; prescriptor_registro: string | null; paciente_nombre: string | null; paciente_documento: string | null
    usuario: string; autorizado_por: string | null; observacion: string | null; hash: string
}

// Límites del período en hora de Asunción: [desde 00:00, hasta + 1 día 00:00).
const DESDE_SQL = `($2::date::timestamp AT TIME ZONE 'America/Asuncion')`
const HASTA_SQL = `(($3::date + 1)::timestamp AT TIME ZONE 'America/Asuncion')`

/** GET /api/farmacia/libro: folios del período con saldo inicial, entradas, salidas y saldo final. */
export async function consultarLibro(articuloId: number, periodo: { desde?: string | null; hasta?: string | null } = {}): Promise<LibroPeriodo> {
    const { desde, hasta } = normalizarPeriodo(periodo.desde, periodo.hasta)
    const articulo = await articuloConLibro(articuloId)
    const [inicial] = await consultar<{ saldo: number }>(
        `SELECT saldo_articulo AS saldo FROM pos.libro_controlados WHERE articulo_id = $1 AND fecha < ${DESDE_SQL}
         ORDER BY folio DESC LIMIT 1`,
        [articuloId, desde]
    )
    const filas = await consultar<FilaRenglon>(
        `SELECT l.folio, l.fecha, to_char(l.fecha AT TIME ZONE 'America/Asuncion', 'YYYY-MM-DD HH24:MI:SS') AS fecha_local,
                l.tipo, l.lote_id, l.numero_lote, to_char(l.vencimiento, 'YYYY-MM-DD') AS vencimiento, l.cantidad, l.saldo_lote,
                l.saldo_articulo, l.venta_id, l.receta_numero, l.prescriptor_nombre, l.prescriptor_registro, l.paciente_nombre,
                l.paciente_documento, u.nombre AS usuario, ua.nombre AS autorizado_por, l.observacion, l.hash
         FROM pos.libro_controlados l
         JOIN sifen.usuarios u ON u.id = l.usuario_id
         LEFT JOIN sifen.usuarios ua ON ua.id = l.autorizado_por
         WHERE l.articulo_id = $1 AND l.fecha >= ${DESDE_SQL} AND l.fecha < ${HASTA_SQL}
         ORDER BY l.folio`,
        [articuloId, desde, hasta]
    )
    const renglones: RenglonLibro[] = filas.map((f) => ({
        folio: f.folio, fecha: f.fecha.toISOString(), fechaLocal: f.fecha_local, tipo: f.tipo, tipoEtiqueta: ETIQUETA_TIPO_LIBRO[f.tipo] ?? f.tipo,
        loteId: f.lote_id, numeroLote: f.numero_lote, vencimiento: f.vencimiento,
        entrada: f.cantidad > 0 ? f.cantidad : 0, salida: f.cantidad < 0 ? -f.cantidad : 0,
        saldoLote: f.saldo_lote, saldoArticulo: f.saldo_articulo, ventaId: f.venta_id, recetaNumero: f.receta_numero,
        prescriptorNombre: f.prescriptor_nombre, prescriptorRegistro: f.prescriptor_registro, pacienteNombre: f.paciente_nombre,
        pacienteDocumento: f.paciente_documento, usuario: f.usuario, autorizadoPor: f.autorizado_por, observacion: f.observacion, hash: f.hash,
    }))
    const saldoInicial = inicial?.saldo ?? 0
    const entradas = renglones.reduce((s, r) => s + r.entrada, 0)
    const salidas = renglones.reduce((s, r) => s + r.salida, 0)
    const saldoFinal = renglones.length ? renglones[renglones.length - 1].saldoArticulo : saldoInicial
    return { articulo, desde, hasta, saldoInicial, entradas, salidas, saldoFinal, renglones }
}

// ---------- CSV ----------

export const COLUMNAS_CSV = [
    'folio', 'fecha', 'tipo', 'lote', 'vencimiento', 'entrada', 'salida', 'saldo', 'receta', 'prescriptor (registro)',
    'paciente (documento)', 'usuario', 'autorizó', 'hash',
] as const

/** Un campo de CSV con `;`: entre comillas si hace falta; un texto que empieza con = + - @ no se toma como fórmula. */
export function campoCsv(valor: string | number | null): string {
    if (valor === null) return ''
    if (typeof valor === 'number') return String(valor)
    const texto = /^[=+\-@\t\r]/.test(valor) ? `'${valor}` : valor
    return /[;"\r\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto
}

const conParentesis = (principal: string | null, extra: string | null) =>
    principal === null ? null : extra ? `${principal} (${extra})` : principal

/** CSV para Excel: BOM UTF-8, separador `;` y fin de línea CRLF. */
export function libroCsv(libro: LibroPeriodo): string {
    const lineas = [COLUMNAS_CSV.join(';')]
    for (const r of libro.renglones) {
        lineas.push([
            r.folio, r.fechaLocal, r.tipoEtiqueta, r.numeroLote, r.vencimiento, r.entrada, r.salida, r.saldoArticulo, r.recetaNumero,
            conParentesis(r.prescriptorNombre, r.prescriptorRegistro), conParentesis(r.pacienteNombre, r.pacienteDocumento),
            r.usuario, r.autorizadoPor, r.hash,
        ].map(campoCsv).join(';'))
    }
    return `\uFEFF${lineas.join('\r\n')}\r\n`
}

/** GET /api/farmacia/libro/exportar: arma el CSV y deja `libro.exportar` en la bitácora (sin datos del paciente). */
export async function exportarLibro(
    articuloId: number,
    periodo: { desde?: string | null; hasta?: string | null },
    usuarioId: number,
    ip?: string
): Promise<{ nombreArchivo: string; csv: string }> {
    const libro = await consultarLibro(articuloId, periodo)
    await registrarBitacora(pool, {
        accion: 'libro.exportar', exito: true, usuarioId, entidad: 'articulo', entidadId: String(articuloId),
        detalle: { desde: libro.desde, hasta: libro.hasta, folios: libro.renglones.length }, ip,
    })
    return { nombreArchivo: `libro-controlados-${libro.articulo.sku}-${libro.desde}-a-${libro.hasta}.csv`, csv: libroCsv(libro) }
}

// ---------- Verificación ----------

/** GET /api/farmacia/libro/verificar: pos.verificar_libro de un artículo o de todos los que tienen libro. */
export async function verificarLibro(articuloId?: number): Promise<VerificacionLibro> {
    const articulos = articuloId === undefined ? await articulosConLibro() : [await articuloConLibro(articuloId)]
    const problemas: ProblemaLibro[] = []
    for (const a of articulos) {
        const filas = await consultar<{ folio_con_problema: number | null; problema: string }>('SELECT * FROM pos.verificar_libro($1)', [a.id])
        for (const f of filas) problemas.push({ articuloId: a.id, articulo: a.nombre, folio: f.folio_con_problema, problema: f.problema })
    }
    return { integro: problemas.length === 0, articulosVerificados: articulos.length, problemas, verificadoEn: new Date().toISOString() }
}

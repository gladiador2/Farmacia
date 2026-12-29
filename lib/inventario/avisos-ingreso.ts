// Avisos que piden confirmación al ingresar mercadería. No impiden cargarla (una factura puede entrar en dos partes y un
// lote corto puede venir con descuento), pero quien la carga tiene que verlos antes de sumar el stock.
import { nivelVencimiento } from '../farmacia/vencimientos.ts'
import { consultar } from '../pos/db.ts'
import type { Ejecutor } from '../pos/db.ts'
import { contextoLotes } from './lotes.ts'

export const AVISOS_INGRESO = ['comprobante_repetido', 'lote_vencido', 'lote_por_vencer'] as const
export type TipoAvisoIngreso = (typeof AVISOS_INGRESO)[number]

export interface AvisoIngreso {
    aviso: TipoAvisoIngreso
    mensaje: string
}

export interface LoteQueEntra {
    articulo: string
    lote: string
    vencimiento: string
}

const fechaLocal = (dia: string) => dia.split('-').reverse().join('/')

/** El último ingreso del mismo proveedor con el mismo comprobante, sin mirar mayúsculas, tildes, espacios ni guiones. */
async function comprobanteRepetido(c: Ejecutor, proveedor: string, comprobante: string | null | undefined): Promise<AvisoIngreso[]> {
    const numero = (comprobante ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '')
    if (!/\d/.test(numero)) return [] // vacío, «S/N»…: no identifica un comprobante
    const [previo] = await consultar<{ id: number; cargado: string; usuario: string }>(
        `SELECT i.id, to_char(i.creado_en AT TIME ZONE 'America/Asuncion', 'DD/MM/YYYY') AS cargado, u.nombre AS usuario
         FROM pos.ingresos i JOIN sifen.usuarios u ON u.id = i.usuario_id
         WHERE pos.normalizar(btrim(i.proveedor)) = pos.normalizar(btrim($1))
           AND regexp_replace(upper(i.comprobante), '[^0-9A-Z]', '', 'g') = $2
         ORDER BY i.id DESC LIMIT 1`,
        [proveedor, numero],
        c
    )
    if (!previo) return []
    return [{
        aviso: 'comprobante_repetido',
        mensaje: `El comprobante ${comprobante} de ${proveedor} ya está cargado: ingreso N° ${previo.id} del ${previo.cargado}, por ${previo.usuario}`,
    }]
}

/** Lotes vencidos o dentro del plazo de alerta más largo (ajuste farmacia.alertasVencimientoDias). */
async function vencimientos(c: Ejecutor, lotes: readonly LoteQueEntra[]): Promise<AvisoIngreso[]> {
    if (lotes.length === 0) return []
    const ctx = await contextoLotes(c)
    const avisos: AvisoIngreso[] = []
    for (const l of lotes) {
        const { nivel, dias } = nivelVencimiento(l.vencimiento, ctx.hoy, ctx.umbrales)
        if (nivel === 'ok' || dias === null) continue
        const cual = `El lote ${l.lote} de ${l.articulo}`
        if (nivel === 'vencido') avisos.push({ aviso: 'lote_vencido', mensaje: `${cual} venció el ${fechaLocal(l.vencimiento)}` })
        else avisos.push({ aviso: 'lote_por_vencer', mensaje: `${cual} vence el ${fechaLocal(l.vencimiento)} (${dias === 0 ? 'hoy' : dias === 1 ? 'falta 1 día' : `faltan ${dias} días`})` })
    }
    return avisos
}

export async function avisosDelIngreso(
    c: Ejecutor,
    ingreso: { proveedor: string; comprobante?: string | null },
    lotes: readonly LoteQueEntra[]
): Promise<AvisoIngreso[]> {
    return [...(await comprobanteRepetido(c, ingreso.proveedor, ingreso.comprobante)), ...(await vencimientos(c, lotes))]
}

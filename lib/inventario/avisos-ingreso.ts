// Avisos que piden confirmación al ingresar mercadería. No impiden cargarla (una factura puede entrar en dos partes y un
// lote corto puede venir con descuento), pero quien la carga tiene que verlos antes de sumar el stock.
import { nivelVencimiento } from '../farmacia/vencimientos.ts'
import { fechaDia } from '../format.ts'
import { consultar } from '../pos/db.ts'
import type { Ejecutor } from '../pos/db.ts'
import { enCual, sucursalDe } from '../sucursales/alcance.ts'
import type { AlcanceSucursales } from '../sucursales/alcance.ts'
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

/**
 * El último ingreso del mismo proveedor con el mismo comprobante, sin mirar mayúsculas, tildes, espacios ni guiones. Se busca en
 * toda la empresa: es la misma factura aunque la haya recibido otra sucursal. Si está en la propia, el aviso es por ese.
 */
async function comprobanteRepetido(c: Ejecutor, proveedor: string, comprobante: string | null | undefined, alcance: AlcanceSucursales): Promise<AvisoIngreso[]> {
    const numero = (comprobante ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '')
    if (!/\d/.test(numero)) return [] // vacío, «S/N»…: no identifica un comprobante
    const sucursalId = sucursalDe(alcance)
    const [previo] = await consultar<{ id: number; sucursal_id: number; cargado: string; usuario: string }>(
        `SELECT i.id, i.sucursal_id, to_char(i.creado_en AT TIME ZONE 'America/Asuncion', 'DD/MM/YYYY') AS cargado, u.nombre AS usuario
         FROM pos.ingresos i JOIN sifen.usuarios u ON u.id = i.usuario_id
         WHERE pos.normalizar(btrim(i.proveedor)) = pos.normalizar(btrim($1))
           AND regexp_replace(upper(i.comprobante), '[^0-9A-Z]', '', 'g') = $2
         ORDER BY (i.sucursal_id = $3) DESC, i.id DESC LIMIT 1`,
        [proveedor, numero, sucursalId],
        c
    )
    if (!previo) return []
    const donde = previo.sucursal_id === sucursalId ? '' : ` ${enCual(alcance, previo.sucursal_id)}`
    // De una sucursal que no ve, solo que ya está.
    const cual = alcance.sucursales.some((s) => s.id === previo.sucursal_id) ? `: ingreso N° ${previo.id} del ${previo.cargado}, por ${previo.usuario}` : ''
    return [{ aviso: 'comprobante_repetido', mensaje: `El comprobante ${comprobante} de ${proveedor} ya está cargado${donde}${cual}` }]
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
        if (nivel === 'vencido') avisos.push({ aviso: 'lote_vencido', mensaje: `${cual} venció el ${fechaDia(l.vencimiento)}` })
        else avisos.push({ aviso: 'lote_por_vencer', mensaje: `${cual} vence el ${fechaDia(l.vencimiento)} (${dias === 0 ? 'hoy' : dias === 1 ? 'falta 1 día' : `faltan ${dias} días`})` })
    }
    return avisos
}

export async function avisosDelIngreso(
    c: Ejecutor,
    ingreso: { proveedor: string; comprobante?: string | null },
    lotes: readonly LoteQueEntra[],
    alcance: AlcanceSucursales
): Promise<AvisoIngreso[]> {
    return [...(await comprobanteRepetido(c, ingreso.proveedor, ingreso.comprobante, alcance)), ...(await vencimientos(c, lotes))]
}

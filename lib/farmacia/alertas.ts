// Alertas de vencimiento y stock bajo (SPEC 6.5), y los lotes apartados de la venta.
import { consultar, pool } from '../pos/db.ts'
import type { Ejecutor } from '../pos/db.ts'
import { contextoLotes } from '../inventario/lotes.ts'
import type { SucursalRef } from '../sucursales/alcance.ts'
import { bajaPorVencimiento, motivoNoVendible } from './fefo.ts'
import type { EstadoLote, MotivoNoVendible } from './fefo.ts'
import { nivelVencimiento } from './vencimientos.ts'

export interface LoteAlerta {
    loteId: number
    sucursal: SucursalRef
    articuloId: number
    articulo: string
    sku: string
    esControlado: boolean
    requiereCadenaFrio: boolean
    numero: string
    /** Null en un lote sin vencimiento: solo puede estar entre los apartados. */
    vencimiento: string | null
    dias: number | null
    saldo: number
    /** Lo que decidió una persona (cuarentena, bloqueo…); por sí solo no dice si se puede vender. */
    estado: EstadoLote
    /** Por qué lo apartaron; null si está disponible. */
    motivoEstado: string | null
    /** Por qué no se puede vender hoy, o null si se puede: un lote vencido sigue con el estado «disponible». */
    motivoNoVendible: MotivoNoVendible | null
    /** Ya corresponde darlo de baja por vencimiento; antes de esa fecha sale por retiro. */
    bajaPorVencimiento: boolean
}

export interface StockBajo {
    sucursal: SucursalRef
    articuloId: number
    articulo: string
    sku: string
    saldoVendible: number
    stockMinimo: number
    requiereCadenaFrio: boolean
}

export interface Alertas {
    hoy: string
    umbrales: readonly [number, number, number]
    vencidos: LoteAlerta[]
    criticos: LoteAlerta[]
    alertas: LoteAlerta[]
    avisos: LoteAlerta[]
    /** En cuarentena, bloqueados o retirados que todavía tienen saldo, venzan cuando venzan: esperan una decisión. */
    apartados: LoteAlerta[]
    stockBajo: StockBajo[]
}

/** Lo que hay que atender en esas sucursales. El stock mínimo es uno por producto y se compara con el de cada una. */
export async function obtenerAlertas(sucursales: readonly number[], ejecutor: Ejecutor = pool, ahora: Date = new Date()): Promise<Alertas> {
    const ctx = await contextoLotes(ejecutor, ahora)
    const lotes = await consultar<{
        id: number; articulo_id: number; articulo: string; sku: string; es_controlado: boolean; requiere_cadena_frio: boolean
        numero: string; vencimiento: string | null; saldo: number; estado: EstadoLote; motivo_estado: string | null; recibido_en: Date
        sucursal_id: number; sucursal: string
    }>(
        `SELECT l.id, l.articulo_id, a.nombre_comercial AS articulo, a.sku, a.es_controlado, a.requiere_cadena_frio, l.numero,
                to_char(l.vencimiento, 'YYYY-MM-DD') AS vencimiento, l.saldo, l.estado, l.motivo_estado, l.recibido_en,
                l.sucursal_id, s.nombre AS sucursal
         FROM pos.lotes l JOIN pos.articulos a ON a.id = l.articulo_id JOIN pos.sucursales s ON s.id = l.sucursal_id
         WHERE l.sucursal_id = ANY($3::int[]) AND l.saldo > 0 AND (l.vencimiento <= $1::date + $2::int OR l.estado <> 'disponible')
         ORDER BY l.vencimiento, l.id`,
        [ctx.hoy, ctx.umbrales[0], [...sucursales]],
        ejecutor
    )
    const r: Alertas = { hoy: ctx.hoy, umbrales: ctx.umbrales, vencidos: [], criticos: [], alertas: [], avisos: [], apartados: [], stockBajo: [] }
    for (const l of lotes) {
        const { nivel, dias } = nivelVencimiento(l.vencimiento, ctx.hoy, ctx.umbrales)
        const item: LoteAlerta = {
            loteId: l.id, sucursal: { id: l.sucursal_id, nombre: l.sucursal }, articuloId: l.articulo_id, articulo: l.articulo, sku: l.sku, esControlado: l.es_controlado,
            requiereCadenaFrio: l.requiere_cadena_frio, numero: l.numero, vencimiento: l.vencimiento, dias, saldo: l.saldo, estado: l.estado,
            motivoEstado: l.motivo_estado,
            motivoNoVendible: motivoNoVendible({ ...l, recibidoEn: l.recibido_en.toISOString() }, ctx),
            bajaPorVencimiento: bajaPorVencimiento(l.vencimiento, ctx),
        }
        if (l.estado !== 'disponible') r.apartados.push(item)
        if (nivel === 'vencido') r.vencidos.push(item)
        else if (nivel === 'critico') r.criticos.push(item)
        else if (nivel === 'alerta') r.alertas.push(item)
        else if (nivel === 'aviso') r.avisos.push(item)
    }
    // Una sucursal cerrada no repone: todo le faltaría.
    const bajos = await consultar<{ id: number; nombre_comercial: string; sku: string; saldo_vendible: number; stock_minimo: number; requiere_cadena_frio: boolean; sucursal_id: number; sucursal: string }>(
        `SELECT a.id, a.nombre_comercial, a.sku, s.saldo_vendible, a.stock_minimo, a.requiere_cadena_frio, s.sucursal_id, x.nombre AS sucursal
         FROM pos.articulos a JOIN pos.v_stock_sucursales s ON s.articulo_id = a.id JOIN pos.sucursales x ON x.id = s.sucursal_id
         WHERE s.sucursal_id = ANY($1::int[]) AND x.activa AND a.activo AND s.saldo_vendible < a.stock_minimo
         ORDER BY a.nombre_comercial, s.sucursal_id`,
        [[...sucursales]],
        ejecutor
    )
    r.stockBajo = bajos.map((b) => ({ sucursal: { id: b.sucursal_id, nombre: b.sucursal }, articuloId: b.id, articulo: b.nombre_comercial, sku: b.sku, saldoVendible: b.saldo_vendible, stockMinimo: b.stock_minimo, requiereCadenaFrio: b.requiere_cadena_frio }))
    return r
}

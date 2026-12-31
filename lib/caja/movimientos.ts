// Movimientos de caja: todo lo que cambia lo que tiene que haber en una caja. Las ventas, las anulaciones y las devoluciones
// los anotan en su propia transacción: la operación y su plata quedan registradas juntas, o ninguna.
import type { PoolClient } from 'pg'
import { consultar, pool } from '../pos/db.ts'
import type { Ejecutor } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import type { ImporteMedio, MedioCaja, TipoMovimientoCaja } from '../pos-types.ts'
import { porDevolver, reintegroDe } from './reintegro.ts'
import type { ModoReintegro } from './reintegro.ts'

export interface CajaAbierta {
    cajaId: number
    arqueoId: number
}

/**
 * El arqueo en curso de la caja, o null si está cerrada. Hasta el fin de la transacción la caja no se puede abrir ni cerrar
 * (eso pide FOR UPDATE), pero las demás operaciones siguen. Se traba en una sentencia y se lee en otra: si hubo que esperar
 * un cierre, la segunda ya lo ve.
 */
async function arqueoEnCurso(c: PoolClient, cajaId: number): Promise<number | null> {
    // sucursal: la de esa caja, que eligió quien llama
    await consultar('SELECT id FROM pos.cajas WHERE id = $1 FOR KEY SHARE', [cajaId], c)
    // sucursal: la de esa caja, que eligió quien llama
    const [a] = await consultar<{ id: number }>('SELECT id FROM pos.arqueos WHERE caja_id = $1 AND cerrado_en IS NULL', [cajaId], c)
    return a?.id ?? null
}

export const cajaCerrada = (caja: { id: number; nombre: string }) =>
    new ErrorPos('CAJA_CERRADA', `«${caja.nombre}» está cerrada: abrila para seguir`, [{ cajaId: caja.id, caja: caja.nombre }])

/** La caja de esa sucursal donde se hace la operación, que tiene que estar abierta. Con una sola activa no hace falta decir cuál. */
export async function exigirCajaAbierta(c: PoolClient, cajaId: number | undefined, sucursalId: number): Promise<CajaAbierta> {
    const cajas = await consultar<{ id: number; nombre: string }>('SELECT id, nombre FROM pos.cajas WHERE sucursal_id = $1 AND activa AND ($2::int IS NULL OR id = $2) ORDER BY id', [sucursalId, cajaId ?? null], c)
    if (cajas.length !== 1) {
        const mensaje = cajaId === undefined ? 'Hay más de una caja: elegí en cuál estás trabajando' : 'Esa caja no existe o está desactivada: elegí otra'
        throw new ErrorPos('VALIDACION', mensaje, [{ ruta: 'cajaId', mensaje }])
    }
    const arqueoId = await arqueoEnCurso(c, cajas[0].id)
    if (arqueoId === null) throw cajaCerrada(cajas[0])
    return { cajaId: cajas[0].id, arqueoId }
}

interface Anotacion {
    caja: { cajaId: number; arqueoId: number | null }
    tipo: Extract<TipoMovimientoCaja, 'venta' | 'anulacion' | 'devolucion'>
    /** En positivo: el signo lo pone el tipo. */
    importes: readonly ImporteMedio[]
    ventaId: number
    devolucionId?: number
    usuarioId: number
}

async function anotar(c: PoolClient, a: Anotacion): Promise<void> {
    for (const i of a.importes) {
        await consultar(
            `INSERT INTO pos.movimientos_caja (sucursal_id, caja_id, arqueo_id, tipo, medio, monto, venta_id, devolucion_id, usuario_id)
             SELECT k.sucursal_id, k.id, $2, $3, $4, $5, $6, $7, $8 FROM pos.cajas k WHERE k.id = $1`,
            [a.caja.cajaId, a.caja.arqueoId, a.tipo, i.medio, a.tipo === 'venta' ? i.monto : -i.monto, a.ventaId, a.devolucionId ?? null, a.usuarioId],
            c
        )
    }
}

export async function anotarVenta(c: PoolClient, caja: CajaAbierta, ventaId: number, pagos: readonly { tipo: MedioCaja; monto: number }[], usuarioId: number): Promise<void> {
    await anotar(c, { caja, tipo: 'venta', importes: porDevolver(pagos.map((p) => ({ medio: p.tipo, monto: p.monto })), []), ventaId, usuarioId })
}

/** Lo que falta devolverle al cliente de esta venta, por medio de pago: lo que pagó menos sus devoluciones confirmadas. */
export async function porDevolverDeVenta(ventaId: number, c: Ejecutor = pool): Promise<ImporteMedio[]> {
    const pagos = await consultar<ImporteMedio>('SELECT tipo AS medio, monto FROM pos.venta_pagos WHERE venta_id = $1 ORDER BY id', [ventaId], c)
    // De las devoluciones de antes de las cajas se sabe el importe, pero no el medio.
    const devueltos = await consultar<{ medio: MedioCaja | null; monto: number }>(
        // sucursal: las devoluciones de esa venta
        `SELECT m.medio, coalesce(-m.monto, d.total) AS monto
         FROM pos.devoluciones d LEFT JOIN pos.movimientos_caja m ON m.devolucion_id = d.id
         WHERE d.venta_id = $1 AND d.estado = 'confirmada' ORDER BY d.id, m.id`,
        [ventaId],
        c
    )
    return porDevolver(pagos, devueltos)
}

/**
 * De qué caja sale la plata al confirmar una anulación o una devolución: la que se pidió o, si se confirmó sola (la factura
 * se canceló en SIFEN), la de la venta. Siempre una de la sucursal que vendió, aunque esa sucursal ya haya cerrado. Si la caja
 * está cerrada, el movimiento espera su próximo arqueo.
 */
async function cajaDeLaPlata(c: PoolClient, pedida: number | null, ventaId: number): Promise<{ cajaId: number; arqueoId: number | null }> {
    const [caja] = await consultar<{ id: number }>(
        `SELECT k.id FROM pos.cajas k WHERE k.sucursal_id = (SELECT v.sucursal_id FROM pos.ventas v WHERE v.id = $2)
         ORDER BY k.activa DESC, coalesce(k.id = $1, false) DESC,
             EXISTS (SELECT 1 FROM pos.movimientos_caja m WHERE m.venta_id = $2 AND m.tipo = 'venta' AND m.caja_id = k.id) DESC, k.id
         LIMIT 1`,
        [pedida, ventaId],
        c
    )
    return { cajaId: caja.id, arqueoId: await arqueoEnCurso(c, caja.id) }
}

/** Saca de la caja lo que falta devolver de una venta que se acaba de anular. */
export async function anotarAnulacion(c: PoolClient, ventaId: number, usuarioId: number): Promise<void> {
    // sucursal: por id, la venta que se está anulando
    const [v] = await consultar<{ caja_id: number | null; reintegro: ModoReintegro | null }>('SELECT anulacion_caja_id AS caja_id, anulacion_reintegro AS reintegro FROM pos.ventas WHERE id = $1', [ventaId], c)
    const quedan = await porDevolverDeVenta(ventaId, c)
    const importes = reintegroDe(quedan, quedan.reduce((s, i) => s + i.monto, 0), v.reintegro ?? 'mismo')
    await anotar(c, { caja: await cajaDeLaPlata(c, v.caja_id, ventaId), tipo: 'anulacion', importes, ventaId, usuarioId })
}

/** Saca de la caja el importe de una devolución. Se llama antes de confirmarla: después, ella misma ya cuenta como devuelta. */
export async function anotarDevolucion(c: PoolClient, devolucionId: number, usuarioId: number): Promise<void> {
    // sucursal: por id, la devolución que se está confirmando
    const [d] = await consultar<{ venta_id: number; total: number; caja_id: number | null; reintegro: ModoReintegro | null }>('SELECT venta_id, total, caja_id, reintegro FROM pos.devoluciones WHERE id = $1', [devolucionId], c)
    const importes = reintegroDe(await porDevolverDeVenta(d.venta_id, c), d.total, d.reintegro ?? 'mismo')
    await anotar(c, { caja: await cajaDeLaPlata(c, d.caja_id, d.venta_id), tipo: 'devolucion', importes, ventaId: d.venta_id, devolucionId, usuarioId })
}

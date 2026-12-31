// Devoluciones con nota de crédito (SPEC 5.5): saga idempotente A (borrador) → B (nota de crédito) → C (stock al mismo lote).
// Sin factura, A y C van en una sola transacción. POST /api/devoluciones/{id}/reintentar repite B y C.
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { anotarDevolucion, exigirCajaAbierta } from '../caja/movimientos.ts'
import { MODOS_REINTEGRO } from '../caja/reintegro.ts'
import { bloquearArticulosYLotes, registrarMovimiento } from '../inventario/movimientos.ts'
import { registrarBitacora } from '../pos/bitacora.ts'
import { consultar, enTransaccion, pool } from '../pos/db.ts'
import { ErrorPos, traducirErrorPg } from '../pos/errores.ts'
import { bloquearClave, hashDePedido } from '../pos/idempotencia.ts'
import type { DevolucionResumen } from '../pos-types.ts'
import { ErrorApi } from '../sifen/domain/errores.ts'
import { esquemaClienteMinimo } from '../sifen/domain/esquemas.ts'
import { emitirNotaCredito, nominarFactura, redondeoActivo, resumenDocumento } from '../sifen/pos-puente.ts'
import { exigirActual } from '../sucursales/alcance.ts'
import type { ActorPos } from '../sucursales/alcance.ts'
import { emisionDe } from '../sucursales/sucursales.ts'
import { NO_EXISTE_VENTA } from './consultas.ts'
import { redondeoDe } from './redondeo.ts'

const NO_EXISTE = 'No existe la devolución'

export const esquemaDevolucion = z
    .object({
        /** La genera la pantalla para cada devolución: repetir el mismo pedido porque se cortó la respuesta no devuelve dos veces. */
        idempotencia: z.uuid('idempotencia debe ser un UUID').optional(),
        items: z.array(z.object({ ventaItemId: z.number().int().positive(), cantidad: z.number().int().min(1).max(10_000) }).strict()).min(1, 'Indique qué se devuelve').max(200),
        motivoSifen: z.number().int().min(1).max(8),
        motivo: z.string().trim().min(5, 'Motivo: de 5 a 500 caracteres').max(500),
        cliente: esquemaClienteMinimo.optional(),
        /** De qué caja sale la plata. Hace falta solo si hay más de una activa. */
        cajaId: z.number().int().positive().optional(),
        /** Cómo se devuelve: como se pagó (si no se indica) o todo en efectivo. */
        reintegro: z.enum(MODOS_REINTEGRO).optional(),
    })
    .strict()
export type DevolucionEntrada = z.input<typeof esquemaDevolucion>

export interface ResultadoDevolucion extends DevolucionResumen {
    /** Era un reintento con la misma clave: la devolución ya estaba registrada. */
    yaExistia: boolean
}

function lanzar(e: unknown): never {
    if (e instanceof ErrorPos || e instanceof ErrorApi) throw e
    throw traducirErrorPg(e)
}

async function resumen(id: number, c?: PoolClient): Promise<DevolucionResumen> {
    const [d] = await consultar<{ id: number; estado: DevolucionResumen['estado']; motivo: string; total: number; creada_en: Date; documento_nc_id: number | null; error: string | null }>(
        // sucursal: por id, y ya se comprobó la de su venta
        'SELECT id, estado, motivo, total, creada_en, documento_nc_id, error FROM pos.devoluciones WHERE id = $1',
        [id],
        c
    )
    if (!d) throw new ErrorPos('NO_ENCONTRADO', NO_EXISTE)
    return { id: d.id, estado: d.estado, motivo: d.motivo, total: d.total, creadaEn: d.creada_en.toISOString(), documentoNcId: d.documento_nc_id, error: d.error }
}

/** C: mueve el stock al mismo lote de cada línea, saca la plata de la caja y confirma. Idempotente (si ya está confirmada, no hace nada). */
async function confirmar(c: PoolClient, devolucionId: number, usuarioId: number, documentoNcId: number | null): Promise<void> {
    // El stock vuelve a su lote, y la plata sale de una caja de la que vendió.
    const [d] = await consultar<{ estado: string; venta_id: number; sucursal_id: number }>('SELECT estado, venta_id, sucursal_id FROM pos.devoluciones WHERE id = $1 FOR UPDATE', [devolucionId], c)
    if (!d || d.estado !== 'borrador') return
    const items = await consultar<{
        id: number; cantidad_base: number; articulo_id: number; lote_id: number; movimiento_id: number; es_controlado: boolean; receta_id: number | null
        receta_numero: string | null; prescriptor_nombre: string | null; prescriptor_registro: string | null; paciente_nombre: string | null; paciente_documento: string | null
    }>(
        `SELECT di.id, di.cantidad_base, vi.articulo_id, vi.lote_id, vi.movimiento_id, vi.es_controlado, vi.receta_id, r.numero AS receta_numero,
                r.prescriptor_nombre, r.prescriptor_registro, r.paciente_nombre, r.paciente_documento
         FROM pos.devolucion_items di JOIN pos.venta_items vi ON vi.id = di.venta_item_id LEFT JOIN pos.recetas r ON r.id = vi.receta_id
         WHERE di.devolucion_id = $1 ORDER BY vi.articulo_id, vi.lote_id, di.id`,
        [devolucionId],
        c
    )
    await bloquearArticulosYLotes(c, items.map((i) => i.articulo_id), items.map((i) => i.lote_id))
    for (const i of items) {
        // Vuelve al mismo lote aunque hoy esté vencido o en cuarentena: sigue sin ser vendible.
        const movimientoId = await registrarMovimiento(c, 'devolucion_venta', i.lote_id, i.cantidad_base, usuarioId, {
            ventaId: d.venta_id,
            devolucionId,
            revierteId: i.movimiento_id,
            libro: i.es_controlado
                ? {
                      recetaId: i.receta_id, recetaNumero: i.receta_numero, prescriptorNombre: i.prescriptor_nombre, prescriptorRegistro: i.prescriptor_registro,
                      pacienteNombre: i.paciente_nombre, pacienteDocumento: i.paciente_documento, observacion: 'Devolución',
                  }
                : undefined,
        })
        await consultar('UPDATE pos.devolucion_items SET movimiento_id = $2 WHERE id = $1', [i.id, movimientoId], c)
    }
    await anotarDevolucion(c, devolucionId, usuarioId)
    // sucursal: por id
    await consultar("UPDATE pos.devoluciones SET estado = 'confirmada', confirmada_en = now(), documento_nc_id = $2, error = NULL WHERE id = $1", [devolucionId, documentoNcId], c)
    await registrarBitacora(c, { accion: 'devolucion.confirmar', exito: true, sucursalId: d.sucursal_id, usuarioId, entidad: 'devolucion', entidadId: String(devolucionId), detalle: { documentoNcId } })
}

/** B: nota de crédito por el puente (idempotente por la referencia D-<id>), con el establecimiento de la sucursal que vendió. */
async function emitirNc(devolucionId: number, usuarioId: number): Promise<number> {
    const [d] = await consultar<{ referencia_sifen: string; motivo_sifen: number; motivo: string; documento_id: number; sucursal_id: number }>(
        'SELECT d.referencia_sifen, d.motivo_sifen, d.motivo, d.sucursal_id, v.documento_id FROM pos.devoluciones d JOIN pos.ventas v ON v.id = d.venta_id WHERE d.id = $1',
        [devolucionId]
    )
    // Un renglón por código y precio cobrado: el mismo producto puede estar en dos líneas (dos lotes) y solo una con
    // descuento. Sin el precio, el motor acredita el mayor de la factura.
    const items = await consultar<{ codigo: string; precioUnitario: number; cantidad: number }>(
        `SELECT vi.codigo_item AS codigo, vi.precio_unitario - vi.descuento AS "precioUnitario", sum(di.cantidad)::int AS cantidad
         FROM pos.devolucion_items di JOIN pos.venta_items vi ON vi.id = di.venta_item_id
         WHERE di.devolucion_id = $1 GROUP BY 1, 2 ORDER BY 1, 2 DESC`,
        [devolucionId]
    )
    const nota = { referencia: d.referencia_sifen, motivo: d.motivo_sifen, items, observacion: d.motivo.slice(0, 3000) }
    try {
        const r = await emitirNotaCredito(d.documento_id, nota, { usuarioId, tokenId: null }, await emisionDe(pool, d.sucursal_id))
        return r.documentoId
    } catch (e) {
        // Un error de validación no se arregla reintentando: la devolución queda fallida (sus unidades vuelven a estar disponibles).
        if (e instanceof ErrorApi && (e.codigo === 'VALIDACION' || e.codigo === 'VALIDACION_SIFEN' || e.codigo === 'ESTADO_NO_PERMITE')) {
            // sucursal: por id
            await consultar("UPDATE pos.devoluciones SET estado = 'fallida', error = $2 WHERE id = $1 AND estado = 'borrador'", [devolucionId, e.message.slice(0, 500)])
        } else {
            // sucursal: por id
            await consultar("UPDATE pos.devoluciones SET error = $2 WHERE id = $1 AND estado = 'borrador'", [devolucionId, (e instanceof Error ? e.message : String(e)).slice(0, 500)])
        }
        throw e
    }
}

/** La devolución que ya se registró con esa clave, o null. Con otros datos no es un reintento → CONFLICTO. */
async function devolucionRegistrada(c: PoolClient, idempotencia: string, hash: string): Promise<number | null> {
    // sucursal: la clave es de una sola devolución en toda la empresa
    const [previa] = await consultar<{ id: number; hash_pedido: string }>("SELECT id, hash_pedido FROM pos.devoluciones WHERE idempotencia = $1 AND estado <> 'fallida'", [idempotencia], c)
    if (!previa) return null
    if (previa.hash_pedido !== hash) {
        throw new ErrorPos('CONFLICTO', `La devolución ya quedó registrada con el N° ${previa.id}, antes de los últimos cambios. Cerrá esta ventana y revisala en la venta.`, [{ devolucionId: previa.id }])
    }
    return previa.id
}

/** POST /api/ventas/{id}/devoluciones, desde la sucursal que vendió */
export async function crearDevolucion(ventaId: number, datos: unknown, { usuarioId, alcance }: ActorPos): Promise<ResultadoDevolucion> {
    const r = esquemaDevolucion.safeParse(datos)
    if (!r.success) throw new ErrorPos('VALIDACION', r.error.issues.map((i) => i.message).join('; '), r.error.issues.map((i) => ({ ruta: i.path.join('.'), mensaje: i.message })))
    const d = r.data
    const pedidos = new Map<number, number>()
    for (const it of d.items) pedidos.set(it.ventaItemId, (pedidos.get(it.ventaItemId) ?? 0) + it.cantidad)
    const { idempotencia } = d
    const hash = idempotencia
        ? hashDePedido({ ventaId, items: [...pedidos].sort((a, b) => a[0] - b[0]), motivoSifen: d.motivoSifen, motivo: d.motivo, cliente: d.cliente, cajaId: d.cajaId, reintegro: d.reintegro })
        : null

    const [venta] = await consultar<{ documento_id: number | null; sucursal_id: number }>('SELECT documento_id, sucursal_id FROM pos.ventas WHERE id = $1', [ventaId])
    if (!venta) throw new ErrorPos('NO_ENCONTRADO', NO_EXISTE_VENTA)
    exigirActual(alcance, venta.sucursal_id, NO_EXISTE_VENTA)
    // Antes de crear nada: SIFEN no acepta una nota de crédito a un receptor innominado.
    let nominar = false
    if (venta.documento_id !== null) {
        const doc = await resumenDocumento(venta.documento_id)
        if (doc.receptorTipo === 'innominado') {
            if (!d.cliente) {
                throw new ErrorPos('VALIDACION', 'La factura es innominada: indique el cliente (RUC o documento y nombre) para la nota de crédito', [{ ruta: 'cliente', mensaje: 'Obligatorio' }])
            }
            nominar = true
        }
    }

    let devolucionId: number
    let yaExistia: boolean
    try {
        ;({ devolucionId, yaExistia } = await enTransaccion(async (c) => {
            if (idempotencia && hash) {
                await bloquearClave(c, idempotencia)
                const previa = await devolucionRegistrada(c, idempotencia, hash)
                if (previa !== null) return { devolucionId: previa, yaExistia: true }
            }
            // A: valida contra lo vendido menos lo devuelto (borradores y confirmadas) con la venta bloqueada.
            // sucursal: por id, y ya se comprobó
            const [v] = await consultar<{ estado: string; documento_id: number | null }>('SELECT estado, documento_id FROM pos.ventas WHERE id = $1 FOR UPDATE', [ventaId], c)
            if (v.estado !== 'confirmada') throw new ErrorPos('ESTADO_NO_PERMITE', v.estado === 'anulada' ? 'La venta está anulada' : 'La venta se está anulando')
            const caja = await exigirCajaAbierta(c, d.cajaId, venta.sucursal_id)
            const items = await consultar<{ id: number; cantidad: number; factor: number; precio_unitario: number; descuento: number; devuelto: number }>(
                // sucursal: los de la venta, que ya se comprobó
                `SELECT vi.id, vi.cantidad, vi.factor, vi.precio_unitario, vi.descuento,
                        coalesce((SELECT sum(di.cantidad) FROM pos.devolucion_items di JOIN pos.devoluciones dv ON dv.id = di.devolucion_id
                                  WHERE di.venta_item_id = vi.id AND dv.estado IN ('borrador', 'confirmada')), 0)::int AS devuelto
                 FROM pos.venta_items vi WHERE vi.venta_id = $1 ORDER BY vi.id FOR UPDATE`,
                [ventaId],
                c
            )
            const porId = new Map(items.map((i) => [i.id, i]))
            let suma = 0
            for (const [ventaItemId, cantidad] of pedidos) {
                const it = porId.get(ventaItemId)
                if (!it) throw new ErrorPos('VALIDACION', `El ítem ${ventaItemId} no es de esta venta`, [{ ruta: 'items', mensaje: 'Ítem ajeno' }])
                const queda = it.cantidad - it.devuelto
                if (cantidad > queda) throw new ErrorPos('VALIDACION', `Se quieren devolver ${cantidad} y quedan ${queda} por devolver en ese ítem`, [{ ruta: 'items', ventaItemId, queda }])
                suma += (it.precio_unitario - it.descuento) * cantidad
            }
            // Lo que se le devuelve al cliente es el total de la nota de crédito, que también se redondea.
            const total = suma - redondeoDe(suma, await redondeoActivo(c))
            const [nueva] = await consultar<{ id: number }>(
                `INSERT INTO pos.devoluciones (sucursal_id, venta_id, motivo_sifen, motivo, total, usuario_id, idempotencia, hash_pedido, caja_id, reintegro)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
                [venta.sucursal_id, ventaId, d.motivoSifen, d.motivo, total, usuarioId, idempotencia ?? null, hash, caja.cajaId, d.reintegro ?? 'mismo'],
                c
            )
            // sucursal: por id, la recién creada
            await consultar('UPDATE pos.devoluciones SET referencia_sifen = $2 WHERE id = $1', [nueva.id, `D-${nueva.id}`], c)
            for (const [ventaItemId, cantidad] of pedidos) {
                const it = porId.get(ventaItemId) as { factor: number }
                await consultar('INSERT INTO pos.devolucion_items (devolucion_id, venta_item_id, cantidad, cantidad_base) VALUES ($1, $2, $3, $4)', [nueva.id, ventaItemId, cantidad, cantidad * it.factor], c)
            }
            await registrarBitacora(c, { accion: 'devolucion.crear', exito: true, sucursalId: venta.sucursal_id, usuarioId, entidad: 'devolucion', entidadId: String(nueva.id), detalle: { ventaId, total, motivo: d.motivo } })
            // Sin factura: C en la misma transacción.
            if (v.documento_id === null) await confirmar(c, nueva.id, usuarioId, null)
            return { devolucionId: nueva.id, yaExistia: false }
        }))
    } catch (e) {
        return lanzar(e)
    }
    // Un reintento de una devolución que quedó en curso sigue de largo: completa la nota de crédito y el stock que faltan.
    const actual = await resumen(devolucionId)
    if (actual.estado !== 'borrador' || venta.documento_id === null) return { ...actual, yaExistia }
    if (nominar && d.cliente) {
        try {
            await nominarFactura(venta.documento_id, d.cliente, `Nominación para la devolución D-${devolucionId}`, { usuarioId, tokenId: null })
        } catch (e) {
            // sucursal: por id
            await consultar("UPDATE pos.devoluciones SET error = $2 WHERE id = $1 AND estado = 'borrador'", [devolucionId, (e instanceof Error ? e.message : String(e)).slice(0, 500)])
            return lanzar(e)
        }
    }
    return { ...(await completar(devolucionId, usuarioId)), yaExistia }
}

async function completar(devolucionId: number, usuarioId: number): Promise<DevolucionResumen> {
    const ncId = await emitirNc(devolucionId, usuarioId).catch(lanzar)
    await enTransaccion((c) => confirmar(c, devolucionId, usuarioId, ncId)).catch(lanzar)
    return resumen(devolucionId)
}

/** POST /api/devoluciones/{id}/reintentar, desde la sucursal que vendió: repite B y C de una devolución en borrador. */
export async function reintentarDevolucion(devolucionId: number, { usuarioId, alcance }: ActorPos): Promise<DevolucionResumen> {
    const [d] = await consultar<{ estado: string; documento_id: number | null; sucursal_id: number }>(
        'SELECT d.estado, d.sucursal_id, v.documento_id FROM pos.devoluciones d JOIN pos.ventas v ON v.id = d.venta_id WHERE d.id = $1',
        [devolucionId]
    )
    if (!d) throw new ErrorPos('NO_ENCONTRADO', NO_EXISTE)
    exigirActual(alcance, d.sucursal_id, NO_EXISTE)
    if (d.estado === 'confirmada') return resumen(devolucionId)
    if (d.estado === 'fallida') throw new ErrorPos('ESTADO_NO_PERMITE', 'La devolución falló: registre una nueva')
    if (d.documento_id === null) {
        await enTransaccion((c) => confirmar(c, devolucionId, usuarioId, null)).catch(lanzar)
        return resumen(devolucionId)
    }
    return completar(devolucionId, usuarioId)
}

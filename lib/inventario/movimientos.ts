// Movimientos de stock (SPEC 4.5, 5.4). Todo cambio de saldo pasa por pos.registrar_movimiento.
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { consultar, enTransaccion, pool } from '../pos/db.ts'
import type { Ejecutor } from '../pos/db.ts'
import { ErrorPos, traducirErrorPg } from '../pos/errores.ts'
import { registrarBitacora } from '../pos/bitacora.ts'
import type { Permiso } from '../auth/catalogo-permisos.ts'

export type TipoMovimiento =
    | 'apertura' | 'ingreso_compra' | 'venta' | 'anulacion_venta' | 'devolucion_venta'
    | 'ajuste_positivo' | 'ajuste_negativo' | 'baja_vencimiento' | 'baja_retiro'

export interface DatosLibro {
    recetaId?: number | null
    recetaNumero?: string | null
    prescriptorNombre?: string | null
    prescriptorRegistro?: string | null
    pacienteNombre?: string | null
    pacienteDocumento?: string | null
    autorizadoPor?: number | null
    observacion?: string | null
}

export interface DatosMovimiento {
    ventaId?: number
    devolucionId?: number
    ingresoId?: number
    revierteId?: number
    motivo?: string
    costoUnitario?: number
    libro?: DatosLibro
}

/** La única forma de mover stock desde el código: llama a pos.registrar_movimiento. */
export async function registrarMovimiento(
    c: Ejecutor,
    tipo: TipoMovimiento,
    loteId: number,
    cantidad: number,
    usuarioId: number | null,
    datos: DatosMovimiento = {}
): Promise<number> {
    const [fila] = await consultar<{ id: number }>('SELECT pos.registrar_movimiento($1, $2, $3, $4, $5::jsonb) AS id', [tipo, loteId, cantidad, usuarioId, JSON.stringify(datos)], c)
    return fila.id
}

/** Orden de bloqueo único (5.4): primero los artículos por id, después los lotes por id. */
export async function bloquearArticulosYLotes(c: PoolClient, articuloIds: readonly number[], loteIds: readonly number[]): Promise<void> {
    const arts = [...new Set(articuloIds)].sort((a, b) => a - b)
    const lots = [...new Set(loteIds)].sort((a, b) => a - b)
    if (arts.length) await c.query('SELECT id FROM pos.articulos WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE', [arts])
    if (lots.length) await c.query('SELECT id FROM pos.lotes WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE', [lots])
}

function lanzar(e: unknown): never {
    if (e instanceof ErrorPos) throw e
    throw traducirErrorPg(e)
}

// ---------- Ingreso de mercadería ----------

const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha AAAA-MM-DD')

export const esquemaIngreso = z.object({
    proveedor: z.string().trim().min(1).max(120),
    comprobante: z.string().trim().max(60).nullish(),
    observacion: z.string().trim().max(300).nullish(),
    items: z
        .array(
            z.object({
                articuloId: z.number().int().positive(),
                presentacionId: z.number().int().positive(),
                cantidad: z.number().int().positive(),
                lote: z.string().trim().regex(/^[A-Za-z0-9./_-]{1,40}$/, 'Número de lote inválido').nullish(),
                vencimiento: fecha.nullish(),
                costoUnitario: z.number().min(0).default(0),
            })
        )
        .min(1, 'Indique al menos un ítem'),
})
export type IngresoEntrada = z.input<typeof esquemaIngreso>

function validar<T>(esquema: z.ZodType<T>, datos: unknown): T {
    const r = esquema.safeParse(datos)
    if (!r.success) {
        throw new ErrorPos('VALIDACION', r.error.issues.map((i) => i.message).join('; '), r.error.issues.map((i) => ({ ruta: i.path.join('.'), mensaje: i.message })))
    }
    return r.data
}

export interface ResultadoIngreso {
    ingresoId: number
    movimientos: { articuloId: number; loteId: number; movimientoId: number; unidadesBase: number }[]
}

/** Ingreso de compra: crea el lote o suma al existente (el vencimiento debe coincidir). Movimiento `ingreso_compra`. */
export async function ingresarMercaderia(datos: IngresoEntrada, usuarioId: number): Promise<ResultadoIngreso> {
    const d = validar(esquemaIngreso, datos)
    try {
        return await enTransaccion(async (c) => {
            const articuloIds = [...new Set(d.items.map((i) => i.articuloId))]
            await bloquearArticulosYLotes(c, articuloIds, [])
            const articulos = await consultar<{ id: number; controla_lote: boolean; activo: boolean }>(
                'SELECT id, controla_lote, activo FROM pos.articulos WHERE id = ANY($1::int[])',
                [articuloIds],
                c
            )
            const porArticulo = new Map(articulos.map((a) => [a.id, a]))
            const presentaciones = await consultar<{ id: number; articulo_id: number; factor: number }>(
                'SELECT id, articulo_id, factor FROM pos.presentaciones WHERE id = ANY($1::int[])',
                [d.items.map((i) => i.presentacionId)],
                c
            )
            const porPresentacion = new Map(presentaciones.map((p) => [p.id, p]))
            const [ingreso] = await consultar<{ id: number }>(
                'INSERT INTO pos.ingresos (proveedor, comprobante, usuario_id, observacion) VALUES ($1, $2, $3, $4) RETURNING id',
                [d.proveedor, d.comprobante ?? null, usuarioId, d.observacion ?? null],
                c
            )
            const planes: { articuloId: number; loteId: number; unidadesBase: number; costoBase: number }[] = []
            for (const [i, item] of d.items.entries()) {
                const art = porArticulo.get(item.articuloId)
                if (!art) throw new ErrorPos('VALIDACION', `Ítem ${i + 1}: no existe el artículo ${item.articuloId}`)
                const pres = porPresentacion.get(item.presentacionId)
                if (!pres || pres.articulo_id !== item.articuloId) throw new ErrorPos('VALIDACION', `Ítem ${i + 1}: la presentación no es del artículo`)
                let loteId: number
                if (!art.controla_lote) {
                    const [g] = await consultar<{ id: number }>('SELECT id FROM pos.lotes WHERE articulo_id = $1 AND es_generico', [art.id], c)
                    if (!g) throw new ErrorPos('INTERNO', `El artículo ${art.id} no tiene lote genérico`)
                    loteId = g.id
                } else {
                    if (!item.lote || !item.vencimiento) throw new ErrorPos('VALIDACION', `Ítem ${i + 1}: el artículo controla lote: indique número y vencimiento`)
                    const [existente] = await consultar<{ id: number; vencimiento: string | null }>(
                        "SELECT id, to_char(vencimiento, 'YYYY-MM-DD') AS vencimiento FROM pos.lotes WHERE articulo_id = $1 AND numero = $2",
                        [art.id, item.lote],
                        c
                    )
                    if (existente) {
                        if (existente.vencimiento !== item.vencimiento) {
                            throw new ErrorPos('VALIDACION', `Ítem ${i + 1}: el lote ${item.lote} ya existe con vencimiento ${existente.vencimiento ?? 'sin fecha'}`)
                        }
                        loteId = existente.id
                    } else {
                        const [nuevo] = await consultar<{ id: number }>(
                            'INSERT INTO pos.lotes (articulo_id, numero, vencimiento, costo_unitario) VALUES ($1, $2, $3, $4) RETURNING id',
                            [art.id, item.lote, item.vencimiento, item.costoUnitario / pres.factor],
                            c
                        )
                        loteId = nuevo.id
                    }
                }
                planes.push({ articuloId: art.id, loteId, unidadesBase: item.cantidad * pres.factor, costoBase: item.costoUnitario / pres.factor })
            }
            await bloquearArticulosYLotes(c, [], planes.map((p) => p.loteId))
            planes.sort((a, b) => a.articuloId - b.articuloId || a.loteId - b.loteId)
            const movimientos: ResultadoIngreso['movimientos'] = []
            for (const p of planes) {
                const movimientoId = await registrarMovimiento(c, 'ingreso_compra', p.loteId, p.unidadesBase, usuarioId, { ingresoId: ingreso.id, costoUnitario: p.costoBase })
                movimientos.push({ articuloId: p.articuloId, loteId: p.loteId, movimientoId, unidadesBase: p.unidadesBase })
            }
            await registrarBitacora(c, { accion: 'stock.ingresar', exito: true, usuarioId, entidad: 'ingreso', entidadId: String(ingreso.id), detalle: { items: d.items.length } })
            return { ingresoId: ingreso.id, movimientos }
        })
    } catch (e) {
        return lanzar(e)
    }
}

// ---------- Ajustes y bajas ----------

export const esquemaAjuste = z.object({
    loteId: z.number().int().positive(),
    tipo: z.enum(['ajuste_positivo', 'ajuste_negativo', 'baja_vencimiento', 'baja_retiro']),
    cantidad: z.number().int().positive(),
    motivo: z.string().trim().min(5, 'Motivo: de 5 a 200 caracteres').max(200),
})
export type AjusteEntrada = z.input<typeof esquemaAjuste>

/** Ajuste o baja de un lote (unidades base). Un controlado exige además farmacia.controlados.ajustar. */
export async function ajustar(datos: AjusteEntrada, usuarioId: number, permisos: ReadonlySet<Permiso>): Promise<{ movimientoId: number }> {
    const d = validar(esquemaAjuste, datos)
    if (!permisos.has('stock.ajustar')) throw new ErrorPos('SIN_PERMISO', 'No tiene permiso para ajustar el stock')
    try {
        return await enTransaccion(async (c) => {
            const [lote] = await consultar<{ articulo_id: number; es_controlado: boolean }>(
                'SELECT l.articulo_id, a.es_controlado FROM pos.lotes l JOIN pos.articulos a ON a.id = l.articulo_id WHERE l.id = $1',
                [d.loteId],
                c
            )
            if (!lote) throw new ErrorPos('NO_ENCONTRADO', 'No existe el lote')
            if (lote.es_controlado && !permisos.has('farmacia.controlados.ajustar')) {
                throw new ErrorPos('SIN_PERMISO', 'Ajustar un medicamento controlado exige el permiso farmacia.controlados.ajustar')
            }
            await bloquearArticulosYLotes(c, [lote.articulo_id], [d.loteId])
            const signo = d.tipo === 'ajuste_positivo' ? 1 : -1
            const movimientoId = await registrarMovimiento(c, d.tipo, d.loteId, signo * d.cantidad, usuarioId, { motivo: d.motivo, libro: { observacion: d.motivo } })
            await registrarBitacora(c, { accion: 'stock.ajustar', exito: true, usuarioId, entidad: 'lote', entidadId: String(d.loteId), detalle: { tipo: d.tipo, cantidad: d.cantidad } })
            return { movimientoId }
        })
    } catch (e) {
        return lanzar(e)
    }
}

/** Apertura de stock (carga inicial). Usada por la semilla de demostración y las pruebas. */
export async function abrirStock(loteId: number, cantidad: number, usuarioId: number, ejecutor?: PoolClient): Promise<number> {
    const mover = async (c: PoolClient) => {
        const [l] = await consultar<{ articulo_id: number }>('SELECT articulo_id FROM pos.lotes WHERE id = $1', [loteId], c)
        if (!l) throw new ErrorPos('NO_ENCONTRADO', 'No existe el lote')
        await bloquearArticulosYLotes(c, [l.articulo_id], [loteId])
        return registrarMovimiento(c, 'apertura', loteId, cantidad, usuarioId)
    }
    try {
        return ejecutor ? await mover(ejecutor) : await enTransaccion(mover)
    } catch (e) {
        return lanzar(e)
    }
}

// ---------- Kardex ----------

export interface MovimientoKardex {
    id: number
    fecha: string
    tipo: TipoMovimiento
    articuloId: number
    articulo: string
    loteId: number
    lote: string
    vencimiento: string | null
    cantidad: number
    saldoLote: number
    saldoArticulo: number
    costoUnitario: number
    ventaId: number | null
    devolucionId: number | null
    ingresoId: number | null
    revierteId: number | null
    usuario: string | null
    motivo: string | null
}

export async function listarMovimientos(
    filtro: { articuloId?: number; loteId?: number; desde?: string; hasta?: string; limite?: number } = {},
    ejecutor: Ejecutor = pool
): Promise<MovimientoKardex[]> {
    const filas = await consultar<{
        id: number; fecha: Date; tipo: TipoMovimiento; articulo_id: number; articulo: string; lote_id: number; lote: string; vencimiento: string | null
        cantidad: number; saldo_lote: number; saldo_articulo: number; costo_unitario: string; venta_id: number | null; devolucion_id: number | null
        ingreso_id: number | null; revierte_id: number | null; usuario: string | null; motivo: string | null
    }>(
        `SELECT m.id, m.fecha, m.tipo, m.articulo_id, a.nombre_comercial AS articulo, m.lote_id, l.numero AS lote,
                to_char(l.vencimiento, 'YYYY-MM-DD') AS vencimiento, m.cantidad, m.saldo_lote, m.saldo_articulo, m.costo_unitario,
                m.venta_id, m.devolucion_id, m.ingreso_id, m.revierte_id, u.usuario, m.motivo
         FROM pos.movimientos_stock m
         JOIN pos.articulos a ON a.id = m.articulo_id
         JOIN pos.lotes l ON l.id = m.lote_id
         LEFT JOIN sifen.usuarios u ON u.id = m.usuario_id
         WHERE ($1::int IS NULL OR m.articulo_id = $1) AND ($2::int IS NULL OR m.lote_id = $2)
           AND ($3::date IS NULL OR m.fecha >= ($3::date::timestamp AT TIME ZONE 'America/Asuncion'))
           AND ($4::date IS NULL OR m.fecha < (($4::date + 1)::timestamp AT TIME ZONE 'America/Asuncion'))
         ORDER BY m.id DESC LIMIT $5`,
        [filtro.articuloId ?? null, filtro.loteId ?? null, filtro.desde ?? null, filtro.hasta ?? null, Math.min(1000, filtro.limite ?? 200)],
        ejecutor
    )
    return filas.map((f) => ({
        id: f.id,
        fecha: f.fecha.toISOString(),
        tipo: f.tipo,
        articuloId: f.articulo_id,
        articulo: f.articulo,
        loteId: f.lote_id,
        lote: f.lote,
        vencimiento: f.vencimiento,
        cantidad: f.cantidad,
        saldoLote: f.saldo_lote,
        saldoArticulo: f.saldo_articulo,
        costoUnitario: Number(f.costo_unitario),
        ventaId: f.venta_id,
        devolucionId: f.devolucion_id,
        ingresoId: f.ingreso_id,
        revierteId: f.revierte_id,
        usuario: f.usuario,
        motivo: f.motivo,
    }))
}

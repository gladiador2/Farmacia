// Movimientos de stock (SPEC 4.5, 5.4). Todo cambio de saldo pasa por pos.registrar_movimiento.
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { consultar, enTransaccion, pool } from '../pos/db.ts'
import type { Ejecutor } from '../pos/db.ts'
import { ErrorPos, traducirErrorPg } from '../pos/errores.ts'
import { esDia } from '../pos/fechas.ts'
import { registrarBitacora } from '../pos/bitacora.ts'
import { bloquearClave, hashDePedido } from '../pos/idempotencia.ts'
import type { Permiso } from '../auth/catalogo-permisos.ts'
import { escaparLike, normalizar } from '../catalogo/busqueda.ts'
import { bajaPorVencimiento } from '../farmacia/fefo.ts'
import { fechaDia } from '../format.ts'
import { AVISOS_INGRESO, avisosDelIngreso } from './avisos-ingreso.ts'
import type { LoteQueEntra } from './avisos-ingreso.ts'
import { contextoLotes } from './lotes.ts'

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

/** Lo máximo que entra en una columna integer: las cantidades de un lote van en unidades base. */
const MAX_UNIDADES = 2_147_483_647

export const esquemaIngreso = z.object({
    /** La genera la pantalla para cada ingreso: repetir el mismo pedido porque se cortó la respuesta no lo carga dos veces. */
    idempotencia: z.uuid('idempotencia debe ser un UUID').optional(),
    /** Avisos que quien carga ya vio y aceptó (avisos-ingreso.ts). */
    confirmar: z.array(z.enum(AVISOS_INGRESO)).optional(),
    proveedor: z.string().trim().min(1).max(120),
    comprobante: z.string().trim().max(60).nullish(),
    observacion: z.string().trim().max(300).nullish(),
    items: z
        .array(
            z.object({
                articuloId: z.number().int().positive(),
                presentacionId: z.number().int().positive(),
                cantidad: z.number().int().positive().max(1_000_000, 'Cantidad: hasta 1.000.000 por renglón'),
                lote: z.string().trim().regex(/^[A-Za-z0-9./_-]{1,40}$/, 'Número de lote inválido').nullish(),
                vencimiento: z.string().refine(esDia, 'Vencimiento: la fecha no existe (AAAA-MM-DD)').nullish(),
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
    /** Era un reintento con la misma clave: ya estaba registrado y no se sumó nada. */
    yaExistia: boolean
}

/** El ingreso que ya se registró con esa clave, o null. Con otros datos no es un reintento → CONFLICTO. */
async function ingresoRegistrado(c: PoolClient, idempotencia: string, hash: string): Promise<ResultadoIngreso | null> {
    const [previo] = await consultar<{ id: number; hash_pedido: string }>('SELECT id, hash_pedido FROM pos.ingresos WHERE idempotencia = $1', [idempotencia], c)
    if (!previo) return null
    if (previo.hash_pedido !== hash) {
        throw new ErrorPos('CONFLICTO', `Este ingreso ya quedó registrado con el N° ${previo.id}, antes de los últimos cambios. Revisalo en el kardex antes de cargar otro.`, [{ ingresoId: previo.id }])
    }
    const movimientos = await consultar<ResultadoIngreso['movimientos'][number]>(
        `SELECT articulo_id AS "articuloId", lote_id AS "loteId", id AS "movimientoId", cantidad AS "unidadesBase"
         FROM pos.movimientos_stock WHERE ingreso_id = $1 ORDER BY id`,
        [previo.id],
        c
    )
    return { ingresoId: previo.id, movimientos, yaExistia: true }
}

/** Ingreso de compra: crea el lote o suma al existente (el vencimiento debe coincidir). Movimiento `ingreso_compra`. */
export async function ingresarMercaderia(datos: IngresoEntrada, usuarioId: number): Promise<ResultadoIngreso> {
    const { idempotencia, confirmar = [], ...d } = validar(esquemaIngreso, datos)
    const hash = idempotencia ? hashDePedido(d) : null
    try {
        return await enTransaccion(async (c) => {
            if (idempotencia && hash) {
                await bloquearClave(c, idempotencia)
                const previo = await ingresoRegistrado(c, idempotencia, hash)
                if (previo) return previo
            }
            const articuloIds = [...new Set(d.items.map((i) => i.articuloId))]
            await bloquearArticulosYLotes(c, articuloIds, [])
            const articulos = await consultar<{ id: number; nombre_comercial: string; controla_lote: boolean; activo: boolean }>(
                'SELECT id, nombre_comercial, controla_lote, activo FROM pos.articulos WHERE id = ANY($1::int[])',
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
            // Con los artículos bloqueados: dos cargas a la vez del mismo comprobante se ordenan y la segunda ve la primera.
            const entran = d.items.flatMap((i): LoteQueEntra[] => {
                const a = porArticulo.get(i.articuloId)
                return a?.controla_lote && i.lote && i.vencimiento ? [{ articulo: a.nombre_comercial, lote: i.lote, vencimiento: i.vencimiento }] : []
            })
            const avisos = await avisosDelIngreso(c, d, entran)
            const pendientes = avisos.filter((a) => !confirmar.includes(a.aviso))
            if (pendientes.length > 0) throw new ErrorPos('REQUIERE_CONFIRMACION', pendientes.map((a) => a.mensaje).join('. '), pendientes)
            const [ingreso] = await consultar<{ id: number }>(
                'INSERT INTO pos.ingresos (proveedor, comprobante, usuario_id, observacion, idempotencia, hash_pedido) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
                [d.proveedor, d.comprobante ?? null, usuarioId, d.observacion ?? null, idempotencia ?? null, hash],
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
                            throw new ErrorPos('VALIDACION', `Ítem ${i + 1}: el lote ${item.lote} ya existe ${existente.vencimiento ? `con vencimiento ${fechaDia(existente.vencimiento)}` : 'sin vencimiento'}`)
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
            await registrarBitacora(c, {
                accion: 'stock.ingresar', exito: true, usuarioId, entidad: 'ingreso', entidadId: String(ingreso.id),
                detalle: { items: d.items.length, ...(avisos.length > 0 ? { confirmado: avisos.map((a) => a.mensaje) } : {}) },
            })
            return { ingresoId: ingreso.id, movimientos, yaExistia: false }
        })
    } catch (e) {
        return lanzar(e)
    }
}

// ---------- Ajustes y bajas ----------

export const esquemaAjuste = z.object({
    loteId: z.number().int().positive(),
    tipo: z.enum(['ajuste_positivo', 'ajuste_negativo', 'baja_vencimiento', 'baja_retiro']),
    cantidad: z.number().int().positive().max(MAX_UNIDADES, 'Cantidad: el número es demasiado grande'),
    motivo: z.string().trim().min(5, 'Motivo: de 5 a 200 caracteres').max(200),
})
export type AjusteEntrada = z.input<typeof esquemaAjuste>

/** El tipo de baja queda en el kardex y en el libro de controlados: «por vencimiento» tiene que ser cierto. */
async function exigirVencido(c: Ejecutor, lote: { numero: string; vencimiento: string | null }): Promise<void> {
    if (bajaPorVencimiento(lote.vencimiento, await contextoLotes(c))) return
    const fecha = lote.vencimiento ? `vence el ${fechaDia(lote.vencimiento)}` : 'no tiene vencimiento'
    throw new ErrorPos('ESTADO_NO_PERMITE', `El lote ${lote.numero} ${fecha}: si tiene que salir igual, use una baja por retiro`)
}

/** Ajuste o baja de un lote (unidades base). Un controlado exige además farmacia.controlados.ajustar. */
export async function ajustar(datos: AjusteEntrada, usuarioId: number, permisos: ReadonlySet<Permiso>): Promise<{ movimientoId: number }> {
    const d = validar(esquemaAjuste, datos)
    if (!permisos.has('stock.ajustar')) throw new ErrorPos('SIN_PERMISO', 'No tiene permiso para ajustar el stock')
    try {
        return await enTransaccion(async (c) => {
            const [lote] = await consultar<{ articulo_id: number; numero: string; vencimiento: string | null; es_controlado: boolean }>(
                `SELECT l.articulo_id, l.numero, to_char(l.vencimiento, 'YYYY-MM-DD') AS vencimiento, a.es_controlado
                 FROM pos.lotes l JOIN pos.articulos a ON a.id = l.articulo_id WHERE l.id = $1`,
                [d.loteId],
                c
            )
            if (!lote) throw new ErrorPos('NO_ENCONTRADO', 'No existe el lote')
            if (lote.es_controlado && !permisos.has('farmacia.controlados.ajustar')) {
                throw new ErrorPos('SIN_PERMISO', 'Ajustar un medicamento controlado exige el permiso farmacia.controlados.ajustar')
            }
            if (d.tipo === 'baja_vencimiento') await exigirVencido(c, lote)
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

export interface FiltroKardex {
    /** Nombre, principio activo, laboratorio, código interno o lote (una parte alcanza), o el código de barras entero. */
    q?: string
    articuloId?: number
    loteId?: number
    desde?: string
    hasta?: string
    limite?: number
}

/** Los últimos movimientos primero. Trae también los de artículos dados de baja: el kardex es la historia del stock. */
export async function listarMovimientos(filtro: FiltroKardex = {}, ejecutor: Ejecutor = pool): Promise<MovimientoKardex[]> {
    const q = filtro.q?.trim().slice(0, 60) || null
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
           AND ($6::text IS NULL OR m.lote_id IN (
               SELECT lb.id FROM pos.lotes lb JOIN pos.articulos ab ON ab.id = lb.articulo_id
               WHERE pos.normalizar(concat_ws(' ', ab.nombre_comercial, ab.laboratorio, ab.sku, CASE WHEN NOT lb.es_generico THEN lb.numero END)) LIKE '%' || $6 || '%' ESCAPE '\\'
                  OR EXISTS (SELECT 1 FROM pos.articulo_principios ap JOIN pos.principios_activos pa ON pa.id = ap.principio_id
                             WHERE ap.articulo_id = ab.id AND pa.nombre_normalizado LIKE '%' || $6 || '%' ESCAPE '\\')
                  OR EXISTS (SELECT 1 FROM pos.codigos_barra cb JOIN pos.presentaciones p ON p.id = cb.presentacion_id
                             WHERE p.articulo_id = ab.id AND cb.codigo = $7)))
         ORDER BY m.id DESC LIMIT $5`,
        [
            filtro.articuloId ?? null, filtro.loteId ?? null, filtro.desde ?? null, filtro.hasta ?? null, Math.min(1000, filtro.limite ?? 200),
            q && escaparLike(normalizar(q)), q,
        ],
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

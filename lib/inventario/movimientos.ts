// Movimientos de stock (SPEC 4.5, 5.4). Todo cambio de saldo pasa por pos.registrar_movimiento.
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { consultar, enTransaccion, pool } from '../pos/db.ts'
import type { Ejecutor } from '../pos/db.ts'
import { ErrorPos, traducirErrorPg } from '../pos/errores.ts'
import { esDia } from '../pos/fechas.ts'
import { registrarBitacora } from '../pos/bitacora.ts'
import { bloquearClave, hashDePedido } from '../pos/idempotencia.ts'
import type { Listado } from '../catalogo/articulos.ts'
import { escaparLike, normalizar } from '../catalogo/busqueda.ts'
import { bajaPorVencimiento } from '../farmacia/fefo.ts'
import { contar, fechaDia } from '../format.ts'
import { enCual, exigirActual, soloLaActual, sucursalDe } from '../sucursales/alcance.ts'
import type { ActorPos, SucursalRef } from '../sucursales/alcance.ts'
import { exigirSucursalAbierta } from '../sucursales/sucursales.ts'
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
    // sucursal: por id, los de una operación que ya se comprobó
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

/** El ingreso que ya se registró con esa clave, o null. Con otros datos, o en otra sucursal, no es un reintento → CONFLICTO. */
async function ingresoRegistrado(c: PoolClient, idempotencia: string, hash: string, actor: ActorPos): Promise<ResultadoIngreso | null> {
    const [previo] = await consultar<{ id: number; hash_pedido: string; sucursal_id: number }>('SELECT id, hash_pedido, sucursal_id FROM pos.ingresos WHERE idempotencia = $1', [idempotencia], c)
    if (!previo) return null
    if (previo.sucursal_id !== sucursalDe(actor.alcance)) {
        throw new ErrorPos('CONFLICTO', `Este ingreso ya quedó registrado ${enCual(actor.alcance, previo.sucursal_id)} con el N° ${previo.id}: acá no se cargó nada.`, [{ ingresoId: previo.id }])
    }
    if (previo.hash_pedido !== hash) {
        throw new ErrorPos('CONFLICTO', `Este ingreso ya quedó registrado con el N° ${previo.id}, antes de los últimos cambios. Revisalo en el kardex antes de cargar otro.`, [{ ingresoId: previo.id }])
    }
    const movimientos = await consultar<ResultadoIngreso['movimientos'][number]>(
        // sucursal: los de su ingreso, que es de la actual
        `SELECT articulo_id AS "articuloId", lote_id AS "loteId", id AS "movimientoId", cantidad AS "unidadesBase"
         FROM pos.movimientos_stock WHERE ingreso_id = $1 ORDER BY id`,
        [previo.id],
        c
    )
    return { ingresoId: previo.id, movimientos, yaExistia: true }
}

/**
 * Ingreso de compra en la sucursal de quien lo carga: crea el lote o suma al que ya tiene ahí (el vencimiento debe coincidir).
 * Movimiento `ingreso_compra`.
 */
export async function ingresarMercaderia(datos: IngresoEntrada, actor: ActorPos): Promise<ResultadoIngreso> {
    const { idempotencia, confirmar = [], ...d } = validar(esquemaIngreso, datos)
    const { usuarioId } = actor
    const sucursalId = sucursalDe(actor.alcance)
    const hash = idempotencia ? hashDePedido(d) : null
    try {
        return await enTransaccion(async (c) => {
            if (idempotencia && hash) {
                await bloquearClave(c, idempotencia)
                const previo = await ingresoRegistrado(c, idempotencia, hash, actor)
                if (previo) return previo
            }
            await exigirSucursalAbierta(c, sucursalId)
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
            const avisos = await avisosDelIngreso(c, d, entran, actor.alcance)
            const pendientes = avisos.filter((a) => !confirmar.includes(a.aviso))
            if (pendientes.length > 0) throw new ErrorPos('REQUIERE_CONFIRMACION', pendientes.map((a) => a.mensaje).join('. '), pendientes)
            // Lo que se aceptó va a la bitácora sin decir qué pasó en otra sucursal: la puede leer alguien que ve solo esta.
            const aceptados = avisos.length > 0 ? await avisosDelIngreso(c, d, entran, soloLaActual(actor.alcance)) : []
            const [ingreso] = await consultar<{ id: number }>(
                'INSERT INTO pos.ingresos (sucursal_id, proveedor, comprobante, usuario_id, observacion, idempotencia, hash_pedido) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id',
                [sucursalId, d.proveedor, d.comprobante ?? null, usuarioId, d.observacion ?? null, idempotencia ?? null, hash],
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
                    const [g] = await consultar<{ id: number }>('SELECT id FROM pos.lotes WHERE articulo_id = $1 AND sucursal_id = $2 AND es_generico', [art.id, sucursalId], c)
                    if (!g) throw new ErrorPos('INTERNO', `El artículo ${art.id} no tiene lote genérico`)
                    loteId = g.id
                } else {
                    if (!item.lote || !item.vencimiento) throw new ErrorPos('VALIDACION', `Ítem ${i + 1}: el artículo controla lote: indique número y vencimiento`)
                    const [existente] = await consultar<{ id: number; vencimiento: string | null }>(
                        "SELECT id, to_char(vencimiento, 'YYYY-MM-DD') AS vencimiento FROM pos.lotes WHERE articulo_id = $1 AND sucursal_id = $2 AND numero = $3",
                        [art.id, sucursalId, item.lote],
                        c
                    )
                    if (existente) {
                        if (existente.vencimiento !== item.vencimiento) {
                            throw new ErrorPos('VALIDACION', `Ítem ${i + 1}: el lote ${item.lote} ya existe ${existente.vencimiento ? `con vencimiento ${fechaDia(existente.vencimiento)}` : 'sin vencimiento'}`)
                        }
                        loteId = existente.id
                    } else {
                        const [nuevo] = await consultar<{ id: number }>(
                            'INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento, costo_unitario) VALUES ($1, $2, $3, $4, $5) RETURNING id',
                            [sucursalId, art.id, item.lote, item.vencimiento, item.costoUnitario / pres.factor],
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
                accion: 'stock.ingresar', exito: true, sucursalId, usuarioId, entidad: 'ingreso', entidadId: String(ingreso.id),
                detalle: { items: d.items.length, ...(aceptados.length > 0 ? { confirmado: aceptados.map((a) => a.mensaje) } : {}) },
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
    /**
     * El último movimiento del lote que vio la pantalla (0 si no tenía ninguno). Con ese dato, repetir el pedido porque no
     * llegó la respuesta no ajusta dos veces, y un conteo viejo no pisa lo que se vendió mientras se contaba.
     */
    despuesDe: z.number().int().min(0).optional(),
})
export type AjusteEntrada = z.input<typeof esquemaAjuste>

export interface ResultadoAjuste {
    movimientoId: number
    /** Las unidades con que quedó el lote. */
    saldoLote: number
    /** Era un reintento: el ajuste ya estaba hecho y no se movió nada. */
    yaExistia: boolean
}

/**
 * Lo primero que le pasó al lote después de lo que vio la pantalla. Si es este mismo ajuste, el pedido es un reintento y ya
 * está hecho. Si es otra cosa (una venta, otro ajuste), la cuenta ya no vale → CONFLICTO con lo que tiene ahora.
 * Se llama con el lote bloqueado: los números de movimiento de un lote van en orden.
 */
async function ajusteYaHecho(c: Ejecutor, d: z.output<typeof esquemaAjuste>, numero: string, cantidad: number, usuarioId: number): Promise<ResultadoAjuste | null> {
    if (d.despuesDe === undefined) return null
    const [m] = await consultar<{ id: number; es_este: boolean | null; saldo_lote: number; saldo_actual: number }>(
        // sucursal: por el lote, y ya se comprobó que es de la actual
        `SELECT m.id, m.tipo = $3 AND m.cantidad = $4 AND m.motivo = $5 AND m.usuario_id = $6 AS es_este, m.saldo_lote, l.saldo AS saldo_actual
         FROM pos.movimientos_stock m JOIN pos.lotes l ON l.id = m.lote_id
         WHERE m.lote_id = $1 AND m.id > $2 ORDER BY m.id LIMIT 1`,
        [d.loteId, d.despuesDe, d.tipo, cantidad, d.motivo, usuarioId],
        c
    )
    if (!m) return null
    if (m.es_este) return { movimientoId: m.id, saldoLote: m.saldo_lote, yaExistia: true }
    throw new ErrorPos('CONFLICTO', `El lote ${numero} se movió mientras tanto: ahora tiene ${contar(m.saldo_actual, 'unidad', 'unidades')}. Revisá la cantidad y volvé a guardar.`, [
        { loteId: d.loteId, saldo: m.saldo_actual },
    ])
}

/** El tipo de baja queda en el kardex y en el libro de controlados: «por vencimiento» tiene que ser cierto. */
async function exigirVencido(c: Ejecutor, lote: { numero: string; vencimiento: string | null }): Promise<void> {
    if (bajaPorVencimiento(lote.vencimiento, await contextoLotes(c))) return
    const fecha = lote.vencimiento ? `vence el ${fechaDia(lote.vencimiento)}` : 'no tiene vencimiento'
    throw new ErrorPos('ESTADO_NO_PERMITE', `El lote ${lote.numero} ${fecha}: si tiene que salir igual, use una baja por retiro`)
}

/** Ajuste o baja de un lote de la sucursal de quien lo hace (unidades base). Un controlado exige además farmacia.controlados.ajustar. */
export async function ajustar(datos: AjusteEntrada, actor: ActorPos): Promise<ResultadoAjuste> {
    const d = validar(esquemaAjuste, datos)
    const { usuarioId, permisos, alcance } = actor
    if (!permisos.has('stock.ajustar')) throw new ErrorPos('SIN_PERMISO', 'No tiene permiso para ajustar el stock')
    try {
        return await enTransaccion(async (c) => {
            const [lote] = await consultar<{ articulo_id: number; sucursal_id: number; numero: string; vencimiento: string | null; es_controlado: boolean }>(
                `SELECT l.articulo_id, l.sucursal_id, l.numero, to_char(l.vencimiento, 'YYYY-MM-DD') AS vencimiento, a.es_controlado
                 FROM pos.lotes l JOIN pos.articulos a ON a.id = l.articulo_id WHERE l.id = $1`,
                [d.loteId],
                c
            )
            if (!lote) throw new ErrorPos('NO_ENCONTRADO', 'No existe el lote')
            exigirActual(alcance, lote.sucursal_id, 'No existe el lote')
            if (lote.es_controlado && !permisos.has('farmacia.controlados.ajustar')) {
                throw new ErrorPos('SIN_PERMISO', 'Ajustar un medicamento controlado exige el permiso farmacia.controlados.ajustar')
            }
            if (d.tipo === 'baja_vencimiento') await exigirVencido(c, lote)
            await exigirSucursalAbierta(c, lote.sucursal_id)
            await bloquearArticulosYLotes(c, [lote.articulo_id], [d.loteId])
            const cantidad = d.tipo === 'ajuste_positivo' ? d.cantidad : -d.cantidad
            const hecho = await ajusteYaHecho(c, d, lote.numero, cantidad, usuarioId)
            if (hecho) return hecho
            const movimientoId = await registrarMovimiento(c, d.tipo, d.loteId, cantidad, usuarioId, { motivo: d.motivo, libro: { observacion: d.motivo } })
            await registrarBitacora(c, { accion: 'stock.ajustar', exito: true, sucursalId: lote.sucursal_id, usuarioId, entidad: 'lote', entidadId: String(d.loteId), detalle: { tipo: d.tipo, cantidad: d.cantidad, motivo: d.motivo } })
            // sucursal: por id, el que se acaba de ajustar
            const [{ saldo }] = await consultar<{ saldo: number }>('SELECT saldo FROM pos.lotes WHERE id = $1', [d.loteId], c)
            return { movimientoId, saldoLote: saldo, yaExistia: false }
        })
    } catch (e) {
        return lanzar(e)
    }
}

/** Apertura de stock (carga inicial). Usada por la semilla de demostración y las pruebas. */
export async function abrirStock(loteId: number, cantidad: number, actor: ActorPos, ejecutor?: PoolClient): Promise<number> {
    const mover = async (c: PoolClient) => {
        const [l] = await consultar<{ articulo_id: number; sucursal_id: number }>('SELECT articulo_id, sucursal_id FROM pos.lotes WHERE id = $1', [loteId], c)
        if (!l) throw new ErrorPos('NO_ENCONTRADO', 'No existe el lote')
        exigirActual(actor.alcance, l.sucursal_id, 'No existe el lote')
        await bloquearArticulosYLotes(c, [l.articulo_id], [loteId])
        return registrarMovimiento(c, 'apertura', loteId, cantidad, actor.usuarioId)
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
    /** En qué se cuentan la cantidad y los saldos («comprimido», «ml»). */
    unidadBase: string
    loteId: number
    lote: string
    vencimiento: string | null
    sucursal: SucursalRef
    cantidad: number
    saldoLote: number
    /** De ese artículo en esa sucursal. */
    saldoArticulo: number
    costoUnitario: number
    ventaId: number | null
    devolucionId: number | null
    ingresoId: number | null
    /** Del ingreso de la compra. */
    proveedor: string | null
    comprobante: string | null
    revierteId: number | null
    usuario: string | null
    motivo: string | null
}

/** Lo que suma stock y lo que lo resta. */
export const SENTIDOS_MOVIMIENTO = ['entrada', 'salida'] as const
export type SentidoMovimiento = (typeof SENTIDOS_MOVIMIENTO)[number]

export interface FiltroKardex {
    sucursales: readonly number[]
    /** Nombre, principio activo, laboratorio, código interno o lote (una parte alcanza), o el código de barras entero. */
    q?: string
    articuloId?: number
    loteId?: number
    desde?: string
    hasta?: string
    sentido?: SentidoMovimiento
    pagina?: number
    porPagina?: number
}

const FILTRO_KARDEX = `
    WHERE m.sucursal_id = ANY($8::int[]) AND ($1::int IS NULL OR m.articulo_id = $1) AND ($2::int IS NULL OR m.lote_id = $2)
      AND ($3::date IS NULL OR m.fecha >= ($3::date::timestamp AT TIME ZONE 'America/Asuncion'))
      AND ($4::date IS NULL OR m.fecha < (($4::date + 1)::timestamp AT TIME ZONE 'America/Asuncion'))
      AND ($5::text IS NULL OR m.lote_id IN (
          SELECT lb.id FROM pos.lotes lb JOIN pos.articulos ab ON ab.id = lb.articulo_id
          WHERE pos.normalizar(concat_ws(' ', ab.nombre_comercial, ab.laboratorio, ab.sku, CASE WHEN NOT lb.es_generico THEN lb.numero END)) LIKE '%' || $5 || '%' ESCAPE '\\'
             OR EXISTS (SELECT 1 FROM pos.articulo_principios ap JOIN pos.principios_activos pa ON pa.id = ap.principio_id
                        WHERE ap.articulo_id = ab.id AND pa.nombre_normalizado LIKE '%' || $5 || '%' ESCAPE '\\')
             OR EXISTS (SELECT 1 FROM pos.codigos_barra cb JOIN pos.presentaciones p ON p.id = cb.presentacion_id
                        WHERE p.articulo_id = ab.id AND cb.codigo = $6)))
      AND ($7::text IS NULL OR ($7 = 'entrada') = (m.cantidad > 0))`

/** Los últimos movimientos primero, por páginas. Trae también los de artículos dados de baja: el kardex es la historia del stock. */
export async function listarMovimientos(filtro: FiltroKardex, ejecutor: Ejecutor = pool): Promise<Listado<MovimientoKardex>> {
    const q = filtro.q?.trim().slice(0, 60) || null
    const pagina = Math.max(1, filtro.pagina ?? 1)
    const porPagina = Math.min(100, Math.max(1, filtro.porPagina ?? 50))
    const params = [
        filtro.articuloId ?? null, filtro.loteId ?? null, filtro.desde ?? null, filtro.hasta ?? null, q && escaparLike(normalizar(q)), q, filtro.sentido ?? null,
        [...filtro.sucursales],
    ]
    // sucursal: la filtra FILTRO_KARDEX
    const [{ total }] = await consultar<{ total: number }>(`SELECT count(*)::int AS total FROM pos.movimientos_stock m ${FILTRO_KARDEX}`, params, ejecutor)
    const filas = await consultar<{
        id: number; fecha: Date; tipo: TipoMovimiento; articulo_id: number; articulo: string; unidad_base: string; lote_id: number; lote: string; vencimiento: string | null
        sucursal_id: number; sucursal: string; cantidad: number; saldo_lote: number; saldo_articulo: number; costo_unitario: string; venta_id: number | null; devolucion_id: number | null
        ingreso_id: number | null; proveedor: string | null; comprobante: string | null; revierte_id: number | null; usuario: string | null; motivo: string | null
    }>(
        `SELECT m.id, m.fecha, m.tipo, m.articulo_id, a.nombre_comercial AS articulo, a.unidad_base, m.lote_id, l.numero AS lote,
                to_char(l.vencimiento, 'YYYY-MM-DD') AS vencimiento, m.sucursal_id, s.nombre AS sucursal, m.cantidad, m.saldo_lote, m.saldo_articulo, m.costo_unitario,
                m.venta_id, m.devolucion_id, m.ingreso_id, i.proveedor, i.comprobante, m.revierte_id, u.usuario, m.motivo
         FROM pos.movimientos_stock m
         JOIN pos.articulos a ON a.id = m.articulo_id
         JOIN pos.lotes l ON l.id = m.lote_id
         JOIN pos.sucursales s ON s.id = m.sucursal_id
         LEFT JOIN pos.ingresos i ON i.id = m.ingreso_id
         LEFT JOIN sifen.usuarios u ON u.id = m.usuario_id
         ${FILTRO_KARDEX}
         ORDER BY m.id DESC LIMIT $9 OFFSET $10`,
        [...params, porPagina, (pagina - 1) * porPagina],
        ejecutor
    )
    const items = filas.map((f) => ({
        id: f.id,
        fecha: f.fecha.toISOString(),
        tipo: f.tipo,
        articuloId: f.articulo_id,
        articulo: f.articulo,
        unidadBase: f.unidad_base,
        loteId: f.lote_id,
        lote: f.lote,
        vencimiento: f.vencimiento,
        sucursal: { id: f.sucursal_id, nombre: f.sucursal },
        cantidad: f.cantidad,
        saldoLote: f.saldo_lote,
        saldoArticulo: f.saldo_articulo,
        costoUnitario: Number(f.costo_unitario),
        ventaId: f.venta_id,
        devolucionId: f.devolucion_id,
        ingresoId: f.ingreso_id,
        proveedor: f.proveedor,
        comprobante: f.comprobante,
        revierteId: f.revierte_id,
        usuario: f.usuario,
        motivo: f.motivo,
    }))
    return { items, total, pagina, porPagina }
}

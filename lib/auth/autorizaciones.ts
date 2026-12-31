// Autorizaciones de supervisor (SPEC 7.5): un regente autoriza en el mostrador, con su usuario y clave, una dispensa
// de controlados o un cambio de lote. Sirve para una sola venta y puede cubrir varias líneas de esa venta. La da quien trabaja
// en esa sucursal y vale solo en ella.
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { consultar, enTransaccion } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { registrarBitacora } from '../pos/bitacora.ts'
import { leerAjustes } from '../pos/ajustes.ts'
import { sucursalDe } from '../sucursales/alcance.ts'
import type { ActorPos } from '../sucursales/alcance.ts'
import { alcanceDeUsuario } from '../sucursales/sucursales.ts'
import { registrarIntento } from './limite-intentos.ts'
import { comprobarCredenciales, errorDeCredenciales } from './sesiones.ts'
import type { ResultadoCredenciales } from './sesiones.ts'
import { permisosDeUsuario } from './usuarios.ts'

export const PERMISOS_AUTORIZABLES = ['farmacia.controlados.dispensar', 'ventas.cambiar_lote'] as const
export type PermisoAutorizable = (typeof PERMISOS_AUTORIZABLES)[number]

const id = z.number().int().positive()
const esquemaContextoDispensa = z
    .object({
        articuloIds: z.array(id).min(1).max(200),
        /** Recetas que ya se usaron: quien autoriza lo vio en la pantalla antes de firmar. */
        recetasRepetidas: z.array(z.string().trim().min(1).max(40)).min(1).max(50).optional(),
    })
    .strict()
const esquemaContextoCambioLote = z
    .object({ lotes: z.array(z.object({ articuloId: id, loteId: id }).strict()).min(1).max(200), motivo: z.string().trim().max(200).optional() })
    .strict()

export type ContextoAutorizacion = { articuloIds?: number[]; recetasRepetidas?: string[]; lotes?: { articuloId: number; loteId: number }[]; motivo?: string }

export const esquemaSolicitudAutorizacion = z.discriminatedUnion('permiso', [
    z.object({ usuario: z.string().trim().min(1).max(60), clave: z.string().min(1).max(200), permiso: z.literal('farmacia.controlados.dispensar'), contexto: esquemaContextoDispensa }),
    z.object({ usuario: z.string().trim().min(1).max(60), clave: z.string().min(1).max(200), permiso: z.literal('ventas.cambiar_lote'), contexto: esquemaContextoCambioLote }),
])
export type SolicitudAutorizacion = z.input<typeof esquemaSolicitudAutorizacion>

export interface AutorizacionCreada {
    id: string
    expiraEn: string
    autorizadoPor: string
}

type ResultadoCreacion = { tipo: 'creada'; creada: AutorizacionCreada } | Exclude<ResultadoCredenciales, { tipo: 'ok' }> | { tipo: 'error'; error: ErrorPos }

/** POST /api/autorizaciones: valida las credenciales del autorizante (mismo bloqueo que el login) y crea la autorización para `actor`, que es quien vende. */
export async function crearAutorizacion(
    datos: unknown,
    actor: ActorPos,
    ctx: { ip?: string | null; ahora?: Date } = {}
): Promise<AutorizacionCreada> {
    const ahora = ctx.ahora ?? new Date()
    const r = esquemaSolicitudAutorizacion.safeParse(datos)
    if (!r.success) {
        throw new ErrorPos('VALIDACION', r.error.issues.map((i) => i.message).join('; '), r.error.issues.map((i) => ({ ruta: i.path.join('.'), mensaje: i.message })))
    }
    const d = r.data
    const sucursalId = sucursalDe(actor.alcance)
    if (!registrarIntento(`autorizacion:${ctx.ip ?? 'desconocida'}`, ahora)) {
        throw new ErrorPos('DEMASIADAS_SOLICITUDES', 'Demasiados intentos desde esta dirección; espere unos minutos')
    }
    // Los intentos fallidos se confirman: la transacción termina bien y el error se lanza afuera.
    const resultado = await enTransaccion<ResultadoCreacion>(async (c) => {
        const cred = await comprobarCredenciales(c, d, { ahora, ip: ctx.ip, accionFallida: 'autorizacion.fallida', sucursalId })
        if (cred.tipo !== 'ok') return cred
        if (cred.usuarioId === actor.usuarioId) {
            return { tipo: 'error', error: new ErrorPos('AUTORIZACION_INVALIDA', 'La autorización debe darla otra persona') }
        }
        const permisos = await permisosDeUsuario(cred.usuarioId, c)
        if (!permisos.has(d.permiso)) {
            await registrarBitacora(c, { accion: 'autorizacion.fallida', exito: false, sucursalId, usuarioId: cred.usuarioId, detalle: { motivo: 'sin_permiso', permiso: d.permiso }, ip: ctx.ip ?? undefined })
            return { tipo: 'error', error: new ErrorPos('SIN_PERMISO', 'Quien autoriza no tiene el permiso necesario') }
        }
        const { sucursales } = await alcanceDeUsuario(cred.usuarioId, permisos, c)
        if (!sucursales.some((x) => x.id === sucursalId && x.propia)) {
            await registrarBitacora(c, { accion: 'autorizacion.fallida', exito: false, sucursalId, usuarioId: cred.usuarioId, detalle: { motivo: 'otra_sucursal', permiso: d.permiso }, ip: ctx.ip ?? undefined })
            return { tipo: 'error', error: new ErrorPos('SIN_PERMISO', 'Quien autoriza no trabaja en esta sucursal') }
        }
        const minutos = Number((await leerAjustes(c))['farmacia.autorizacionMinutos'])
        const [fila] = await consultar<{ id: string; expira_en: Date; nombre: string }>(
            `INSERT INTO pos.autorizaciones (permiso, autorizado_por, solicitado_por, contexto, creada_en, expira_en, sucursal_id)
             VALUES ($1, $2, $3, $4::jsonb, $5, $5::timestamptz + make_interval(mins => $6), $7)
             RETURNING id, expira_en, (SELECT nombre FROM sifen.usuarios WHERE id = $2) AS nombre`,
            [d.permiso, cred.usuarioId, actor.usuarioId, JSON.stringify(d.contexto), ahora, minutos, sucursalId],
            c
        )
        await registrarBitacora(c, {
            accion: 'autorizacion.crear',
            exito: true,
            sucursalId,
            usuarioId: cred.usuarioId,
            entidad: 'autorizacion',
            entidadId: fila.id,
            detalle: { permiso: d.permiso, solicitadoPor: actor.usuarioId, contexto: d.contexto },
            ip: ctx.ip ?? undefined,
        })
        return { tipo: 'creada', creada: { id: fila.id, expiraEn: fila.expira_en.toISOString(), autorizadoPor: fila.nombre } }
    })
    if (resultado.tipo === 'creada') return resultado.creada
    if (resultado.tipo === 'error') throw resultado.error
    throw errorDeCredenciales(resultado)
}

// ---------- Uso dentro de la venta ----------

export interface AutorizacionCargada {
    id: string
    permiso: PermisoAutorizable
    autorizadoPor: number
    contexto: ContextoAutorizacion
    /** false si ya se usó, venció, la pidió otro usuario o es de otra sucursal: no cubre nada. */
    vigente: boolean
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Lee y bloquea las autorizaciones que mandó la venta (después de artículos y lotes: orden de 5.4). */
export async function cargarAutorizaciones(c: PoolClient, ids: readonly string[], actor: ActorPos): Promise<AutorizacionCargada[]> {
    const validos = [...new Set(ids)].filter((x) => UUID.test(x))
    if (validos.length === 0) return []
    const filas = await consultar<{ id: string; permiso: PermisoAutorizable; autorizado_por: number; contexto: ContextoAutorizacion; vigente: boolean }>(
        `SELECT id, permiso, autorizado_por, contexto,
                (usada_en IS NULL AND expira_en > now() AND solicitado_por = $2 AND sucursal_id = $3) AS vigente
         FROM pos.autorizaciones WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
        [validos, actor.usuarioId, sucursalDe(actor.alcance)],
        c
    )
    return filas.map((f) => ({ id: f.id, permiso: f.permiso, autorizadoPor: f.autorizado_por, contexto: f.contexto, vigente: f.vigente }))
}

/**
 * La primera autorización vigente con ese permiso cuyo contexto cubre el artículo (y el lote, en un cambio de lote). Con
 * una receta que ya se usó solo sirve la que la nombra: la otra se dio sin saberlo.
 */
export function autorizacionPara(
    lista: readonly AutorizacionCargada[],
    permiso: PermisoAutorizable,
    uso: { articuloId: number; loteId?: number; recetaRepetida?: string }
): AutorizacionCargada | null {
    for (const a of lista) {
        if (!a.vigente || a.permiso !== permiso) continue
        const sabeDeLaReceta = uso.recetaRepetida === undefined || a.contexto.recetasRepetidas?.includes(uso.recetaRepetida) === true
        if (permiso === 'farmacia.controlados.dispensar' && a.contexto.articuloIds?.includes(uso.articuloId) && sabeDeLaReceta) return a
        if (permiso === 'ventas.cambiar_lote' && a.contexto.lotes?.some((l) => l.articuloId === uso.articuloId && l.loteId === uso.loteId)) return a
    }
    return null
}

/** Error cuando una línea necesita autorización y ninguna la cubre: si mandaron alguna de ese permiso, es inválida. */
export function errorFaltaAutorizacion(lista: readonly AutorizacionCargada[], permiso: PermisoAutorizable, mensaje: string): ErrorPos {
    if (lista.some((a) => a.permiso === permiso)) {
        return new ErrorPos('AUTORIZACION_INVALIDA', 'La autorización no es válida: ya se usó, venció o no cubre este artículo', [{ permiso }])
    }
    return new ErrorPos('REQUIERE_AUTORIZACION', mensaje, [{ permiso }])
}

/** Marca las autorizaciones como usadas por la venta. Si alguna ya no está libre, AUTORIZACION_INVALIDA (se revierte todo). */
export async function consumirAutorizaciones(c: PoolClient, ids: readonly string[], ventaId: number): Promise<void> {
    const unicos = [...new Set(ids)]
    if (unicos.length === 0) return
    const filas = await consultar<{ id: string }>(
        // sucursal: por id, las que ya comprobó cargarAutorizaciones
        `UPDATE pos.autorizaciones SET usada_en = now(), venta_id = $2
         WHERE id = ANY($1::uuid[]) AND usada_en IS NULL AND expira_en > now() RETURNING id`,
        [unicos, ventaId],
        c
    )
    if (filas.length !== unicos.length) throw new ErrorPos('AUTORIZACION_INVALIDA', 'Una autorización ya se usó o venció')
}

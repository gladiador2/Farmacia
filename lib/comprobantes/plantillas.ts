// Plantilla del ticket versionada (SPEC 8.2) e historial de logos (8.1). Adaptado de karu (FASE 29).
// Las versiones son inmutables (trigger de 0006): guardar = cerrar la vigente e insertar version + 1.
import { z } from 'zod'
import { consultar, enTransaccion, pool } from '../pos/db.ts'
import type { Ejecutor } from '../pos/db.ts'
import { registrarBitacora } from '../pos/bitacora.ts'
import { ErrorPos } from '../pos/errores.ts'
import { logoVigente } from '../sifen/pos-puente.ts'

export const ANCHO_RENGLON = 42
export const ENCABEZADO_RENGLONES = 4
export const MENSAJE_RENGLONES = 3
export const MENSAJE_FINAL_POR_DEFECTO = '¡Gracias por su compra!'

export interface ConfigTicket {
    anchoPapel: 58 | 80
    encabezado: string[]
    mensajeFinal: string[]
    mostrarLogo: boolean
    mostrarCajero: boolean
    mostrarCliente: boolean
    mostrarFechaHora: boolean
    mostrarCantidadArticulos: boolean
    mostrarLoteVencimiento: boolean
    mostrarPrincipioActivo: boolean
    mostrarCondicionVenta: boolean
    mostrarAvisoCadenaFrio: boolean
    leyendaControlados: string | null
    copias: 1 | 2
}

export type Resultado<T> = { ok: true; datos: T } | { ok: false; error: string }

const renglones = (max: number, que: string) =>
    z.array(z.string().trim().max(ANCHO_RENGLON, `${que}: hasta ${ANCHO_RENGLON} caracteres por renglón`).refine((s) => !/[\u0000-\u001f]/.test(s), `${que}: caracteres no imprimibles`))
        .max(max, `${que}: hasta ${max} renglones`)
        .transform((rs) => rs.filter((r) => r.length > 0))

const esquemaConfigTicket = z.strictObject({
    anchoPapel: z.union([z.literal(58), z.literal(80)], { error: 'El ancho de papel es 58 u 80 mm' }),
    encabezado: renglones(ENCABEZADO_RENGLONES, 'Encabezado'),
    mensajeFinal: renglones(MENSAJE_RENGLONES, 'Mensaje final'),
    mostrarLogo: z.boolean(),
    mostrarCajero: z.boolean(),
    mostrarCliente: z.boolean(),
    mostrarFechaHora: z.boolean(),
    mostrarCantidadArticulos: z.boolean(),
    mostrarLoteVencimiento: z.boolean(),
    mostrarPrincipioActivo: z.boolean(),
    mostrarCondicionVenta: z.boolean(),
    mostrarAvisoCadenaFrio: z.boolean(),
    leyendaControlados: z.string().trim().max(ANCHO_RENGLON * 2, `La leyenda de controlados va hasta ${ANCHO_RENGLON * 2} caracteres`).nullable()
        .transform((s) => (s === null || s === '' ? null : s)),
    copias: z.union([z.literal(1), z.literal(2)], { error: 'Copias: 1 o 2' }),
})

/** Equivalente de validarAjustes de karu: devuelve la config normalizada o el primer error, en español. */
export function validarConfigTicket(entrada: unknown): Resultado<ConfigTicket> {
    const r = esquemaConfigTicket.safeParse(entrada)
    if (r.success) return { ok: true, datos: r.data }
    const i = r.error.issues[0]
    const campo = i?.path.join('.') ?? ''
    const mensaje = i?.code === 'invalid_type' || i?.code === 'unrecognized_keys' ? `Dato inválido: ${campo || (i.code === 'unrecognized_keys' ? i.keys.join(', ') : '')}` : (i?.message ?? 'Plantilla inválida')
    return { ok: false, error: mensaje }
}

export interface PlantillaVigente {
    id: number
    version: number
    config: ConfigTicket
    creadaEn: string
}

export async function plantillaVigente(c: Ejecutor = pool): Promise<PlantillaVigente> {
    const filas = await consultar<{ id: number; version: number; config: unknown; creada_en: Date }>(
        "SELECT id, version, config, creada_en FROM pos.plantillas_comprobante WHERE tipo = 'ticket' AND vigente",
        [],
        c
    )
    const f = filas[0]
    if (!f) throw new ErrorPos('ESTADO_NO_PERMITE', 'No hay una plantilla de ticket vigente')
    const v = validarConfigTicket(f.config)
    if (!v.ok) throw new ErrorPos('INTERNO', `La plantilla vigente no es válida: ${v.error}`)
    return { id: f.id, version: f.version, config: v.datos, creadaEn: f.creada_en.toISOString() }
}

/** PUT /api/comprobantes/plantilla: nueva versión, la anterior queda como histórico. */
export async function guardarPlantilla(entrada: unknown, usuarioId: number): Promise<PlantillaVigente> {
    const v = validarConfigTicket(entrada)
    if (!v.ok) throw new ErrorPos('VALIDACION', v.error)
    return enTransaccion(async (c) => {
        const actual = await consultar<{ id: number; version: number }>(
            "SELECT id, version FROM pos.plantillas_comprobante WHERE tipo = 'ticket' AND vigente FOR UPDATE",
            [],
            c
        )
        const previa = actual[0]
        if (previa) await consultar('UPDATE pos.plantillas_comprobante SET vigente = false WHERE id = $1', [previa.id], c)
        const nueva = await consultar<{ id: number; version: number; creada_en: Date }>(
            `INSERT INTO pos.plantillas_comprobante (tipo, version, config, creada_por)
             VALUES ('ticket', COALESCE((SELECT max(version) FROM pos.plantillas_comprobante WHERE tipo = 'ticket'), 0) + 1, $1::jsonb, $2)
             RETURNING id, version, creada_en`,
            [JSON.stringify(v.datos), usuarioId],
            c
        )
        const n = nueva[0]
        if (!n) throw new ErrorPos('INTERNO', 'No se pudo guardar la plantilla')
        await registrarBitacora(c, {
            accion: 'plantilla.cambiar', exito: true, sucursalId: null, usuarioId, entidad: 'plantilla_comprobante', entidadId: String(n.id),
            detalle: { versionAnterior: previa?.version ?? null, version: n.version },
        })
        return { id: n.id, version: n.version, config: v.datos, creadaEn: n.creada_en.toISOString() }
    })
}

export interface VersionPlantilla { id: number; version: number; vigente: boolean; creadaEn: string; creadaPor: string | null }

export async function versionesPlantilla(c: Ejecutor = pool): Promise<VersionPlantilla[]> {
    const filas = await consultar<{ id: number; version: number; vigente: boolean; creada_en: Date; creada_por: string | null }>(
        `SELECT p.id, p.version, p.vigente, p.creada_en, u.nombre AS creada_por
         FROM pos.plantillas_comprobante p LEFT JOIN sifen.usuarios u ON u.id = p.creada_por
         WHERE p.tipo = 'ticket' ORDER BY p.version DESC`,
        [],
        c
    )
    return filas.map((f) => ({ id: f.id, version: f.version, vigente: f.vigente, creadaEn: f.creada_en.toISOString(), creadaPor: f.creada_por }))
}

/**
 * Copia el logo actual del motor (sifen.archivos) a pos.logos_historial y devuelve su sha256 (null si no hay logo).
 * Va dentro de la transacción de la venta: así la venta referencia un logo que ya no puede desaparecer.
 */
export async function archivarLogoActual(c: Ejecutor): Promise<string | null> {
    const logo = await logoVigente(c)
    if (logo === null) return null
    await consultar(
        'INSERT INTO pos.logos_historial (sha256, tipo_mime, contenido) VALUES ($1, $2, $3) ON CONFLICT (sha256) DO NOTHING',
        [logo.sha256, logo.tipoMime, logo.contenido],
        c
    )
    return logo.sha256
}

export async function logoArchivado(sha256: string, c: Ejecutor = pool): Promise<{ tipoMime: string; contenido: Buffer } | null> {
    const f = (await consultar<{ tipo_mime: string; contenido: Buffer }>('SELECT tipo_mime, contenido FROM pos.logos_historial WHERE sha256 = $1', [sha256], c))[0]
    return f ? { tipoMime: f.tipo_mime, contenido: f.contenido } : null
}

import { consultar } from './db.ts'
import type { Ejecutor } from './db.ts'
import { ErrorPos } from './errores.ts'

export interface DatosBitacora {
    accion: string
    exito: boolean
    usuarioId?: number
    entidad?: string
    entidadId?: string
    detalle?: unknown
    ip?: string
}

export async function registrarBitacora(ejecutor: Ejecutor, datos: DatosBitacora): Promise<void> {
    await consultar('insert into pos.bitacora (accion, exito, usuario_id, entidad, entidad_id, detalle, ip) values ($1, $2, $3, $4, $5, $6::jsonb, $7)', [
        datos.accion,
        datos.exito,
        datos.usuarioId ?? null,
        datos.entidad ?? null,
        datos.entidadId ?? null,
        datos.detalle === undefined ? null : JSON.stringify(datos.detalle),
        datos.ip ?? null,
    ], ejecutor)
}

// ---------- Consulta (GET /api/bitacora, permiso auditoria.ver) ----------

export interface EntradaBitacora {
    id: number
    fecha: string
    accion: string
    exito: boolean
    usuarioId: number | null
    usuario: string | null
    entidad: string | null
    entidadId: string | null
    detalle: unknown
    ip: string | null
}

export interface FiltroBitacora {
    /** Acción exacta (`venta.anular`) o grupo (`venta`: todas las `venta.*`). */
    accion?: string | null
    usuarioId?: number | null
    /** AAAA-MM-DD, hora de Asunción. */
    desde?: string | null
    hasta?: string | null
    soloFallidas?: boolean
    pagina?: number
    porPagina?: number
}

export interface ListadoBitacora {
    items: EntradaBitacora[]
    total: number
    pagina: number
    porPagina: number
    /** Acciones registradas alguna vez y usuarios, para los filtros de la pantalla. */
    acciones: string[]
    usuarios: { id: number; nombre: string }[]
}

const ACCION = /^[a-z_]+(\.[a-z_]+)*$/
const DIA = /^\d{4}-\d{2}-\d{2}$/

/** AAAA-MM-DD que existe (2026-02-30 no). */
function esDia(s: string): boolean {
    if (!DIA.test(s)) return false
    const d = new Date(`${s}T00:00:00Z`)
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

export async function listarBitacora(f: FiltroBitacora = {}): Promise<ListadoBitacora> {
    const porPagina = Math.min(200, Math.max(1, Math.floor(f.porPagina ?? 50)))
    const pagina = Math.max(1, Math.floor(f.pagina ?? 1))
    const accion = f.accion?.trim() || null
    if (accion !== null && !ACCION.test(accion)) throw new ErrorPos('VALIDACION', 'Acción inválida', [{ ruta: 'accion', mensaje: 'Solo letras minúsculas, «_» y «.»' }])
    for (const [ruta, valor] of [['desde', f.desde], ['hasta', f.hasta]] as const) {
        if (valor && !esDia(valor)) throw new ErrorPos('VALIDACION', 'Fecha inválida', [{ ruta, mensaje: 'Use AAAA-MM-DD' }])
    }
    const exacta = accion !== null && accion.includes('.')
    const params: unknown[] = [
        exacta ? accion : null,
        !exacta && accion !== null ? `${accion}.%` : null,
        f.usuarioId ?? null,
        f.desde || null,
        f.hasta || null,
        f.soloFallidas === true,
    ]
    const donde = `
        WHERE ($1::text IS NULL OR b.accion = $1)
          AND ($2::text IS NULL OR b.accion LIKE $2)
          AND ($3::int IS NULL OR b.usuario_id = $3)
          AND ($4::date IS NULL OR b.creado_en >= ($4::date::timestamp AT TIME ZONE 'America/Asuncion'))
          AND ($5::date IS NULL OR b.creado_en < (($5::date + 1)::timestamp AT TIME ZONE 'America/Asuncion'))
          AND (NOT $6::boolean OR NOT b.exito)`
    const [{ total }] = await consultar<{ total: number }>(`SELECT count(*)::int AS total FROM pos.bitacora b ${donde}`, params)
    const filas = await consultar<{
        id: number; creado_en: Date; accion: string; exito: boolean; usuario_id: number | null; usuario: string | null
        entidad: string | null; entidad_id: string | null; detalle: unknown; ip: string | null
    }>(
        `SELECT b.id, b.creado_en, b.accion, b.exito, b.usuario_id, u.nombre AS usuario, b.entidad, b.entidad_id, b.detalle, b.ip
         FROM pos.bitacora b LEFT JOIN sifen.usuarios u ON u.id = b.usuario_id
         ${donde} ORDER BY b.id DESC LIMIT $7 OFFSET $8`,
        [...params, porPagina, (pagina - 1) * porPagina]
    )
    const acciones = (await consultar<{ accion: string }>('SELECT DISTINCT accion FROM pos.bitacora ORDER BY accion')).map((x) => x.accion)
    const usuarios = await consultar<{ id: number; nombre: string }>('SELECT id, nombre FROM sifen.usuarios ORDER BY nombre, id')
    return {
        items: filas.map((x) => ({
            id: x.id, fecha: x.creado_en.toISOString(), accion: x.accion, exito: x.exito, usuarioId: x.usuario_id, usuario: x.usuario,
            entidad: x.entidad, entidadId: x.entidad_id, detalle: x.detalle, ip: x.ip,
        })),
        total, pagina, porPagina, acciones, usuarios,
    }
}

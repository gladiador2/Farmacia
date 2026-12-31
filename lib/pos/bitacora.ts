import { consultar } from './db.ts'
import type { Ejecutor } from './db.ts'
import { ErrorPos } from './errores.ts'
import { diaDeFiltro } from './fechas.ts'
import { idsVisibles } from '../sucursales/alcance.ts'
import type { AlcanceSucursales, SucursalRef } from '../sucursales/alcance.ts'

export interface DatosBitacora {
    accion: string
    exito: boolean
    /** Dónde pasó. null = es de toda la empresa (sesiones, usuarios, roles, productos, ajustes): lo ve solo quien ve todas. */
    sucursalId: number | null
    usuarioId?: number
    entidad?: string
    entidadId?: string
    detalle?: unknown
    ip?: string
}

export async function registrarBitacora(ejecutor: Ejecutor, datos: DatosBitacora): Promise<void> {
    await consultar('insert into pos.bitacora (accion, exito, usuario_id, entidad, entidad_id, detalle, ip, sucursal_id) values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)', [
        datos.accion,
        datos.exito,
        datos.usuarioId ?? null,
        datos.entidad ?? null,
        datos.entidadId ?? null,
        datos.detalle === undefined ? null : JSON.stringify(datos.detalle),
        datos.ip ?? null,
        datos.sucursalId,
    ], ejecutor)
}

// ---------- Consulta (GET /api/bitacora, permiso auditoria.ver) ----------

export interface EntradaBitacora {
    id: number
    fecha: string
    accion: string
    exito: boolean
    /** null = de toda la empresa. */
    sucursal: SucursalRef | null
    usuarioId: number | null
    usuario: string | null
    entidad: string | null
    entidadId: string | null
    detalle: unknown
    ip: string | null
}

export interface FiltroBitacora {
    /** De cuáles. Lo de toda la empresa sale cuando son todas las que hay y quien mira las ve. */
    sucursales: readonly number[]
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
    /** Para los filtros de la pantalla: las acciones y los usuarios de lo que puede ver quien mira. */
    acciones: string[]
    usuarios: { id: number; nombre: string }[]
}

const ACCION = /^[a-z_]+(\.[a-z_]+)*$/

export async function listarBitacora(f: FiltroBitacora, alcance: AlcanceSucursales): Promise<ListadoBitacora> {
    const porPagina = Math.min(200, Math.max(1, Math.floor(f.porPagina ?? 50)))
    const pagina = Math.max(1, Math.floor(f.pagina ?? 1))
    const accion = f.accion?.trim() || null
    if (accion !== null && !ACCION.test(accion)) throw new ErrorPos('VALIDACION', 'Acción inválida', [{ ruta: 'accion', mensaje: 'Solo letras minúsculas, «_» y «.»' }])
    const exacta = accion !== null && accion.includes('.')
    const params: unknown[] = [
        exacta ? accion : null,
        !exacta && accion !== null ? `${accion}.%` : null,
        f.usuarioId ?? null,
        diaDeFiltro('desde', f.desde),
        diaDeFiltro('hasta', f.hasta),
        f.soloFallidas === true,
        f.sucursales,
        alcance.todas && alcance.sucursales.every((s) => f.sucursales.includes(s.id)),
    ]
    const donde = `
        WHERE ($1::text IS NULL OR b.accion = $1)
          AND ($2::text IS NULL OR b.accion LIKE $2)
          AND ($3::int IS NULL OR b.usuario_id = $3)
          AND ($4::date IS NULL OR b.creado_en >= ($4::date::timestamp AT TIME ZONE 'America/Asuncion'))
          AND ($5::date IS NULL OR b.creado_en < (($5::date + 1)::timestamp AT TIME ZONE 'America/Asuncion'))
          AND (NOT $6::boolean OR NOT b.exito)
          AND (b.sucursal_id = ANY($7::int[]) OR ($8::boolean AND b.sucursal_id IS NULL))`
    const [{ total }] = await consultar<{ total: number }>(
        // sucursal: la dice el filtro
        `SELECT count(*)::int AS total FROM pos.bitacora b ${donde}`,
        params
    )
    const filas = await consultar<{
        id: number; creado_en: Date; accion: string; exito: boolean; sucursal_id: number | null; sucursal: string | null; usuario_id: number | null; usuario: string | null
        entidad: string | null; entidad_id: string | null; detalle: unknown; ip: string | null
    }>(
        `SELECT b.id, b.creado_en, b.accion, b.exito, b.sucursal_id, z.nombre AS sucursal, b.usuario_id, u.nombre AS usuario, b.entidad, b.entidad_id, b.detalle, b.ip
         FROM pos.bitacora b LEFT JOIN sifen.usuarios u ON u.id = b.usuario_id LEFT JOIN pos.sucursales z ON z.id = b.sucursal_id
         ${donde} ORDER BY b.id DESC LIMIT $9 OFFSET $10`,
        [...params, porPagina, (pagina - 1) * porPagina]
    )
    const visibles = [alcance.todas, idsVisibles(alcance)]
    const acciones = (await consultar<{ accion: string }>('SELECT DISTINCT accion FROM pos.bitacora WHERE $1::boolean OR sucursal_id = ANY($2::int[]) ORDER BY accion', visibles)).map((x) => x.accion)
    const usuarios = await consultar<{ id: number; nombre: string }>(
        `SELECT id, nombre FROM sifen.usuarios
         WHERE $1::boolean OR id IN (SELECT usuario_id FROM pos.bitacora WHERE sucursal_id = ANY($2::int[])) ORDER BY nombre, id`,
        visibles
    )
    return {
        items: filas.map((x) => ({
            id: x.id, fecha: x.creado_en.toISOString(), accion: x.accion, exito: x.exito,
            sucursal: x.sucursal_id === null ? null : { id: x.sucursal_id, nombre: x.sucursal ?? '' }, usuarioId: x.usuario_id, usuario: x.usuario,
            entidad: x.entidad, entidadId: x.entidad_id, detalle: x.detalle, ip: x.ip,
        })),
        total, pagina, porPagina, acciones, usuarios,
    }
}

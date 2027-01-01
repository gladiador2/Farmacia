import { createHash, randomBytes } from 'node:crypto'
import type { PoolClient } from 'pg'
import { leerConfig } from '../sifen/config/configuracion.ts'
import { consultar, enTransaccion, pool } from '../pos/db.ts'
import type { Ejecutor } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { registrarBitacora } from '../pos/bitacora.ts'
import { leerAjustes } from '../pos/ajustes.ts'
import { elegirSucursal } from '../sucursales/alcance.ts'
import type { AlcanceSucursales } from '../sucursales/alcance.ts'
import { alcanceDeUsuario } from '../sucursales/sucursales.ts'
import type { Permiso } from './catalogo-permisos.ts'
import { hashearClave, validarClave, verificarClave } from './claves.ts'
import { registrarIntento } from './limite-intentos.ts'
import { decidirExpiracion, debeRenovar, vencimientoPorInactividad } from './sesiones-reglas.ts'
import type { MotivoRevocacion } from './sesiones-reglas.ts'
import { permisosDeUsuario, rolesDeUsuario } from './usuarios.ts'

export interface SesionPos {
    id: string
    usuarioId: number
    usuario: string
    nombre: string
    roles: string[]
    permisos: Set<Permiso>
    /** Las sucursales que ve; en cuál está la dice cada pedido (`conSucursalDelPedido`). */
    alcance: AlcanceSucursales
    debeCambiarClave: boolean
    soloCambioClave: boolean
    expiraEn: Date
    inactividadExpiraEn: Date
}

export interface EstadoSesionPos {
    autenticado: boolean
    usuario: { id: number; usuario: string; nombre: string; roles: string[]; permisos: Permiso[]; alcance: AlcanceSucursales; debeCambiarClave: boolean } | null
    expiraEn: string | null
    inactividadExpiraEn: string | null
    /** La hora del servidor: los vencimientos se miden contra esta, porque la de la PC puede estar mal. */
    ahora: string
}

export interface SesionCreada {
    token: string
    sesion: SesionPos
}

export interface Contexto {
    ip?: string | null
    agente?: string | null
    ahora?: Date
}

// Hash de relleno: con usuario inexistente se verifica igual (mismo tiempo de respuesta).
let hashRelleno: Promise<string> | null = null
function relleno(): Promise<string> {
    hashRelleno ??= hashearClave(randomBytes(16).toString('hex'))
    return hashRelleno
}

export function hashToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex')
}

export function estadoSesion(s: SesionPos | null, ahora = new Date()): EstadoSesionPos {
    if (!s) return { autenticado: false, usuario: null, expiraEn: null, inactividadExpiraEn: null, ahora: ahora.toISOString() }
    return {
        autenticado: true,
        usuario: {
            id: s.usuarioId,
            usuario: s.usuario,
            nombre: s.nombre,
            roles: s.roles,
            permisos: [...s.permisos].sort(),
            alcance: s.alcance,
            debeCambiarClave: s.debeCambiarClave,
        },
        expiraEn: s.expiraEn.toISOString(),
        inactividadExpiraEn: s.inactividadExpiraEn.toISOString(),
        ahora: ahora.toISOString(),
    }
}

async function armarSesion(
    c: Ejecutor,
    fila: { id: string; usuario_id: number; usuario: string; nombre: string; debe_cambiar_clave: boolean; solo_cambio_clave: boolean; expira_en: Date; ultima_actividad_en: Date; inactividad_minutos: number }
): Promise<SesionPos> {
    const permisos = await permisosDeUsuario(fila.usuario_id, c)
    return {
        id: fila.id,
        usuarioId: fila.usuario_id,
        usuario: fila.usuario,
        nombre: fila.nombre,
        roles: await rolesDeUsuario(fila.usuario_id, c),
        permisos,
        alcance: await alcanceDeUsuario(fila.usuario_id, permisos, c),
        debeCambiarClave: fila.debe_cambiar_clave,
        soloCambioClave: fila.solo_cambio_clave,
        expiraEn: fila.expira_en,
        inactividadExpiraEn: vencimientoPorInactividad(fila.ultima_actividad_en, fila.inactividad_minutos),
    }
}

async function crearSesion(c: PoolClient, usuarioId: number, ctx: Contexto, ahora: Date): Promise<SesionCreada> {
    const horas = await leerConfig('seguridad.sesionHoras', c)
    const inactividad = Number((await leerAjustes(c))['sesion.inactividadMinutos'])
    const token = randomBytes(32).toString('base64url')
    const expiraEn = new Date(ahora.getTime() + horas * 3_600_000)
    const [fila] = await consultar<{ id: string; usuario_id: number; usuario: string; nombre: string; debe_cambiar_clave: boolean; solo_cambio_clave: boolean; expira_en: Date; ultima_actividad_en: Date; inactividad_minutos: number }>(
        `WITH u AS (SELECT id, usuario, nombre, debe_cambiar_clave, version_sesion FROM sifen.usuarios WHERE id = $2),
         s AS (
             INSERT INTO pos.sesiones (token_hash, usuario_id, version_sesion, creada_en, expira_en, ultima_actividad_en,
                                       inactividad_minutos, solo_cambio_clave, ip, agente)
             SELECT $1, u.id, u.version_sesion, $3, $4, $3, $5, u.debe_cambiar_clave, $6, $7 FROM u
             RETURNING id, usuario_id, solo_cambio_clave, expira_en, ultima_actividad_en, inactividad_minutos)
         SELECT s.*, u.usuario, u.nombre, u.debe_cambiar_clave FROM s JOIN u ON u.id = s.usuario_id`,
        [hashToken(token), usuarioId, ahora, expiraEn, inactividad, ctx.ip ?? null, ctx.agente?.slice(0, 300) ?? null],
        c
    )
    return { token, sesion: await armarSesion(c, fila) }
}

export type ResultadoCredenciales =
    | { tipo: 'ok'; usuarioId: number }
    | { tipo: 'invalidas' }
    | { tipo: 'bloqueado'; minutos: number }

/**
 * Verifica usuario y clave con el bloqueo por intentos del motor (7.2). Lo usan el login y las autorizaciones de
 * supervisor (7.5). Escribe los intentos fallidos y la bitácora en `c`: quien llama debe CONFIRMAR la transacción
 * aunque el resultado no sea 'ok' (si no, los intentos no cuentan) y lanzar el error después. `sucursalId`: dónde se anotan
 * los intentos fallidos (null, los de entrar: son de toda la empresa).
 */
export async function comprobarCredenciales(
    c: PoolClient,
    datos: { usuario: string; clave: string },
    opciones: { ahora: Date; ip?: string | null; accionFallida: string; sucursalId: number | null }
): Promise<ResultadoCredenciales> {
    const { ahora } = opciones
    const usuario = String(datos.usuario ?? '').trim().toLowerCase()
    const clave = String(datos.clave ?? '')
    const [u] = await consultar<{ id: number; clave_hash: string; activo: boolean; intentos_fallidos: number; bloqueado_hasta: Date | null }>(
        'SELECT id, clave_hash, activo, intentos_fallidos, bloqueado_hasta FROM sifen.usuarios WHERE usuario = $1 FOR UPDATE',
        [usuario],
        c
    )
    const fallida = async (motivo: string, usuarioId?: number) =>
        registrarBitacora(c, { accion: opciones.accionFallida, exito: false, sucursalId: opciones.sucursalId, usuarioId, detalle: { usuario: usuario.slice(0, 40), motivo }, ip: opciones.ip ?? undefined })

    if (!u || !u.activo) {
        await verificarClave(clave, await relleno())
        await fallida(u ? 'inactivo' : 'no_existe')
        return { tipo: 'invalidas' }
    }
    if (u.bloqueado_hasta && u.bloqueado_hasta.getTime() > ahora.getTime()) {
        await fallida('bloqueado', u.id)
        return { tipo: 'bloqueado', minutos: Math.ceil((u.bloqueado_hasta.getTime() - ahora.getTime()) / 60_000) }
    }
    if (!(await verificarClave(clave, u.clave_hash))) {
        const max = await leerConfig('seguridad.maxIntentosLogin', c)
        const intentos = u.intentos_fallidos + 1
        if (intentos >= max) {
            const minutos = await leerConfig('seguridad.bloqueoMinutos', c)
            await c.query('UPDATE sifen.usuarios SET intentos_fallidos = 0, bloqueado_hasta = $2 WHERE id = $1', [u.id, new Date(ahora.getTime() + minutos * 60_000)])
            await fallida('clave_bloqueo', u.id)
        } else {
            await c.query('UPDATE sifen.usuarios SET intentos_fallidos = $2 WHERE id = $1', [u.id, intentos])
            await fallida('clave', u.id)
        }
        return { tipo: 'invalidas' }
    }
    await c.query('UPDATE sifen.usuarios SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = $1', [u.id])
    return { tipo: 'ok', usuarioId: u.id }
}

/** Convierte un resultado no 'ok' de comprobarCredenciales en el error de la API. */
export function errorDeCredenciales(r: Exclude<ResultadoCredenciales, { tipo: 'ok' }>): ErrorPos {
    if (r.tipo === 'bloqueado') {
        return new ErrorPos('USUARIO_BLOQUEADO', `Usuario bloqueado por intentos fallidos; intente en ${r.minutos} min`, [{ minutos: r.minutos }])
    }
    return new ErrorPos('CREDENCIALES_INVALIDAS', 'Usuario o clave incorrectos')
}

/** POST /api/auth/login (sección 7.2). */
export async function entrar(datos: { usuario: string; clave: string }, ctx: Contexto = {}): Promise<SesionCreada> {
    const ahora = ctx.ahora ?? new Date()
    if (!registrarIntento(`login:${ctx.ip ?? 'desconocida'}`, ahora)) {
        throw new ErrorPos('DEMASIADAS_SOLICITUDES', 'Demasiados intentos desde esta dirección; espere unos minutos')
    }

    const r = await enTransaccion<{ tipo: 'ok'; creada: SesionCreada } | Exclude<ResultadoCredenciales, { tipo: 'ok' }>>(async (c) => {
        const cred = await comprobarCredenciales(c, datos, { ahora, ip: ctx.ip, accionFallida: 'sesion.fallida', sucursalId: null })
        if (cred.tipo !== 'ok') return cred
        await c.query('UPDATE sifen.usuarios SET ultimo_acceso_en = $2 WHERE id = $1', [cred.usuarioId, ahora])
        const creada = await crearSesion(c, cred.usuarioId, ctx, ahora)
        await registrarBitacora(c, { accion: 'sesion.iniciar', exito: true, sucursalId: null, usuarioId: cred.usuarioId, entidad: 'sesion', entidadId: creada.sesion.id, ip: ctx.ip ?? undefined })
        return { tipo: 'ok', creada }
    })

    if (r.tipo !== 'ok') throw errorDeCredenciales(r)
    return r.creada
}

async function revocar(c: Ejecutor, sesionId: string, motivo: MotivoRevocacion, ahora: Date): Promise<void> {
    await consultar('UPDATE pos.sesiones SET revocada_en = $2, motivo_revocacion = $3 WHERE id = $1 AND revocada_en IS NULL', [sesionId, ahora, motivo], c)
}

/** Lee y valida la sesión del token (en cada pedido). Lanza NO_AUTENTICADO o SESION_EXPIRADA. */
export async function leerSesion(token: string | null, ahora: Date = new Date(), opciones: { renovar?: boolean } = {}, ejecutor: Ejecutor = pool): Promise<SesionPos> {
    if (!token) throw new ErrorPos('NO_AUTENTICADO', 'Inicie sesión')
    const [f] = await consultar<{
        id: string; usuario_id: number; usuario: string; nombre: string; debe_cambiar_clave: boolean; solo_cambio_clave: boolean
        expira_en: Date; ultima_actividad_en: Date; inactividad_minutos: number; revocada_en: Date | null
        version_sesion: number; version_usuario: number; activo: boolean
    }>(
        `SELECT s.id, s.usuario_id, u.usuario, u.nombre, u.debe_cambiar_clave, s.solo_cambio_clave, s.expira_en,
                s.ultima_actividad_en, s.inactividad_minutos, s.revocada_en, s.version_sesion,
                u.version_sesion AS version_usuario, u.activo
         FROM pos.sesiones s JOIN sifen.usuarios u ON u.id = s.usuario_id
         WHERE s.token_hash = $1`,
        [hashToken(token)],
        ejecutor
    )
    if (!f) throw new ErrorPos('NO_AUTENTICADO', 'Inicie sesión')
    const d = decidirExpiracion(
        {
            revocadaEn: f.revocada_en,
            expiraEn: f.expira_en,
            ultimaActividadEn: f.ultima_actividad_en,
            inactividadMinutos: f.inactividad_minutos,
            usuarioActivo: f.activo,
            versionSesion: f.version_sesion,
            versionUsuario: f.version_usuario,
        },
        ahora
    )
    if (!d.vigente) {
        if (d.revocar) await revocar(ejecutor, f.id, d.revocar, ahora)
        throw new ErrorPos(d.codigo, d.codigo === 'SESION_EXPIRADA' ? 'La sesión expiró; vuelva a iniciar sesión' : 'Inicie sesión')
    }
    if (opciones.renovar && debeRenovar(f.ultima_actividad_en, ahora)) {
        await consultar('UPDATE pos.sesiones SET ultima_actividad_en = $2 WHERE id = $1 AND ultima_actividad_en < $2', [f.id, ahora], ejecutor)
        f.ultima_actividad_en = ahora
    }
    return armarSesion(ejecutor, f)
}

/** POST /api/auth/logout. */
export async function salir(token: string | null, ctx: Contexto = {}): Promise<void> {
    if (!token) return
    const ahora = ctx.ahora ?? new Date()
    await enTransaccion(async (c) => {
        const [s] = await consultar<{ id: string; usuario_id: number }>(
            `UPDATE pos.sesiones SET revocada_en = $2, motivo_revocacion = 'salida'
             WHERE token_hash = $1 AND revocada_en IS NULL RETURNING id, usuario_id`,
            [hashToken(token), ahora],
            c
        )
        if (s) await registrarBitacora(c, { accion: 'sesion.salir', exito: true, sucursalId: null, usuarioId: s.usuario_id, entidad: 'sesion', entidadId: s.id, ip: ctx.ip ?? undefined })
    })
}

/** POST /api/auth/cambiar-clave: sube version_sesion (cierra las demás) y crea una sesión nueva. */
export async function cambiarClave(token: string | null, datos: { claveActual: string; claveNueva: string }, ctx: Contexto = {}): Promise<SesionCreada> {
    const ahora = ctx.ahora ?? new Date()
    const sesion = await leerSesion(token, ahora)
    const [u] = await consultar<{ clave_hash: string }>('SELECT clave_hash FROM sifen.usuarios WHERE id = $1', [sesion.usuarioId])
    if (!(await verificarClave(String(datos.claveActual ?? ''), u.clave_hash))) {
        throw new ErrorPos('CREDENCIALES_INVALIDAS', 'La clave actual no es correcta')
    }
    const nueva = String(datos.claveNueva ?? '')
    if (!validarClave(nueva, sesion.usuario)) {
        throw new ErrorPos('VALIDACION', 'La clave debe tener de 10 a 128 caracteres y ser distinta del usuario')
    }
    if (await verificarClave(nueva, u.clave_hash)) throw new ErrorPos('VALIDACION', 'La clave nueva debe ser distinta de la actual')
    const hash = await hashearClave(nueva)
    return enTransaccion(async (c) => {
        await c.query(
            `UPDATE sifen.usuarios SET clave_hash = $2, debe_cambiar_clave = false, version_sesion = version_sesion + 1,
                 intentos_fallidos = 0, bloqueado_hasta = NULL
             WHERE id = $1`,
            [sesion.usuarioId, hash]
        )
        await c.query(
            `UPDATE pos.sesiones SET revocada_en = $2, motivo_revocacion = 'clave_cambiada'
             WHERE usuario_id = $1 AND revocada_en IS NULL`,
            [sesion.usuarioId, ahora]
        )
        const creada = await crearSesion(c, sesion.usuarioId, ctx, ahora)
        await registrarBitacora(c, { accion: 'sesion.cambiar_clave', exito: true, sucursalId: null, usuarioId: sesion.usuarioId, entidad: 'usuario', entidadId: String(sesion.usuarioId), ip: ctx.ip ?? undefined })
        return creada
    })
}

/** Para app/page.tsx y app/login: nunca lanza; no renueva. `sucursal`: la cookie de la terminal. */
export async function estadoSesionParaPagina(token: string | null | undefined, sucursal: string | null = null): Promise<EstadoSesionPos> {
    if (!token) return estadoSesion(null)
    try {
        const s = await leerSesion(token, new Date(), { renovar: false })
        return estadoSesion({ ...s, alcance: elegirSucursal(s.alcance, { cabecera: null, cookie: sucursal }) })
    } catch {
        return estadoSesion(null)
    }
}

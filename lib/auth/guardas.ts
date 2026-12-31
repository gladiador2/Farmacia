import { verificarPeticion } from '../sifen/seguridad/autenticar.ts'
import { ErrorApi } from '../sifen/domain/errores.ts'
import { ESTADO_HTTP, ErrorPos, traducirErrorPg } from '../pos/errores.ts'
import type { CodigoErrorPos } from '../pos/errores.ts'
import { error, errorDesdeApi } from '../pos/respuesta.ts'
import { elegirSucursal } from '../sucursales/alcance.ts'
import { CABECERA_SUCURSAL, COOKIE_SUCURSAL } from '../sucursales/terminal.ts'
import type { Permiso } from './catalogo-permisos.ts'
import { borrarCookieSesion, leerCookie } from './cookies.ts'
import { leerSesion } from './sesiones.ts'
import type { SesionPos } from './sesiones.ts'

export type SesionActiva = SesionPos
export type Regla = Permiso | readonly Permiso[] | 'sesion' | 'publica'
export const CABECERA_INACTIVIDAD = 'X-Sesion-Inactividad-Expira'

export interface OpcionesGuarda {
    /** Rutas de auth (cambiar clave, salir): se permiten con una sesión de solo cambio de clave. */
    permitirCambioClave?: boolean
    /** Reloj inyectable para pruebas. */
    ahora?: () => Date
}

export function esHttps(req: Request): boolean {
    const proto = req.headers.get('x-forwarded-proto')
    if (proto) return proto.split(',')[0].trim().toLowerCase() === 'https'
    try {
        return new URL(req.url).protocol === 'https:'
    } catch {
        return false
    }
}

export function tienePermiso(sesion: SesionActiva, permiso: Permiso): boolean {
    return sesion.permisos.has(permiso)
}

export function exigirPermiso(sesion: SesionActiva, permiso: Permiso): void {
    if (!tienePermiso(sesion, permiso)) throw new ErrorPos('SIN_PERMISO', 'No tiene permiso para esta acción')
}

function json(cuerpo: unknown, status: number, cabeceras: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...cabeceras } })
}

/** Convierte cualquier error a la respuesta estándar `{ ok: false, error }`. */
export function respuestaDeError(e: unknown): Response {
    if (e instanceof ErrorPos) {
        const status = ESTADO_HTTP[e.codigo as CodigoErrorPos] ?? 500
        return json(error(e.codigo, e.message, e.detalles.length ? e.detalles : undefined), status)
    }
    if (e instanceof ErrorApi) return json(errorDesdeApi(e), e.status)
    const traducido = traducirErrorPg(e)
    if (traducido.codigo === 'INTERNO') console.error('[farmacia] error no controlado:', e)
    return json(error(traducido.codigo, traducido.message), ESTADO_HTTP[traducido.codigo as CodigoErrorPos] ?? 500)
}

function cumpleRegla(sesion: SesionActiva, regla: Regla): boolean {
    if (regla === 'sesion' || regla === 'publica') return true
    const lista: readonly Permiso[] = typeof regla === 'string' ? [regla as Permiso] : regla
    return lista.every((p) => tienePermiso(sesion, p))
}

/** La sesión, parada en la sucursal del pedido: la que muestra la pantalla (cabecera) o la de la terminal (cookie). */
export function conSucursalDelPedido(sesion: SesionPos, req: Request): SesionPos {
    const cookie = leerCookie(req.headers.get('cookie'), COOKIE_SUCURSAL)
    return { ...sesion, alcance: elegirSucursal(sesion.alcance, { cabecera: req.headers.get(CABECERA_SUCURSAL), cookie }) }
}

export function conPermiso<C>(
    regla: Regla,
    manejador: (req: Request, ctx: C, sesion: SesionActiva | null) => Promise<Response>,
    opciones: OpcionesGuarda = {}
): (req: Request, ctx: C) => Promise<Response> {
    return async (req, ctx) => {
        try {
            // 1. Host, CSRF y DNS rebinding (también en rutas públicas).
            const problema = verificarPeticion(req)
            if (problema) return json(error('ORIGEN_NO_PERMITIDO', problema.message), 403)

            // 2. Sesión.
            const ahora = opciones.ahora?.() ?? new Date()
            const token = leerCookie(req.headers.get('cookie'))
            let sesion: SesionActiva | null = null
            if (regla === 'publica') {
                if (token) sesion = await leerSesion(token, ahora, { renovar: false }).catch(() => null)
            } else {
                try {
                    sesion = await leerSesion(token, ahora, { renovar: true })
                } catch (e) {
                    if (e instanceof ErrorPos && (e.codigo === 'NO_AUTENTICADO' || e.codigo === 'SESION_EXPIRADA')) {
                        const cabeceras: Record<string, string> = token ? { 'set-cookie': borrarCookieSesion(esHttps(req)) } : {}
                        return json(error(e.codigo, e.message), 401, cabeceras)
                    }
                    throw e
                }
                // 3. Sesión de solo cambio de clave.
                if (sesion.soloCambioClave && !opciones.permitirCambioClave) {
                    return json(error('CAMBIO_CLAVE_REQUERIDO', 'Debe cambiar la clave antes de continuar'), 403)
                }
                // 4. Permisos.
                if (!cumpleRegla(sesion, regla)) return json(error('SIN_PERMISO', 'No tiene permiso para esta acción'), 403)
            }

            // 5. En qué sucursal. No corta acá: salir o cambiar la clave tienen que andar aunque la sucursal ya no sirva.
            if (sesion) sesion = conSucursalDelPedido(sesion, req)

            // 6. Manejador.
            let respuesta: Response
            try {
                respuesta = await manejador(req, ctx, sesion)
            } catch (e) {
                respuesta = respuestaDeError(e)
            }
            if (sesion && !respuesta.headers.has(CABECERA_INACTIVIDAD)) {
                try {
                    respuesta.headers.set(CABECERA_INACTIVIDAD, sesion.inactividadExpiraEn.toISOString())
                } catch {
                    // Cabeceras inmutables (Response.redirect, por ejemplo): se omite.
                }
            }
            return respuesta
        } catch (e) {
            return respuestaDeError(e)
        }
    }
}

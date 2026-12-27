// Handlers de /api/auth/* (sección 9). Cada uno se protege solo: /api/auth/* queda fuera del proxy.
import { ErrorPos } from '../pos/errores.ts'
import { ok } from '../pos/respuesta.ts'
import { cuerpo, idDeRuta, usuarioDe } from '../pos/http.ts'
import type { ConId } from '../pos/http.ts'
import { borrarCookieSesion, crearCookieSesion, leerCookie } from './cookies.ts'
import { CABECERA_INACTIVIDAD, conPermiso, esHttps } from './guardas.ts'
import { cambiarClave as cambiarClaveSesion, entrar, estadoSesion, salir } from './sesiones.ts'
import type { Contexto, SesionCreada } from './sesiones.ts'
import { crearAutorizacion } from './autorizaciones.ts'
import { crearRol, crearUsuario, editarRol, editarUsuario, listarRoles, listarUsuarios, restablecerClave } from './usuarios.ts'
import type { CambiosUsuario, DatosCrearUsuario } from './usuarios.ts'

function texto(v: unknown): string {
    return typeof v === 'string' ? v : ''
}

/** IP del cliente: la primera de X-Forwarded-For (la pone el proxy inverso) o «local». */
export function ipDe(req: Request): string {
    const xff = req.headers.get('x-forwarded-for')
    const ip = xff?.split(',')[0]?.trim() || req.headers.get('x-real-ip')?.trim()
    return ip ? ip.slice(0, 64) : 'local'
}

function contexto(req: Request): Contexto {
    return { ip: ipDe(req), agente: req.headers.get('user-agent') }
}

function conSesionNueva(req: Request, creada: SesionCreada): Response {
    const ahora = new Date()
    const r = Response.json(ok(estadoSesion(creada.sesion)))
    r.headers.set('set-cookie', crearCookieSesion(creada.token, creada.sesion.expiraEn, ahora, esHttps(req)))
    r.headers.set(CABECERA_INACTIVIDAD, creada.sesion.inactividadExpiraEn.toISOString())
    return r
}

/** POST /api/auth/login { usuario, clave } */
export const login = conPermiso('publica', async (req) => {
    const datos = await cuerpo(req)
    const creada = await entrar({ usuario: texto(datos.usuario), clave: texto(datos.clave) }, contexto(req))
    return conSesionNueva(req, creada)
})

/** POST /api/auth/logout */
export const logout = conPermiso(
    'sesion',
    async (req) => {
        await salir(leerCookie(req.headers.get('cookie')), contexto(req))
        const r = Response.json(ok({}))
        r.headers.set('set-cookie', borrarCookieSesion(esHttps(req)))
        r.headers.set(CABECERA_INACTIVIDAD, new Date(0).toISOString())
        return r
    },
    { permitirCambioClave: true }
)

/** GET /api/auth/sesion: pública, no renueva; sin sesión responde { autenticado: false }. */
export const sesion = conPermiso('publica', async (_req, _ctx, s) => Response.json(ok(estadoSesion(s))))

/** POST /api/auth/sesion/renovar */
export const renovar = conPermiso('sesion', async (_req, _ctx, s) => Response.json(ok(estadoSesion(s))), { permitirCambioClave: true })

/** POST /api/auth/cambiar-clave { claveActual, claveNueva } */
export const cambiarClave = conPermiso(
    'sesion',
    async (req) => {
        const datos = await cuerpo(req)
        const creada = await cambiarClaveSesion(
            leerCookie(req.headers.get('cookie')),
            { claveActual: texto(datos.claveActual), claveNueva: texto(datos.claveNueva) },
            contexto(req)
        )
        return conSesionNueva(req, creada)
    },
    { permitirCambioClave: true }
)

// ---- Usuarios y roles (T17): usuarios.administrar ----

/** GET /api/usuarios */
export const listarUsuariosRuta = conPermiso('usuarios.administrar', async () => Response.json(ok(await listarUsuarios())))

/** POST /api/usuarios: alta; sin clave genera una temporal que se devuelve una sola vez. */
export const crearUsuarioRuta = conPermiso('usuarios.administrar', async (req, _ctx, s) => {
    const datos = await cuerpo(req)
    const r = await crearUsuario(datos as DatosCrearUsuario, usuarioDe(s))
    return Response.json(ok(r), { status: 201 })
})

/** PUT /api/usuarios/{id}: roles, excepciones, perfil, activo, nombre, email. */
export const editarUsuarioRuta = conPermiso<ConId>('usuarios.administrar', async (req, ctx, s) => {
    await editarUsuario(await idDeRuta(ctx), (await cuerpo(req)) as CambiosUsuario, usuarioDe(s))
    return Response.json(ok({}))
})

/** POST /api/usuarios/{id}/restablecer-clave → { claveTemporal } */
export const restablecerClaveRuta = conPermiso<ConId>('usuarios.administrar', async (_req, ctx, s) => {
    const claveTemporal = await restablecerClave(await idDeRuta(ctx), usuarioDe(s))
    return Response.json(ok({ claveTemporal }))
})

/** GET /api/roles */
export const listarRolesRuta = conPermiso('usuarios.administrar', async () => Response.json(ok(await listarRoles())))

/** POST /api/roles */
export const crearRolRuta = conPermiso('usuarios.administrar', async (req, _ctx, s) => {
    const r = await crearRol((await cuerpo(req)) as Parameters<typeof crearRol>[0], usuarioDe(s))
    return Response.json(ok(r), { status: 201 })
})

/** PUT /api/roles/{id} */
export const editarRolRuta = conPermiso<ConId>('usuarios.administrar', async (req, ctx, s) => {
    await editarRol(await idDeRuta(ctx), (await cuerpo(req)) as Parameters<typeof editarRol>[1], usuarioDe(s))
    return Response.json(ok({}))
})

// ---- Autorizaciones de supervisor (T39, sección 7.5) ----

/** POST /api/autorizaciones { usuario, clave, permiso, contexto } → { id, expiraEn, autorizadoPor } */
export const crearAutorizacionRuta = conPermiso('sesion', async (req, _ctx, s) => {
    const r = await crearAutorizacion(await cuerpo(req), usuarioDe(s), { ip: ipDe(req) })
    return Response.json(ok(r), { status: 201 })
})

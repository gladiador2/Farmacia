// Handlers de /api/ajustes y /api/bitacora (SPEC 4.8 y 9).
import { conPermiso } from '../auth/guardas.ts'
import { escribirAjustes, leerAjustes } from './ajustes.ts'
import { listarBitacora, registrarBitacora } from './bitacora.ts'
import { pool } from './db.ts'
import { cuerpo, parametro, usuarioDe } from './http.ts'
import { ok } from './respuesta.ts'

/** GET /api/ajustes (con sesión): todos los ajustes, con sus valores por defecto. */
export const obtenerAjustes = conPermiso('sesion', async () => Response.json(ok(await leerAjustes())))

/** PUT /api/ajustes { clave: valor, ... }: valida todas las claves y, si todas son válidas, las guarda juntas. */
export const guardarAjustes = conPermiso('ajustes.editar', async (req, _ctx, s) => {
    const usuarioId = usuarioDe(s)
    const cambios = await cuerpo(req)
    const antes = await leerAjustes()
    await escribirAjustes(cambios, usuarioId)
    if (Object.keys(cambios).length === 0) return Response.json(ok(antes))
    await registrarBitacora(pool, {
        accion: 'ajustes.cambiar', exito: true, usuarioId, entidad: 'ajustes',
        detalle: Object.fromEntries(Object.keys(cambios).map((k) => [k, { antes: antes[k], despues: cambios[k] }])),
    })
    return Response.json(ok(await leerAjustes()))
})

/** GET /api/bitacora?accion&usuarioId&desde&hasta&fallidas&pagina */
export const bitacora = conPermiso('auditoria.ver', async (req) => {
    const entero = (nombre: string) => {
        const v = parametro(req, nombre)
        const n = v === null || v === '' ? null : Number(v)
        return n !== null && Number.isSafeInteger(n) && n > 0 ? n : null
    }
    return Response.json(ok(await listarBitacora({
        accion: parametro(req, 'accion'),
        usuarioId: entero('usuarioId'),
        desde: parametro(req, 'desde'),
        hasta: parametro(req, 'hasta'),
        soloFallidas: parametro(req, 'fallidas') === '1',
        pagina: entero('pagina') ?? 1,
    })))
})

// Handlers de /api/ajustes y /api/bitacora (SPEC 4.8 y 9).
import { conPermiso } from '../auth/guardas.ts'
import { escribirAjustes, leerAjustes } from './ajustes.ts'
import { listarBitacora, registrarBitacora } from './bitacora.ts'
import { redondeoActivo } from '../sifen/pos-puente.ts'
import { pool } from './db.ts'
import { actorDe, cuerpo, enteroDeFiltro, marcaDeFiltro, parametro, sucursalesDeFiltro, usuarioDe } from './http.ts'
import { ok } from './respuesta.ts'

/**
 * GET /api/ajustes (con sesión): todos los ajustes, con sus valores por defecto. `emision.redondeoSedeco` es de la factura
 * electrónica y se cambia allá: va acá porque quien vende tiene que ver el total que se cobra.
 */
export const obtenerAjustes = conPermiso('sesion', async () =>
    Response.json(ok({ ...(await leerAjustes()), 'emision.redondeoSedeco': await redondeoActivo() }))
)

/** PUT /api/ajustes { clave: valor, ... }: valida todas las claves y, si todas son válidas, las guarda juntas. */
export const guardarAjustes = conPermiso('ajustes.editar', async (req, _ctx, s) => {
    const usuarioId = usuarioDe(s)
    const cambios = await cuerpo(req)
    const antes = await leerAjustes()
    await escribirAjustes(cambios, usuarioId)
    if (Object.keys(cambios).length === 0) return Response.json(ok(antes))
    await registrarBitacora(pool, {
        accion: 'ajustes.cambiar', exito: true, sucursalId: null, usuarioId, entidad: 'ajustes',
        detalle: Object.fromEntries(Object.keys(cambios).map((k) => [k, { antes: antes[k], despues: cambios[k] }])),
    })
    return Response.json(ok(await leerAjustes()))
})

/** GET /api/bitacora?accion&usuarioId&desde&hasta&fallidas&pagina&sucursal */
export const bitacora = conPermiso('auditoria.ver', async (req, _ctx, s) => {
    const { alcance } = actorDe(s)
    return Response.json(ok(await listarBitacora({
        sucursales: sucursalesDeFiltro(req, alcance),
        accion: parametro(req, 'accion'),
        usuarioId: enteroDeFiltro(req, 'usuarioId'),
        desde: parametro(req, 'desde'),
        hasta: parametro(req, 'hasta'),
        soloFallidas: marcaDeFiltro(req, 'fallidas'),
        pagina: enteroDeFiltro(req, 'pagina') ?? 1,
    }, alcance)))
})

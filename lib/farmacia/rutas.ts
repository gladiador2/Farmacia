// Handlers de /api/farmacia (SPEC 9).
import { conPermiso } from '../auth/guardas.ts'
import { ipDe } from '../auth/rutas.ts'
import { actorDe, enteroPositivo, parametro, sucursalDeFiltro, sucursalesDeFiltro } from '../pos/http.ts'
import { ok } from '../pos/respuesta.ts'
import { obtenerAlertas } from './alertas.ts'
import { articulosConLibro, consultarLibro, exportarLibro, verificarLibro } from './libro.ts'

/** GET /api/farmacia/alertas?sucursal */
export const alertas = conPermiso('articulos.ver', async (req, _ctx, s) => Response.json(ok(await obtenerAlertas(sucursalesDeFiltro(req, actorDe(s).alcance)))))

/** GET /api/farmacia/libro?articuloId&desde&hasta&sucursal → { articulos, libro } (libro null sin articuloId). De a una sucursal. */
export const libro = conPermiso('farmacia.controlados.auditar', async (req, _ctx, s) => {
    const id = parametro(req, 'articuloId')
    const sucursalId = sucursalDeFiltro(req, actorDe(s).alcance)
    const articulos = await articulosConLibro(sucursalId)
    const datos = id === null ? null : await consultarLibro(enteroPositivo(id, 'Artículo'), { desde: parametro(req, 'desde'), hasta: parametro(req, 'hasta') }, sucursalId)
    return Response.json(ok({ articulos, libro: datos }))
})

/** GET /api/farmacia/libro/exportar?articuloId&desde&hasta&sucursal → text/csv (BOM UTF-8, separador «;»). */
export const exportar = conPermiso('farmacia.controlados.auditar', async (req, _ctx, s) => {
    const actor = actorDe(s)
    const r = await exportarLibro(
        enteroPositivo(parametro(req, 'articuloId'), 'Artículo'),
        { desde: parametro(req, 'desde'), hasta: parametro(req, 'hasta') },
        sucursalDeFiltro(req, actor.alcance),
        actor.usuarioId,
        ipDe(req)
    )
    return new Response(r.csv, {
        status: 200,
        headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${r.nombreArchivo}"`, 'cache-control': 'no-store' },
    })
})

/** GET /api/farmacia/libro/verificar?articuloId&sucursal → VerificacionLibro (sin articuloId, todos los artículos con libro). */
export const verificar = conPermiso('farmacia.controlados.auditar', async (req, _ctx, s) => {
    const id = parametro(req, 'articuloId')
    return Response.json(ok(await verificarLibro(sucursalesDeFiltro(req, actorDe(s).alcance), id === null ? undefined : enteroPositivo(id, 'Artículo'))))
})

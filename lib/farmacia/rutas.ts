// Handlers de /api/farmacia (SPEC 9).
import { conPermiso } from '../auth/guardas.ts'
import { ipDe } from '../auth/rutas.ts'
import { enteroPositivo, parametro, usuarioDe } from '../pos/http.ts'
import { ok } from '../pos/respuesta.ts'
import { obtenerAlertas } from './alertas.ts'
import { articulosConLibro, consultarLibro, exportarLibro, verificarLibro } from './libro.ts'

/** GET /api/farmacia/alertas */
export const alertas = conPermiso('articulos.ver', async () => Response.json(ok(await obtenerAlertas())))

/** GET /api/farmacia/libro?articuloId&desde&hasta → { articulos, libro } (libro null sin articuloId). */
export const libro = conPermiso('farmacia.controlados.auditar', async (req) => {
    const id = parametro(req, 'articuloId')
    const articulos = await articulosConLibro()
    const datos = id === null ? null : await consultarLibro(enteroPositivo(id, 'Artículo'), { desde: parametro(req, 'desde'), hasta: parametro(req, 'hasta') })
    return Response.json(ok({ articulos, libro: datos }))
})

/** GET /api/farmacia/libro/exportar?articuloId&desde&hasta → text/csv (BOM UTF-8, separador «;»). */
export const exportar = conPermiso('farmacia.controlados.auditar', async (req, _ctx, s) => {
    const r = await exportarLibro(
        enteroPositivo(parametro(req, 'articuloId'), 'Artículo'),
        { desde: parametro(req, 'desde'), hasta: parametro(req, 'hasta') },
        usuarioDe(s),
        ipDe(req)
    )
    return new Response(r.csv, {
        status: 200,
        headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${r.nombreArchivo}"`, 'cache-control': 'no-store' },
    })
})

/** GET /api/farmacia/libro/verificar?articuloId → VerificacionLibro (sin articuloId, todos los artículos con libro). */
export const verificar = conPermiso('farmacia.controlados.auditar', async (req) => {
    const id = parametro(req, 'articuloId')
    return Response.json(ok(await verificarLibro(id === null ? undefined : enteroPositivo(id, 'Artículo'))))
})

// Handlers de /api/articulos (SPEC 9).
import { conPermiso } from '../auth/guardas.ts'
import { cuerpo, idDeRuta, parametro, usuarioDe } from '../pos/http.ts'
import type { ConId } from '../pos/http.ts'
import { ok } from '../pos/respuesta.ts'
import { crearArticulo, editarArticulo, listarArticulos, obtenerArticulo } from './articulos.ts'
import type { ArticuloEntrada } from './esquemas.ts'
import { alternativas, buscarArticulos } from './busqueda.ts'

/** GET /api/articulos?q&pagina&inactivos=1 → Listado<ArticuloCatalogo> */
export const listar = conPermiso('articulos.ver', async (req) => {
    const pagina = Number(parametro(req, 'pagina') ?? '1') || 1
    return Response.json(ok(await listarArticulos({ q: parametro(req, 'q') ?? '', pagina, incluirInactivos: parametro(req, 'inactivos') === '1' })))
})

/** GET /api/articulos/buscar?q → { coincidencia, articulos } (≤30) */
export const buscar = conPermiso('articulos.ver', async (req) => Response.json(ok(await buscarArticulos(parametro(req, 'q') ?? ''))))

/** GET /api/articulos/{id} → ArticuloCatalogo con sus lotes */
export const obtener = conPermiso<ConId>('articulos.ver', async (_req, ctx) => Response.json(ok(await obtenerArticulo(await idDeRuta(ctx)))))

/** GET /api/articulos/{id}/alternativas */
export const listarAlternativas = conPermiso<ConId>('articulos.ver', async (_req, ctx) => Response.json(ok(await alternativas(await idDeRuta(ctx)))))

/** POST /api/articulos: ArticuloEntrada */
export const crear = conPermiso('articulos.editar', async (req, _ctx, s) =>
    Response.json(ok(await crearArticulo((await cuerpo(req)) as ArticuloEntrada, usuarioDe(s))), { status: 201 })
)

/** PUT /api/articulos/{id}: ArticuloEntrada */
export const editar = conPermiso<ConId>('articulos.editar', async (req, ctx, s) =>
    Response.json(ok(await editarArticulo(await idDeRuta(ctx), (await cuerpo(req)) as ArticuloEntrada, usuarioDe(s))))
)

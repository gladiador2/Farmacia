// Handlers de /api/articulos (SPEC 9). El producto es de la empresa; el stock, de la sucursal desde la que se mira.
import { conPermiso } from '../auth/guardas.ts'
import type { SesionPos } from '../auth/sesiones.ts'
import { actorDe, cuerpo, enteroDeFiltro, idDeRuta, marcaDeFiltro, parametro } from '../pos/http.ts'
import type { ConId } from '../pos/http.ts'
import { ok } from '../pos/respuesta.ts'
import { sucursalVista } from '../sucursales/alcance.ts'
import { crearArticulo, editarArticulo, listarArticulos, obtenerArticulo } from './articulos.ts'
import type { ArticuloEntrada } from './esquemas.ts'
import { alternativas, buscarArticulos } from './busqueda.ts'

const desde = (s: SesionPos | null): number => sucursalVista(actorDe(s).alcance)

/** GET /api/articulos?q&pagina&inactivos=1 → Listado<ArticuloCatalogo> */
export const listar = conPermiso('articulos.ver', async (req, _ctx, s) =>
    Response.json(ok(await listarArticulos({ q: parametro(req, 'q') ?? '', pagina: enteroDeFiltro(req, 'pagina') ?? 1, incluirInactivos: marcaDeFiltro(req, 'inactivos') }, desde(s))))
)

/** GET /api/articulos/buscar?q → { coincidencia, articulos (≤30), total } */
export const buscar = conPermiso('articulos.ver', async (req, _ctx, s) => Response.json(ok(await buscarArticulos(parametro(req, 'q') ?? '', desde(s)))))

/** GET /api/articulos/{id} → ArticuloCatalogo con sus lotes */
export const obtener = conPermiso<ConId>('articulos.ver', async (_req, ctx, s) => Response.json(ok(await obtenerArticulo(await idDeRuta(ctx), desde(s)))))

/** GET /api/articulos/{id}/alternativas */
export const listarAlternativas = conPermiso<ConId>('articulos.ver', async (_req, ctx, s) => Response.json(ok(await alternativas(await idDeRuta(ctx), desde(s)))))

/** POST /api/articulos: ArticuloEntrada */
export const crear = conPermiso('articulos.editar', async (req, _ctx, s) =>
    Response.json(ok(await crearArticulo((await cuerpo(req)) as ArticuloEntrada, actorDe(s))), { status: 201 })
)

/** PUT /api/articulos/{id}: ArticuloEntrada */
export const editar = conPermiso<ConId>('articulos.editar', async (req, ctx, s) =>
    Response.json(ok(await editarArticulo(await idDeRuta(ctx), (await cuerpo(req)) as ArticuloEntrada, actorDe(s))))
)

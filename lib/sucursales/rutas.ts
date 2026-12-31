// Handlers de /api/sucursales. app/api/sucursales/**/route.ts solo los reexporta. Cuáles ve cada uno va en su sesión, no acá.
import { conPermiso } from '../auth/guardas.ts'
import { actorDe, cuerpo, idDeRuta } from '../pos/http.ts'
import type { ConId } from '../pos/http.ts'
import { ok } from '../pos/respuesta.ts'
import { crearSucursal, editarSucursal, listarSucursales } from './administrar.ts'

/** GET /api/sucursales → ListaSucursales */
export const listar = conPermiso('sucursales.administrar', async () => Response.json(ok(await listarSucursales())))

/** POST /api/sucursales { nombre, establecimiento, punto } → 201 SucursalDetalle */
export const crear = conPermiso('sucursales.administrar', async (req, _ctx, s) => Response.json(ok(await crearSucursal(await cuerpo(req), actorDe(s))), { status: 201 }))

/** PUT /api/sucursales/{id} { nombre?, activa?, confirmar? } → SucursalDetalle */
export const editar = conPermiso<ConId>('sucursales.administrar', async (req, ctx, s) => Response.json(ok(await editarSucursal(await idDeRuta(ctx), await cuerpo(req), actorDe(s)))))

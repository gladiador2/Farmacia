// Handlers de /api/cajas y /api/arqueos. app/api/{cajas,arqueos}/**/route.ts solo los reexporta.
import { conPermiso } from '../auth/guardas.ts'
import type { SesionActiva } from '../auth/guardas.ts'
import { ErrorPos } from '../pos/errores.ts'
import { actorDe, cuerpo, enteroDeFiltro, idDeRuta, marcaDeFiltro, opcionDeFiltro, parametro, sucursalesDeFiltro } from '../pos/http.ts'
import type { ConId } from '../pos/http.ts'
import { ok } from '../pos/respuesta.ts'
import type { ActorPos } from '../sucursales/alcance.ts'
import { abrirCaja, anotarManual, cerrarArqueo, listarArqueos, operacionesDelArqueo, ticketDeArqueo, verArqueo } from './arqueos.ts'
import { cajasPara, crearCaja, editarCaja } from './cajas.ts'
import { TIPOS_MOVIMIENTO_CAJA } from './cuentas.ts'

/** Los arqueos los ve quien opera la caja (los suyos) y quien tiene `caja.ver` (todos): alcanza con uno de los dos. */
function conCaja(s: SesionActiva | null): ActorPos {
    const actor = actorDe(s)
    if (!actor.permisos.has('caja.operar') && !actor.permisos.has('caja.ver')) throw new ErrorPos('SIN_PERMISO', 'No tiene permiso para esta acción')
    return actor
}

/** GET /api/cajas?sucursal (con sesión): las cajas y si están abiertas. */
export const cajas = conPermiso('sesion', async (req, _ctx, s) => {
    const actor = actorDe(s)
    return Response.json(ok(await cajasPara(actor, sucursalesDeFiltro(req, actor.alcance))))
})

/** POST /api/cajas { nombre } → 201 */
export const nuevaCaja = conPermiso('ajustes.editar', async (req, _ctx, s) => Response.json(ok(await crearCaja(await cuerpo(req), actorDe(s))), { status: 201 }))

/** PUT /api/cajas/{id} { nombre?, activa? } */
export const cambiarCaja = conPermiso<ConId>('ajustes.editar', async (req, ctx, s) => Response.json(ok(await editarCaja(await idDeRuta(ctx), await cuerpo(req), actorDe(s)))))

/** POST /api/cajas/{id}/abrir { fondoInicial } → 201 ArqueoDetalle */
export const abrir = conPermiso<ConId>('caja.operar', async (req, ctx, s) => Response.json(ok(await abrirCaja(await idDeRuta(ctx), await cuerpo(req), actorDe(s))), { status: 201 }))

/** POST /api/cajas/{id}/movimientos { idempotencia, tipo: ingreso|retiro, monto, motivo } → 201 (200 si era un reintento) */
export const anotar = conPermiso<ConId>('caja.operar', async (req, ctx, s) => {
    const r = await anotarManual(await idDeRuta(ctx), await cuerpo(req), actorDe(s))
    return Response.json(ok(r), { status: r.yaExistia ? 200 : 201 })
})

/** GET /api/arqueos?cajaId&desde&hasta&diferencia=1&sucursal&pagina → Listado<ArqueoResumen>, los cerrados */
export const arqueos = conPermiso('sesion', async (req, _ctx, s) => {
    const actor = conCaja(s)
    return Response.json(ok(await listarArqueos({
        sucursales: sucursalesDeFiltro(req, actor.alcance),
        cajaId: enteroDeFiltro(req, 'cajaId'),
        desde: parametro(req, 'desde'),
        hasta: parametro(req, 'hasta'),
        conDiferencia: marcaDeFiltro(req, 'diferencia'),
        pagina: enteroDeFiltro(req, 'pagina') ?? 1,
    }, actor)))
})

/** GET /api/arqueos/{id} → ArqueoDetalle */
export const arqueo = conPermiso<ConId>('sesion', async (_req, ctx, s) => Response.json(ok(await verArqueo(await idDeRuta(ctx), conCaja(s)))))

/** POST /api/arqueos/{id}/cerrar { contado, ultimoMovimientoId, observacion?, confirmar? } → ArqueoDetalle */
export const cerrar = conPermiso<ConId>('caja.operar', async (req, ctx, s) => Response.json(ok(await cerrarArqueo(await idDeRuta(ctx), await cuerpo(req), actorDe(s)))))

/** GET /api/arqueos/{id}/movimientos?tipo&pagina → Listado<OperacionCaja> */
export const operaciones = conPermiso<ConId>('sesion', async (req, ctx, s) => {
    const actor = conCaja(s)
    const filtro = { tipo: opcionDeFiltro(req, 'tipo', TIPOS_MOVIMIENTO_CAJA), pagina: enteroDeFiltro(req, 'pagina') ?? 1 }
    return Response.json(ok(await operacionesDelArqueo(await idDeRuta(ctx), filtro, actor)))
})

/** GET /api/arqueos/{id}/ticket?detalle=1 → { renglones, config } */
export const ticket = conPermiso<ConId>('sesion', async (req, ctx, s) => {
    const actor = conCaja(s)
    return Response.json(ok(await ticketDeArqueo(await idDeRuta(ctx), marcaDeFiltro(req, 'detalle'), actor)))
})

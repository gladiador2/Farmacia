// Handlers de /api/lotes y /api/inventario (SPEC 9).
import { conPermiso } from '../auth/guardas.ts'
import { actorDe, cuerpo, enteroDeFiltro, idDeRuta, opcionDeFiltro, parametro, sucursalesDeFiltro } from '../pos/http.ts'
import type { ConId } from '../pos/http.ts'
import { ErrorPos } from '../pos/errores.ts'
import { diaDeFiltro } from '../pos/fechas.ts'
import { ok } from '../pos/respuesta.ts'
import { sucursalVista } from '../sucursales/alcance.ts'
import { cambiarEstadoLote, lotesParaAjustar } from './lotes.ts'
import { ajustar, ingresarMercaderia, listarMovimientos, SENTIDOS_MOVIMIENTO } from './movimientos.ts'
import type { AjusteEntrada, IngresoEntrada } from './movimientos.ts'

/** POST /api/lotes: ingreso de mercadería → 201 (200 si ya estaba registrado: reintento con la misma clave). */
export const ingresar = conPermiso('stock.recibir', async (req, _ctx, s) => {
    const r = await ingresarMercaderia((await cuerpo(req)) as IngresoEntrada, actorDe(s))
    return Response.json(ok(r), { status: r.yaExistia ? 200 : 201 })
})

/** GET /api/lotes?articuloId → los lotes que se pueden ajustar (LoteAjuste[]), también los agotados. */
export const lotesDeUnArticulo = conPermiso('stock.ajustar', async (req, _ctx, s) => {
    const articuloId = enteroDeFiltro(req, 'articuloId')
    if (articuloId === null) throw new ErrorPos('VALIDACION', 'Falta «articuloId»: de qué artículo son los lotes')
    return Response.json(ok(await lotesParaAjustar(articuloId, sucursalVista(actorDe(s).alcance))))
})

/** PUT /api/lotes/{id}/estado { estado, motivo } */
export const estadoLote = conPermiso<ConId>('lotes.cambiar_estado', async (req, ctx, s) => {
    const d = await cuerpo(req)
    await cambiarEstadoLote(await idDeRuta(ctx), d as { estado: 'disponible' }, actorDe(s))
    return Response.json(ok({}))
})

/**
 * POST /api/inventario/ajustes (+ farmacia.controlados.ajustar si el artículo es controlado; lo exige el servicio)
 * → 201 (200 si ya estaba hecho: reintento con el mismo `despuesDe`).
 */
export const ajuste = conPermiso('stock.ajustar', async (req, _ctx, s) => {
    const r = await ajustar((await cuerpo(req)) as AjusteEntrada, actorDe(s))
    return Response.json(ok(r), { status: r.yaExistia ? 200 : 201 })
})

/** GET /api/inventario/movimientos?q&articuloId&loteId&desde&hasta&sentido&sucursal&pagina → kardex: Listado<MovimientoKardex> */
export const movimientos = conPermiso('articulos.ver', async (req, _ctx, s) =>
    Response.json(ok(await listarMovimientos({
        sucursales: sucursalesDeFiltro(req, actorDe(s).alcance),
        q: parametro(req, 'q') ?? undefined,
        articuloId: enteroDeFiltro(req, 'articuloId') ?? undefined,
        loteId: enteroDeFiltro(req, 'loteId') ?? undefined,
        desde: diaDeFiltro('desde', parametro(req, 'desde')) ?? undefined,
        hasta: diaDeFiltro('hasta', parametro(req, 'hasta')) ?? undefined,
        sentido: opcionDeFiltro(req, 'sentido', SENTIDOS_MOVIMIENTO) ?? undefined,
        pagina: enteroDeFiltro(req, 'pagina') ?? undefined,
    })))
)

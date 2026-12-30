// Handlers de /api/lotes y /api/inventario (SPEC 9).
import { conPermiso } from '../auth/guardas.ts'
import { cuerpo, enteroPositivo, idDeRuta, parametro, usuarioDe } from '../pos/http.ts'
import type { ConId } from '../pos/http.ts'
import { ErrorPos } from '../pos/errores.ts'
import { diaDeFiltro } from '../pos/fechas.ts'
import { ok } from '../pos/respuesta.ts'
import { cambiarEstadoLote } from './lotes.ts'
import { ajustar, ingresarMercaderia, listarMovimientos } from './movimientos.ts'
import type { AjusteEntrada, IngresoEntrada } from './movimientos.ts'

/** POST /api/lotes: ingreso de mercadería → 201 (200 si ya estaba registrado: reintento con la misma clave). */
export const ingresar = conPermiso('stock.recibir', async (req, _ctx, s) => {
    const r = await ingresarMercaderia((await cuerpo(req)) as IngresoEntrada, usuarioDe(s))
    return Response.json(ok(r), { status: r.yaExistia ? 200 : 201 })
})

/** PUT /api/lotes/{id}/estado { estado, motivo } */
export const estadoLote = conPermiso<ConId>('lotes.cambiar_estado', async (req, ctx, s) => {
    const d = await cuerpo(req)
    await cambiarEstadoLote(await idDeRuta(ctx), d as { estado: 'disponible' }, usuarioDe(s))
    return Response.json(ok({}))
})

/** POST /api/inventario/ajustes (+ farmacia.controlados.ajustar si el artículo es controlado; lo exige el servicio). */
export const ajuste = conPermiso('stock.ajustar', async (req, _ctx, s) => {
    if (!s) throw new ErrorPos('NO_AUTENTICADO', 'Inicie sesión')
    return Response.json(ok(await ajustar((await cuerpo(req)) as AjusteEntrada, s.usuarioId, s.permisos)), { status: 201 })
})

/** GET /api/inventario/movimientos?q&articuloId&loteId&desde&hasta → kardex */
export const movimientos = conPermiso('articulos.ver', async (req) => {
    const articuloId = parametro(req, 'articuloId')
    const loteId = parametro(req, 'loteId')
    return Response.json(ok(await listarMovimientos({
        q: parametro(req, 'q') ?? undefined,
        articuloId: articuloId ? enteroPositivo(articuloId, 'articuloId') : undefined,
        loteId: loteId ? enteroPositivo(loteId, 'loteId') : undefined,
        desde: diaDeFiltro('desde', parametro(req, 'desde')) ?? undefined,
        hasta: diaDeFiltro('hasta', parametro(req, 'hasta')) ?? undefined,
    })))
})

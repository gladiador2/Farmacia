// Handlers de /api/lotes y /api/inventario (SPEC 9).
import { conPermiso } from '../auth/guardas.ts'
import { cuerpo, enteroPositivo, idDeRuta, parametro, usuarioDe } from '../pos/http.ts'
import type { ConId } from '../pos/http.ts'
import { ErrorPos } from '../pos/errores.ts'
import { ok } from '../pos/respuesta.ts'
import { cambiarEstadoLote } from './lotes.ts'
import { ajustar, ingresarMercaderia, listarMovimientos } from './movimientos.ts'
import type { AjusteEntrada, IngresoEntrada } from './movimientos.ts'

function fechaOpcional(v: string | null): string | undefined {
    if (v === null || v === '') return undefined
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new ErrorPos('VALIDACION', 'Fecha AAAA-MM-DD')
    return v
}

/** POST /api/lotes: ingreso de mercadería. */
export const ingresar = conPermiso('stock.recibir', async (req, _ctx, s) =>
    Response.json(ok(await ingresarMercaderia((await cuerpo(req)) as IngresoEntrada, usuarioDe(s))), { status: 201 })
)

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

/** GET /api/inventario/movimientos?articuloId&loteId&desde&hasta → kardex */
export const movimientos = conPermiso('articulos.ver', async (req) => {
    const articuloId = parametro(req, 'articuloId')
    const loteId = parametro(req, 'loteId')
    return Response.json(ok(await listarMovimientos({
        articuloId: articuloId ? enteroPositivo(articuloId, 'articuloId') : undefined,
        loteId: loteId ? enteroPositivo(loteId, 'loteId') : undefined,
        desde: fechaOpcional(parametro(req, 'desde')),
        hasta: fechaOpcional(parametro(req, 'hasta')),
    })))
})

// Handlers de /api/ventas (SPEC 9). app/api/ventas/**/route.ts solo los reexporta.
import { conPermiso } from '../auth/guardas.ts'
import { actorDe, cuerpo, enteroDeFiltro, idDeRuta, opcionDeFiltro, parametro, sucursalesDeFiltro } from '../pos/http.ts'
import type { ConId } from '../pos/http.ts'
import { ok } from '../pos/respuesta.ts'
import { ESTADOS_VENTA, exigirVentaVisible, kudeDeVenta, listarVentas, obtenerVenta, ticketDeVenta } from './consultas.ts'
import { anularVenta } from './anular-venta.ts'
import { conciliarVenta } from './conciliar.ts'
import { crearVenta } from './crear-venta.ts'
import { crearDevolucion, reintentarDevolucion } from './devoluciones.ts'

/** POST /api/ventas?esperarSegundos=N → 201 ResultadoVenta (200 si la venta ya existía: reintento del mismo cobro). */
export const crear = conPermiso('ventas.crear', async (req, _ctx, s) => {
    const datos = await cuerpo(req)
    const esperar = parametro(req, 'esperarSegundos')
    const n = esperar === null ? undefined : Number(esperar)
    const r = await crearVenta(datos, actorDe(s), {
        esperarSegundos: n !== undefined && Number.isFinite(n) ? n : undefined,
    })
    return Response.json(ok(r), { status: r.yaExistia ? 200 : 201 })
})

/** GET /api/ventas?desde&hasta&estado&q&pagina&sucursal */
export const listar = conPermiso('ventas.ver', async (req, _ctx, s) =>
    Response.json(ok(await listarVentas({
        sucursales: sucursalesDeFiltro(req, actorDe(s).alcance),
        desde: parametro(req, 'desde'),
        hasta: parametro(req, 'hasta'),
        estado: opcionDeFiltro(req, 'estado', ESTADOS_VENTA),
        q: parametro(req, 'q'),
        pagina: enteroDeFiltro(req, 'pagina') ?? 1,
    })))
)

/** GET /api/ventas/{id} → VentaDetalle */
export const obtener = conPermiso<ConId>('ventas.ver', async (_req, ctx, s) => {
    const id = await idDeRuta(ctx)
    const actor = actorDe(s)
    // Conciliar cambia la venta: antes, que sea una que puede ver.
    await exigirVentaVisible(id, actor)
    await conciliarVenta(id)
    return Response.json(ok(await obtenerVenta(id, actor)))
})

/** GET /api/ventas/{id}/ticket → { renglones, config } (copia histórica) */
export const ticket = conPermiso<ConId>('ventas.ver', async (_req, ctx, s) => Response.json(ok(await ticketDeVenta(await idDeRuta(ctx), actorDe(s)))))

/** GET /api/ventas/{id}/kude → application/pdf */
export const kude = conPermiso<ConId>('ventas.ver', async (_req, ctx, s) => {
    const id = await idDeRuta(ctx)
    const pdf = await kudeDeVenta(id, actorDe(s))
    return new Response(new Uint8Array(pdf), {
        status: 200,
        headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="venta-${id}.pdf"`, 'cache-control': 'no-store' },
    })
})

/** POST /api/ventas/{id}/anular { motivo } → VentaDetalle */
export const anular = conPermiso<ConId>('ventas.anular', async (req, ctx, s) => {
    const id = await idDeRuta(ctx)
    const actor = actorDe(s)
    await anularVenta(id, await cuerpo(req), actor)
    return Response.json(ok(await obtenerVenta(id, actor)))
})

/** POST /api/ventas/{id}/devoluciones { idempotencia?, items: [{ ventaItemId, cantidad }], motivoSifen, motivo, cliente? } → 201 (200 si era un reintento) */
export const devolver = conPermiso<ConId>('devoluciones.crear', async (req, ctx, s) => {
    const r = await crearDevolucion(await idDeRuta(ctx), await cuerpo(req), actorDe(s))
    return Response.json(ok(r), { status: r.yaExistia ? 200 : 201 })
})

/** POST /api/devoluciones/{id}/reintentar → devolución */
export const reintentar = conPermiso<ConId>('devoluciones.crear', async (_req, ctx, s) => Response.json(ok(await reintentarDevolucion(await idDeRuta(ctx), actorDe(s)))))

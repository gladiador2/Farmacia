// Handlers de /api/ventas (SPEC 9). app/api/ventas/**/route.ts solo los reexporta.
import { conPermiso } from '../auth/guardas.ts'
import { cuerpo, idDeRuta, parametro, usuarioDe } from '../pos/http.ts'
import type { ConId } from '../pos/http.ts'
import { ok } from '../pos/respuesta.ts'
import { kudeDeVenta, listarVentas, obtenerVenta, ticketDeVenta } from './consultas.ts'
import { anularVenta } from './anular-venta.ts'
import { conciliarVenta } from './conciliar.ts'
import { crearVenta } from './crear-venta.ts'
import { crearDevolucion, reintentarDevolucion } from './devoluciones.ts'

/** POST /api/ventas?esperarSegundos=N → 201 ResultadoVenta (200 si la venta ya existía: reintento del mismo cobro). */
export const crear = conPermiso('ventas.crear', async (req, _ctx, s) => {
    const datos = await cuerpo(req)
    const esperar = parametro(req, 'esperarSegundos')
    const n = esperar === null ? undefined : Number(esperar)
    const r = await crearVenta(datos, { usuarioId: usuarioDe(s), permisos: s?.permisos ?? new Set() }, {
        esperarSegundos: n !== undefined && Number.isFinite(n) ? n : undefined,
    })
    return Response.json(ok(r), { status: r.yaExistia ? 200 : 201 })
})

/** GET /api/ventas?desde&hasta&estado&q&pagina */
export const listar = conPermiso('ventas.ver', async (req) => {
    const pagina = Number(parametro(req, 'pagina') ?? '1')
    return Response.json(ok(await listarVentas({
        desde: parametro(req, 'desde'),
        hasta: parametro(req, 'hasta'),
        estado: parametro(req, 'estado'),
        q: parametro(req, 'q'),
        pagina: Number.isSafeInteger(pagina) ? pagina : 1,
    })))
})

/** GET /api/ventas/{id} → VentaDetalle */
export const obtener = conPermiso<ConId>('ventas.ver', async (_req, ctx) => {
    const id = await idDeRuta(ctx)
    await conciliarVenta(id)
    return Response.json(ok(await obtenerVenta(id)))
})

/** GET /api/ventas/{id}/ticket → { renglones, config } (copia histórica) */
export const ticket = conPermiso<ConId>('ventas.ver', async (_req, ctx) => Response.json(ok(await ticketDeVenta(await idDeRuta(ctx)))))

/** GET /api/ventas/{id}/kude → application/pdf */
export const kude = conPermiso<ConId>('ventas.ver', async (_req, ctx) => {
    const id = await idDeRuta(ctx)
    const pdf = await kudeDeVenta(id)
    return new Response(new Uint8Array(pdf), {
        status: 200,
        headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="venta-${id}.pdf"`, 'cache-control': 'no-store' },
    })
})

/** POST /api/ventas/{id}/anular { motivo } → VentaDetalle */
export const anular = conPermiso<ConId>('ventas.anular', async (req, ctx, s) => {
    const id = await idDeRuta(ctx)
    await anularVenta(id, await cuerpo(req), usuarioDe(s))
    return Response.json(ok(await obtenerVenta(id)))
})

/** POST /api/ventas/{id}/devoluciones { idempotencia?, items: [{ ventaItemId, cantidad }], motivoSifen, motivo, cliente? } → 201 (200 si era un reintento) */
export const devolver = conPermiso<ConId>('devoluciones.crear', async (req, ctx, s) => {
    const r = await crearDevolucion(await idDeRuta(ctx), await cuerpo(req), usuarioDe(s))
    return Response.json(ok(r), { status: r.yaExistia ? 200 : 201 })
})

/** POST /api/devoluciones/{id}/reintentar → devolución */
export const reintentar = conPermiso<ConId>('devoluciones.crear', async (_req, ctx, s) => Response.json(ok(await reintentarDevolucion(await idDeRuta(ctx), usuarioDe(s)))))

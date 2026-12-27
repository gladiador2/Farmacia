// Handlers de /api/comprobantes (SPEC 8.2, 8.4 y 9).
import { conPermiso } from '../auth/guardas.ts'
import { ipDe } from '../auth/rutas.ts'
import { leerAjustes, escribirAjuste } from '../pos/ajustes.ts'
import { pool } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { cuerpo, usuarioDe } from '../pos/http.ts'
import { ok } from '../pos/respuesta.ts'
import { leerConfig } from '../sifen/config/configuracion.ts'
import { cambiarKude, cambiarLogo, quitarLogo } from '../sifen/servicios/ajustes.ts'
import { logoVigente } from '../sifen/pos-puente.ts'
import { archivarLogoActual, guardarPlantilla, logoArchivado, plantillaVigente, versionesPlantilla } from './plantillas.ts'

const actor = (usuarioId: number) => ({ usuarioId, tokenId: null })

export interface EstadoComprobantes {
    plantilla: Awaited<ReturnType<typeof plantillaVigente>>
    versiones: Awaited<ReturnType<typeof versionesPlantilla>>
    kudeFormato: 'A4' | 'Ticket'
    impresionFactura: 'kude_pdf' | 'ticket'
    logoSha256: string | null
}

async function estado(): Promise<EstadoComprobantes> {
    const logo = await logoVigente(pool)
    const ajustes = await leerAjustes()
    return {
        plantilla: await plantillaVigente(),
        versiones: await versionesPlantilla(),
        kudeFormato: await leerConfig('kude.formato'),
        impresionFactura: ajustes['comprobantes.impresionFactura'] === 'ticket' ? 'ticket' : 'kude_pdf',
        logoSha256: logo?.sha256 ?? null,
    }
}

/** GET /api/comprobantes/plantilla (con sesión: la usa la vista previa del ticket al vender). */
export const obtener = conPermiso('sesion', async () => Response.json(ok(await estado())))

/** PUT /api/comprobantes/plantilla → nueva versión. */
export const guardar = conPermiso('comprobantes.configurar', async (req, _ctx, s) => {
    await guardarPlantilla(await cuerpo(req), usuarioDe(s))
    return Response.json(ok(await estado()))
})

/** PUT /api/comprobantes/kude { formato, impresionFactura? } */
export const kude = conPermiso('comprobantes.configurar', async (req, _ctx, s) => {
    const b = await cuerpo(req)
    const formato = b['formato']
    if (formato !== 'A4' && formato !== 'Ticket') throw new ErrorPos('VALIDACION', 'El formato del KuDE es A4 o Ticket')
    await cambiarKude({ formato }, actor(usuarioDe(s)))
    if (b['impresionFactura'] !== undefined) await escribirAjuste('comprobantes.impresionFactura', b['impresionFactura'], usuarioDe(s))
    return Response.json(ok(await estado()))
})

/** PUT /api/comprobantes/logo { tipoMime, contenidoBase64 } — lo guarda el motor y se archiva. */
export const subirLogo = conPermiso('comprobantes.configurar', async (req, _ctx, s) => {
    const b = await cuerpo(req)
    const tipoMime = b['tipoMime']
    const contenido = b['contenidoBase64']
    if (tipoMime !== 'image/png' && tipoMime !== 'image/jpeg') throw new ErrorPos('VALIDACION', 'El logo es PNG o JPEG')
    if (typeof contenido !== 'string' || contenido.length === 0) throw new ErrorPos('VALIDACION', 'Falta la imagen')
    if (Buffer.byteLength(contenido, 'base64') > 500 * 1024) throw new ErrorPos('VALIDACION', 'El logo puede pesar hasta 500 KB')
    await cambiarLogo({ tipoMime, archivoBase64: contenido }, actor(usuarioDe(s)), ipDe(req))
    await archivarLogoActual(pool)
    return Response.json(ok(await estado()))
})

/** DELETE /api/comprobantes/logo */
export const borrarLogo = conPermiso('comprobantes.configurar', async (req, _ctx, s) => {
    await quitarLogo(actor(usuarioDe(s)), ipDe(req))
    return Response.json(ok(await estado()))
})

/** GET /api/comprobantes/logo/{sha}: imagen archivada (vista previa y reimpresión). */
export const verLogo = conPermiso<{ params: Promise<{ sha: string }> }>('sesion', async (_req, ctx) => {
    const { sha } = await ctx.params
    if (!/^[0-9a-f]{64}$/.test(sha)) throw new ErrorPos('VALIDACION', 'Identificador de logo inválido')
    let l = await logoArchivado(sha)
    if (l === null) {
        // El logo actual todavía no se archivó (se cambió por la ruta del motor): se archiva al pedirlo.
        const vigente = await logoVigente(pool)
        if (vigente?.sha256 === sha) {
            await archivarLogoActual(pool)
            l = { tipoMime: vigente.tipoMime, contenido: vigente.contenido }
        }
    }
    if (l === null) throw new ErrorPos('NO_ENCONTRADO', 'No existe ese logo')
    return new Response(new Uint8Array(l.contenido), {
        headers: { 'content-type': l.tipoMime, 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' },
    })
})

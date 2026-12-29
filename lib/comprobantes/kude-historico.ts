// KuDE histórico (SPEC 8.4): el PDF de una venta vieja con el formato y el logo que tenía al venderse.
// No modifica lib/sifen/kude/kude.ts: repite su rutaDelLogo con el logo de pos.logos_historial y llama al generador.
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { DIR_CACHE, DIR_TEMP } from '../sifen/config/paths.ts'
import { generateKuDE } from '../sifen/kude/kudeGenerador.ts'
import type { FormatoKude } from '../sifen/kude/kude.ts'
import { pool } from '../pos/db.ts'
import type { Ejecutor } from '../pos/db.ts'
import { logoArchivado } from './plantillas.ts'

// Misma firma declarada en lib/sifen/kude/kude.ts:14 (el generador tiene @ts-nocheck).
const generar = generateKuDE as (xml: string, salida: string, logo: string | null, formato: FormatoKude, marca: string | null) => Promise<string>

async function existe(ruta: string): Promise<boolean> {
    try {
        await fs.access(ruta)
        return true
    } catch {
        return false
    }
}

/** Escribe el logo archivado en DIR_CACHE una sola vez (archivo temporal y rename, como rutaDelLogo del motor). */
export async function rutaDelLogoHistorico(sha256: string, c: Ejecutor = pool): Promise<string | null> {
    const logo = await logoArchivado(sha256, c)
    if (logo === null) return null
    const extension = logo.tipoMime === 'image/png' ? 'png' : 'jpg'
    const destino = path.join(DIR_CACHE, `logo-${sha256}.${extension}`)
    if (await existe(destino)) return destino
    await fs.mkdir(DIR_CACHE, { recursive: true })
    const parcial = path.join(DIR_CACHE, `logo-${sha256}.${randomUUID()}.tmp`)
    try {
        await fs.writeFile(parcial, logo.contenido)
        await fs.rename(parcial, destino)
    } finally {
        await fs.rm(parcial, { force: true })
    }
    return destino
}

/** `marca`: aviso para la reimpresión de una venta que ya no vale (`marcaDeAnulacion` en ticket.ts). */
export async function generarKudeHistorico(xml: string, formato: FormatoKude, logoSha256: string | null, marca: string | null = null): Promise<Buffer> {
    await fs.mkdir(DIR_TEMP, { recursive: true })
    const rutaPdf = path.join(DIR_TEMP, `kude-${randomUUID()}.pdf`)
    try {
        const rutaLogo = logoSha256 === null ? null : await rutaDelLogoHistorico(logoSha256)
        await generar(xml, rutaPdf, rutaLogo, formato, marca)
        return await fs.readFile(rutaPdf)
    } finally {
        await fs.rm(rutaPdf, { force: true })
    }
}

// Quién es la farmacia: nombre, RUC y logo. Son los de la factura electrónica (esquema sifen), leídos con una consulta sola:
// la pantalla de ingreso no carga el motor SIFEN, y quien no puede ver su configuración también los necesita.
import { consultar, pool } from './db.ts'
import type { Ejecutor } from './db.ts'

export interface Negocio {
    /** El que se muestra: nombre de fantasía o, si no tiene, razón social. */
    nombre: string | null
    nombreFantasia: string | null
    razonSocial: string | null
    /** Con dígito verificador. */
    ruc: string | null
    /** La imagen está en /api/comprobantes/logo/{sha}. */
    logoSha256: string | null
}

const SIN_DATOS: Negocio = { nombre: null, nombreFantasia: null, razonSocial: null, ruc: null, logoSha256: null }

/** Va en null lo que todavía no se configuró, y todo si la base no responde. */
export async function datosDelNegocio(c: Ejecutor = pool): Promise<Negocio> {
    try {
        const [n] = await consultar<Negocio & Record<string, unknown>>(
            `SELECT coalesce(nullif(btrim(e.nombre_fantasia), ''), e.razon_social) AS nombre, e.nombre_fantasia AS "nombreFantasia",
                    e.razon_social AS "razonSocial", e.ruc || '-' || e.dv AS ruc,
                    (SELECT a.sha256 FROM sifen.archivos a WHERE a.nombre = 'logo') AS "logoSha256"
             FROM (VALUES (1)) uno (id) LEFT JOIN sifen.emisor e ON e.id = uno.id`,
            [],
            c
        )
        return n ?? SIN_DATOS
    } catch {
        return SIN_DATOS
    }
}

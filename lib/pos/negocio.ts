// Nombre de la farmacia para las pantallas que todavía no tienen sesión (el ingreso).
// Es una consulta sola al emisor: la pantalla de ingreso no carga el motor SIFEN.
import { consultar } from './db.ts'

/** Nombre de fantasía (o razón social) del emisor; null si todavía no se configuró o la base no responde. */
export async function nombreDelNegocio(): Promise<string | null> {
    try {
        const filas = await consultar<{ nombre: string | null }>(
            'select coalesce(nullif(btrim(e.nombre_fantasia), \'\'), e.razon_social) as nombre from sifen.emisor e order by e.id limit 1'
        )
        return filas[0]?.nombre ?? null
    } catch {
        return null
    }
}

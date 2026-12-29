// Reintentos sin duplicar (ventas, ingresos y devoluciones). La pantalla genera una clave por operación y el servidor la
// guarda con el hash del pedido: si se corta la respuesta, repetir el mismo pedido devuelve lo que ya se registró.
import { createHash } from 'node:crypto'
import type { PoolClient } from 'pg'

/** JSON con las claves ordenadas y sin los campos indefinidos: el mismo pedido da siempre el mismo texto. */
export function jsonCanonico(valor: unknown): string {
    if (Array.isArray(valor)) return `[${valor.map(jsonCanonico).join(',')}]`
    if (valor !== null && typeof valor === 'object') {
        const obj = valor as Record<string, unknown>
        return `{${Object.keys(obj)
            .filter((k) => obj[k] !== undefined)
            .sort()
            .map((k) => `${JSON.stringify(k)}:${jsonCanonico(obj[k])}`)
            .join(',')}}`
    }
    return JSON.stringify(valor)
}

/** sha256 del pedido (sin su clave), para distinguir un reintento de otro pedido que trae la misma clave. */
export function hashDePedido(pedido: unknown): string {
    return createHash('sha256').update(jsonCanonico(pedido), 'utf8').digest('hex')
}

/** Hasta el fin de la transacción, otro pedido con la misma clave espera: así dos iguales a la vez se registran una vez. */
export async function bloquearClave(c: PoolClient, clave: string): Promise<void> {
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [clave])
}

import type { PoolClient } from 'pg'
import { conTransaccion } from '../sifen/db/pool.ts'

export { pool, consultar, cerrarPool } from '../sifen/db/pool.ts'
export type { Ejecutor } from '../sifen/db/pool.ts'

export async function enTransaccion<T>(fn: (c: PoolClient) => Promise<T>, opciones: { lockTimeoutMs?: number; statementTimeoutMs?: number } = {}): Promise<T> {
    const lockTimeoutMs = opciones.lockTimeoutMs ?? 5000
    const statementTimeoutMs = opciones.statementTimeoutMs ?? 20000
    return conTransaccion(async (c) => {
        await c.query(`SET LOCAL lock_timeout = '${lockTimeoutMs}ms'`)
        await c.query(`SET LOCAL statement_timeout = '${statementTimeoutMs}ms'`)
        return await fn(c)
    })
}

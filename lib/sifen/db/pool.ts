// ADAPTADO para farmacia (original: BackendApp src/db/pool.ts).
// Diferencias con BackendApp:
//  - Usa DATABASE_URL (la base `farmacia`) con search_path=sifen,public: las tablas de facturación electrónica viven en
//    el esquema `sifen` (db/sifen/*.sql) y el SQL copiado de BackendApp las nombra sin esquema.
//  - Los lectores de tipos van en este pool (TypeOverrides) y no en pg.types: no cambian lo que lee lib/db.ts.
//  - Un solo pool por proceso (globalThis): Next.js puede cargar este módulo más de una vez.
import pg from 'pg';
import type { PoolClient, PoolConfig, QueryResultRow } from 'pg';
import { estadoGlobal } from '../utils/global.ts';
import { logger } from '../utils/logger.ts';

const { Pool, TypeOverrides } = pg;

const ESQUEMA_SIFEN = 'sifen';

function crearPool(): pg.Pool {
  // timestamp sin zona y date se leen como texto: no se corren de día por la zona del proceso.
  const tipos = new TypeOverrides();
  tipos.setTypeParser(1114, (v: string) => v);
  tipos.setTypeParser(1082, (v: string) => v);

  const configuracion: PoolConfig = {
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    application_name: 'farmacia-sifen',
    options: `-c search_path=${ESQUEMA_SIFEN},public`,
    types: tipos,
  };
  const url = process.env['DATABASE_URL']?.trim();
  if (url !== undefined && url !== '') configuracion.connectionString = url;

  const nuevo = new Pool(configuracion);
  nuevo.on('error', (e: Error) => {
    logger.error('Error en una conexión inactiva de PostgreSQL', { error: e.message });
  });
  return nuevo;
}

const estado = estadoGlobal('pool', () => ({ pool: crearPool() }));

export const pool: pg.Pool = estado.pool;

export type Ejecutor = pg.Pool | PoolClient;

export async function consultar<T extends QueryResultRow>(
  sql: string,
  parametros: unknown[] = [],
  ejecutor: Ejecutor = pool,
): Promise<T[]> {
  const r = await ejecutor.query<T>(sql, parametros);
  return r.rows;
}

export async function conTransaccion<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    try {
      const resultado = await fn(cliente);
      const confirmacion = await cliente.query('COMMIT');
      // Una transacción abortada responde COMMIT con la etiqueta ROLLBACK y sin error.
      if (confirmacion.command === 'ROLLBACK') {
        throw new Error('La transacción fue revertida por PostgreSQL al confirmar');
      }
      return resultado;
    } catch (e) {
      try {
        await cliente.query('ROLLBACK');
      } catch (e2) {
        logger.error('No se pudo revertir la transacción', { error: e2 instanceof Error ? e2.message : String(e2) });
      }
      throw e;
    }
  } finally {
    cliente.release();
  }
}

export async function cerrarPool(): Promise<void> {
  await pool.end();
}

// Timbrados. Quien llama maneja la transacción.
import { consultar } from '../db/pool.ts';
import type { Ejecutor } from '../db/pool.ts';
import type { Ambiente, Timbrado } from '../domain/contratos.ts';

const COLUMNAS = `id, numero, fecha_inicio AS "fechaInicio", fecha_fin AS "fechaFin", ambiente, activo, observacion,
  (csc_cifrado IS NOT NULL) AS "cscConfigurado", id_csc AS "idCsc"`;

/** Todos los timbrados, ordenados por ambiente y número. */
export async function listarTimbrados(c: Ejecutor): Promise<Timbrado[]> {
  return consultar<Timbrado>(`SELECT ${COLUMNAS} FROM timbrados ORDER BY ambiente, numero`, [], c);
}

export async function obtenerTimbrado(c: Ejecutor, id: number, bloquear = false): Promise<Timbrado | null> {
  const filas = await consultar<Timbrado>(
    `SELECT ${COLUMNAS} FROM timbrados WHERE id = $1 ${bloquear ? 'FOR UPDATE' : ''}`,
    [id],
    c,
  );
  return filas[0] ?? null;
}

export async function insertarTimbrado(
  c: Ejecutor,
  d: { numero: string; fechaInicio: string; fechaFin: string | null; ambiente: Ambiente; observacion: string | null },
): Promise<Timbrado> {
  const filas = await consultar<Timbrado>(
    `INSERT INTO timbrados (numero, fecha_inicio, fecha_fin, ambiente, observacion)
     VALUES ($1, $2::date, $3::date, $4, $5) RETURNING ${COLUMNAS}`,
    [d.numero, d.fechaInicio, d.fechaFin, d.ambiente, d.observacion],
    c,
  );
  return filas[0] as Timbrado;
}

export async function actualizarTimbrado(
  c: Ejecutor,
  id: number,
  d: { fechaInicio: string; fechaFin: string | null; activo: boolean; observacion: string | null },
): Promise<void> {
  await consultar(
    'UPDATE timbrados SET fecha_inicio = $2::date, fecha_fin = $3::date, activo = $4, observacion = $5 WHERE id = $1',
    [id, d.fechaInicio, d.fechaFin, d.activo, d.observacion],
    c,
  );
}

export async function contarNumeracionesDeTimbrado(c: Ejecutor, id: number): Promise<number> {
  const [f] = await consultar<{ n: number }>('SELECT count(*)::int AS n FROM numeraciones WHERE timbrado_id = $1', [id], c);
  return f?.n ?? 0;
}

export async function eliminarTimbrado(c: Ejecutor, id: number): Promise<void> {
  await consultar('DELETE FROM timbrados WHERE id = $1', [id], c);
}

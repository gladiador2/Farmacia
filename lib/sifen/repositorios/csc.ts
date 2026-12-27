// CSC por ambiente (valor por defecto) y por timbrado. El valor sigue cifrado: descifrarlo es trabajo de quien lo usa (nucleo/contexto.ts).
import { consultar } from '../db/pool.ts';
import type { Ejecutor } from '../db/pool.ts';
import type { Ambiente } from '../domain/contratos.ts';

export interface FilaCsc {
  ambiente: Ambiente;
  idCsc: string;
  cscCifrado: string;
}

export async function obtenerCsc(c: Ejecutor, ambiente: Ambiente): Promise<FilaCsc | null> {
  const filas = await consultar<{ ambiente: Ambiente; id_csc: string; csc_cifrado: string }>(
    'SELECT ambiente, id_csc, csc_cifrado FROM csc WHERE ambiente = $1',
    [ambiente],
    c,
  );
  const f = filas[0];
  return f === undefined ? null : { ambiente: f.ambiente, idCsc: f.id_csc, cscCifrado: f.csc_cifrado };
}

/** Qué ambientes tienen CSC y con qué id. Nunca trae el valor del CSC, ni siquiera cifrado. */
export async function listarCscSinValor(c: Ejecutor): Promise<Array<{ ambiente: Ambiente; idCsc: string }>> {
  return consultar<{ ambiente: Ambiente; idCsc: string }>('SELECT ambiente, id_csc AS "idCsc" FROM csc ORDER BY ambiente', [], c);
}

/** Crea o reemplaza el CSC del ambiente. `cscCifrado` ya viene cifrado. */
export async function guardarCsc(
  c: Ejecutor,
  d: { ambiente: Ambiente; idCsc: string; cscCifrado: string },
  usuarioId: number | null,
): Promise<void> {
  await consultar(
    `INSERT INTO csc (ambiente, id_csc, csc_cifrado, actualizado_por) VALUES ($1, $2, $3, $4)
     ON CONFLICT (ambiente) DO UPDATE
       SET id_csc = EXCLUDED.id_csc, csc_cifrado = EXCLUDED.csc_cifrado, actualizado_por = EXCLUDED.actualizado_por`,
    [d.ambiente, d.idCsc, d.cscCifrado, usuarioId],
    c,
  );
}

export interface FilaCscTimbrado {
  idCsc: string;
  cscCifrado: string;
}

/** El CSC propio del timbrado, o null si no lo tiene. */
export async function obtenerCscDeTimbrado(c: Ejecutor, timbradoId: number): Promise<FilaCscTimbrado | null> {
  const filas = await consultar<{ id_csc: string | null; csc_cifrado: string | null }>(
    'SELECT id_csc, csc_cifrado FROM timbrados WHERE id = $1',
    [timbradoId],
    c,
  );
  const f = filas[0];
  return f === undefined || f.id_csc === null || f.csc_cifrado === null ? null : { idCsc: f.id_csc, cscCifrado: f.csc_cifrado };
}

/** Guarda el CSC propio del timbrado. `cscCifrado` ya viene cifrado. Devuelve false si el timbrado no existe. */
export async function guardarCscDeTimbrado(
  c: Ejecutor,
  d: { timbradoId: number; idCsc: string; cscCifrado: string },
): Promise<boolean> {
  const filas = await consultar(
    'UPDATE timbrados SET id_csc = $2, csc_cifrado = $3 WHERE id = $1 RETURNING id',
    [d.timbradoId, d.idCsc, d.cscCifrado],
    c,
  );
  return filas.length > 0;
}

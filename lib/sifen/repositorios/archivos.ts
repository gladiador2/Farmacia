// Archivos pequeños guardados en la base (hoy solo el logo del KUDE, §14.1).
import { createHash } from 'node:crypto';
import { consultar } from '../db/pool.ts';
import type { Ejecutor } from '../db/pool.ts';
import type { Actor } from '../domain/actor.ts';

export type NombreArchivo = 'logo';
export type TipoMimeArchivo = 'image/png' | 'image/jpeg';

export interface Archivo {
  tipoMime: TipoMimeArchivo;
  contenido: Buffer;
  sha256: string;
}

export async function obtenerArchivo(c: Ejecutor, nombre: NombreArchivo): Promise<Archivo | null> {
  const filas = await consultar<{ tipo_mime: TipoMimeArchivo; contenido: Buffer; sha256: string }>(
    'SELECT tipo_mime, contenido, sha256 FROM archivos WHERE nombre = $1',
    [nombre],
    c,
  );
  const f = filas[0];
  if (f === undefined) return null;
  return { tipoMime: f.tipo_mime, contenido: f.contenido, sha256: f.sha256 };
}

/** Guarda (o reemplaza) el archivo y devuelve su sha256. */
export async function guardarArchivo(
  c: Ejecutor,
  a: { nombre: NombreArchivo; tipoMime: TipoMimeArchivo; contenido: Buffer },
  actor: Actor,
): Promise<string> {
  const sha256 = createHash('sha256').update(a.contenido).digest('hex');
  await consultar(
    `INSERT INTO archivos (nombre, tipo_mime, contenido, sha256, actualizado_por)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (nombre) DO UPDATE
       SET tipo_mime = EXCLUDED.tipo_mime, contenido = EXCLUDED.contenido,
           sha256 = EXCLUDED.sha256, actualizado_por = EXCLUDED.actualizado_por`,
    [a.nombre, a.tipoMime, a.contenido, sha256, actor.usuarioId],
    c,
  );
  return sha256;
}

export async function borrarArchivo(c: Ejecutor, nombre: NombreArchivo): Promise<void> {
  await consultar('DELETE FROM archivos WHERE nombre = $1', [nombre], c);
}

/** Si el archivo existe, sin traer su contenido. */
export async function existeArchivo(c: Ejecutor, nombre: NombreArchivo): Promise<boolean> {
  const filas = await consultar('SELECT 1 FROM archivos WHERE nombre = $1', [nombre], c);
  return filas.length > 0;
}

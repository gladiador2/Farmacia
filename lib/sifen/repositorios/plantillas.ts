// Plantillas de JSON guardadas por los usuarios (tabla plantillas_json, §13.2).
import { consultar } from '../db/pool.ts';
import type { Plantilla } from '../domain/contratos.ts';
import { aIsoUtc } from '../domain/fechas.ts';

interface FilaPlantilla {
  id: number;
  nombre: string;
  formato: 'minimo' | 'completo';
  tipo_documento: 1 | 5;
  contenido: unknown;
  actualizado_en: Date;
}

const COLUMNAS = 'id, nombre, formato, tipo_documento, contenido, actualizado_en';

function aPlantilla(f: FilaPlantilla): Plantilla {
  return { id: f.id, nombre: f.nombre, formato: f.formato, tipoDocumento: f.tipo_documento, contenido: f.contenido, actualizadoEn: aIsoUtc(f.actualizado_en) };
}

export interface DatosPlantilla {
  nombre: string;
  formato: 'minimo' | 'completo';
  tipoDocumento: 1 | 5;
  contenido: Record<string, unknown>;
}

export async function listarPlantillasBd(): Promise<Plantilla[]> {
  const filas = await consultar<FilaPlantilla>(`SELECT ${COLUMNAS} FROM plantillas_json ORDER BY nombre, id`);
  return filas.map(aPlantilla);
}

export async function insertarPlantilla(d: DatosPlantilla, usuarioId: number | null): Promise<Plantilla> {
  const filas = await consultar<FilaPlantilla>(
    `INSERT INTO plantillas_json (nombre, formato, tipo_documento, contenido, creado_por)
     VALUES ($1, $2, $3, $4::jsonb, $5) RETURNING ${COLUMNAS}`,
    [d.nombre, d.formato, d.tipoDocumento, JSON.stringify(d.contenido), usuarioId],
  );
  return aPlantilla(filas[0] as FilaPlantilla);
}

export async function actualizarPlantillaBd(id: number, d: DatosPlantilla): Promise<Plantilla | null> {
  const filas = await consultar<FilaPlantilla>(
    `UPDATE plantillas_json SET nombre = $2, formato = $3, tipo_documento = $4, contenido = $5::jsonb
     WHERE id = $1 RETURNING ${COLUMNAS}`,
    [id, d.nombre, d.formato, d.tipoDocumento, JSON.stringify(d.contenido)],
  );
  return filas[0] === undefined ? null : aPlantilla(filas[0]);
}

export async function borrarPlantillaBd(id: number): Promise<boolean> {
  const filas = await consultar<{ id: number }>('DELETE FROM plantillas_json WHERE id = $1 RETURNING id', [id]);
  return filas.length > 0;
}

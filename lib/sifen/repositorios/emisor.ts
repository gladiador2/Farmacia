// Emisor (fila única) y sus actividades económicas.
import { consultar } from '../db/pool.ts';
import type { Ejecutor } from '../db/pool.ts';

export interface Emisor {
  ruc: string;
  dv: number;
  razonSocial: string;
  nombreFantasia: string | null;
  tipoContribuyente: number;
  tipoRegimen: number | null;
}

export interface Actividad {
  codigo: string;
  descripcion: string;
  orden: number;
}

export async function obtenerEmisor(c: Ejecutor): Promise<Emisor | null> {
  const filas = await consultar<{
    ruc: string;
    dv: number;
    razon_social: string;
    nombre_fantasia: string | null;
    tipo_contribuyente: number;
    tipo_regimen: number | null;
  }>('SELECT ruc, dv, razon_social, nombre_fantasia, tipo_contribuyente, tipo_regimen FROM emisor WHERE id = 1', [], c);
  const f = filas[0];
  if (f === undefined) return null;
  return {
    ruc: f.ruc,
    dv: f.dv,
    razonSocial: f.razon_social,
    nombreFantasia: f.nombre_fantasia,
    tipoContribuyente: f.tipo_contribuyente,
    tipoRegimen: f.tipo_regimen,
  };
}

export async function listarActividades(c: Ejecutor): Promise<Actividad[]> {
  return consultar<Actividad>(
    'SELECT codigo, descripcion, orden FROM actividades_economicas ORDER BY orden, codigo',
    [],
    c,
  );
}

/** Crea o reemplaza la fila 1. Debe ir primero en la transacción: bloquea la fila y serializa a dos escritores. */
export async function guardarEmisor(
  c: Ejecutor,
  d: {
    ruc: string; dv: number; razonSocial: string; nombreFantasia: string | null;
    tipoContribuyente: number; tipoRegimen: number | null;
  },
  actualizadoPor: number | null,
): Promise<void> {
  await consultar(
    `INSERT INTO emisor (id, ruc, dv, razon_social, nombre_fantasia, tipo_contribuyente, tipo_regimen, actualizado_por)
     VALUES (1, $1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (id) DO UPDATE SET ruc = EXCLUDED.ruc, dv = EXCLUDED.dv, razon_social = EXCLUDED.razon_social,
       nombre_fantasia = EXCLUDED.nombre_fantasia, tipo_contribuyente = EXCLUDED.tipo_contribuyente,
       tipo_regimen = EXCLUDED.tipo_regimen, actualizado_por = EXCLUDED.actualizado_por`,
    [d.ruc, d.dv, d.razonSocial, d.nombreFantasia, d.tipoContribuyente, d.tipoRegimen, actualizadoPor],
    c,
  );
}

/** Reemplaza todas las actividades; `orden` = posición + 1. */
export async function reemplazarActividades(c: Ejecutor, actividades: Array<{ codigo: string; descripcion: string }>): Promise<void> {
  await consultar('DELETE FROM actividades_economicas', [], c);
  for (const [i, a] of actividades.entries()) {
    await consultar(
      'INSERT INTO actividades_economicas (codigo, descripcion, orden) VALUES ($1, $2, $3)',
      [a.codigo, a.descripcion, i + 1],
      c,
    );
  }
}

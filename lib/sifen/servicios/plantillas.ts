// Plantillas de JSON (§10.9). Las reglas replican los CHECK de plantillas_json.
import { z } from 'zod';
import type { Actor } from '../domain/actor.ts';
import type { Plantilla } from '../domain/contratos.ts';
import { ErrorApi } from '../domain/errores.ts';
import {
  actualizarPlantillaBd, borrarPlantillaBd, insertarPlantilla, listarPlantillasBd,
} from '../repositorios/plantillas.ts';
import type { DatosPlantilla } from '../repositorios/plantillas.ts';

export const esquemaPlantilla = z.strictObject({
  nombre: z.string().trim().min(1).max(80),
  formato: z.enum(['minimo', 'completo']),
  tipoDocumento: z.literal([1, 5]),
  contenido: z.record(z.string(), z.unknown()),
});

function esNombreRepetido(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  const x = e as { code?: unknown; constraint?: unknown };
  return x.code === '23505' && x.constraint === 'plantillas_nombre_unico';
}

const CONFLICTO_NOMBRE = (): ErrorApi => new ErrorApi('CONFLICTO', 'Ya existe una plantilla con ese nombre');

export async function listarPlantillas(): Promise<Plantilla[]> {
  return listarPlantillasBd();
}

export async function crearPlantilla(d: DatosPlantilla, actor: Actor): Promise<Plantilla> {
  try {
    return await insertarPlantilla(d, actor.usuarioId);
  } catch (e) {
    if (esNombreRepetido(e)) throw CONFLICTO_NOMBRE();
    throw e;
  }
}

export async function actualizarPlantilla(id: number, d: DatosPlantilla, _actor: Actor): Promise<Plantilla> {
  let p: Plantilla | null;
  try {
    p = await actualizarPlantillaBd(id, d);
  } catch (e) {
    if (esNombreRepetido(e)) throw CONFLICTO_NOMBRE();
    throw e;
  }
  if (p === null) throw new ErrorApi('NO_ENCONTRADO', 'No existe la plantilla');
  return p;
}

export async function borrarPlantilla(id: number): Promise<void> {
  if (!(await borrarPlantillaBd(id))) throw new ErrorApi('NO_ENCONTRADO', 'No existe la plantilla');
}

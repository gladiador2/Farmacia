// Regla de CSC en producción (uno por timbrado, con el de ambiente como respaldo).
import type { Ambiente } from './contratos.ts';

/**
 * En producción cada timbrado activo con numeración activa necesita CSC propio o el de ambiente.
 * Sin ningún timbrado en uso tampoco hay CSC que alcance (falta). En test nunca falta: se usa el CSC genérico.
 */
export function cscDeProduccionCompleto(
  timbrados: Array<{ id: number; ambiente: Ambiente; activo: boolean; cscConfigurado: boolean }>,
  numeraciones: Array<{ timbradoId: number; ambiente: Ambiente; activo: boolean }>,
  cscDeAmbiente: boolean,
): boolean {
  if (cscDeAmbiente) return true;
  const enUso = timbrados.filter((t) =>
    t.ambiente === 'prod' && t.activo && numeraciones.some((n) => n.timbradoId === t.id && n.ambiente === 'prod' && n.activo));
  return enUso.length > 0 && enUso.every((t) => t.cscConfigurado);
}

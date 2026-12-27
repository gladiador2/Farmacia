// Verificación de los cambios propios sobre las librerías SIFEN (§16.3). Solo lectura: nunca escribe en node_modules.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { RAIZ_PROYECTO } from '../config/paths.ts';
import { estadoGlobal } from '../utils/global.ts';
import { logger } from '../utils/logger.ts';

export interface EstadoParches {
  ok: boolean;
  faltantes: string[];
}

interface FilaResultado {
  paquete: string;
  archivo: string;
  cambio: string;
  obligatorio: boolean;
  estado: string;
}

interface ModuloParches {
  aplicarParches(
    raiz: string,
    opciones: { soloVerificar: boolean },
  ): { resultados: FilaResultado[]; faltanObligatorios: number };
  avisosDeVersion(raiz: string): string[];
}

// ADAPTADO para farmacia: estado en globalThis (utils/global.ts); Next.js puede cargar este módulo dos veces.
// Las rutas (cliente.ts) leen lo que verificó el arranque (instrumentation.ts).
const estado = estadoGlobal('parches', (): { ultimo: EstadoParches } => ({ ultimo: { ok: false, faltantes: ['sin verificar'] } }));

/** Verifica en modo solo lectura, guarda el resultado y lo registra en el log. */
export async function verificarParches(raiz: string = RAIZ_PROYECTO): Promise<EstadoParches> {
  const url = pathToFileURL(join(RAIZ_PROYECTO, 'scripts', 'parches-sifen-lib.mjs')).href;
  // ADAPTADO para farmacia: webpackIgnore hace que Next.js no intente empaquetar el script; Node lo carga en ejecución.
  const modulo = (await import(/* webpackIgnore: true */ url)) as ModuloParches;
  const { resultados } = modulo.aplicarParches(raiz, { soloVerificar: true });
  const faltantes = resultados
    .filter((f) => f.obligatorio && !['ya aplicado', 'paquete no instalado (se omite)'].includes(f.estado))
    .map((f) => `${f.paquete}:${f.cambio} (${f.estado})`);
  estado.ultimo = { ok: faltantes.length === 0, faltantes };
  if (!estado.ultimo.ok) {
    logger.error(`Faltan cambios obligatorios en las librerías SIFEN: ${faltantes.join('; ')}`);
  }
  for (const aviso of modulo.avisosDeVersion(raiz)) logger.warn(aviso);
  return estado.ultimo;
}

/** Último resultado de `verificarParches`. */
export function estadoParches(): EstadoParches {
  return estado.ultimo;
}

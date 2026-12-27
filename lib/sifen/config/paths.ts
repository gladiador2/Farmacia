// ADAPTADO para farmacia (original: BackendApp src/config/paths.ts).
// La raíz es la carpeta del proyecto: Next.js (dev, build y start) y los scripts corren desde ahí. Los archivos del
// módulo SIFEN (certificado materializado, caché del logo, temporales del KUDE, logs) van en SIFEN_DATA_DIR, que por
// defecto es datos/sifen. Esa carpeta tiene secretos (el .p12) y está en .gitignore: nunca se sube al repositorio.
import fs from 'node:fs';
import path from 'node:path';

function variable(nombre: string): string | null {
  const v = process.env[nombre]?.trim();
  return v === undefined || v === '' ? null : v;
}

export const RAIZ_PROYECTO: string = process.cwd();

export function resolverDesdeRaiz(ruta: string): string {
  // turbopackIgnore: la ruta se conoce en ejecución; sin la marca, `next build` incluye todo el proyecto en la salida.
  return path.isAbsolute(ruta) ? ruta : path.join(/*turbopackIgnore: true*/ RAIZ_PROYECTO, ruta);
}

export const DIR_DATOS: string = resolverDesdeRaiz(variable('SIFEN_DATA_DIR') ?? path.join('datos', 'sifen'));
export const DIR_CERTIFICADOS: string = path.join(DIR_DATOS, 'certificados');
export const DIR_CACHE: string = path.join(DIR_DATOS, 'cache');
export const DIR_TEMP: string = path.join(DIR_DATOS, 'temp');
export const DIR_LOGS: string = resolverDesdeRaiz(variable('SIFEN_LOG_DIR') ?? path.join(DIR_DATOS, 'logs'));

export async function asegurarDirectorios(): Promise<void> {
  for (const dir of [DIR_DATOS, DIR_CERTIFICADOS, DIR_CACHE, DIR_TEMP, DIR_LOGS]) {
    await fs.promises.mkdir(dir, { recursive: true });
  }
  for (const entrada of await fs.promises.readdir(DIR_TEMP)) {
    await fs.promises.rm(path.join(DIR_TEMP, entrada), { recursive: true, force: true });
  }
}

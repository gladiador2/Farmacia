// KUDE en memoria con el generador propio (§14.1).
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DIR_CACHE, DIR_TEMP } from '../config/paths.ts';
import { pool } from '../db/pool.ts';
import { obtenerArchivo } from '../repositorios/archivos.ts';
import { logger } from '../utils/logger.ts';
import { generateKuDE } from './kudeGenerador.ts';

export type FormatoKude = 'A4' | 'Ticket';

// El generador (con @ts-nocheck) infiere logoPath como null: se declara su firma real.
const generar = generateKuDE as (xml: string, salida: string, logo: string | null, formato: FormatoKude, marca: string | null) => Promise<string>;

async function existe(ruta: string): Promise<boolean> {
  try {
    await fs.access(ruta);
    return true;
  } catch {
    return false;
  }
}

// Escribe el logo una sola vez en DIR_CACHE; la escritura es atómica (archivo temporal y rename).
async function rutaDelLogo(): Promise<string | null> {
  const logo = await obtenerArchivo(pool, 'logo');
  if (logo === null) return null;
  const extension = logo.tipoMime === 'image/png' ? 'png' : 'jpg';
  const destino = path.join(DIR_CACHE, `logo-${logo.sha256}.${extension}`);
  if (await existe(destino)) return destino;
  const parcial = path.join(DIR_CACHE, `logo-${logo.sha256}.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(parcial, logo.contenido);
    await fs.rename(parcial, destino);
  } finally {
    await fs.rm(parcial, { force: true });
  }
  return destino;
}

// ADAPTADO para farmacia: `marca` avisa en el PDF que el documento ya no vale (p. ej. «ANULADA»).
export async function generarKude(xmlFirmado: string, formato: FormatoKude, marca: string | null = null): Promise<Buffer> {
  // No se usa asegurarDirectorios(): vaciaría DIR_TEMP y pisaría otros KUDE en curso.
  await fs.mkdir(DIR_TEMP, { recursive: true });
  await fs.mkdir(DIR_CACHE, { recursive: true });
  const rutaPdf = path.join(DIR_TEMP, `kude-${randomUUID()}.pdf`);
  try {
    const rutaLogo = await rutaDelLogo();
    await generar(xmlFirmado, rutaPdf, rutaLogo, formato, marca);
    return await fs.readFile(rutaPdf);
  } catch (e) {
    logger.error('No se pudo generar el KUDE', { error: e instanceof Error ? e.message : String(e) });
    throw e;
  } finally {
    await fs.rm(rutaPdf, { force: true });
  }
}

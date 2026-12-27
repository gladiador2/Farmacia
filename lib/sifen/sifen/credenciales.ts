// Credenciales de firma y envío a SIFEN, tomadas de la base (§13.2).
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { leerConfig } from '../config/configuracion.ts';
import { DIR_CERTIFICADOS } from '../config/paths.ts';
import type { Ejecutor } from '../db/pool.ts';
import { ErrorApi } from '../domain/errores.ts';
import { limpiarCertificadosMaterializados, obtenerCertificadoActivo } from '../repositorios/certificados.ts';
import { descifrar, ErrorCifrado } from '../seguridad/cifrado.ts';
import { estadoGlobal } from '../utils/global.ts';

export interface CredencialesSifen {
  ambiente: 'test' | 'prod';
  rutaCertificado: string;
  claveCertificado: string;
}

const DURACION_CACHE_MS = 30_000;
// ADAPTADO para farmacia: estado en globalThis (utils/global.ts); Next.js puede cargar este módulo dos veces.
const estado = estadoGlobal(
  'credenciales',
  (): { cache: { valor: CredencialesSifen; hasta: number } | null; generacion: number } => ({ cache: null, generacion: 0 }),
);

export function invalidarCacheCredenciales(): void {
  estado.generacion++;
  estado.cache = null;
}

async function sha256DeArchivo(ruta: string): Promise<string | null> {
  try {
    return createHash('sha256').update(await fs.readFile(ruta)).digest('hex');
  } catch (e) {
    if ((e as { code?: string }).code === 'ENOENT') return null;
    throw e;
  }
}

/**
 * Escribe `DIR_CERTIFICADOS/<sha256>.p12` (modo 0o600) de forma atómica y devuelve la ruta.
 * Si ya existe pero su contenido no coincide con el sha256, lo reemplaza.
 */
export async function materializarCertificado(c: { sha256: string; contenido: Buffer }): Promise<string> {
  const ruta = path.join(DIR_CERTIFICADOS, `${c.sha256}.p12`);
  await fs.mkdir(DIR_CERTIFICADOS, { recursive: true });
  if ((await sha256DeArchivo(ruta)) === c.sha256) return ruta;
  const temporal = `${ruta}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await fs.writeFile(temporal, c.contenido, { mode: 0o600, flag: 'wx' });
    await fs.rename(temporal, ruta);
  } catch (e) {
    await fs.rm(temporal, { force: true });
    throw e;
  }
  return ruta;
}

function incompleto(mensaje: string): ErrorApi {
  return new ErrorApi('CONFIGURACION_INCOMPLETA', mensaje, [{ ruta: 'certificado', mensaje }]);
}

export async function cargarCredencialesSifen(ejecutor?: Ejecutor): Promise<CredencialesSifen> {
  const cache = estado.cache;
  if (cache !== null && cache.hasta > Date.now()) return cache.valor;
  // Si se invalida mientras se recarga (se activó otro certificado o cambió el ambiente), lo leído puede ser lo
  // anterior: se devuelve a quien lo pidió, pero no se guarda ni se limpia la carpeta con eso.
  const generacion = estado.generacion;
  const ambiente = await leerConfig('sifen.ambiente', ejecutor);
  const cert = await obtenerCertificadoActivo(ejecutor);
  if (cert === null) throw incompleto('Falta cargar y activar un certificado para firmar.');
  if (cert.validoHasta.getTime() <= Date.now()) throw incompleto('El certificado activo está vencido.');
  let claveCertificado: string;
  try {
    claveCertificado = descifrar(cert.claveCifrada, 'certificado.' + cert.sha256);
  } catch (e) {
    if (e instanceof ErrorCifrado) throw incompleto(e.message);
    throw e;
  }
  const rutaCertificado = await materializarCertificado(cert);
  if (generacion === estado.generacion) await limpiarCertificadosMaterializados(cert.sha256);
  const valor: CredencialesSifen = { ambiente, rutaCertificado, claveCertificado };
  if (generacion === estado.generacion) estado.cache = { valor, hasta: Date.now() + DURACION_CACHE_MS };
  return valor;
}

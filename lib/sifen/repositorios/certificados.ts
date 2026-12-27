// Certificados de firma guardados en la base (tabla certificados, §13.2).
import fs from 'node:fs/promises';
import path from 'node:path';
import { DIR_CERTIFICADOS } from '../config/paths.ts';
import { consultar } from '../db/pool.ts';
import type { Ejecutor } from '../db/pool.ts';
import { logger } from '../utils/logger.ts';

export interface CertificadoActivo {
  id: number;
  sha256: string;
  contenido: Buffer;
  claveCifrada: string;
  validoHasta: Date;
}

interface FilaCertificado {
  id: number;
  sha256: string;
  contenido: Buffer;
  clave_cifrada: string;
  valido_hasta: Date;
}

export async function obtenerCertificadoActivo(ejecutor?: Ejecutor): Promise<CertificadoActivo | null> {
  const filas = await consultar<FilaCertificado>(
    'SELECT id, sha256, contenido, clave_cifrada, valido_hasta FROM certificados WHERE activo LIMIT 1',
    [],
    ejecutor,
  );
  const f = filas[0];
  if (f === undefined) return null;
  return { id: f.id, sha256: f.sha256, contenido: f.contenido, claveCifrada: f.clave_cifrada, validoHasta: f.valido_hasta };
}

const PATRON_P12 = /^([0-9a-f]{64})\.p12$/;
const ANTIGUEDAD_TEMPORAL_MS = 60_000;
const PATRON_TEMPORAL = /^[0-9a-f]{64}\.p12\..+\.tmp$/;

const codigoDe = (e: unknown): string | undefined => {
  const codigo = (e as { code?: unknown } | null)?.code;
  return typeof codigo === 'string' ? codigo : undefined;
};

/**
 * Borra de DIR_CERTIFICADOS los `<sha256>.p12` ajenos al indicado y los `.tmp` sobrantes. Nada más.
 * Nunca lanza: corre después de confirmar una activación y en cada recarga de las credenciales, y un archivo
 * que el antivirus, un respaldo o una sincronización tiene abierto solo deja un aviso con su nombre.
 */
export async function limpiarCertificadosMaterializados(salvoSha256: string): Promise<void> {
  let nombres: string[];
  try {
    nombres = await fs.readdir(DIR_CERTIFICADOS);
  } catch (e) {
    const codigo = codigoDe(e);
    if (codigo !== 'ENOENT') logger.warn('No se pudo revisar la carpeta de certificados', { carpeta: DIR_CERTIFICADOS, codigo });
    return;
  }
  for (const nombre of nombres) {
    const p12 = PATRON_P12.exec(nombre);
    const ruta = path.join(DIR_CERTIFICADOS, nombre);
    let borrar = false;
    if (p12 !== null) borrar = p12[1] !== salvoSha256;
    else if (PATRON_TEMPORAL.test(nombre)) {
      // Solo los viejos: uno reciente puede ser de otra materialización en curso, que además puede renombrarlo
      // mientras tanto (ENOENT no es un problema).
      const info = await fs.stat(ruta).catch((e: unknown) => {
        const codigo = codigoDe(e);
        if (codigo !== 'ENOENT') logger.warn('No se pudo revisar un certificado materializado', { archivo: nombre, codigo });
        return null;
      });
      borrar = info !== null && Date.now() - info.mtimeMs > ANTIGUEDAD_TEMPORAL_MS;
    }
    if (!borrar) continue;
    try {
      await fs.rm(ruta, { force: true });
    } catch (e) {
      logger.warn('No se pudo borrar un certificado materializado', { archivo: nombre, codigo: codigoDe(e) });
    }
  }
}

export interface CertificadoListado {
  id: number;
  nombreArchivo: string;
  titular: string | null;
  rucTitular: string | null;
  emisor: string | null;
  numeroSerie: string | null;
  validoDesde: Date;
  validoHasta: Date;
  activo: boolean;
  cargadoEn: Date;
}

/** Todos los certificados, el activo primero. Sin `contenido` ni la clave cifrada. */
export async function listarCertificados(ejecutor?: Ejecutor): Promise<CertificadoListado[]> {
  return consultar<CertificadoListado>(
    `SELECT id, nombre_archivo AS "nombreArchivo", titular, ruc_titular AS "rucTitular", emisor,
            numero_serie AS "numeroSerie", valido_desde AS "validoDesde", valido_hasta AS "validoHasta",
            activo, creado_en AS "cargadoEn"
     FROM certificados
     ORDER BY activo DESC, creado_en DESC, id DESC`,
    [],
    ejecutor,
  );
}

/** Serializa las altas y activaciones: no hay índice único sobre `sha256`, así que el control de repetidos va bajo este candado. */
export async function bloquearCertificados(c: Ejecutor): Promise<void> {
  await consultar("SELECT pg_advisory_xact_lock(hashtext('certificados'))", [], c);
}

export async function existeCertificadoConSha256(c: Ejecutor, sha256: string): Promise<boolean> {
  return (await consultar('SELECT 1 FROM certificados WHERE sha256 = $1 LIMIT 1', [sha256], c)).length > 0;
}

export interface NuevoCertificado {
  nombreArchivo: string;
  contenido: Buffer;
  sha256: string;
  claveCifrada: string;
  titular: string | null;
  rucTitular: string | null;
  emisor: string | null;
  numeroSerie: string | null;
  validoDesde: Date;
  validoHasta: Date;
}

/** Inserta el certificado inactivo y devuelve su id. */
export async function insertarCertificado(c: Ejecutor, d: NuevoCertificado, usuarioId: number | null): Promise<number> {
  const filas = await consultar<{ id: number }>(
    `INSERT INTO certificados (nombre_archivo, contenido, sha256, clave_cifrada, titular, ruc_titular, emisor, numero_serie,
                               valido_desde, valido_hasta, cargado_por)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING id`,
    [d.nombreArchivo, d.contenido, d.sha256, d.claveCifrada, d.titular, d.rucTitular, d.emisor, d.numeroSerie,
      d.validoDesde, d.validoHasta, usuarioId],
    c,
  );
  const f = filas[0];
  if (f === undefined) throw new Error('El INSERT de certificados no devolvió el id');
  return f.id;
}

export interface DatosCertificado {
  id: number;
  sha256: string;
  validoHasta: Date;
}

export async function obtenerCertificadoPorId(c: Ejecutor, id: number): Promise<DatosCertificado | null> {
  const filas = await consultar<{ id: number; sha256: string; valido_hasta: Date }>(
    'SELECT id, sha256, valido_hasta FROM certificados WHERE id = $1',
    [id],
    c,
  );
  const f = filas[0];
  return f === undefined ? null : { id: f.id, sha256: f.sha256, validoHasta: f.valido_hasta };
}

/** Deja activo solo a `id`: primero apaga a los demás (el índice parcial admite un único activo). */
export async function fijarCertificadoActivo(c: Ejecutor, id: number): Promise<void> {
  await consultar('UPDATE certificados SET activo = false WHERE activo AND id <> $1', [id], c);
  await consultar('UPDATE certificados SET activo = true WHERE id = $1', [id], c);
}

/** Un certificado listado, con la misma forma que `listarCertificados`. */
export async function obtenerCertificadoListado(c: Ejecutor, id: number): Promise<CertificadoListado | null> {
  const filas = await consultar<CertificadoListado>(
    `SELECT id, nombre_archivo AS "nombreArchivo", titular, ruc_titular AS "rucTitular", emisor,
            numero_serie AS "numeroSerie", valido_desde AS "validoDesde", valido_hasta AS "validoHasta",
            activo, creado_en AS "cargadoEn"
     FROM certificados WHERE id = $1`,
    [id],
    c,
  );
  return filas[0] ?? null;
}

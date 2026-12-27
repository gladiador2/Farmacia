// ADAPTADO para farmacia (original: BackendApp src/db/migraciones.ts).
// Puente hacia scripts/sifen-migrar.mjs, que aplica db/sifen en el esquema `sifen`. La ruta se arma desde
// RAIZ_PROYECTO y el import lleva webpackIgnore: Next.js no empaqueta el script, Node lo carga en ejecución.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ClientBase } from 'pg';
import { RAIZ_PROYECTO } from '../config/paths.ts';
import { pool } from './pool.ts';

export interface ModuloMigrador {
  RAIZ: string;
  CARPETA_MIGRACIONES: string;
  ESQUEMA: string;
  ErrorMigracion: new (mensaje: string) => Error;
  aplicarMigraciones(
    cliente: ClientBase,
    opciones: { carpeta?: string; soloVerificar?: boolean; log?: (m: string) => void },
  ): Promise<{ aplicadas: string[]; pendientes: string[]; aplicadasAhora: string[] }>;
}

export async function cargarMigrador(): Promise<ModuloMigrador> {
  const url = pathToFileURL(join(RAIZ_PROYECTO, 'scripts', 'sifen-migrar.mjs')).href;
  return (await import(/* webpackIgnore: true */ url)) as ModuloMigrador;
}

/** Falla si hay migraciones pendientes. Los errores del migrador (esquema ajeno, sha256 cambiado) se dejan pasar. */
export async function verificarMigraciones(carpeta?: string): Promise<void> {
  const migrador = await cargarMigrador();
  const cliente = await pool.connect();
  try {
    const opciones: { carpeta?: string; soloVerificar: boolean; log: (m: string) => void } = {
      soloVerificar: true,
      log: () => {},
    };
    if (carpeta !== undefined) opciones.carpeta = carpeta;
    const r = await migrador.aplicarMigraciones(cliente, opciones);
    if (r.pendientes.length > 0) {
      throw new Error(`Hay migraciones SIFEN pendientes: ${r.pendientes.join(', ')}. Corré pnpm sifen:migrar.`);
    }
  } finally {
    cliente.release();
  }
}

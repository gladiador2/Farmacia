// GET /api/sifen/salud (en BackendApp, /api/v1/salud): estado público mínimo (§10.2). Responde 200; con credenciales y la base caída responde INTERNO 500 (Ruling T5-a).
import fs from 'node:fs';
import path from 'node:path';
import { Router } from '../http/express.ts';
import type { SaludPublica } from '../domain/contratos.ts';
import { RAIZ_PROYECTO } from '../config/paths.ts';
import { consultar } from '../db/pool.ts';
import { verificarMigraciones } from '../db/migraciones.ts';
import { autenticarOpcional } from '../seguridad/autenticar.ts';
import { responderOk } from './respuesta.ts';

export const VERSION: string = (JSON.parse(fs.readFileSync(path.join(RAIZ_PROYECTO, 'package.json'), 'utf8')) as { version: string })
  .version;

async function sinError(fn: () => Promise<unknown>): Promise<boolean> {
  try {
    await fn();
    return true;
  } catch {
    return false;
  }
}

export const rutasSalud: Router = Router();

rutasSalud.get('/salud', autenticarOpcional, async (_req, res) => {
  const baseDatos = await sinError(() => consultar('SELECT 1'));
  const migracionesAlDia = await sinError(() => verificarMigraciones());
  const salud: SaludPublica = {
    estado: baseDatos && migracionesAlDia ? 'ok' : 'error',
    version: VERSION,
    baseDatos,
    migracionesAlDia,
  };
  responderOk(res, salud);
});

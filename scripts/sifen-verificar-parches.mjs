#!/usr/bin/env node
// ADAPTADO para farmacia de BackendApp scripts/aplicar-parches-sifen.mjs, SOLO en modo verificación.
//
// En farmacia los cambios sobre facturacionelectronicapy-qrgen y -setapi los aplica pnpm al instalar, con los archivos
// de patches/ (patchedDependencies en pnpm-workspace.yaml). Este script solo comprueba que estén aplicados en
// node_modules: nunca escribe ahí (con pnpm, node_modules apunta al almacén compartido y escribir lo corrompería).
// La lógica es la de BackendApp (scripts/parches-sifen-lib.mjs, copia idéntica).
//
// Uso:
//   node scripts/sifen-verificar-parches.mjs   sale con 1 si falta algún cambio obligatorio

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { aplicarParches, avisosDeVersion } from './parches-sifen-lib.mjs';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { resultados, faltanObligatorios } = aplicarParches(raiz, { soloVerificar: true });

for (const aviso of avisosDeVersion(raiz)) console.warn(`[parches-sifen] AVISO: ${aviso}`);

console.log(`[parches-sifen] Verificación sobre ${path.join(raiz, 'node_modules')}`);
console.table(resultados);

if (faltanObligatorios > 0) {
    console.error(
        `[parches-sifen] ERROR: ${faltanObligatorios} cambio(s) obligatorio(s) sin aplicar. No enviar documentos a SIFEN ` +
        'hasta resolverlo: corré `corepack pnpm install` (aplica patches/) y, si la librería cambió de versión, ' +
        'regenerá el parche (ver lib/sifen/LEEME.md).');
    process.exit(1);
}
console.log('[parches-sifen] OK: todos los cambios obligatorios están aplicados.');

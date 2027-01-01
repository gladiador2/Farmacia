#!/usr/bin/env node
// Compara lib/sifen, db/sifen y los scripts SIFEN con BackendApp, de donde se copiaron (commit 0dc913c, 2026-12-14),
// para saber qué traer cuando BackendApp cambie. Solo lee: no modifica nada.
//
// Uso:
//   node scripts/sifen-comparar-origen.mjs                         BackendApp en ../BackendApp
//   node scripts/sifen-comparar-origen.mjs --origen <carpeta>      otra ubicación
//
// Informa:
//   - COPIA DESACTUALIZADA: el archivo es copia de BackendApp y allá cambió. Se vuelve a copiar tal cual, cambiando en
//     los imports relativos `.js` por `.ts` (y en lib/sifen/rutas, `from 'express'` por `from '../http/express.ts'`).
//   - ADAPTADO, EL ORIGINAL CAMBIÓ: farmacia tiene cambios propios en ese archivo (ver lib/sifen/LEEME.md); hay que
//     portar a mano el cambio de BackendApp (ver `git log -p` del archivo en BackendApp).
//   - NUEVO EN BACKENDAPP: archivo o migración que no está en farmacia.
// Sale con código 1 si hay algo para revisar.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DESTINO = join(RAIZ, 'lib', 'sifen');

/** Archivos con cambios propios de farmacia: sha256 (fin de línea LF) del original de BackendApp del que salieron. */
const ADAPTADOS = {
    'completado/documento.ts': 'a2f9653bb43c765ba41680ade950d1673ccf411d554f3a47cc9eb98e076cc4c0',
    'config/configuracion.ts': '7a4dc57484717a977083f81612701e1e2767f7b12b93c109b5e38acdc791bf77',
    'config/env.ts': '259158af565dff182946aed3ff79987ef4f57e0439b76475713f9060939e146b',
    'config/paths.ts': 'b3c1af91fa550f8dc5d5af2d4f867538071bc568703cf3c2dd8df6def2f48848',
    'db/migraciones.ts': '6f300fb4619e7778e8e4260a85bcfaf0d40df45874f035d21fd765728ff1268b',
    'db/pool.ts': 'a1bc3844f8e62a830c8417112bd1fa3124d49bc728ac0ac50e8ede12513411b7',
    'domain/catalogos.ts': '4754eb75158e08b98074f58702e9f29d96cc90a4e7730e753a5339bb865b2d32',
    'domain/esquemas.ts': '6d4ca0d996e9b042f35dbb8b5709f66f4438e2623e7a498b81c819b69198ad05',
    'kude/kude.ts': '709bf179b0bf44e04e9fbf0dea1bc31d02344fe35625238ff50a5c853bb0ebd2',
    'kude/kudeGenerador.ts': 'bd2de2e1154197a15d78cec39b2189af1596e5ff603e7f6889ce6150d45015cd',
    'nucleo/cola.ts': '5a2c8d89be3f7094ef0f32eede389d3d2d6185638472819af2a3bffbffa7c73d',
    'nucleo/envio.ts': 'c64f0bcadc47a77cd7376081fd72ac5e0f1fd09f1a968b6716e212e124c53579',
    'nucleo/eventos.ts': 'ee1ce4c2d697487bc58adb29865e187876b17f767eb00048bbdcce18fd898138',
    'nucleo/firma.ts': '689ffbfa9b9c5a588340a466f5bdec68f1e44480598dc6c75077f744c5235e0a',
    'nucleo/generacion.ts': 'ffef39f0f50479c723875b18adc126dc475e5e6f79d0085d4fc111ba9ea8187f',
    'nucleo/lotes.ts': '19cccf031b35300aa97e294b2e1e624abc97826b9ace47f97eda80a1f74534ef',
    'repositorios/documentos.ts': '23af3c33679568d2d1f1055a674806615ed50243deb0b6a21c1aa951f7ca9045',
    'repositorios/eventos.ts': 'fb1a20128afff894729b314a3191de2099ac54501a48939e9161e4a18290d5f4',
    'rutas/configuracion.ts': '0bd088312638e9c1013373ebe7b155ac1b37e94d30ca821c0352fdd0f995df21',
    'rutas/documentos.ts': 'df77f2eb1833c8090b84a5d5f36153a72ddab5033a8c39eda89cd74b6d827c8a',
    'rutas/index.ts': '71f4dc0dc903119d7f716fbb721f451708499aa4395f398805b18424121cddea',
    'rutas/numeracion.ts': '90a8533f4c8655ab56489ae15553edaa52c29eff487e3b3fb62d2f756d900f74',
    'rutas/salud.ts': 'f1b0bdb64139482a71901c3e52b42f7095f13114d6617c441de566a49b95aeed',
    'rutas/sistema.ts': 'c0ae9fcf12afd4e60b6889de34118ad077152a1a6f41b758413ec15d31748eee',
    'seguridad/autenticar.ts': 'fd869a84d6071d9cd6734bbf8d96d6fde408f19bd8e7509af83cbb9cea5bdfbf',
    'seguridad/requerirCapacidad.ts': 'af6926a64ab99679455e4829a9f3b575845f0f71abe2aebec11b07b448ee97c1',
    'servicios/documentos.ts': 'a0a50f14b3f2aff9cab50a0d43b002d2582d10f95e8c9eb06c4d0ecbe2673bb1',
    'servicios/numeracion.ts': '91b17aa647e1c329e82e9d5c1a2439f295b1d6fa9206b66320ff6f0db34d0794',
    'servicios/sistema.ts': '4e6a333fcafae73a4d520ce21c6da37cf91014da98a5357eddf3a8f35904d9d3',
    'sifen/cliente.ts': 'a403a69c3627593ce5d2b6374ddc90bfe325fa0cf99a55b38fd011171334b6a8',
    'sifen/credenciales.ts': 'a2db78f33b54646e337f3713637ae8bde437dce9cbe5a4bacfc3e46007bccbb9',
    'sifen/parches.ts': '6ed80af7a9593b7e1aaae08488cbce3b895d03e348e8c0f6f456a939c7b1ca7b',
    'sifen/simulador.ts': '674e4ff2f2e4272d9440ad457c12853b5779e8aa66737d347b06714f70ed3b54',
    'utils/logger.ts': '23016035101cdc95f9b8f7aa64e374c14114f47db1a350139841444defb1c1bf',
};

/** Partes de BackendApp que no se copiaron a propósito: usuarios, sesiones, tokens, asistente y el servidor Express. */
const NO_COPIADOS = [
    'app.ts', 'servidor.ts', 'asistente/', 'cli/', 'domain/capacidades.ts',
    'repositorios/tokens.ts', 'repositorios/usuarios.ts',
    'rutas/asistente.ts', 'rutas/auditoria.ts', 'rutas/auth.ts', 'rutas/integraciones.ts', 'rutas/usuarios.ts',
    'seguridad/cabeceras.ts', 'seguridad/claves.ts', 'seguridad/cookies.ts', 'seguridad/jwt.ts', 'seguridad/limites.ts',
    'servicios/sesion.ts', 'servicios/tokens.ts', 'servicios/usuarios.ts',
];
const MIGRACIONES_NO_COPIADAS = ['0003_asistente.sql'];

/** Scripts copiados: ruta en BackendApp → ruta en farmacia, y si la copia es idéntica. */
const SCRIPTS = [
    { origen: 'scripts/parches-sifen-lib.mjs', destino: 'scripts/parches-sifen-lib.mjs', identico: true },
];

const lf = (texto) => texto.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const sha256 = (texto) => createHash('sha256').update(texto, 'utf8').digest('hex');

/** El original como quedaría copiado a farmacia: imports relativos .ts y, en rutas/, el Router compatible. */
function comoCopia(rel, texto) {
    let t = lf(texto).replace(/(from\s+'\.{1,2}\/[^']+)\.js'/g, "$1.ts'").replace(/(import\(\s*'\.{1,2}\/[^']+)\.js'/g, "$1.ts'");
    if (rel.startsWith('rutas/')) t = t.replace(/from 'express';/g, "from '../http/express.ts';");
    return t;
}

function archivosTs(dir) {
    const lista = [];
    for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) lista.push(...archivosTs(p));
        else if (e.name.endsWith('.ts')) lista.push(p);
    }
    return lista;
}

function leerArgumentos() {
    const i = process.argv.indexOf('--origen');
    return resolve(i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : join(RAIZ, '..', 'BackendApp'));
}

function main() {
    const origen = leerArgumentos();
    const src = join(origen, 'src');
    if (!existsSync(src)) {
        console.error(`ERROR: no se encuentra ${src}. Indicá la carpeta de BackendApp con --origen <carpeta>.`);
        process.exitCode = 1;
        return;
    }
    const avisos = [];
    let iguales = 0;

    for (const archivo of archivosTs(src)) {
        const rel = relative(src, archivo).replace(/\\/g, '/');
        if (NO_COPIADOS.some((n) => (n.endsWith('/') ? rel.startsWith(n) : rel === n))) continue;
        const destino = join(DESTINO, rel);
        const texto = readFileSync(archivo, 'utf8');
        if (!existsSync(destino)) {
            avisos.push(`NUEVO EN BACKENDAPP: src/${rel} (¿copiarlo a lib/sifen/${rel}?)`);
        } else if (rel in ADAPTADOS) {
            if (sha256(lf(texto)) !== ADAPTADOS[rel]) avisos.push(`ADAPTADO, EL ORIGINAL CAMBIÓ: src/${rel} → portar a mano a lib/sifen/${rel}`);
            else iguales++;
        } else if (comoCopia(rel, texto) !== lf(readFileSync(destino, 'utf8'))) {
            avisos.push(`COPIA DESACTUALIZADA: lib/sifen/${rel} (volver a copiar src/${rel})`);
        } else {
            iguales++;
        }
    }

    const carpetaMigraciones = join(origen, 'db', 'migraciones');
    for (const nombre of readdirSync(carpetaMigraciones).filter((n) => n.endsWith('.sql')).sort()) {
        if (MIGRACIONES_NO_COPIADAS.includes(nombre)) continue;
        const destino = join(RAIZ, 'db', 'sifen', nombre);
        if (!existsSync(destino)) avisos.push(`NUEVO EN BACKENDAPP: db/migraciones/${nombre} (copiarla idéntica a db/sifen/)`);
        else if (lf(readFileSync(join(carpetaMigraciones, nombre), 'utf8')) !== lf(readFileSync(destino, 'utf8'))) {
            avisos.push(`MIGRACIÓN DISTINTA: db/sifen/${nombre} no es igual a la de BackendApp (una migración aplicada no se edita)`);
        } else {
            iguales++;
        }
    }

    for (const s of SCRIPTS) {
        const a = lf(readFileSync(join(origen, s.origen), 'utf8'));
        const b = lf(readFileSync(join(RAIZ, s.destino), 'utf8'));
        if (s.identico && a !== b) {
            avisos.push(`COPIA DESACTUALIZADA: ${s.destino} (volver a copiar ${s.origen} y regenerar patches/, ver lib/sifen/LEEME.md)`);
        } else {
            iguales++;
        }
    }

    console.log(`BackendApp: ${origen}`);
    console.log(`Al día: ${iguales} archivo(s).`);
    if (avisos.length === 0) {
        console.log('Nada para traer.');
        return;
    }
    for (const a of avisos) console.log(`- ${a}`);
    process.exitCode = 1;
}

main();

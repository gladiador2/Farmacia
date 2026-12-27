#!/usr/bin/env node
// Capturas de pantalla del POS para la revisión visual (diseño). Nunca se conecta a SIFEN real ni toca `farmacia`.
//
// 1. Compila con `next build` en .next-e2e (el mismo que usa test:e2e: una compilación sirve para los dos).
// 2. Crea farmacia_capturas_test desde template0, la migra (sifen y pos) y la prepara con los usuarios de E2E.
// 3. Corre Playwright con playwright.capturas.config.ts: levanta `next start` en 127.0.0.1:3300.
// 4. Las imágenes quedan en datos/capturas/<resolución>/<pantalla>.png (datos/ no va al repositorio).
// 5. Siempre borra la base temporal, salga bien o mal.
//
// Uso: corepack pnpm capturas                      (todas las pantallas y resoluciones)
//      corepack pnpm capturas -- --sin-compilar    (reusa .next-e2e de una corrida anterior)
//      corepack pnpm capturas -- --grep login      (solo las capturas que coinciden)

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASE_PRUEBA = 'farmacia_capturas_test';
const DIST = '.next-e2e';
const PUERTO = '3300';
const NEXT = join(RAIZ, 'node_modules', 'next', 'dist', 'bin', 'next');
const PLAYWRIGHT = join(RAIZ, 'node_modules', '@playwright', 'test', 'cli.js');
const SIN_AVISO = '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON';

function urlConBase(base) {
    const url = new URL(process.env.DATABASE_URL);
    url.pathname = `/${base}`;
    return url.toString();
}

async function conCliente(base, fn) {
    const cliente = new pg.Client({ connectionString: urlConBase(base) });
    await cliente.connect();
    try {
        return await fn(cliente);
    } finally {
        await cliente.end();
    }
}

function correr(descripcion, args, env) {
    const r = spawnSync(process.execPath, args, { cwd: RAIZ, stdio: 'inherit', env });
    if (r.status !== 0) throw new Error(`${descripcion} falló`);
}

async function main() {
    if (!BASE_PRUEBA.endsWith('_test')) throw new Error(`La base ${BASE_PRUEBA} no termina en _test`);
    const argumentos = process.argv.slice(2).filter((a) => a !== '--');
    const sinCompilar = argumentos.includes('--sin-compilar');
    const paraPlaywright = argumentos.filter((a) => a !== '--sin-compilar');
    const archivoEnv = join(RAIZ, '.env');
    if (existsSync(archivoEnv)) process.loadEnvFile(archivoEnv);
    if (!process.env.DATABASE_URL?.trim()) throw new Error('Falta DATABASE_URL en .env');
    if (!existsSync(PLAYWRIGHT)) throw new Error('Falta @playwright/test: corepack pnpm install');

    const envNext = { ...process.env, NEXT_DIST_DIR: DIST };
    if (sinCompilar) {
        if (!existsSync(join(RAIZ, DIST, 'BUILD_ID'))) throw new Error(`No hay una compilación en ${DIST}: corré sin --sin-compilar`);
    } else {
        correr('`next build`', [NEXT, 'build'], envNext);
    }

    await conCliente('postgres', async (c) => {
        await c.query(`DROP DATABASE IF EXISTS "${BASE_PRUEBA}" WITH (FORCE)`);
        await c.query(`CREATE DATABASE "${BASE_PRUEBA}" WITH ENCODING 'UTF8' TEMPLATE template0`);
    });
    console.log(`Base temporal ${BASE_PRUEBA} creada desde template0.`);

    const dirDatos = mkdtempSync(join(tmpdir(), 'farmacia-capturas-'));
    let codigo = 1;
    try {
        correr('La migración sifen', [join(RAIZ, 'scripts', 'sifen-migrar.mjs'), '--base', BASE_PRUEBA], process.env);
        correr('La migración pos', [join(RAIZ, 'scripts', 'pos-migrar.mjs'), '--base', BASE_PRUEBA], process.env);
        const env = {
            ...envNext,
            DATABASE_URL: urlConBase(BASE_PRUEBA),
            SIFEN_SIMULADO: 'true',
            SIFEN_SIMULADO_RESULTADO: 'aprobado',
            SIFEN_CLAVE_CIFRADO: randomBytes(32).toString('base64'),
            SIFEN_DATA_DIR: dirDatos,
            SIFEN_LOG_DIR: join(dirDatos, 'logs'),
            SIFEN_LOG_LEVEL: 'warn',
            E2E_DATOS: join(dirDatos, 'e2e-datos.json'),
            CAPTURAS_PUERTO: PUERTO,
        };
        correr('La preparación de la base', [SIN_AVISO, join(RAIZ, 'tests', 'e2e', 'preparar-base.ts')], env);
        correr('La semilla demo', [join(RAIZ, 'scripts', 'pos-semilla-demo.mjs'), '--base', BASE_PRUEBA], env);
        const r = spawnSync(process.execPath, [PLAYWRIGHT, 'test', '--config', 'playwright.capturas.config.ts', ...paraPlaywright], {
            cwd: RAIZ,
            stdio: 'inherit',
            env,
        });
        codigo = r.status ?? 1;
    } finally {
        await conCliente('postgres', (c) => c.query(`DROP DATABASE IF EXISTS "${BASE_PRUEBA}" WITH (FORCE)`));
        console.log(`Base temporal ${BASE_PRUEBA} borrada.`);
        rmSync(dirDatos, { recursive: true, force: true });
    }
    console.log(`Capturas en ${join(RAIZ, 'datos', 'capturas')}`);
    process.exitCode = codigo;
}

main().catch((e) => {
    console.error(e instanceof Error ? `ERROR: ${e.message}` : e);
    process.exitCode = 1;
});

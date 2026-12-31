#!/usr/bin/env node
// Pruebas de punta a punta del POS con Playwright (SPEC 10.1 «E2E», T51). Nunca se conecta a SIFEN real.
//
// 1. Compila con `next build` en .next-e2e (NEXT_DIST_DIR), sin pisar la carpeta .next de `next dev`.
//    Si la compilación falla, no se crea ninguna base.
// 2. Crea farmacia_e2e_test desde template0 (la borra si quedó de una corrida anterior) y la migra (sifen y pos, con lo de
//    db/pos/pendientes: sucursales.spec.ts abre la segunda sucursal).
// 3. La prepara: un usuario por rol (tests/e2e/preparar-base.ts), SIFEN simulado y la semilla demo.
// 4. Corre `playwright test` (playwright.config.ts levanta `next start` en 127.0.0.1:3200 con esa base).
// 5. Siempre borra la base y la carpeta de datos temporal, salga bien o mal.
//
// Uso: corepack pnpm test:e2e                          (todo)
//      corepack pnpm test:e2e -- humo                  (solo los specs cuyo nombre contiene «humo»)
//      corepack pnpm test:e2e -- sucursales --no-deps  (con dos sucursales; sin --no-deps corre antes todo lo demás)
//      corepack pnpm test:e2e -- --sin-compilar        (reusa .next-e2e de la corrida anterior)
//      corepack pnpm test:e2e -- --headed              (cualquier otra opción va a Playwright)
// Usa el Chrome instalado en el sistema (channel 'chrome'): no descarga navegadores.

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { aplicarConPendientes } from './pos-migrar.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASE_PRUEBA = 'farmacia_e2e_test';
const DIST = '.next-e2e';
const PUERTO = '3200';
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
    // La guarda de 10.1: solo bases de prueba.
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

    // CREATE y DROP DATABASE se piden desde la base de mantenimiento `postgres` (no se modifica).
    await conCliente('postgres', async (c) => {
        await c.query(`DROP DATABASE IF EXISTS "${BASE_PRUEBA}" WITH (FORCE)`);
        await c.query(`CREATE DATABASE "${BASE_PRUEBA}" WITH ENCODING 'UTF8' TEMPLATE template0`);
    });
    console.log(`Base temporal ${BASE_PRUEBA} creada desde template0.`);

    const dirDatos = mkdtempSync(join(tmpdir(), 'farmacia-e2e-'));
    let codigo = 1;
    try {
        correr('La migración sifen', [join(RAIZ, 'scripts', 'sifen-migrar.mjs'), '--base', BASE_PRUEBA], process.env);
        await conCliente(BASE_PRUEBA, (c) => aplicarConPendientes(c, { log: console.log }));
        const env = {
            ...envNext,
            DATABASE_URL: urlConBase(BASE_PRUEBA),
            SIFEN_SIMULADO: 'true',
            SIFEN_SIMULADO_RESULTADO: 'aprobado',
            SIFEN_CLAVE_CIFRADO: randomBytes(32).toString('base64'),
            SIFEN_DATA_DIR: dirDatos,
            SIFEN_LOG_DIR: join(dirDatos, 'logs'),
            SIFEN_LOG_LEVEL: 'warn',
            // El POS abierto desde otra PC (E2E-LAN-01); Chrome resuelve ese nombre a 127.0.0.1.
            SIFEN_HOSTS_PERMITIDOS: 'pos.farmacia.lan',
            // El servidor de la demo está en UTC: nada puede depender de la zona horaria de la PC.
            TZ: 'UTC',
            E2E_DATOS: join(dirDatos, 'e2e-datos.json'),
            E2E_PUERTO: PUERTO,
        };
        correr('La preparación de la base', [SIN_AVISO, join(RAIZ, 'tests', 'e2e', 'preparar-base.ts')], env);
        correr('La semilla demo', [join(RAIZ, 'scripts', 'pos-semilla-demo.mjs'), '--base', BASE_PRUEBA], env);
        const r = spawnSync(process.execPath, [PLAYWRIGHT, 'test', ...paraPlaywright], { cwd: RAIZ, stdio: 'inherit', env });
        codigo = r.status ?? 1;
    } finally {
        await conCliente('postgres', (c) => c.query(`DROP DATABASE IF EXISTS "${BASE_PRUEBA}" WITH (FORCE)`));
        console.log(`Base temporal ${BASE_PRUEBA} borrada.`);
        rmSync(dirDatos, { recursive: true, force: true });
    }
    process.exitCode = codigo;
}

main().catch((e) => {
    console.error(e instanceof Error ? `ERROR: ${e.message}` : e);
    process.exitCode = 1;
});

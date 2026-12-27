#!/usr/bin/env node
// Corredor de pruebas del POS (SPEC 10.1).
//
// 1. Crea la base temporal farmacia_pos_test desde template0 (la borra si quedó de una corrida).
// 2. Aplica las migraciones de sifen y de pos (--base).
// 3. Corre `node --test` sobre los *.test.ts de lib/ (dejando fuera lib/sifen/pruebas, que corre `sifen:prueba`).
// 4. Borra la base y el directorio de datos temporales al terminar.
//
// Uso: corepack pnpm test [palabra…]   (sin palabras corre todo; con palabras, solo los archivos que las contienen)

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASE_PRUEBA = 'farmacia_pos_test';
const EXCLUIDAS = join(RAIZ, 'lib', 'sifen', 'pruebas');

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

async function crearBase() {
    return conCliente('postgres', async (c) => {
        // Borra la base si quedó de una corrida anterior (WITH (FORCE) para no fallar con conexiones).
        await c.query(`DROP DATABASE IF EXISTS "${BASE_PRUEBA}" WITH (FORCE)`);
        await c.query(`CREATE DATABASE "${BASE_PRUEBA}" TEMPLATE template0`);
        console.log(`Base temporal ${BASE_PRUEBA} creada desde template0.`);
    });
}

async function borrarBase() {
    return conCliente('postgres', (c) => c.query(`DROP DATABASE IF EXISTS "${BASE_PRUEBA}" WITH (FORCE)`));
}

function listarPruebas() {
    const pruebas = [];
    const raizLib = join(RAIZ, 'lib');
    for (const ruta of readdirSync(raizLib, { recursive: true })) {
        if (typeof ruta !== 'string' || !ruta.endsWith('.test.ts')) continue;
        const absoluta = resolve(raizLib, ruta.split('\\').join('/'));
        if (absoluta.startsWith(EXCLUIDAS)) continue;
        pruebas.push(absoluta);
    }
    return pruebas.sort();
}

function migrar(nombre) {
    const r = spawnSync(process.execPath, [join(RAIZ, 'scripts', nombre), '--base', BASE_PRUEBA], { cwd: RAIZ, stdio: 'inherit' });
    if (r.status !== 0) throw new Error(`La migración ${nombre} falló`);
}

async function main() {
    const archivoEnv = join(RAIZ, '.env');
    if (existsSync(archivoEnv)) process.loadEnvFile(archivoEnv);
    if (!process.env.DATABASE_URL?.trim()) throw new Error('Falta DATABASE_URL en .env');
    if (!/_test$/.test(BASE_PRUEBA)) throw new Error(`El nombre de la base de pruebas debe terminar en _test: ${BASE_PRUEBA}`);

    await crearBase();
    let dirDatos = null;
    try {
        migrar('sifen-migrar.mjs');
        migrar('pos-migrar.mjs');
        // Filtro opcional: corepack pnpm test ventas autorizaciones → solo los archivos cuya ruta contiene alguna palabra.
        const filtros = process.argv.slice(2).filter((a) => !a.startsWith('-'));
        const pruebas = listarPruebas().filter((p) => filtros.length === 0 || filtros.some((f) => p.replaceAll('\\', '/').includes(f)));
        if (pruebas.length === 0) throw new Error('No hay pruebas *.test.ts en lib/');
        dirDatos = mkdtempSync(join(tmpdir(), 'farmacia-pos-'));
        const env = {
            ...process.env,
            DATABASE_URL: urlConBase(BASE_PRUEBA),
            SIFEN_SIMULADO: 'true',
            SIFEN_SIMULADO_RESULTADO: 'aprobado',
            SIFEN_CLAVE_CIFRADO: randomBytes(32).toString('base64'),
            SIFEN_DATA_DIR: dirDatos,
            SIFEN_LOG_DIR: join(dirDatos, 'logs'),
            SIFEN_LOG_LEVEL: 'warn',
        };
        const r = spawnSync(process.execPath, ['--test', '--test-force-exit', '--test-concurrency=1', '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', ...pruebas], { cwd: RAIZ, env, stdio: 'inherit' });
        if (r.status !== 0) process.exitCode = r.status ?? 1;
    } finally {
        await borrarBase();
        if (dirDatos !== null) rmSync(dirDatos, { recursive: true, force: true });
        console.log(`Base temporal ${BASE_PRUEBA} borrada.`);
    }
}

main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
});

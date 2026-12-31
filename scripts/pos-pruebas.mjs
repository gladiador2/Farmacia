#!/usr/bin/env node
// Corredor de pruebas del POS (SPEC 10.1).
//
// 1. Crea la base temporal farmacia_pos_test desde template0 (la borra si quedó de una corrida).
// 2. Aplica las migraciones de sifen y de pos (--base).
// 3. Corre `node --test` sobre los *.test.ts de lib/ (dejando fuera lib/sifen/pruebas, que corre `sifen:prueba`).
// 4. Borra la base y el directorio de datos temporales al terminar.
//
// Los *.sucursales.test.ts corren aparte, en farmacia_pos_sucursales_test: ahí se aplican también las migraciones de
// db/pos/pendientes y hay dos sucursales, y lo que se prueba con una sola no puede compartir la base con ellos.
//
// Uso: corepack pnpm test [palabra…]   (sin palabras corre todo; con palabras, solo los archivos que las contienen)

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { aplicarConPendientes } from './pos-migrar.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASE_PRUEBA = 'farmacia_pos_test';
const BASE_SUCURSALES = 'farmacia_pos_sucursales_test';
const ES_DE_SUCURSALES = /\.sucursales\.test\.ts$/;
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

async function crearBase(base) {
    return conCliente('postgres', async (c) => {
        // Borra la base si quedó de una corrida anterior (WITH (FORCE) para no fallar con conexiones).
        await c.query(`DROP DATABASE IF EXISTS "${base}" WITH (FORCE)`);
        await c.query(`CREATE DATABASE "${base}" TEMPLATE template0`);
        console.log(`Base temporal ${base} creada desde template0.`);
    });
}

async function borrarBase(base) {
    return conCliente('postgres', (c) => c.query(`DROP DATABASE IF EXISTS "${base}" WITH (FORCE)`));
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

function migrar(nombre, base) {
    const r = spawnSync(process.execPath, [join(RAIZ, 'scripts', nombre), '--base', base], { cwd: RAIZ, stdio: 'inherit' });
    if (r.status !== 0) throw new Error(`La migración ${nombre} falló`);
}

/** Corre esos archivos en una base nueva, que borra al terminar. */
async function correr(base, pruebas) {
    if (!/_test$/.test(base)) throw new Error(`El nombre de la base de pruebas debe terminar en _test: ${base}`);
    await crearBase(base);
    let dirDatos = null;
    try {
        migrar('sifen-migrar.mjs', base);
        if (base === BASE_SUCURSALES) await conCliente(base, (c) => aplicarConPendientes(c, { log: console.log }));
        else migrar('pos-migrar.mjs', base);
        dirDatos = mkdtempSync(join(tmpdir(), 'farmacia-pos-'));
        const env = {
            ...process.env,
            DATABASE_URL: urlConBase(base),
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
        await borrarBase(base);
        if (dirDatos !== null) rmSync(dirDatos, { recursive: true, force: true });
        console.log(`Base temporal ${base} borrada.`);
    }
}

async function main() {
    const archivoEnv = join(RAIZ, '.env');
    if (existsSync(archivoEnv)) process.loadEnvFile(archivoEnv);
    if (!process.env.DATABASE_URL?.trim()) throw new Error('Falta DATABASE_URL en .env');

    // Filtro opcional: corepack pnpm test ventas autorizaciones → solo los archivos cuya ruta contiene alguna palabra.
    const filtros = process.argv.slice(2).filter((a) => !a.startsWith('-'));
    const pruebas = listarPruebas().filter((p) => filtros.length === 0 || filtros.some((f) => p.replaceAll('\\', '/').includes(f)));
    if (pruebas.length === 0) throw new Error('No hay pruebas *.test.ts en lib/');
    const deSucursales = pruebas.filter((p) => ES_DE_SUCURSALES.test(p));
    const lasDemas = pruebas.filter((p) => !ES_DE_SUCURSALES.test(p));
    if (lasDemas.length > 0) await correr(BASE_PRUEBA, lasDemas);
    if (deSucursales.length > 0) await correr(BASE_SUCURSALES, deSucursales);
}

main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
});

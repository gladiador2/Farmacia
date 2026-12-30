#!/usr/bin/env node
// Prueba de punta a punta de la facturación electrónica (lib/sifen) con el simulador de SIFEN: nunca se conecta a SIFEN.
//
// 1. Crea la base temporal farmacia_sifen_test desde template0.
// 2. Le aplica las migraciones de db/sifen y db/pos y crea un administrador y un cajero de prueba.
// 3. Corre lib/sifen/pruebas/flujo-completo.test.ts con SIFEN_SIMULADO=true, una clave de cifrado de prueba y una
//    carpeta de datos temporal.
//    Con --next, antes compila (`next build`) y levanta `next start` en 127.0.0.1:3100 con esa base, y la prueba va
//    por HTTP: comprueba el empaquetado de Next.js, instrumentation.ts y la ruta app/api/sifen.
//    Con --dev, lo mismo con `next dev` (sin compilar antes; no correrlo con otro `next dev` abierto en el proyecto).
// 4. Apaga el servidor, borra la base temporal y la carpeta, salga bien o mal.
//
// Uso: pnpm sifen:prueba          (en este proceso, rápido)
//      pnpm sifen:prueba:next     (con el servidor Next.js; tarda lo que tarde `next build`)

import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { RAIZ, aplicarMigraciones } from './sifen-migrar.mjs';

const BASE_PRUEBA = 'farmacia_sifen_test';
const PRUEBA = join('lib', 'sifen', 'pruebas', 'flujo-completo.test.ts');
const NEXT = join(RAIZ, 'node_modules', 'next', 'dist', 'bin', 'next');
const PUERTO = 3100;
const URL_SERVIDOR = `http://127.0.0.1:${PUERTO}`;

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

function esperar(ms) {
    return new Promise((r) => setTimeout(r, ms));
}

/** Levanta `next start` (o `next dev`) y espera a que /api/sifen/salud responda. Devuelve el proceso y su salida. */
async function levantarServidor(env, modo) {
    const salida = [];
    const servidor = spawn(process.execPath, [NEXT, modo, '-p', String(PUERTO), '-H', '127.0.0.1'], {
        cwd: RAIZ,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    servidor.stdout.on('data', (d) => salida.push(String(d)));
    servidor.stderr.on('data', (d) => salida.push(String(d)));
    const limite = Date.now() + 120_000;
    while (Date.now() < limite) {
        if (servidor.exitCode !== null) break;
        try {
            const r = await fetch(`${URL_SERVIDOR}/api/sifen/salud`);
            if (r.status > 0) return { servidor, salida };
        } catch {
            // todavía no escucha
        }
        await esperar(500);
    }
    console.error(salida.join(''));
    throw new Error('El servidor Next.js no respondió en 120 segundos');
}

function apagarServidor(servidor) {
    if (servidor.exitCode !== null) return;
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(servidor.pid), '/T', '/F'], { stdio: 'ignore' });
    else servidor.kill('SIGTERM');
}

/** Crea un administrador y un cajero (solo facturacion_electronica.ver) y devuelve sus datos como variables. */
function crearUsuariosDePrueba(databaseUrl) {
    const codigo = `
        const { crearUsuario } = await import('./lib/auth/usuarios.ts');
        const { cerrarPool } = await import('./lib/pos/db.ts');
        const salida = {};
        for (const [quien, rol] of [['ADMIN', 'administrador'], ['CAJERO', 'cajero']]) {
            const usuario = 'prueba_' + quien.toLowerCase();
            const clave = 'clave-' + quien.toLowerCase() + '-' + Date.now();
            const { id } = await crearUsuario({ usuario, nombre: 'Prueba ' + quien, clave, roles: [rol] });
            Object.assign(salida, { ['SIFEN_PRUEBA_' + quien + '_ID']: String(id), ['SIFEN_PRUEBA_' + quien + '_USUARIO']: usuario, ['SIFEN_PRUEBA_' + quien + '_CLAVE']: clave });
        }
        await cerrarPool();
        console.log(JSON.stringify(salida));
    `;
    const r = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--input-type=module', '-e', codigo], {
        cwd: RAIZ, encoding: 'utf8', env: { ...process.env, DATABASE_URL: databaseUrl },
    });
    if (r.status !== 0) throw new Error(`No se pudieron crear los usuarios de prueba: ${r.stderr}`);
    return JSON.parse(r.stdout.trim().split('\n').pop());
}

async function main() {
    const conDev = process.argv.includes('--dev');
    const conNext = conDev || process.argv.includes('--next');
    const archivoEnv = join(RAIZ, '.env');
    if (existsSync(archivoEnv)) process.loadEnvFile(archivoEnv);
    if (!process.env.DATABASE_URL?.trim()) throw new Error('Falta DATABASE_URL en .env');

    if (conNext && !conDev) {
        // Primero la compilación: si falla, no se crea ninguna base.
        const build = spawnSync(process.execPath, [NEXT, 'build'], { cwd: RAIZ, stdio: 'inherit' });
        if (build.status !== 0) throw new Error('`next build` falló');
    }

    // CREATE y DROP DATABASE se piden desde la base de mantenimiento `postgres` (no se modifica).
    // ADAPTADO (T13): siempre desde template0; se migran sifen y pos y se crean usuarios de prueba.
    const creada = await conCliente('postgres', async (c) => {
        const { rowCount } = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [BASE_PRUEBA]);
        if (rowCount > 0) {
            throw new Error(`La base ${BASE_PRUEBA} ya existe (¿quedó de una prueba anterior?). Revisala y borrala con ` +
                `DROP DATABASE ${BASE_PRUEBA}; antes de reintentar.`);
        }
        await c.query(`CREATE DATABASE "${BASE_PRUEBA}" WITH ENCODING 'UTF8' TEMPLATE template0`);
        console.log(`Base temporal ${BASE_PRUEBA} creada desde template0.`);
        return true;
    });

    const dirDatos = mkdtempSync(join(tmpdir(), 'farmacia-sifen-'));
    let servidor = null;
    let codigo = 1;
    try {
        await conCliente(BASE_PRUEBA, async (c) => {
            await aplicarMigraciones(c, { log: console.log });
        });
        const pos = spawnSync(process.execPath, [join(RAIZ, 'scripts', 'pos-migrar.mjs'), '--base', BASE_PRUEBA], { cwd: RAIZ, stdio: 'inherit' });
        if (pos.status !== 0) throw new Error('La migración del esquema pos falló');
        const usuarios = crearUsuariosDePrueba(urlConBase(BASE_PRUEBA));
        const env = {
            ...process.env,
            DATABASE_URL: urlConBase(BASE_PRUEBA),
            SIFEN_SIMULADO: 'true',
            SIFEN_SIMULADO_RESULTADO: 'aprobado',
            SIFEN_CLAVE_CIFRADO: randomBytes(32).toString('base64'),
            SIFEN_DATA_DIR: dirDatos,
            SIFEN_LOG_DIR: join(dirDatos, 'logs'),
            SIFEN_LOG_LEVEL: 'warn',
            // Como un servidor en la nube. En una PC en Paraguay no se nota una hora tomada de la zona del servidor.
            TZ: 'UTC',
            ...usuarios,
        };
        if (conNext) {
            servidor = await levantarServidor(env, conDev ? 'dev' : 'start');
            env.SIFEN_PRUEBA_URL = URL_SERVIDOR;
        }
        const r = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--test', '--test-force-exit', PRUEBA], { cwd: RAIZ, stdio: 'inherit', env });
        codigo = r.status ?? 1;
        if (codigo !== 0 && servidor !== null) {
            console.error('--- Salida del servidor Next.js ---');
            console.error(servidor.salida.join(''));
        }
    } finally {
        if (servidor !== null) apagarServidor(servidor.servidor);
        if (creada) {
            await conCliente('postgres', (c) => c.query(`DROP DATABASE IF EXISTS "${BASE_PRUEBA}" WITH (FORCE)`));
            console.log(`Base temporal ${BASE_PRUEBA} borrada.`);
        }
        rmSync(dirDatos, { recursive: true, force: true });
    }
    process.exitCode = codigo;
}

main().catch((e) => {
    console.error(e instanceof Error ? `ERROR: ${e.message}` : e);
    process.exitCode = 1;
});

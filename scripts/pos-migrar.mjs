#!/usr/bin/env node
// ADAPTADO para farmacia de BackendApp scripts/migrar-base.mjs.
// Aplica en orden las migraciones de db/pos dentro del esquema `pos` de la base de DATABASE_URL (.env).
//
// Uso:
//   node scripts/pos-migrar.mjs                  aplica las pendientes (crea el esquema pos si no existe)
//   node scripts/pos-migrar.mjs --verificar      no cambia nada; termina con código 1 si hay pendientes
//   node scripts/pos-migrar.mjs --base <nombre>  usa otra base del mismo servidor (p. ej. una copia de prueba)
//
// Exige antes `sifen.schema_migraciones`: se corre `corepack pnpm sifen:migrar` primero.
// Solo crea y modifica objetos del esquema `pos`: las tablas del motor (esquema sifen) no se tocan.
// Seguridad: se niega a trabajar sobre un esquema `pos` que ya tiene tablas y no fue creado por este script.
//
// lib/sifen/db/migraciones.ts importa aplicarMigraciones() de este mismo archivo.

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';

export const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const CARPETA_MIGRACIONES = join(RAIZ, 'db', 'pos');
/** Las que todavía no se publican: pos:migrar no las lee. */
export const CARPETA_PENDIENTES = join(CARPETA_MIGRACIONES, 'pendientes');
export const ESQUEMA = 'pos';

const PATRON_ARCHIVO = /^(\d{4})_([a-z0-9_]+)\.sql$/;
const PATRON_NOMBRE_BASE = /^[a-z][a-z0-9_]{0,62}$/;
const CLAVE_BLOQUEO = 727274102; // pg_advisory_lock: impide dos migraciones a la vez sobre la misma base

export class ErrorMigracion extends Error {}

/** Lee db/pos: [{ version, nombre, sql, sha256 }] ordenado por versión. */
export function leerMigraciones(carpeta = CARPETA_MIGRACIONES) {
    const migraciones = [];
    for (const nombre of readdirSync(carpeta).filter((n) => n.endsWith('.sql')).sort()) {
        const coincide = PATRON_ARCHIVO.exec(nombre);
        if (!coincide) {
            throw new ErrorMigracion(`Nombre de migración inválido: ${nombre} (debe ser NNNN_descripcion.sql, en minúsculas)`);
        }
        // Se normaliza el fin de línea para que el sha256 no dependa de core.autocrlf.
        const sql = readFileSync(join(carpeta, nombre), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
        const sha256 = createHash('sha256').update(sql, 'utf8').digest('hex');
        migraciones.push({ version: coincide[1], nombre, sql, sha256 });
    }
    const versiones = migraciones.map((m) => m.version);
    const repetida = versiones.find((v, i) => versiones.indexOf(v) !== i);
    if (repetida) throw new ErrorMigracion(`Hay dos migraciones con la versión ${repetida}`);
    return migraciones;
}

function describirErrorPg(error, sql) {
    const partes = [error.message];
    if (error.position && sql) {
        const linea = sql.slice(0, Number(error.position) - 1).split('\n').length;
        partes.push(`(línea ${linea} del archivo)`);
    }
    if (error.detail) partes.push(`Detalle: ${error.detail}`);
    if (error.hint) partes.push(`Sugerencia: ${error.hint}`);
    return partes.join(' ');
}

/**
 * Aplica las migraciones pendientes usando un cliente de pg ya conectado.
 * Devuelve { aplicadas: string[], pendientes: string[], aplicadasAhora: string[] }.
 * Con soloVerificar no escribe nada.
 */
export async function aplicarMigraciones(cliente, { carpeta = CARPETA_MIGRACIONES, soloVerificar = false, log = () => {} } = {}) {
    const migraciones = leerMigraciones(carpeta);
    // Verificar solo lee: no toma el bloqueo ni espera a nadie (como en scripts/sifen-migrar.mjs).
    if (!soloVerificar) await cliente.query('SELECT pg_advisory_lock($1)', [CLAVE_BLOQUEO]);
    try {
        // Exige antes sifen.schema_migraciones: se corre `corepack pnpm sifen:migrar` primero.
        const { rows: [{ existe: existeSifen }] } = await cliente.query(
            `SELECT to_regclass('sifen.schema_migraciones') IS NOT NULL AS existe`);
        if (!existeSifen) {
            throw new ErrorMigracion('Corré corepack pnpm sifen:migrar primero');
        }

        const { rows: [{ existe }] } = await cliente.query(
            `SELECT to_regclass('${ESQUEMA}.schema_migraciones') IS NOT NULL AS existe`);
        if (!existe) {
            const { rows: [{ tablas }] } = await cliente.query(
                'SELECT count(*)::int AS tablas FROM pg_tables WHERE schemaname = $1', [ESQUEMA]);
            if (tablas > 0) {
                throw new ErrorMigracion(
                    `El esquema ${ESQUEMA} ya tiene tablas y no fue creado por este script (no tiene schema_migraciones). ` +
                    'No se toca.');
            }
            if (!soloVerificar) {
                await cliente.query(`CREATE SCHEMA IF NOT EXISTS ${ESQUEMA}`);
                await cliente.query(`
                    CREATE TABLE ${ESQUEMA}.schema_migraciones (
                        version      text PRIMARY KEY,
                        nombre       text NOT NULL,
                        sha256       char(64) NOT NULL,
                        aplicada_en  timestamptz NOT NULL DEFAULT now()
                    )`);
            }
        }

        const registradas = existe
            ? (await cliente.query(`SELECT version, nombre, sha256 FROM ${ESQUEMA}.schema_migraciones ORDER BY version`)).rows
            : [];
        const enDisco = new Map(migraciones.map((m) => [m.version, m]));
        for (const r of registradas) {
            const m = enDisco.get(r.version);
            if (!m) {
                throw new ErrorMigracion(`La base tiene aplicada ${r.nombre}, que no existe en db/pos (¿código más viejo que la base?)`);
            }
            if (m.sha256 !== r.sha256.trim()) {
                throw new ErrorMigracion(
                    `${m.nombre} cambió después de aplicarse. Una migración aplicada no se edita: ` +
                    'revertí el cambio y poné la modificación en una migración nueva.');
            }
        }

        const yaAplicadas = new Set(registradas.map((r) => r.version));
        const pendientes = migraciones.filter((m) => !yaAplicadas.has(m.version));
        const resultado = {
            aplicadas: registradas.map((r) => r.nombre),
            pendientes: pendientes.map((m) => m.nombre),
            aplicadasAhora: [],
        };
        if (soloVerificar) return resultado;

        for (const m of pendientes) {
            await cliente.query('BEGIN');
            try {
                // El SQL del esquema pos nombra sus objetos con esquema: search_path con pos, sifen, public.
                await cliente.query('SET LOCAL search_path TO pos, sifen, public');
                await cliente.query(m.sql);
                await cliente.query(
                    `INSERT INTO ${ESQUEMA}.schema_migraciones (version, nombre, sha256) VALUES ($1, $2, $3)`,
                    [m.version, m.nombre, m.sha256]);
                await cliente.query('COMMIT');
            } catch (error) {
                await cliente.query('ROLLBACK').catch(() => {});
                throw new ErrorMigracion(`Falló ${m.nombre}: ${describirErrorPg(error, m.sql)}`);
            }
            resultado.aplicadasAhora.push(m.nombre);
            log(`  aplicada ${m.nombre}`);
        }
        resultado.pendientes = [];
        return resultado;
    } finally {
        if (!soloVerificar) await cliente.query('SELECT pg_advisory_unlock($1)', [CLAVE_BLOQUEO]).catch(() => {});
    }
}

/**
 * Solo para bases *_test: las de db/pos y además las de db/pos/pendientes, para probar lo que todavía no se publica. Las junta
 * en una carpeta temporal porque el migrador compara la base con una sola carpeta.
 */
export async function aplicarConPendientes(cliente, { log = () => {} } = {}) {
    const { rows: [{ base }] } = await cliente.query('SELECT current_database() AS base');
    if (!/_test$/.test(base)) throw new ErrorMigracion(`Las migraciones pendientes se prueban solo en una base *_test, no en "${base}"`);
    const carpeta = mkdtempSync(join(tmpdir(), 'farmacia-migraciones-'));
    try {
        for (const origen of [CARPETA_MIGRACIONES, CARPETA_PENDIENTES]) {
            for (const nombre of readdirSync(origen).filter((n) => PATRON_ARCHIVO.test(n))) copyFileSync(join(origen, nombre), join(carpeta, nombre));
        }
        return await aplicarMigraciones(cliente, { carpeta, log });
    } finally {
        rmSync(carpeta, { recursive: true, force: true });
    }
}

function leerArgumentos(argv) {
    const opciones = { verificar: false, base: null };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--verificar') opciones.verificar = true;
        else if (a === '--base') opciones.base = argv[++i] ?? null;
        else throw new ErrorMigracion(`Opción desconocada: ${a}`);
    }
    if (opciones.base !== null && !PATRON_NOMBRE_BASE.test(opciones.base)) {
        throw new ErrorMigracion(`Nombre de base inválido: "${opciones.base}" (minúsculas, dígitos y _; empieza con letra)`);
    }
    return opciones;
}

/** DATABASE_URL con otra base, sin el usuario ni la clave (para mostrar). */
function urlDeConexion(base) {
    const texto = process.env.DATABASE_URL?.trim();
    if (!texto) throw new ErrorMigracion('Falta DATABASE_URL en .env');
    const url = new URL(texto);
    if (base !== null) url.pathname = `/${base}`;
    const visible = new URL(url);
    visible.username = '';
    visible.password = '';
    return { conexion: url.toString(), visible: `${visible.host}${visible.pathname}` };
}

async function main() {
    const archivoEnv = join(RAIZ, '.env');
    if (existsSync(archivoEnv)) process.loadEnvFile(archivoEnv);
    const opciones = leerArgumentos(process.argv.slice(2));
    const { conexion, visible } = urlDeConexion(opciones.base);
    console.log(`Base: ${visible} (esquema ${ESQUEMA})`);

    const cliente = new pg.Client({ connectionString: conexion });
    await cliente.connect();
    try {
        const r = await aplicarMigraciones(cliente, { soloVerificar: opciones.verificar, log: console.log });
        if (opciones.verificar) {
            console.log(`  aplicadas: ${r.aplicadas.length}; pendientes: ${r.pendientes.length}${r.pendientes.length ? ` (${r.pendientes.join(', ')})` : ''}`);
            process.exitCode = r.pendientes.length ? 1 : 0;
        } else {
            console.log(r.aplicadasAhora.length ? `Listo: ${r.aplicadasAhora.length} migración(es) aplicada(s).` : 'Listo: no había migraciones pendientes.');
        }
    } finally {
        await cliente.end();
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    main().catch((error) => {
        console.error(error instanceof ErrorMigracion ? `ERROR: ${error.message}` : error);
        process.exitCode = 1;
    });
}

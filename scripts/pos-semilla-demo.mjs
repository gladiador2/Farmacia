#!/usr/bin/env node
// Carga los datos de demostración del POS (db/pos/semillas/demo.sql). Aditivo: solo corre si pos.articulos está vacío.
//
// Uso: corepack pnpm pos:semilla-demo [--base <nombre>]
// Necesita un usuario administrador (corepack pnpm pos:crear-admin): figura como responsable de las aperturas.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import pg from 'pg';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function main() {
    // pnpm le pasa al guion el «--» que separa las opciones: hay que saltearlo.
    const { values } = parseArgs({ args: process.argv.slice(2).filter((a) => a !== '--'), options: { base: { type: 'string' } } });
    const archivoEnv = join(RAIZ, '.env');
    if (!process.env.DATABASE_URL && existsSync(archivoEnv)) process.loadEnvFile(archivoEnv);
    if (!process.env.DATABASE_URL?.trim()) throw new Error('Falta DATABASE_URL en .env');
    const url = new URL(process.env.DATABASE_URL);
    if (values.base) {
        if (!/^[a-z][a-z0-9_]{0,62}$/.test(values.base)) throw new Error(`Nombre de base inválido: ${values.base}`);
        url.pathname = `/${values.base}`;
    }
    const c = new pg.Client({ connectionString: url.toString() });
    await c.connect();
    try {
        const { rows: [{ n }] } = await c.query('SELECT count(*)::int AS n FROM pos.articulos');
        if (n > 0) {
            console.log(`pos.articulos ya tiene ${n} artículo(s): no se cargan datos de demostración.`);
            return;
        }
        const { rows: [admin] } = await c.query(
            `SELECT u.id FROM sifen.usuarios u JOIN pos.usuario_roles ur ON ur.usuario_id = u.id JOIN pos.roles r ON r.id = ur.rol_id
             WHERE r.codigo = 'administrador' AND u.activo ORDER BY u.id LIMIT 1`,
        );
        if (!admin) throw new Error('No hay un administrador activo: cree uno antes con corepack pnpm pos:crear-admin');
        await c.query('BEGIN');
        await c.query("SELECT set_config('pos.semilla_usuario', $1, true)", [String(admin.id)]);
        await c.query(readFileSync(join(RAIZ, 'db', 'pos', 'semillas', 'demo.sql'), 'utf8'));
        await c.query('COMMIT');
        const { rows: [r] } = await c.query('SELECT (SELECT count(*) FROM pos.articulos)::int AS articulos, (SELECT count(*) FROM pos.lotes)::int AS lotes');
        console.log(`Datos de demostración cargados: ${r.articulos} artículos y ${r.lotes} lotes.`);
    } catch (e) {
        await c.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        await c.end();
    }
}

main().catch((e) => {
    console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
});

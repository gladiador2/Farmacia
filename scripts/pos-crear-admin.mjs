#!/usr/bin/env node
// Crea el primer administrador del POS (SPEC 7.2 «Primer administrador»).
//
// Uso:
//   corepack pnpm pos:crear-admin --usuario admin --nombre "Nombre Apellido" [--base <nombre>] [--forzar]
//
// Imprime UNA SOLA VEZ una clave temporal; el usuario debe cambiarla al entrar.
// Si ya hay un administrador, se niega salvo --forzar.

import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PATRON_NOMBRE_BASE = /^[a-z][a-z0-9_]{0,62}$/;

async function main() {
    // pnpm le pasa al guion el «--» que separa las opciones: hay que saltearlo.
    const { values } = parseArgs({
        args: process.argv.slice(2).filter((a) => a !== '--'),
        options: {
            usuario: { type: 'string' },
            nombre: { type: 'string' },
            base: { type: 'string' },
            forzar: { type: 'boolean', default: false },
        },
    });
    if (!values.usuario || !values.nombre) {
        throw new Error('Uso: pos:crear-admin --usuario <usuario> --nombre "<nombre>" [--base <base>] [--forzar]');
    }
    const archivoEnv = join(RAIZ, '.env');
    if (!process.env.DATABASE_URL && existsSync(archivoEnv)) process.loadEnvFile(archivoEnv);
    if (!process.env.DATABASE_URL?.trim()) throw new Error('Falta DATABASE_URL en .env');
    if (values.base) {
        if (!PATRON_NOMBRE_BASE.test(values.base)) throw new Error(`Nombre de base inválido: ${values.base}`);
        const url = new URL(process.env.DATABASE_URL);
        url.pathname = `/${values.base}`;
        process.env.DATABASE_URL = url.toString();
    }

    // Importa después de fijar DATABASE_URL: el pool la lee al cargarse.
    const { consultar, cerrarPool } = await import('../lib/pos/db.ts');
    const { crearUsuario } = await import('../lib/auth/usuarios.ts');
    try {
        const [{ n }] = await consultar(
            `SELECT count(*)::int AS n FROM pos.usuario_roles ur JOIN pos.roles r ON r.id = ur.rol_id WHERE r.codigo = 'administrador'`,
        );
        if (n > 0 && !values.forzar) {
            throw new Error(`Ya hay ${n} usuario(s) con rol administrador. Use --forzar para crear otro.`);
        }
        const { id, claveTemporal } = await crearUsuario({ usuario: values.usuario, nombre: values.nombre, roles: ['administrador'] });
        console.log(`Administrador creado (id ${id}, usuario «${values.usuario.trim().toLowerCase()}»).`);
        console.log('');
        console.log(`  Clave temporal: ${claveTemporal}`);
        console.log('');
        console.log('Se muestra una sola vez. Deberá cambiarla al iniciar sesión.');
    } finally {
        await cerrarPool();
    }
}

main().catch((e) => {
    console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
});

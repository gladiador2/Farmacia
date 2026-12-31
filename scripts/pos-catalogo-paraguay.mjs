#!/usr/bin/env node
// Carga medicamentos que se venden en Paraguay (lib/catalogo/catalogo-paraguay.ts): 10 principios activos comunes, con
// cuatro marcas cada uno, y 5 controlados. Con el precio oficial y sin stock: los lotes se ingresan en «Compras».
//
// Uso: corepack pnpm pos:catalogo-paraguay [--base <nombre>]
// Se puede repetir: agrega los que faltan y no toca los que ya están, aunque la farmacia les haya cambiado el precio.
// Necesita un administrador (corepack pnpm pos:crear-admin): queda en la bitácora como quien los dio de alta.

import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const importar = (ruta) => import(pathToFileURL(join(RAIZ, ruta)).href);

async function main() {
    // pnpm le pasa al guion el «--» que separa las opciones: hay que saltearlo.
    const { values } = parseArgs({ args: process.argv.slice(2).filter((a) => a !== '--'), options: { base: { type: 'string' } } });
    const archivoEnv = join(RAIZ, '.env');
    if (!process.env.DATABASE_URL && existsSync(archivoEnv)) process.loadEnvFile(archivoEnv);
    if (!process.env.DATABASE_URL?.trim()) throw new Error('Falta DATABASE_URL en .env');
    if (values.base) {
        if (!/^[a-z][a-z0-9_]{0,62}$/.test(values.base)) throw new Error(`Nombre de base inválido: ${values.base}`);
        const url = new URL(process.env.DATABASE_URL);
        url.pathname = `/${values.base}`;
        process.env.DATABASE_URL = url.toString();
    }

    const { consultar, cerrarPool } = await importar('lib/pos/db.ts');
    try {
        const [{ base }] = await consultar('SELECT current_database() AS base');
        console.log(`Base: ${base}`);
        const [admin] = await consultar(
            `SELECT u.id FROM sifen.usuarios u JOIN pos.usuario_roles ur ON ur.usuario_id = u.id JOIN pos.roles r ON r.id = ur.rol_id
             WHERE r.codigo = 'administrador' AND u.activo ORDER BY u.id LIMIT 1`,
        );
        if (!admin) throw new Error('No hay un administrador activo: cree uno antes con corepack pnpm pos:crear-admin');
        const { cargarCatalogoParaguay } = await importar('lib/catalogo/catalogo-paraguay.ts');
        const { actorDeProceso } = await importar('lib/sucursales/sucursales.ts');
        const { creados, existentes } = await cargarCatalogoParaguay(await actorDeProceso(admin.id));
        console.log(`Medicamentos cargados: ${creados.length}. Ya estaban: ${existentes.length}.`);
    } finally {
        await cerrarPool();
    }
}

main().catch((e) => {
    console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
});

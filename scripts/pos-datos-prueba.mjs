#!/usr/bin/env node
// Datos de prueba para usar el POS a mano en desarrollo (base de DATABASE_URL):
//   1. SIFEN simulado: empresa, establecimiento 001, punto 001, timbrado, numeraciones y un certificado autofirmado, todos
//      de prueba (lib/sifen/pruebas/configurar.ts). Solo si SIFEN no tiene nada configurado.
//   2. Un usuario por rol (demo_regente, demo_cajero, demo_auxiliar, demo_auditor) con clave temporal: se cambia al entrar.
//   3. La semilla demo del catálogo (scripts/pos-semilla-demo.mjs; solo si no hay artículos).
//
// Uso: corepack pnpm pos:datos-prueba
// Se niega sin SIFEN_SIMULADO=true. Aditivo: lo que ya existe no se toca. Lo que carga queda en la base para siempre
// (kardex, libro de controlados y bitácora no se borran): para empezar la operación real hay que recrear la base.
// Necesita un administrador (corepack pnpm pos:crear-admin).

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ROLES = ['regente', 'cajero', 'auxiliar', 'auditor'];
const importar = (ruta) => import(pathToFileURL(join(RAIZ, ruta)).href);

async function main() {
    const archivoEnv = join(RAIZ, '.env');
    if (existsSync(archivoEnv)) process.loadEnvFile(archivoEnv);
    if (!process.env.DATABASE_URL?.trim()) throw new Error('Falta DATABASE_URL en .env');
    if (process.env.SIFEN_SIMULADO !== 'true') throw new Error('Los datos de prueba solo se cargan con SIFEN_SIMULADO=true');

    const { consultar, cerrarPool } = await importar('lib/pos/db.ts');
    try {
        const [{ base }] = await consultar('SELECT current_database() AS base');
        console.log(`Base: ${base}`);
        const [admin] = await consultar(
            `SELECT u.id FROM sifen.usuarios u JOIN pos.usuario_roles ur ON ur.usuario_id = u.id JOIN pos.roles r ON r.id = ur.rol_id
             WHERE r.codigo = 'administrador' AND u.activo ORDER BY u.id LIMIT 1`,
        );
        if (!admin) throw new Error('No hay un administrador activo: cree uno antes con corepack pnpm pos:crear-admin');

        // 1. SIFEN simulado, solo sobre una configuración vacía (nunca pisa datos reales).
        const [s] = await consultar(
            `SELECT (SELECT count(*) FROM sifen.emisor)::int + (SELECT count(*) FROM sifen.establecimientos)::int
                  + (SELECT count(*) FROM sifen.timbrados)::int + (SELECT count(*) FROM sifen.certificados)::int AS n`,
        );
        if (s.n > 0) {
            console.log('SIFEN ya tiene configuración: no se toca.');
        } else {
            const { configurarSifenPrueba } = await importar('lib/sifen/pruebas/configurar.ts');
            await configurarSifenPrueba(admin.id);
            console.log('SIFEN simulado configurado: EMPRESA DE PRUEBA S.A. (RUC 80069563-1), establecimiento 001, punto 001, timbrado 80069563 y certificado de prueba.');
        }

        // 2. Un usuario por rol, con clave temporal.
        const { crearUsuario } = await importar('lib/auth/usuarios.ts');
        const { actorDeProceso } = await importar('lib/sucursales/sucursales.ts');
        const actor = await actorDeProceso(admin.id);
        for (const rol of ROLES) {
            const usuario = `demo_${rol}`;
            const [existe] = await consultar('SELECT 1 FROM sifen.usuarios WHERE usuario = $1', [usuario]);
            if (existe) {
                console.log(`Usuario ${usuario}: ya existe, no se toca.`);
                continue;
            }
            const nombre = `Demo ${rol[0].toUpperCase()}${rol.slice(1)}`;
            const { claveTemporal } = await crearUsuario({ usuario, nombre, roles: [rol], sucursales: [actor.alcance.actual] }, actor);
            console.log(`Usuario ${usuario} (${rol}): clave temporal ${claveTemporal}`);
        }
    } finally {
        await cerrarPool();
    }

    // 3. Catálogo demo.
    const r = spawnSync(process.execPath, [join(RAIZ, 'scripts', 'pos-semilla-demo.mjs')], { cwd: RAIZ, stdio: 'inherit', env: process.env });
    if (r.status !== 0) throw new Error('La semilla demo falló');
}

main()
    .then(() => process.exit(0))
    .catch((e) => {
        console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
        process.exit(1);
    });

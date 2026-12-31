#!/usr/bin/env node
// Enviar UNA factura de prueba al ambiente de PRUEBAS de SET (base de DATABASE_URL) y esperar su veredicto.
//
// Antes de emitir verifica tres garantías y se niega si alguna falla (a pedido del usuario, «asegurá siempre que
// sea el ambiente de prueba, el timbrado de prueba que empieza con 0 y el CSC de prueba genérico»):
//   1. El motor está en ambiente «test».
//   2. El timbrado activo del establecimiento/punto con el que factura la sucursal que vende empieza con «0» (en pruebas
//      el número es el RUC con ceros a la izquierda).
//   3. El CSC que usará es el genérico de pruebas de SET (0001 / ABCD…): o no hay fila de ambiente test en sifen.csc
//      —el motor cae al genérico— o la que hay es exactamente la genérica.
//
// Uso: corepack pnpm sifen:enviar-prueba
// Emite con un usuario que tenga ventas.crear (prefiere demo_regente) y un artículo no controlado con stock (FEFO).
// La venta y el documento quedan en la base para siempre (kardex, libro, bitácora). Es un envío REAL al ambiente de
// pruebas de SET cuando SIFEN_SIMULADO=false; con SIFEN_SIMULADO=true va al simulador. NUNCA correr con el motor en
// ambiente prod (el script se niega): emitiría una factura real.

import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const importar = (ruta) => import(pathToFileURL(join(RAIZ, ruta)).href);
const CSC_GENERICO = { idCsc: '0001', csc: 'ABCD0000000000000000000000000000' };
const ESTADOS_FINALES = new Set(['aprobado', 'rechazado', 'cancelado', 'inutilizado']);
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
    const archivoEnv = join(RAIZ, '.env');
    if (existsSync(archivoEnv)) process.loadEnvFile(archivoEnv);
    if (!process.env.DATABASE_URL?.trim()) throw new Error('Falta DATABASE_URL en .env');

    const { consultar, cerrarPool } = await importar('lib/pos/db.ts');
    const { pool } = await importar('lib/sifen/db/pool.ts');
    const { snapshotEmisor, resumenDocumento } = await importar('lib/sifen/pos-puente.ts');
    const { descifrar } = await importar('lib/sifen/seguridad/cifrado.ts');
    const { actorDeProceso, emisionDe } = await importar('lib/sucursales/sucursales.ts');

    try {
        const [{ base }] = await consultar('SELECT current_database() AS base');
        console.log(`Base: ${base}`);

        // Un usuario con ventas.crear que trabaje en alguna sucursal (prefiere demo_regente): se vende en esa.
        const usuarios = await consultar("SELECT id, usuario FROM sifen.usuarios WHERE activo ORDER BY (usuario = 'demo_regente') DESC, id");
        let sesion = null;
        let quien = null;
        for (const u of usuarios) {
            const actor = await actorDeProceso(u.id);
            const donde = actor.alcance.sucursales.find((s) => s.id === actor.alcance.actual);
            if (actor.permisos.has('ventas.crear') && donde?.propia) {
                sesion = actor;
                quien = `${u.usuario}, en «${donde.nombre}»`;
                break;
            }
        }
        if (!sesion) throw new Error('No hay un usuario activo con permiso ventas.crear.');

        // 1-2. Ambiente y timbrado: el snapshot del emisor trae el timbrado que usaría ahora mismo una factura de esa sucursal.
        const emisor = await snapshotEmisor(pool, await emisionDe(pool, sesion.alcance.actual));
        if (emisor.ambiente !== 'test') {
            throw new Error(`El motor está en ambiente «${emisor.ambiente}». Esta prueba solo corre en ambiente de pruebas (test). Abortada.`);
        }
        if (!emisor.timbrado) throw new Error('No hay un timbrado activo para el establecimiento y el punto de la sucursal que vende. Abortada.');
        if (!emisor.timbrado.numero.startsWith('0')) {
            throw new Error(`El timbrado activo es «${emisor.timbrado.numero}» y no es de prueba (en pruebas el número empieza con 0). Abortada.`);
        }

        // 3. CSC genérico: en test el motor usa la fila «test» de sifen.csc; si no hay, el genérico de pruebas.
        const [cscFila] = await consultar("SELECT id_csc, csc_cifrado FROM sifen.csc WHERE ambiente = 'test'");
        let cscTexto;
        if (!cscFila) {
            cscTexto = `genérico de pruebas (${CSC_GENERICO.idCsc}), por caída al valor del motor`;
        } else {
            let valor;
            try {
                valor = descifrar(cscFila.csc_cifrado, 'csc.test');
            } catch {
                throw new Error('No se pudo descifrar el CSC de pruebas cargado (¿cambió SIFEN_CLAVE_CIFRADO?). Abortada.');
            }
            if (cscFila.id_csc !== CSC_GENERICO.idCsc || valor !== CSC_GENERICO.csc) {
                throw new Error(
                    `En sifen.csc hay un CSC de test que NO es el genérico de pruebas (id ${cscFila.id_csc}). Borrá esa fila para que ` +
                        `el motor use el genérico, o cargá el genérico (${CSC_GENERICO.idCsc} / ABCD…). Abortada.`,
                );
            }
            cscTexto = `genérico de pruebas (${CSC_GENERICO.idCsc}), cargado explícito`;
        }

        const envioReal = process.env.SIFEN_SIMULADO !== 'true';
        console.log('Garantías de prueba OK:');
        console.log(`  · ambiente : ${emisor.ambiente}`);
        console.log(`  · timbrado : ${emisor.timbrado.numero} (empieza con 0)`);
        console.log(`  · CSC      : ${cscTexto}`);
        console.log(`  · emisor   : ${emisor.ruc ?? '(sin RUC)'} ${emisor.razonSocial ?? ''}`.trimEnd());
        console.log(`  · envío    : ${envioReal ? 'REAL al ambiente de pruebas de SET' : 'al simulador (SIFEN_SIMULADO=true)'}`);

        console.log(`\nUsuario: ${quien}`);

        // Artículo vendible por FEFO: no controlado, presentación base, lote disponible no vencido más próximo a vencer.
        const [item] = await consultar(
            `SELECT DISTINCT ON (a.id) a.id AS articulo_id, a.nombre_comercial AS nombre, p.id AS presentacion_id, p.precio,
                    l.id AS lote_id, l.numero AS lote_numero, to_char(l.vencimiento, 'YYYY-MM-DD') AS vencimiento, l.saldo
             FROM pos.articulos a
             JOIN pos.presentaciones p ON p.articulo_id = a.id AND p.es_base AND p.vendible AND p.activo
             JOIN pos.lotes l ON l.articulo_id = a.id AND l.sucursal_id = $1 AND l.saldo >= 1 AND l.estado = 'disponible'
                 AND (l.vencimiento IS NULL OR l.vencimiento >= current_date)
             WHERE a.es_controlado = false AND a.activo
             ORDER BY a.id, l.vencimiento ASC NULLS LAST, l.id
             LIMIT 1`,
            [sesion.alcance.actual],
        );
        if (!item) throw new Error('No hay un artículo no controlado con stock disponible. Cargá datos de prueba (corepack pnpm pos:datos-prueba).');
        console.log(`Artículo: ${item.nombre} · presentación ${item.presentacion_id} · lote ${item.lote_numero} (FEFO, vence ${item.vencimiento ?? 's/f'}, saldo ${item.saldo}) · Gs. ${item.precio}`);

        // Arrancar el motor (verifica parches, enciende la cola de envío y la consulta de lotes).
        const { arrancarSifen } = await importar('lib/sifen/arranque.ts');
        const arrancado = await arrancarSifen();
        console.log(`Motor SIFEN arrancado: ${arrancado}`);
        if (!arrancado) throw new Error('El motor SIFEN no arrancó (ver logs): no se envía.');

        // Emitir.
        const { crearVenta } = await importar('lib/ventas/crear-venta.ts');
        const pedido = {
            idempotencia: randomUUID(),
            items: [{ presentacionId: item.presentacion_id, cantidad: 1, loteId: item.lote_id }],
            pagos: [{ tipo: 'efectivo', monto: item.precio, entregado: item.precio }],
        };
        const res = await crearVenta(pedido, sesion, { esperarSegundos: 30 });
        const documentoId = res.venta.documentoId;
        console.log(`\nventa ${res.venta.id} · documento ${documentoId ?? '(ninguno)'}`);
        for (const a of res.advertencias) console.log(`  advertencia: ${a}`);
        if (documentoId === null) {
            throw new Error('La venta no emitió factura (¿la emisión de factura está desactivada en los ajustes?).');
        }

        // Esperar el veredicto final (la cola y la consulta de lotes avanzan en segundo plano).
        let resumen = await resumenDocumento(documentoId);
        console.log(`estado inicial: ${resumen.estado}`);
        const inicio = Date.now();
        while (!ESTADOS_FINALES.has(resumen.estado) && Date.now() - inicio < 150_000) {
            await dormir(9_000);
            resumen = await resumenDocumento(documentoId);
            const seg = Math.round((Date.now() - inicio) / 1000);
            console.log(`  t+${seg}s · estado ${resumen.estado}${resumen.mensajeRespuesta ? ` · ${resumen.mensajeRespuesta}` : ''}`);
        }

        console.log('\n=== resultado ===');
        console.log(`estado   : ${resumen.estado} (${resumen.estadoEtiqueta})`);
        console.log(`número   : ${resumen.numero}`);
        console.log(`CDC      : ${resumen.cdc}`);
        if (resumen.codigoRespuesta || resumen.mensajeRespuesta) console.log(`SET      : ${resumen.codigoRespuesta ?? ''} ${resumen.mensajeRespuesta ?? ''}`.trim());
        if (!ESTADOS_FINALES.has(resumen.estado)) console.log('(sigue en proceso; volvé a consultarlo más tarde desde el historial)');
    } finally {
        await cerrarPool();
    }
}

main()
    .then(() => process.exit(0))
    .catch((e) => {
        console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
        process.exit(1);
    });

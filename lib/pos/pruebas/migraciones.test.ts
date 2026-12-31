import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import pg from 'pg'
import { PERMISOS } from '../../auth/catalogo-permisos.ts'
import type { ModuloMigrador } from '../../sifen/db/migraciones.ts'

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const CARPETA = join(RAIZ, 'db', 'pos')

function leerMigraciones() {
    const migraciones = []
    for (const nombre of readdirSync(CARPETA)) {
        if (!/^\d{4}_[a-z0-9_]+\.sql$/.test(nombre)) continue
        const sql = readFileSync(join(CARPETA, nombre), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
        const sha256 = createHash('sha256').update(sql, 'utf8').digest('hex')
        migraciones.push({ version: nombre.slice(0, 4), nombre, sha256 })
    }
    migraciones.sort((a, b) => (a.version < b.version ? -1 : 1))
    return migraciones
}

test('pos:migrar --verificar no tiene pendientes', () => {
    const base = new URL(process.env.DATABASE_URL ?? '').pathname.slice(1)
    const r = spawnSync(process.execPath, [join(RAIZ, 'scripts', 'pos-migrar.mjs'), '--verificar', '--base', base], { encoding: 'utf8' })
    assert.equal(r.status, 0, `--verificar falló: ${r.stdout}${r.stderr}`)
})

test('las migraciones registradas coinciden con los archivos (sha256)', async () => {
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await c.connect()
    try {
        const archivos = leerMigraciones()
        const { rows } = await c.query('select version, sha256 from pos.schema_migraciones')
        assert.equal(rows.length, archivos.length)
        const porVersion = new Map(rows.map((r) => [r.version, r]))
        for (const m of archivos) {
            const r = porVersion.get(m.version)
            assert.ok(r, `Falta la migración ${m.nombre}`)
            assert.equal(r.sha256, m.sha256)
        }
    } finally {
        await c.end()
    }
})

test('I-MIG-06: verificar las migraciones no espera a nadie; aplicarlas espera su turno', async () => {
    const otro = new pg.Client({ connectionString: process.env.DATABASE_URL })
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await otro.connect()
    await c.connect()
    try {
        // Un servidor que se detuvo con los dos bloqueos tomados: Amplify lo congela apenas termina de contestar.
        await otro.query('SELECT pg_advisory_lock(727274101), pg_advisory_lock(727274102)')
        await c.query("SET lock_timeout = '500ms'")
        for (const guion of ['sifen-migrar.mjs', 'pos-migrar.mjs']) {
            const { aplicarMigraciones } = (await import(pathToFileURL(join(RAIZ, 'scripts', guion)).href)) as ModuloMigrador
            assert.deepEqual((await aplicarMigraciones(c, { soloVerificar: true })).pendientes, [], guion)
            await assert.rejects(aplicarMigraciones(c, {}), { code: '55P03' }, `${guion}: dos migraciones a la vez`)
        }
    } finally {
        await otro.end()
        await c.end()
    }
})

test('pos.permisos coincide con el catálogo de código (I-MIG-02)', async () => {
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await c.connect()
    try {
        const { rows } = await c.query('select codigo, descripcion from pos.permisos')
        assert.equal(rows.length, Object.keys(PERMISOS).length)
        for (const r of rows) {
            assert.ok(r.codigo in PERMISOS, `El código ${r.codigo} no está en el catálogo`)
            assert.equal(PERMISOS[r.codigo as keyof typeof PERMISOS], r.descripcion)
        }
        for (const codigo of Object.keys(PERMISOS)) {
            const r = rows.find((x) => x.codigo === codigo)
            assert.ok(r, `Falta el permiso ${codigo}`)
        }
    } finally {
        await c.end()
    }
})

test('I-MIG-03: saldo, kardex, libro y bitácora solo cambian por las funciones del POS (42501)', async () => {
    const { crearUsuarioConRol, datosArticulo } = await import('./fixtures.ts')
    const { crearArticulo } = await import('../../catalogo/articulos.ts')
    const usuario = await crearUsuarioConRol('regente')
    const articulo = await crearArticulo(datosArticulo({ condicionVenta: 'controlado_psicotropico', controlaLote: true }), usuario.actor)
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await c.connect()
    try {
        const { rows: [lote] } = await c.query(
            "INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento) VALUES (1, $1, 'MIG03', current_date + 400) RETURNING id",
            [articulo.id]
        )
        await c.query("SELECT pos.registrar_movimiento('apertura', $1, 10, $2)", [lote.id, usuario.id])
        const prohibidas = [
            ['UPDATE pos.lotes SET saldo = 99 WHERE id = $1', [lote.id]],
            ["INSERT INTO pos.movimientos_stock (sucursal_id, tipo, articulo_id, lote_id, cantidad, saldo_lote, saldo_articulo) VALUES (1, 'apertura', $1, $2, 1, 1, 1)", [articulo.id, lote.id]],
            ['UPDATE pos.movimientos_stock SET cantidad = 5 WHERE lote_id = $1', [lote.id]],
            ['DELETE FROM pos.movimientos_stock WHERE lote_id = $1', [lote.id]],
            ['TRUNCATE pos.movimientos_stock CASCADE', []],
            ["INSERT INTO pos.libro_controlados (sucursal_id, articulo_id, folio, fecha, tipo, lote_id, numero_lote, cantidad, saldo_lote, saldo_articulo, movimiento_id, usuario_id, hash) VALUES (1, $1, 99, now(), 'apertura', $2, 'X', 1, 1, 1, 1, 1, repeat('0', 64))", [articulo.id, lote.id]],
            ['UPDATE pos.libro_controlados SET cantidad = 5 WHERE articulo_id = $1', [articulo.id]],
            ['DELETE FROM pos.libro_controlados WHERE articulo_id = $1', [articulo.id]],
            ['TRUNCATE pos.libro_controlados', []],
            ["UPDATE pos.bitacora SET accion = 'x.y' WHERE true", []],
            ['DELETE FROM pos.bitacora WHERE true', []],
            ['TRUNCATE pos.bitacora', []],
            ['DELETE FROM pos.lotes WHERE id = $1', [lote.id]],
        ] as const
        for (const [sql, params] of prohibidas) {
            await c.query('BEGIN')
            try {
                await assert.rejects(() => c.query(sql, [...params]), (e: unknown) => (e as { code?: string }).code === '42501', sql)
            } finally {
                await c.query('ROLLBACK')
            }
        }
        const { rows: [saldo] } = await c.query('SELECT saldo FROM pos.lotes WHERE id = $1', [lote.id])
        assert.equal(saldo.saldo, 10)
        const { rows: libro } = await c.query('SELECT * FROM pos.verificar_libro($1)', [articulo.id])
        assert.deepEqual(libro, [])
    } finally {
        await c.end()
    }
})

/** Ejecuta cada sentencia en su transacción y espera que la base la rechace con ese código. */
async function rechazadas(c: pg.Client, codigo: string, sentencias: readonly (readonly [string, readonly unknown[]])[]) {
    for (const [sql, params] of sentencias) {
        await c.query('BEGIN')
        try {
            await assert.rejects(() => c.query(sql, [...params]), (e: unknown) => (e as { code?: string }).code === codigo, `${codigo}: ${sql}`)
        } finally {
            await c.query('ROLLBACK')
        }
    }
}

test('I-MIG-04: un arqueo cerrado y los movimientos de caja no cambian (42501)', async () => {
    const { crearUsuarioConRol } = await import('./fixtures.ts')
    const { id: usuario } = await crearUsuarioConRol('regente')
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await c.connect()
    try {
        await c.query('BEGIN')
        const una = async (sql: string, params: unknown[]) => (await c.query(sql, params)).rows[0].id as number
        const caja = await una("INSERT INTO pos.cajas (sucursal_id, nombre, activa) VALUES (1, 'Caja MIG04', false) RETURNING id", [])
        const cerrado = await una('INSERT INTO pos.arqueos (caja_id, fondo_inicial, abierto_por) VALUES ($1, 1000, $2) RETURNING id', [caja, usuario])
        const MOVIMIENTO = "INSERT INTO pos.movimientos_caja (sucursal_id, caja_id, arqueo_id, tipo, medio, monto, motivo, usuario_id) VALUES (1, $1, $2, $3, 'efectivo', $4, 'Cambio', $5) RETURNING id"
        await una(MOVIMIENTO, [caja, cerrado, 'ingreso', 500, usuario])
        await c.query("INSERT INTO pos.arqueo_medios (arqueo_id, medio, esperado, contado) VALUES ($1, 'efectivo', 1500, 1500)", [cerrado])
        await c.query("UPDATE pos.arqueos SET cerrado_en = now(), cerrado_por = $2, observacion = 'Todo bien' WHERE id = $1", [cerrado, usuario])
        const abierto = await una('INSERT INTO pos.arqueos (caja_id, fondo_inicial, abierto_por) VALUES ($1, 0, $2) RETURNING id', [caja, usuario])
        await c.query('COMMIT')

        await rechazadas(c, '42501', [
            [MOVIMIENTO, [caja, cerrado, 'ingreso', 500, usuario]],
            ['UPDATE pos.movimientos_caja SET monto = 1 WHERE arqueo_id = $1', [cerrado]],
            ['UPDATE pos.movimientos_caja SET arqueo_id = $2 WHERE arqueo_id = $1', [cerrado, abierto]],
            ['DELETE FROM pos.movimientos_caja WHERE arqueo_id = $1', [cerrado]],
            ['TRUNCATE pos.movimientos_caja', []],
            ["INSERT INTO pos.arqueo_medios (arqueo_id, medio, esperado, contado) VALUES ($1, 'transferencia', 0, 0)", [cerrado]],
            ['UPDATE pos.arqueo_medios SET contado = 0 WHERE arqueo_id = $1', [cerrado]],
            ['DELETE FROM pos.arqueo_medios WHERE arqueo_id = $1', [cerrado]],
            ['TRUNCATE pos.arqueo_medios', []],
            ['UPDATE pos.arqueos SET fondo_inicial = 0 WHERE id = $1', [cerrado]],
            ['UPDATE pos.arqueos SET cerrado_en = NULL, cerrado_por = NULL, observacion = NULL WHERE id = $1', [cerrado]],
            ['UPDATE pos.arqueos SET observacion = NULL WHERE id = $1', [cerrado]],
            // Uno abierto solo se cierra: no se le cambia el fondo.
            ['UPDATE pos.arqueos SET fondo_inicial = 99 WHERE id = $1', [abierto]],
            ['UPDATE pos.arqueos SET fondo_inicial = 99, cerrado_en = now(), cerrado_por = $2 WHERE id = $1', [abierto, usuario]],
            ['DELETE FROM pos.arqueos WHERE id = $1', [abierto]],
            ['TRUNCATE pos.arqueos CASCADE', []],
        ])
        // Una sola abierta por caja, y el arqueo tiene que ser de la caja del movimiento.
        await rechazadas(c, '23505', [['INSERT INTO pos.arqueos (caja_id, fondo_inicial, abierto_por) VALUES ($1, 0, $2)', [caja, usuario]]])
        await rechazadas(c, '23503', [["INSERT INTO pos.movimientos_caja (sucursal_id, caja_id, arqueo_id, tipo, medio, monto, motivo, usuario_id) SELECT sucursal_id, id, $1, 'ingreso', 'efectivo', 5, 'Cambio', $2 FROM pos.cajas WHERE nombre = 'Caja 1'", [abierto, usuario]]])
        // Lo que entra suma, lo que sale resta, y un ingreso o retiro lleva motivo.
        await rechazadas(c, '23514', [
            [MOVIMIENTO, [caja, abierto, 'ingreso', -5, usuario]],
            [MOVIMIENTO, [caja, abierto, 'retiro', 5, usuario]],
            [MOVIMIENTO, [caja, abierto, 'venta', 5, usuario]],
            ["INSERT INTO pos.movimientos_caja (sucursal_id, caja_id, arqueo_id, tipo, medio, monto, usuario_id) VALUES (1, $1, $2, 'retiro', 'efectivo', -5, $3)", [caja, abierto, usuario]],
            ["INSERT INTO pos.movimientos_caja (sucursal_id, caja_id, arqueo_id, tipo, medio, monto, motivo, usuario_id) VALUES (1, $1, $2, 'retiro', 'transferencia', -5, 'Banco', $3)", [caja, abierto, usuario]],
        ])
        // No deja una caja abierta para las demás pruebas (desactivada, no cuenta como caja de venta).
        await c.query('UPDATE pos.arqueos SET cerrado_en = now(), cerrado_por = $2 WHERE id = $1', [abierto, usuario])
    } finally {
        await c.end()
    }
})

test('I-MIG-05: la caja arranca con «Caja 1», y la opera quien ya vendía, anulaba o devolvía', async () => {
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await c.connect()
    try {
        const { rows: cajas } = await c.query("SELECT nombre, activa FROM pos.cajas WHERE nombre = 'Caja 1'")
        assert.deepEqual(cajas, [{ nombre: 'Caja 1', activa: true }])
        const { rows } = await c.query("SELECT p.permiso, array_agg(r.codigo ORDER BY r.codigo) AS roles FROM pos.rol_permisos p JOIN pos.roles r ON r.id = p.rol_id WHERE p.permiso LIKE 'caja.%' AND r.es_sistema GROUP BY 1 ORDER BY 1")
        assert.deepEqual(rows, [{ permiso: 'caja.operar', roles: ['cajero', 'regente'] }, { permiso: 'caja.ver', roles: ['auditor', 'regente'] }])
    } finally {
        await c.end()
    }
})

/** Un controlado con un lote que entró y salió. */
async function controladoConLibro(c: pg.Client): Promise<{ articuloId: number; usuarioId: number }> {
    const { crearUsuarioConRol, datosArticulo } = await import('./fixtures.ts')
    const { crearArticulo } = await import('../../catalogo/articulos.ts')
    const usuario = await crearUsuarioConRol('regente')
    const articulo = await crearArticulo(datosArticulo({ condicionVenta: 'controlado_psicotropico', controlaLote: true }), usuario.actor)
    const { rows: [lote] } = await c.query(
        "INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento) VALUES (1, $1, 'SUC01', current_date + 400) RETURNING id",
        [articulo.id]
    )
    await c.query("SELECT pos.registrar_movimiento('apertura', $1, 10, $2)", [lote.id, usuario.id])
    await c.query("SELECT pos.registrar_movimiento('ajuste_negativo', $1, -3, $2, '{\"motivo\":\"Rotura\"}')", [lote.id, usuario.id])
    return { articuloId: articulo.id, usuarioId: usuario.id }
}

test('I-SUC-01: lo que es de una sucursal no se guarda sin decir de cuál', async () => {
    const { crearUsuarioConRol, ventaCargada } = await import('./fixtures.ts')
    const usuario = await crearUsuarioConRol('regente')
    const venta = await ventaCargada({ sucursalId: 1, usuarioId: usuario.id, total: 1100 })
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await c.connect()
    try {
        const { rows: sucursales } = await c.query('SELECT id, nombre, activa, establecimiento FROM pos.sucursales')
        assert.deepEqual(sucursales, [{ id: 1, nombre: 'Casa central', activa: true, establecimiento: null }])
        const { articuloId } = await controladoConLibro(c)
        await rechazadas(c, '23502', [
            ["INSERT INTO pos.lotes (articulo_id, numero, vencimiento) VALUES ($1, 'SIN-DECIR', current_date + 400)", [articuloId]],
            ["INSERT INTO pos.ingresos (proveedor, usuario_id) VALUES ('Droguería', $1)", [usuario.id]],
            ["INSERT INTO pos.ventas (idempotencia, hash_pedido, usuario_id, total, exenta, plantilla_ticket_id, snapshot_emisor) SELECT gen_random_uuid(), repeat('0', 64), $1, 5, 5, min(id), '{}' FROM pos.plantillas_comprobante", [usuario.id]],
            ["INSERT INTO pos.devoluciones (venta_id, motivo_sifen, motivo, total, usuario_id) VALUES ($1, 2, 'Sin decir', 5, $2)", [venta, usuario.id]],
            ["INSERT INTO pos.cajas (nombre) VALUES ('Caja sin decir')", []],
            ["INSERT INTO pos.movimientos_caja (caja_id, tipo, medio, monto, venta_id, usuario_id) SELECT min(id), 'anulacion', 'efectivo', -5, $1, $2 FROM pos.cajas", [venta, usuario.id]],
            ["INSERT INTO pos.autorizaciones (permiso, autorizado_por, solicitado_por, contexto, creada_en, expira_en) VALUES ('ventas.anular', $1, $1, '{}', now(), now())", [usuario.id]],
        ])
        // En las demás tampoco hay un valor por defecto. En la bitácora puede faltar: es lo de toda la empresa.
        const { rows: columnas } = await c.query(
            `SELECT k.table_name AS tabla, k.is_nullable AS vacia, k.column_default AS "porDefecto" FROM information_schema.columns k
             JOIN information_schema.tables t USING (table_schema, table_name)
             WHERE k.table_schema = 'pos' AND k.column_name = 'sucursal_id' AND t.table_type = 'BASE TABLE' ORDER BY 1`
        )
        const tablas = ['autorizaciones', 'bitacora', 'cajas', 'devoluciones', 'ingresos', 'libro_controlados', 'lotes', 'movimientos_caja', 'movimientos_stock', 'usuario_sucursales', 'ventas']
        assert.deepEqual(columnas, tablas.map((tabla) => ({ tabla, vacia: tabla === 'bitacora' ? 'YES' : 'NO', porDefecto: null })))
    } finally {
        await c.end()
    }
})

test('I-SUC-02: se puede crear la segunda sucursal, y repite el lote, el folio y la caja de la primera', async () => {
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await c.connect()
    try {
        const { articuloId, usuarioId } = await controladoConLibro(c)
        await c.query('BEGIN')
        const { rows: [norte] } = await c.query("INSERT INTO pos.sucursales (nombre) VALUES ('Norte') RETURNING id")
        const { rows: [lote] } = await c.query("INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento) VALUES ($1, $2, 'SUC01', current_date + 30) RETURNING id", [norte.id, articuloId])
        await c.query("SELECT pos.registrar_movimiento('apertura', $1, 4, $2)", [lote.id, usuarioId])
        await c.query("INSERT INTO pos.cajas (sucursal_id, nombre) VALUES ($1, 'Caja 1')", [norte.id])
        const { rows: folios } = await c.query('SELECT sucursal_id, folio, saldo_articulo FROM pos.libro_controlados WHERE articulo_id = $1 ORDER BY 1, 2', [articuloId])
        assert.deepEqual(folios, [{ sucursal_id: 1, folio: 1, saldo_articulo: 10 }, { sucursal_id: 1, folio: 2, saldo_articulo: 7 }, { sucursal_id: norte.id, folio: 1, saldo_articulo: 4 }])
    } finally {
        // Las demás pruebas de esta base son con una sola.
        await c.query('ROLLBACK')
        await c.end()
    }
})

test('I-SUC-03: con una sola sucursal, su libro y el de la empresa son el mismo', async () => {
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await c.connect()
    try {
        const { articuloId } = await controladoConLibro(c)
        assert.deepEqual((await c.query('SELECT * FROM pos.verificar_libro($1)', [articuloId])).rows, [])
        assert.deepEqual((await c.query('SELECT * FROM pos.verificar_libro(1, $1)', [articuloId])).rows, [])
        const { rows: [stock] } = await c.query('SELECT sucursal_id, saldo_total, saldo_vendible FROM pos.v_stock_sucursales WHERE articulo_id = $1', [articuloId])
        assert.deepEqual(stock, { sucursal_id: 1, saldo_total: 7, saldo_vendible: 7 })
    } finally {
        await c.end()
    }
})

test('I-SUC-06: con una sola sucursal, deshacer 0013 deja la base como la dejó 0012, y volver a aplicarla, como estaba', async () => {
    const { articuloConLote, crearUsuarioConRol } = await import('./fixtures.ts')
    const regente = await crearUsuarioConRol('regente')
    const { articulo } = await articuloConLote({ usuarioId: regente.id })
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await c.connect()
    const archivo = (nombre: string) => readFileSync(join(CARPETA, nombre), 'utf8')
    const migracion = leerMigraciones().find((m) => m.version === '0013')
    assert.ok(migracion)
    /** Todo menos schema_migraciones, que es del migrador. */
    const esquema = async () => {
        const { rows: indices } = await c.query("SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'pos' AND tablename <> 'schema_migraciones' ORDER BY 1")
        const { rows: columnas } = await c.query("SELECT table_name, column_name, column_default, is_nullable FROM information_schema.columns WHERE table_schema = 'pos' AND table_name <> 'schema_migraciones' ORDER BY 1, 2")
        const { rows: reglas } = await c.query("SELECT conrelid::regclass::text AS tabla, conname, pg_get_constraintdef(oid) AS regla FROM pg_constraint WHERE connamespace = 'pos'::regnamespace AND conrelid <> 'pos.schema_migraciones'::regclass ORDER BY 1, 2")
        return { indices, columnas, reglas }
    }
    const datos = async () => {
        const { rows: versiones } = await c.query('SELECT version, sha256 FROM pos.schema_migraciones ORDER BY 1')
        const { rows: asignadas } = await c.query('SELECT usuario_id, sucursal_id FROM pos.usuario_sucursales ORDER BY 1, 2')
        return { versiones, asignadas }
    }
    try {
        await c.query('BEGIN')
        const antes = { ...(await esquema()), ...(await datos()) }
        await c.query(archivo('pendientes/deshacer_0013.sql'))
        const deshecha = await esquema()
        assert.ok(!(await datos()).versiones.some((m) => m.version === '0013'), 'el migrador la vuelve a ver pendiente')
        // El código anterior no dice la sucursal: vuelve a poder trabajar. A quien da de alta no le asigna ninguna.
        await c.query('SAVEPOINT anterior')
        const { rows: [lote] } = await c.query("INSERT INTO pos.lotes (articulo_id, numero, vencimiento) VALUES ($1, 'ANTERIOR', current_date + 400) RETURNING sucursal_id", [articulo.id])
        assert.equal(lote.sucursal_id, 1)
        await c.query('ROLLBACK TO SAVEPOINT anterior')
        await c.query('DELETE FROM pos.usuario_sucursales WHERE usuario_id = $1', [regente.id])

        await c.query(archivo(migracion.nombre))
        await c.query('INSERT INTO pos.schema_migraciones (version, nombre, sha256) VALUES ($1, $2, $3)', [migracion.version, migracion.nombre, migracion.sha256])
        assert.deepEqual({ ...(await esquema()), ...(await datos()) }, antes)

        // Y la deshecha es la de 0012, desde cero.
        await c.query('SET LOCAL search_path TO pos, sifen, public')
        await c.query('DROP SCHEMA pos CASCADE')
        await c.query('CREATE SCHEMA pos')
        await c.query('CREATE TABLE pos.schema_migraciones (version text)')
        for (const m of leerMigraciones().filter((x) => x.version < '0013')) await c.query(archivo(m.nombre))
        // Con otro camino de búsqueda los nombres se escriben distinto.
        await c.query('SET LOCAL search_path TO DEFAULT')
        assert.deepEqual(deshecha, await esquema())
    } finally {
        await c.query('ROLLBACK')
        await c.end()
    }
})

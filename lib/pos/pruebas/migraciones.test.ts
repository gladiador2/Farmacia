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
            "INSERT INTO pos.lotes (articulo_id, numero, vencimiento) VALUES ($1, 'MIG03', current_date + 400) RETURNING id",
            [articulo.id]
        )
        await c.query("SELECT pos.registrar_movimiento('apertura', $1, 10, $2)", [lote.id, usuario.id])
        const prohibidas = [
            ['UPDATE pos.lotes SET saldo = 99 WHERE id = $1', [lote.id]],
            ["INSERT INTO pos.movimientos_stock (tipo, articulo_id, lote_id, cantidad, saldo_lote, saldo_articulo) VALUES ('apertura', $1, $2, 1, 1, 1)", [articulo.id, lote.id]],
            ['UPDATE pos.movimientos_stock SET cantidad = 5 WHERE lote_id = $1', [lote.id]],
            ['DELETE FROM pos.movimientos_stock WHERE lote_id = $1', [lote.id]],
            ['TRUNCATE pos.movimientos_stock CASCADE', []],
            ["INSERT INTO pos.libro_controlados (articulo_id, folio, fecha, tipo, lote_id, numero_lote, cantidad, saldo_lote, saldo_articulo, movimiento_id, usuario_id, hash) VALUES ($1, 99, now(), 'apertura', $2, 'X', 1, 1, 1, 1, 1, repeat('0', 64))", [articulo.id, lote.id]],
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
        const caja = await una("INSERT INTO pos.cajas (nombre, activa) VALUES ('Caja MIG04', false) RETURNING id", [])
        const cerrado = await una('INSERT INTO pos.arqueos (caja_id, fondo_inicial, abierto_por) VALUES ($1, 1000, $2) RETURNING id', [caja, usuario])
        const MOVIMIENTO = "INSERT INTO pos.movimientos_caja (caja_id, arqueo_id, tipo, medio, monto, motivo, usuario_id) VALUES ($1, $2, $3, 'efectivo', $4, 'Cambio', $5) RETURNING id"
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
        await rechazadas(c, '23503', [["INSERT INTO pos.movimientos_caja (caja_id, arqueo_id, tipo, medio, monto, motivo, usuario_id) SELECT id, $1, 'ingreso', 'efectivo', 5, 'Cambio', $2 FROM pos.cajas WHERE nombre = 'Caja 1'", [abierto, usuario]]])
        // Lo que entra suma, lo que sale resta, y un ingreso o retiro lleva motivo.
        await rechazadas(c, '23514', [
            [MOVIMIENTO, [caja, abierto, 'ingreso', -5, usuario]],
            [MOVIMIENTO, [caja, abierto, 'retiro', 5, usuario]],
            [MOVIMIENTO, [caja, abierto, 'venta', 5, usuario]],
            ["INSERT INTO pos.movimientos_caja (caja_id, arqueo_id, tipo, medio, monto, usuario_id) VALUES ($1, $2, 'retiro', 'efectivo', -5, $3)", [caja, abierto, usuario]],
            ["INSERT INTO pos.movimientos_caja (caja_id, arqueo_id, tipo, medio, monto, motivo, usuario_id) VALUES ($1, $2, 'retiro', 'transferencia', -5, 'Banco', $3)", [caja, abierto, usuario]],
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

/** Un controlado con un lote que entró y salió, cargado como lo hace el programa publicado: sin decir la sucursal. */
async function controladoConLibro(c: pg.Client): Promise<{ articuloId: number; loteId: number; sucursalId: number }> {
    const { crearUsuarioConRol, datosArticulo } = await import('./fixtures.ts')
    const { crearArticulo } = await import('../../catalogo/articulos.ts')
    const usuario = await crearUsuarioConRol('regente')
    const articulo = await crearArticulo(datosArticulo({ condicionVenta: 'controlado_psicotropico', controlaLote: true }), usuario.actor)
    const { rows: [lote] } = await c.query(
        "INSERT INTO pos.lotes (articulo_id, numero, vencimiento) VALUES ($1, 'SUC01', current_date + 400) RETURNING id, sucursal_id",
        [articulo.id]
    )
    await c.query("SELECT pos.registrar_movimiento('apertura', $1, 10, $2)", [lote.id, usuario.id])
    await c.query("SELECT pos.registrar_movimiento('ajuste_negativo', $1, -3, $2, '{\"motivo\":\"Rotura\"}')", [lote.id, usuario.id])
    return { articuloId: articulo.id, loteId: lote.id, sucursalId: lote.sucursal_id }
}

test('I-SUC-01: lo que se inserta sin decir la sucursal queda en la primera', async () => {
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await c.connect()
    try {
        const { rows: sucursales } = await c.query('SELECT id, nombre, activa, establecimiento FROM pos.sucursales')
        assert.deepEqual(sucursales, [{ id: 1, nombre: 'Casa central', activa: true, establecimiento: null }])
        const { articuloId, loteId, sucursalId } = await controladoConLibro(c)
        assert.equal(sucursalId, 1)
        const { rows: movimientos } = await c.query('SELECT DISTINCT sucursal_id FROM pos.movimientos_stock WHERE lote_id = $1', [loteId])
        assert.deepEqual(movimientos, [{ sucursal_id: 1 }])
        const { rows: folios } = await c.query('SELECT folio, sucursal_id, saldo_articulo FROM pos.libro_controlados WHERE articulo_id = $1 ORDER BY folio', [articuloId])
        assert.deepEqual(folios, [{ folio: 1, sucursal_id: 1, saldo_articulo: 10 }, { folio: 2, sucursal_id: 1, saldo_articulo: 7 }])
    } finally {
        await c.end()
    }
})

test('I-SUC-02: todavía no se puede crear la segunda sucursal', async () => {
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await c.connect()
    try {
        await assert.rejects(c.query("INSERT INTO pos.sucursales (nombre) VALUES ('Norte')"), { code: '23505', constraint: 'sucursales_una_sola' })
    } finally {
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

test('I-SUC-06: con una sola sucursal, 0013 se aplica y se deshace sin dejar rastro', async () => {
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await c.connect()
    const archivo = (nombre: string) => readFileSync(join(CARPETA, 'pendientes', nombre), 'utf8')
    const esquema = async () => {
        const { rows: indices } = await c.query("SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'pos' ORDER BY 1")
        const { rows: columnas } = await c.query("SELECT table_name, column_name, column_default, is_nullable FROM information_schema.columns WHERE table_schema = 'pos' ORDER BY 1, 2")
        const { rows: reglas } = await c.query("SELECT conrelid::regclass::text AS tabla, conname, pg_get_constraintdef(oid) AS regla FROM pg_constraint WHERE connamespace = 'pos'::regnamespace ORDER BY 1, 2")
        return { indices, columnas, reglas }
    }
    try {
        await c.query('BEGIN')
        const antes = await esquema()
        await c.query(archivo('0013_varias_sucursales.sql'))
        const abierta = await esquema()
        assert.ok(!abierta.indices.some((i) => i.indexname === 'sucursales_una_sola'))
        assert.deepEqual(abierta.columnas.filter((k) => k.column_name === 'sucursal_id' && k.column_default !== null), [], 'la sucursal deja de tener un valor por defecto')
        await c.query(archivo('deshacer_0013.sql'))
        assert.deepEqual(await esquema(), antes)
    } finally {
        await c.query('ROLLBACK')
        await c.end()
    }
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { PERMISOS } from '../../auth/catalogo-permisos.ts'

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
    const articulo = await crearArticulo(datosArticulo({ condicionVenta: 'controlado_psicotropico', controlaLote: true }), usuario.id)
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

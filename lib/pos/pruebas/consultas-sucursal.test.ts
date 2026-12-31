// Toda consulta sobre algo que es de una sucursal la nombra (sucursal_id), o explica en la línea de arriba por qué no hace falta:
// «// sucursal: …». Prueba estática: en desarrollo hay una sola sucursal, y ahí una consulta sin filtrar anda igual de bien.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { relative } from 'node:path'
import { archivosDelPos, literales, RAIZ } from './literales-sql.ts'

const DE_UNA_SUCURSAL = /\bpos\.(lotes|ingresos|movimientos_stock|libro_controlados|ventas|devoluciones|cajas|arqueos|movimientos_caja|autorizaciones|bitacora|v_stock_articulos)\b/

/** Lo que falta, por archivo. Cada tarea del plan baja los suyos; termina vacío. */
const PENDIENTES: Record<string, number> = {
    'lib/auth/autorizaciones.ts': 3,
    'lib/caja/arqueos.ts': 14,
    'lib/caja/cajas.ts': 6,
    'lib/caja/movimientos.ts': 8,
    'lib/catalogo/articulos.ts': 3,
    'lib/farmacia/alertas.ts': 2,
    'lib/farmacia/libro.ts': 4,
    'lib/farmacia/recetas-usadas.ts': 1,
    'lib/inventario/avisos-ingreso.ts': 1,
    'lib/inventario/lotes.ts': 4,
    'lib/inventario/movimientos.ts': 14,
    'lib/pos/bitacora.ts': 4,
    'lib/ventas/anular-venta.ts': 8,
    'lib/ventas/conciliar.ts': 1,
    'lib/ventas/consultas.ts': 7,
    'lib/ventas/crear-venta.ts': 4,
    'lib/ventas/devoluciones.ts': 14,
    'lib/ventas/preparar-venta.ts': 1,
}

const deUnaSucursal = (fuente: string) => literales(fuente).filter((l) => DE_UNA_SUCURSAL.test(l.texto))

/** Los renglones con una consulta que ni nombra la sucursal ni explica por qué. */
function sinSucursal(fuente: string): number[] {
    const renglones = fuente.split(/\r?\n/)
    return deUnaSucursal(fuente)
        .filter((l) => !/\bsucursal_id\b/.test(l.texto) && !/^\s*\/\/ sucursal: \S/.test(renglones[l.linea - 2] ?? ''))
        .map((l) => l.linea)
}

test('I-SUC-16: el analizador marca la consulta sin sucursal, y acepta la que la nombra o explica por qué no', () => {
    const malas = [
        "consultar('SELECT * FROM pos.ventas WHERE id = $1')",
        "consultar(`UPDATE pos.lotes SET estado = 'bloqueado' WHERE id = ${id}`)",
        "const desde = 'pos.movimientos_stock m JOIN pos.articulos a ON a.id = m.articulo_id'",
        "// sucursal:\nconsultar('SELECT * FROM pos.cajas')",
        "// sucursal: por id\n\nconsultar('SELECT * FROM pos.cajas')",
        "consultar('SELECT * FROM pos.v_stock_articulos')",
    ]
    for (const fuente of malas) assert.equal(sinSucursal(fuente).length, 1, fuente)
    const buenas = [
        "consultar('SELECT * FROM pos.ventas WHERE sucursal_id = ANY($1)')",
        "// sucursal: por id, y la venta ya se comprobó\nconsultar('SELECT * FROM pos.ventas WHERE id = $1')",
        "consultar(\n    // sucursal: la de su lote\n    'SELECT * FROM pos.lotes WHERE id = $1')",
        "consultar('SELECT * FROM pos.venta_items WHERE venta_id = $1')",
        "consultar('SELECT * FROM pos.v_stock_sucursales')",
    ]
    for (const fuente of buenas) assert.deepEqual(sinSucursal(fuente), [], fuente)
})

test('I-SUC-17: ninguna consulta del POS se olvida de la sucursal', () => {
    const faltan: Record<string, number> = {}
    const donde: string[] = []
    let revisadas = 0
    for (const archivo of archivosDelPos()) {
        const nombre = relative(RAIZ, archivo).replace(/\\/g, '/')
        if (nombre.endsWith('.test.ts') || nombre.startsWith('lib/pos/pruebas/')) continue
        const fuente = readFileSync(archivo, 'utf8')
        revisadas += deUnaSucursal(fuente).length
        const renglones = sinSucursal(fuente)
        if (renglones.length === 0) continue
        faltan[nombre] = renglones.length
        if (renglones.length !== PENDIENTES[nombre]) donde.push(`${nombre}: renglones ${renglones.join(', ')}`)
    }
    // Si el lector dejara de reconocerlas, la prueba pasaría vacía.
    assert.ok(revisadas > 80, `solo se reconocieron ${revisadas} consultas`)
    assert.deepEqual(faltan, PENDIENTES, `Nombrá sucursal_id o explicá por qué no con «// sucursal: …» en la línea de arriba:\n${donde.join('\n')}`)
})

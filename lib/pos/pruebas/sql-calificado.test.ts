// SPEC 0.6 y R5 (T53): todo SQL del POS califica el esquema. Prueba estática: en los literales SQL de
// lib/{pos,auth,catalogo,inventario,farmacia,comprobantes,ventas,caja,sucursales}, la palabra que sigue a FROM, JOIN, INTO,
// UPDATE o TABLE empieza con `pos.` o `sifen.`, o es una subconsulta, un CTE del mismo literal o una función de tabla conocida.
// Así nadie lee `sifen.lotes` o `sifen.usuarios` sin querer por el search_path. lib/sifen sigue su propio estilo.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { archivosDelPos, esSql, literales, RAIZ } from './literales-sql.ts'

const ESTE_ARCHIVO = fileURLToPath(import.meta.url)

// Funciones de PostgreSQL que devuelven filas y se usan en FROM/JOIN. Una función propia va calificada (pos.f()).
const FUNCIONES_DE_TABLA = new Set([
    'unnest', 'generate_series', 'jsonb_array_elements', 'jsonb_array_elements_text', 'jsonb_each', 'jsonb_to_recordset',
    'json_to_recordset', 'regexp_split_to_table',
])

interface ProblemaSql {
    linea: number
    palabra: string
    siguiente: string
    contexto: string
}

/** Problemas de calificación en un literal SQL. */
function revisarSql(texto: string): Omit<ProblemaSql, 'linea'>[] {
    const ctes = new Set(
        [...texto.matchAll(/\bWITH\s+(?:RECURSIVE\s+)?(\w+)\s+AS\b/gi), ...texto.matchAll(/,\s*(\w+)\s+AS\s*(?:(?:NOT\s+)?MATERIALIZED\s*)?\(/gi)]
            .map((m) => m[1].toLowerCase())
    )
    const problemas: Omit<ProblemaSql, 'linea'>[] = []
    for (const m of texto.matchAll(/\b(FROM|JOIN|INTO|UPDATE|TABLE)\s+(?:LATERAL\s+|ONLY\s+)?([^\s,;)]+)/gi)) {
        const palabra = m[1].toUpperCase()
        const siguiente = m[2]
        const antes = texto.slice(0, m.index)
        const previa = (/(\w+)\s*$/.exec(antes)?.[1] ?? '').toUpperCase()
        if (/^(pos|sifen|pg_catalog|information_schema)\./.test(siguiente) || /^pg_\w+$/.test(siguiente)) continue
        if (siguiente.startsWith('(')) continue // subconsulta o lista
        if (palabra === 'FROM' && previa === 'DISTINCT') continue // IS [NOT] DISTINCT FROM
        if (palabra === 'UPDATE' && (previa === 'DO' || previa === 'FOR' || previa === 'KEY')) continue // ON CONFLICT DO UPDATE, FOR [NO KEY] UPDATE
        const funcion = /^(\w+)\(/.exec(siguiente)
        if (funcion && FUNCIONES_DE_TABLA.has(funcion[1].toLowerCase())) continue
        if (ctes.has(siguiente.toLowerCase())) continue
        // FROM dentro de extract(… FROM …), substring, trim, overlay o position.
        let profundidad = 0
        let k = antes.length - 1
        for (; k >= 0; k--) {
            if (antes[k] === ')') profundidad++
            else if (antes[k] === '(') {
                if (profundidad === 0) break
                profundidad--
            }
        }
        if (palabra === 'FROM' && k >= 0 && /\b(extract|substring|trim|overlay|position)\s*$/i.test(antes.slice(0, k))) continue
        problemas.push({ palabra, siguiente, contexto: texto.slice(Math.max(0, m.index - 40), m.index + 50).replace(/\s+/g, ' ').trim() })
    }
    return problemas
}

/** Problemas de calificación de todo un archivo fuente (y cuántos literales SQL revisó). */
function problemasSql(fuente: string): { problemas: ProblemaSql[]; literalesSql: number } {
    const problemas: ProblemaSql[] = []
    let literalesSql = 0
    for (const l of literales(fuente)) {
        if (!esSql(l.texto)) continue
        literalesSql++
        for (const p of revisarSql(l.texto)) problemas.push({ linea: l.linea, ...p })
    }
    return { problemas, literalesSql }
}

test('sql-calificado: el analizador marca tablas sin esquema y acepta las formas válidas', () => {
    const malos = [
        "consultar('SELECT * FROM lotes WHERE id = $1')",
        "consultar('select clave from ajustes')",
        "consultar('UPDATE usuarios SET activo = false')",
        "consultar('INSERT INTO bitacora (accion) VALUES ($1)')",
        "consultar('DELETE FROM sesiones WHERE id = $1')",
        "consultar('SELECT 1 FROM pos.ventas v JOIN lotes l ON l.id = v.lote_id')",
        'consultar(`SELECT * FROM ${tabla} WHERE id = $1`)',
        "consultar('SELECT * FROM calcular_saldos($1)')",
        // Una regex con comillas no desordena la lectura de lo que sigue.
        "const r = /['\"]/g; consultar(\"SELECT * FROM lotes\")",
    ]
    for (const fuente of malos) assert.equal(problemasSql(fuente).problemas.length, 1, fuente)

    const buenos = [
        "consultar('SELECT * FROM pos.lotes l JOIN sifen.usuarios u ON u.id = l.creado_por')",
        "consultar('WITH u AS (SELECT 1 AS id), s AS (SELECT 2) SELECT * FROM u JOIN s ON true')",
        "consultar('SELECT extract(epoch FROM now() - $1::timestamptz)')",
        "consultar('UPDATE pos.x SET a = 1 WHERE b IS DISTINCT FROM $2')",
        "consultar('INSERT INTO pos.x (a) VALUES (1) ON CONFLICT (a) DO UPDATE SET a = EXCLUDED.a')",
        "consultar('SELECT id FROM pos.ventas WHERE id = $1 FOR UPDATE')",
        "consultar('INSERT INTO pos.x (a) SELECT v FROM unnest($1::int[]) AS v')",
        "consultar('SELECT * FROM (SELECT 1) AS sub')",
        "consultar('SELECT relname FROM pg_class')",
        // Texto que no es SQL: no se revisa.
        "throw new Error('Llegó from afuera un valor inválido')",
        '// SELECT * FROM lotes (comentario)',
    ]
    for (const fuente of buenos) assert.deepEqual(problemasSql(fuente).problemas, [], fuente)
})

test('sql-calificado: todo literal SQL del POS califica el esquema (pos. o sifen.)', () => {
    const fallas: string[] = []
    let revisados = 0
    for (const archivo of archivosDelPos()) {
        if (resolve(archivo) === resolve(ESTE_ARCHIVO)) continue // sus ejemplos de SQL mal escrito son a propósito
        const { problemas, literalesSql } = problemasSql(readFileSync(archivo, 'utf8'))
        revisados += literalesSql
        const nombre = relative(RAIZ, archivo).replace(/\\/g, '/')
        for (const p of problemas) fallas.push(`${nombre}:${p.linea}: ${p.palabra} ${p.siguiente} sin esquema («${p.contexto}»)`)
    }
    // Si el detector dejara de reconocer el SQL, la prueba pasaría vacía: hay cientos de consultas.
    assert.ok(revisados > 100, `solo se reconocieron ${revisados} literales SQL`)
    assert.deepEqual(fallas, [], `Calificá el esquema (pos.tabla o sifen.tabla):\n${fallas.join('\n')}`)
})

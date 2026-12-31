// SPEC 0.6 y R5 (T53): todo SQL del POS califica el esquema. Prueba estática: en los literales SQL de
// lib/{pos,auth,catalogo,inventario,farmacia,comprobantes,ventas,caja,sucursales}, la palabra que sigue a FROM, JOIN, INTO,
// UPDATE o TABLE empieza con `pos.` o `sifen.`, o es una subconsulta, un CTE del mismo literal o una función de tabla conocida.
// Así nadie lee `sifen.lotes` o `sifen.usuarios` sin querer por el search_path. lib/sifen sigue su propio estilo.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ESTE_ARCHIVO = fileURLToPath(import.meta.url)
const RAIZ = resolve(dirname(ESTE_ARCHIVO), '../../..')
const CARPETAS = ['pos', 'auth', 'catalogo', 'inventario', 'farmacia', 'comprobantes', 'ventas', 'caja', 'sucursales']

/** Marca que deja una interpolación `${…}` dentro de un template literal (un nombre de tabla dinámico no se puede revisar). */
const EXPRESION = '__EXPRESION__'

// Funciones de PostgreSQL que devuelven filas y se usan en FROM/JOIN. Una función propia va calificada (pos.f()).
const FUNCIONES_DE_TABLA = new Set([
    'unnest', 'generate_series', 'jsonb_array_elements', 'jsonb_array_elements_text', 'jsonb_each', 'jsonb_to_recordset',
    'json_to_recordset', 'regexp_split_to_table',
])

interface Literal {
    texto: string
    linea: number
}

interface ProblemaSql {
    linea: number
    palabra: string
    siguiente: string
    contexto: string
}

function archivosTs(carpeta: string): string[] {
    return readdirSync(carpeta).flatMap((nombre) => {
        const ruta = join(carpeta, nombre)
        if (statSync(ruta).isDirectory()) return archivosTs(ruta)
        return ruta.endsWith('.ts') ? [ruta] : []
    })
}

/** ¿Un `/` en esta posición abre una expresión regular? (después de un operador, una apertura o `return`). */
function abreRegex(fuente: string, i: number): boolean {
    let k = i - 1
    while (k >= 0 && /\s/.test(fuente[k])) k--
    if (k < 0) return true
    if ('(,=:[!&|?{};+-*%<>~^'.includes(fuente[k])) return true
    return /\b(return|typeof|case|in|of|delete|void|throw|new)$/.test(fuente.slice(Math.max(0, k - 7), k + 1))
}

/** Posición siguiente al final de la regex que empieza en `i` (respeta escapes y clases [..]). */
function finRegex(fuente: string, i: number): number {
    let j = i + 1
    let enClase = false
    while (j < fuente.length && fuente[j] !== '\n') {
        const c = fuente[j]
        if (c === '\\') j += 2
        else {
            if (c === '[') enClase = true
            else if (c === ']') enClase = false
            else if (c === '/' && !enClase) return j + 1
            j++
        }
    }
    return j
}

/** Posición siguiente al cierre de una cadena simple o doble que empieza en `i`. */
function finCadena(fuente: string, i: number): number {
    const comilla = fuente[i]
    let j = i + 1
    while (j < fuente.length && fuente[j] !== comilla) j += fuente[j] === '\\' ? 2 : 1
    return j + 1
}

/** Literales de cadena del código TypeScript (comillas simples, dobles y templates sin sus `${…}`). */
function literales(fuente: string): Literal[] {
    const salida: Literal[] = []
    const lineaDe = (i: number) => fuente.slice(0, i).split('\n').length

    function template(i: number): number {
        let j = i + 1
        let texto = ''
        while (j < fuente.length && fuente[j] !== '`') {
            const c = fuente[j]
            if (c === '\\') {
                texto += fuente[j + 1] ?? ''
                j += 2
            } else if (c === '$' && fuente[j + 1] === '{') {
                j = codigo(j + 2, true)
                texto += ` ${EXPRESION} `
            } else {
                texto += c
                j++
            }
        }
        salida.push({ texto, linea: lineaDe(i) })
        return j + 1
    }

    /** Recorre código desde `i`; con `hastaLlave`, termina en la `}` que cierra una interpolación. */
    function codigo(i: number, hastaLlave: boolean): number {
        let j = i
        let profundidad = 0
        while (j < fuente.length) {
            const c = fuente[j]
            if (c === '/' && fuente[j + 1] === '/') {
                const fin = fuente.indexOf('\n', j)
                j = fin < 0 ? fuente.length : fin
            } else if (c === '/' && fuente[j + 1] === '*') {
                const fin = fuente.indexOf('*/', j + 2)
                j = fin < 0 ? fuente.length : fin + 2
            } else if (c === "'" || c === '"') {
                const fin = finCadena(fuente, j)
                salida.push({ texto: fuente.slice(j + 1, fin - 1), linea: lineaDe(j) })
                j = fin
            } else if (c === '`') {
                j = template(j)
            } else if (c === '/' && abreRegex(fuente, j)) {
                j = finRegex(fuente, j)
            } else {
                if (hastaLlave && c === '{') profundidad++
                if (hastaLlave && c === '}') {
                    if (profundidad === 0) return j + 1
                    profundidad--
                }
                j++
            }
        }
        return j
    }

    codigo(0, false)
    return salida
}

/** ¿Parece SQL? Empieza con un verbo SQL o trae una forma inconfundible (SELECT…FROM, INSERT INTO, DELETE FROM, UPDATE…SET). */
function esSql(texto: string): boolean {
    return /^\s*(SELECT|INSERT|UPDATE|DELETE|WITH|CREATE|ALTER|DROP|TRUNCATE|LOCK|FROM|JOIN)\b/i.test(texto)
        || /\b(SELECT\b[\s\S]+\bFROM|INSERT\s+INTO|DELETE\s+FROM|UPDATE\s+\S+\s+SET)\b/i.test(texto)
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
    for (const carpeta of CARPETAS) {
        for (const archivo of archivosTs(join(RAIZ, 'lib', carpeta))) {
            if (resolve(archivo) === resolve(ESTE_ARCHIVO)) continue // sus ejemplos de SQL mal escrito son a propósito
            const { problemas, literalesSql } = problemasSql(readFileSync(archivo, 'utf8'))
            revisados += literalesSql
            const nombre = relative(RAIZ, archivo).replace(/\\/g, '/')
            for (const p of problemas) fallas.push(`${nombre}:${p.linea}: ${p.palabra} ${p.siguiente} sin esquema («${p.contexto}»)`)
        }
    }
    // Si el detector dejara de reconocer el SQL, la prueba pasaría vacía: hay cientos de consultas.
    assert.ok(revisados > 100, `solo se reconocieron ${revisados} literales SQL`)
    assert.deepEqual(fallas, [], `Calificá el esquema (pos.tabla o sifen.tabla):\n${fallas.join('\n')}`)
})

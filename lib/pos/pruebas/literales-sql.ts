// Lee los literales de cadena del código del POS, para las pruebas que revisan sus consultas sin ejecutarlas.
import { readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const CARPETAS = ['pos', 'auth', 'catalogo', 'inventario', 'farmacia', 'comprobantes', 'ventas', 'caja', 'sucursales']

/** Marca que deja una interpolación `${…}` dentro de un template literal (un nombre de tabla dinámico no se puede revisar). */
const EXPRESION = '__EXPRESION__'

export interface Literal {
    texto: string
    linea: number
}

function archivosTs(carpeta: string): string[] {
    return readdirSync(carpeta).flatMap((nombre) => {
        const ruta = join(carpeta, nombre)
        if (statSync(ruta).isDirectory()) return archivosTs(ruta)
        return ruta.endsWith('.ts') ? [ruta] : []
    })
}

/** Todos los .ts de los módulos del POS, con sus pruebas. lib/sifen sigue su propio estilo. */
export const archivosDelPos = (): string[] => CARPETAS.flatMap((carpeta) => archivosTs(join(RAIZ, 'lib', carpeta)))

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
export function literales(fuente: string): Literal[] {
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
export function esSql(texto: string): boolean {
    return /^\s*(SELECT|INSERT|UPDATE|DELETE|WITH|CREATE|ALTER|DROP|TRUNCATE|LOCK|FROM|JOIN)\b/i.test(texto)
        || /\b(SELECT\b[\s\S]+\bFROM|INSERT\s+INTO|DELETE\s+FROM|UPDATE\s+\S+\s+SET)\b/i.test(texto)
}

// El color y las medidas de la interfaz salen del sistema de diseño (app/globals.css), nunca de un valor
// escrito a mano. Prueba estática: en los módulos CSS de components/ no quedan colores literales (#hex, rgb(),
// hsl(), white/black) fuera de los comentarios. Un color suelto no cambia con el tema ni con el modo oscuro:
// se vería mal en una de las combinaciones sin que nadie se entere. Tampoco quedan altos en vh: el tamaño elegido es
// `zoom`, y vh sigue midiendo la ventana sin agrandar, así que un diálogo se saldría de ella.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const CARPETA = join(RAIZ, 'components')

/** Colores literales: #abc, #aabbcc(aa), rgb()/rgba()/hsl()/hsla() y las palabras white y black. */
const COLOR_LITERAL = /#[0-9a-fA-F]{3,8}\b|\brgba?\s*\(|\bhsla?\s*\(|(?<![-\w])(?:white|black)(?![-\w])/g
/** 60vh, 100dvh… */
const ALTO_SIN_TAMANO = /\b\d+(?:\.\d+)?[dls]?vh\b/g

/** Saca los comentarios /* … *\/ (ahí un color de ejemplo no pinta nada). */
function sinComentarios(css: string): string {
    return css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
}

interface Hallazgo {
    archivo: string
    linea: number
    texto: string
}

function buscar(patron: RegExp, archivo: string, texto: string): Hallazgo[] {
    const limpio = sinComentarios(texto)
    const hallazgos: Hallazgo[] = []
    for (const m of limpio.matchAll(patron)) {
        const indice = m.index ?? 0
        hallazgos.push({ archivo, linea: limpio.slice(0, indice).split('\n').length, texto: m[0] })
    }
    return hallazgos
}

test('U-EST-01: los módulos CSS usan variables del sistema de diseño, no colores literales', () => {
    const modulos = readdirSync(CARPETA).filter((n) => n.endsWith('.module.css'))
    assert.ok(modulos.length >= 3, 'No se encontraron los módulos CSS de components/')

    const problemas: Hallazgo[] = []
    for (const nombre of modulos) {
        problemas.push(...buscar(COLOR_LITERAL, nombre, readFileSync(join(CARPETA, nombre), 'utf8')))
    }

    assert.deepEqual(
        problemas,
        [],
        `Colores literales en los módulos CSS (usar var(--acento), var(--superficie), var(--texto)…):\n` +
            problemas.map((p) => `  ${p.archivo}:${p.linea} → ${p.texto}`).join('\n')
    )
})

test('U-EST-02: el analizador marca un color literal de verdad', () => {
    const ejemplo = `.a{color:#ff0000;background:rgb(1,2,3)}\n/* #comentario no cuenta */\n.b{border-color:white}`
    assert.deepEqual(
        buscar(COLOR_LITERAL, 'ejemplo.css', ejemplo).map((p) => p.texto),
        ['#ff0000', 'rgb(', 'white']
    )
})

test('U-EST-03: ningún alto se mide en vh: se usa var(--alto-ventana), que descuenta el tamaño elegido', () => {
    const archivos = readdirSync(CARPETA, { recursive: true, encoding: 'utf8' }).filter((n) => /\.(tsx|css)$/.test(n))
    assert.ok(archivos.length > 40, 'No se encontraron los componentes')
    const problemas = archivos.flatMap((n) => buscar(ALTO_SIN_TAMANO, n, readFileSync(join(CARPETA, n), 'utf8')))
    assert.deepEqual(problemas.map((p) => `${p.archivo}:${p.linea} → ${p.texto}`), [])
    assert.equal(buscar(ALTO_SIN_TAMANO, 'ejemplo.css', '.a{max-height:92vh;height:calc(100dvh - 4px);margin:8vhs}').length, 2)
})

// Lee los textos y las celdas de un PDF hecho con pdfkit, con su lugar en la hoja: así las pruebas comprueban lo que
// sale impreso (nada encimado, nada cortado) y no el código que lo dibuja. Entiende solo lo que pdfkit escribe.
import zlib from 'node:zlib'
import PDFDocument from 'pdfkit'

/** `x`/`arriba`/`abajo` en puntos desde la esquina de arriba a la izquierda; el alto es el de la tinta. */
export interface TextoPdf { texto: string; fuente: string; tamano: number; x: number; ancho: number; arriba: number; abajo: number; inclinado: boolean }
export interface CajaPdf { x: number; ancho: number; arriba: number; abajo: number }
export interface PaginaPdf { ancho: number; alto: number; textos: TextoPdf[]; cajas: CajaPdf[] }

type Matriz = [number, number, number, number, number, number]
const IDENTIDAD: Matriz = [1, 0, 0, 1, 0, 0]
// Primero m, después n (los puntos son vectores fila, como en la especificación de PDF).
const por = (m: Matriz, n: Matriz): Matriz => [
    m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
]
const punto = (m: Matriz, x: number, y: number): [number, number] => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]]

const ansi = new TextDecoder('windows-1252')
const medidor = new PDFDocument()

function objetos(pdf: Buffer): Map<string, { dic: string; datos: Buffer | null }> {
    const crudo = pdf.toString('latin1')
    const r = new Map<string, { dic: string; datos: Buffer | null }>()
    const inicio = /(\d+) 0 obj\r?\n/g
    for (let m = inicio.exec(crudo); m; m = inicio.exec(crudo)) {
        const [, id = ''] = m
        const desde = inicio.lastIndex
        const fin = crudo.indexOf('endobj', desde)
        const flujo = crudo.indexOf('stream\n', desde)
        if (flujo === -1 || flujo > fin) {
            r.set(id, { dic: crudo.slice(desde, fin), datos: null })
            inicio.lastIndex = fin
            continue
        }
        const dic = crudo.slice(desde, flujo)
        const largo = Number(/\/Length (\d+)/.exec(dic)?.[1] ?? 0)
        const datos = pdf.subarray(flujo + 7, flujo + 7 + largo)
        r.set(id, { dic, datos: dic.includes('/FlateDecode') ? datos : null })
        inicio.lastIndex = flujo + 7 + largo
    }
    return r
}

function leerPagina(contenido: string, ancho: number, alto: number, fuentes: Map<string, string>): PaginaPdf {
    const textos: TextoPdf[] = []
    const cajas: CajaPdf[] = []
    const pila: Matriz[] = []
    let ctm = IDENTIDAD
    let tm = IDENTIDAD
    let fuente = ''
    let tamano = 0
    let datos: string[] = []
    // Arreglos, cadenas hexadecimales, nombres, números y operadores.
    for (const [ficha] of contenido.matchAll(/\[[^\]]*\]|<[0-9a-fA-F]*>|\/[^\s/<>[\]()]+|[^\s[\]<>/()]+/g)) {
        const n = () => datos.slice(-6).map(Number) as Matriz
        const ultimo = datos.at(-1) ?? ''
        if (/^[[</\d.+-]/.test(ficha)) {
            datos.push(ficha)
            continue
        }
        if (ficha === 'q') pila.push(ctm)
        else if (ficha === 'Q') ctm = pila.pop() ?? IDENTIDAD
        else if (ficha === 'cm') ctm = por(n(), ctm)
        else if (ficha === 'BT') tm = IDENTIDAD
        else if (ficha === 'Tm') tm = n()
        else if (ficha === 'Tf') {
            fuente = fuentes.get((datos.at(-2) ?? '').slice(1)) ?? ''
            tamano = Number(ultimo)
        } else if (ficha === 're') {
            const [x, y, w, h] = datos.slice(-4).map(Number) as [number, number, number, number]
            const [a, b] = [punto(ctm, x, y), punto(ctm, x + w, y + h)]
            cajas.push({ x: Math.min(a[0], b[0]), ancho: Math.abs(b[0] - a[0]), arriba: alto - Math.max(a[1], b[1]), abajo: alto - Math.min(a[1], b[1]) })
        } else if (ficha === 'TJ' || ficha === 'Tj') {
            const bytes = [...ultimo.matchAll(/<([0-9a-fA-F]*)>/g)].map((h) => h[1]).join('')
            const texto = ansi.decode(Buffer.from(bytes, 'hex'))
            const m = por(tm, ctm)
            const [x, y] = punto(m, 0, 0)
            const base = alto - y
            if (texto.trim() !== '') {
                textos.push({
                    texto, fuente, tamano, x, ancho: medidor.font(fuente).fontSize(tamano).widthOfString(texto.trimEnd()),
                    arriba: base - tamano * 0.72, abajo: base + tamano * 0.21, inclinado: Math.abs(m[1]) > 0.001,
                })
            }
        }
        datos = []
    }
    return { ancho, alto, textos, cajas }
}

export function paginasDePdf(pdf: Buffer): PaginaPdf[] {
    const todos = objetos(pdf)
    const fuentes = new Map<string, string>()
    for (const { dic } of todos.values()) {
        for (const [, bloque = ''] of dic.matchAll(/\/Font <<([\s\S]*?)>>/g)) {
            for (const [, nombre = '', id = ''] of bloque.matchAll(/\/(\w+) (\d+) 0 R/g)) fuentes.set(nombre, /\/BaseFont \/([\w-]+)/.exec(todos.get(id)?.dic ?? '')?.[1] ?? '')
        }
    }
    const orden = [...todos.values()].map(({ dic }) => /\/Type \/Pages[\s\S]*?\/Kids \[([^\]]*)\]|\/Kids \[([^\]]*)\][\s\S]*?\/Type \/Pages/.exec(dic)).find((m) => m !== null)
    const hijos = [...(orden?.[1] ?? orden?.[2] ?? '').matchAll(/(\d+) 0 R/g)].map(([, id = '']) => id)
    return hijos.map((id) => {
        const dic = todos.get(id)?.dic ?? ''
        const [, , ancho = 0, alto = 0] = (/\/MediaBox \[([^\]]*)\]/.exec(dic)?.[1] ?? '').trim().split(/\s+/).map(Number)
        const datos = todos.get(/\/Contents (\d+) 0 R/.exec(dic)?.[1] ?? '')?.datos
        if (!datos) throw new Error('El PDF no se pudo leer: una página no tiene contenido')
        return leerPagina(zlib.inflateSync(datos).toString('latin1'), ancho, alto, fuentes)
    })
}

/** Todo el texto de la página, seguido y con los espacios parejos (los renglones de un mismo texto quedan unidos). */
export function textoDePagina(p: PaginaPdf): string {
    return p.textos.map((t) => t.texto).join('').replace(/\s+/g, ' ')
}

const TOLERANCIA = 0.6

/** Pares de textos que se pisan. La marca de agua va inclinada y a propósito por encima: no cuenta. */
export function encimados(p: PaginaPdf): string[] {
    const derechos = p.textos.filter((t) => !t.inclinado)
    return derechos.flatMap((a, i) => derechos.slice(i + 1)
        .filter((b) => Math.min(a.abajo, b.abajo) - Math.max(a.arriba, b.arriba) > TOLERANCIA && Math.min(a.x + a.ancho, b.x + b.ancho) - Math.max(a.x, b.x) > TOLERANCIA)
        .map((b) => `«${a.texto.trim()}» con «${b.texto.trim()}»`))
}

/** Textos que se salen de la celda donde empiezan (la más chica que contiene su comienzo) o de la hoja. */
export function salidosDeSuCelda(p: PaginaPdf): string[] {
    const hoja: CajaPdf = { x: 0, ancho: p.ancho, arriba: 0, abajo: p.alto }
    return p.textos.filter((t) => !t.inclinado).flatMap((t) => {
        const medio = (t.arriba + t.abajo) / 2
        const [celda = hoja] = p.cajas
            .filter((c) => c.x - TOLERANCIA <= t.x && t.x <= c.x + c.ancho && c.arriba <= medio && medio <= c.abajo)
            .sort((a, b) => a.ancho * (a.abajo - a.arriba) - b.ancho * (b.abajo - b.arriba))
        const entra = t.x + t.ancho <= celda.x + celda.ancho + TOLERANCIA && t.arriba >= celda.arriba - TOLERANCIA && t.abajo <= celda.abajo + TOLERANCIA
        return entra ? [] : [`«${t.texto.trim()}»`]
    })
}

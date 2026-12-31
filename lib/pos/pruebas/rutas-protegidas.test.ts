// I-ACC-03 (SPEC 10.3, T53): prueba estática de las rutas. Cada app/api/**/route.ts solo reexporta handlers de un
// lib/<módulo>/rutas.ts, y cada handler está envuelto en conPermiso. Las únicas reglas 'publica' son el login y el
// estado de la sesión; /api/sifen/salud es pública dentro del motor (I-ACC-01 cubre las rutas /api/sifen/*).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const APP_API = join(RAIZ, 'app', 'api')
const METODOS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])

/** El motor SIFEN atiende /api/sifen/* con la sesión del POS y exige el permiso de cada capacidad (SPEC 7.1). */
const MOTOR_SIFEN = 'sifen/[...ruta]/route.ts'
/** Handlers con la regla 'publica' (módulo/nombre). */
const PUBLICAS = new Set(['auth/login', 'auth/sesion'])
/** Funciones exportadas por un rutas.ts que no son handlers. */
const AYUDANTES = new Set(['auth/ipDe'])

function rutasApi(carpeta = APP_API): string[] {
    return readdirSync(carpeta).flatMap((nombre) => {
        const ruta = join(carpeta, nombre)
        if (statSync(ruta).isDirectory()) return rutasApi(ruta)
        return nombre === 'route.ts' ? [relative(APP_API, ruta).replace(/\\/g, '/')] : []
    })
}

function sinComentarios(fuente: string): string {
    return fuente.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

interface Handlers {
    /** nombre → regla de conPermiso */
    reglas: Map<string, string>
    problemas: string[]
}

/** Handlers de un lib/<módulo>/rutas.ts: todo `export const` es un conPermiso('regla', …). */
function handlersDe(modulo: string, fuente: string): Handlers {
    const reglas = new Map<string, string>()
    const problemas: string[] = []
    const codigo = sinComentarios(fuente)
    for (const m of codigo.matchAll(/^export const (\w+)\s*(?::[^=]+)?=\s*(?=([\s\S]{0,200}))/gm)) {
        const envuelto = /^conPermiso(?:<[\s\S]*?>)?\(\s*'([^']+)'/.exec(m[2])
        if (envuelto) reglas.set(m[1], envuelto[1])
        else problemas.push(`lib/${modulo}/rutas.ts: ${m[1]} no está envuelto en conPermiso('regla', …)`)
    }
    for (const m of codigo.matchAll(/^export (?:async\s+)?function\s+(\w+)/gm)) {
        if (!AYUDANTES.has(`${modulo}/${m[1]}`)) problemas.push(`lib/${modulo}/rutas.ts: la función ${m[1]} no es un handler con conPermiso (si es un ayudante, agregala a AYUDANTES)`)
    }
    for (const [nombre, regla] of reglas) {
        if (regla === 'publica' && !PUBLICAS.has(`${modulo}/${nombre}`)) problemas.push(`lib/${modulo}/rutas.ts: ${nombre} es pública y no está en la lista de excepciones`)
    }
    return { reglas, problemas }
}

const cacheHandlers = new Map<string, Handlers | null>()
function handlersDelModulo(modulo: string): Handlers | null {
    if (!cacheHandlers.has(modulo)) {
        const archivo = join(RAIZ, 'lib', modulo, 'rutas.ts')
        cacheHandlers.set(modulo, existsSync(archivo) ? handlersDe(modulo, readFileSync(archivo, 'utf8')) : null)
    }
    return cacheHandlers.get(modulo) ?? null
}

/** Problemas de un route.ts: solo `export { handler as MÉTODO } from '@/lib/<módulo>/rutas'` y cada handler con conPermiso. */
function revisarRuta(ruta: string, fuente: string, handlers: (modulo: string) => Handlers | null): string[] {
    const problemas: string[] = []
    const lineas = sinComentarios(fuente).split('\n').map((l) => l.trim()).filter(Boolean)
    if (lineas.length === 0) return [`${ruta}: no exporta nada`]
    const metodos = new Set<string>()
    for (const linea of lineas) {
        const m = /^export \{ ([^}]+) \} from '@\/lib\/([a-z-]+)\/rutas'$/.exec(linea)
        if (!m) {
            problemas.push(`${ruta}: «${linea}» (solo se permite reexportar handlers de lib/<módulo>/rutas.ts)`)
            break
        }
        const modulo = m[2]
        const h = handlers(modulo)
        if (!h) {
            problemas.push(`${ruta}: no existe lib/${modulo}/rutas.ts`)
            continue
        }
        for (const especificador of m[1].split(',').map((x) => x.trim())) {
            const e = /^(\w+) as (\w+)$/.exec(especificador)
            if (!e || !METODOS.has(e[2])) {
                problemas.push(`${ruta}: «${especificador}» no es «handler as MÉTODO»`)
                continue
            }
            if (metodos.has(e[2])) problemas.push(`${ruta}: ${e[2]} exportado dos veces`)
            metodos.add(e[2])
            if (!h.reglas.has(e[1])) problemas.push(`${ruta}: ${e[1]} no es un handler con conPermiso de lib/${modulo}/rutas.ts`)
        }
    }
    return problemas
}

test('I-ACC-03: el revisor rechaza rutas sin conPermiso y acepta la forma correcta', () => {
    const h = handlersDe('demo', [
        "export const ver = conPermiso('ventas.ver', async () => Response.json(ok(1)))",
        "export const verId = conPermiso<{ params: Promise<{ id: string }> }>('sesion', async () => Response.json(ok(1)))",
        'export const suelto = async () => Response.json(ok(1))',
        "export const abierta = conPermiso('publica', async () => Response.json(ok(1)))",
        'export async function GET() { return Response.json({}) }',
    ].join('\n'))
    assert.deepEqual([...h.reglas.keys()], ['ver', 'verId', 'abierta'])
    assert.equal(h.problemas.length, 3, h.problemas.join('\n'))

    const modulos = (m: string) => (m === 'demo' ? h : null)
    assert.deepEqual(revisarRuta('a/route.ts', "// comentario\nexport { ver as GET, verId as PUT } from '@/lib/demo/rutas'\n", modulos), [])
    assert.equal(revisarRuta('b/route.ts', "export { suelto as GET } from '@/lib/demo/rutas'", modulos).length, 1)
    assert.equal(revisarRuta('c/route.ts', 'export async function GET() { return Response.json({}) }', modulos).length, 1)
    assert.equal(revisarRuta('d/route.ts', "export { ver as GET } from '@/lib/otro/rutas'", modulos).length, 1)
    assert.equal(revisarRuta('e/route.ts', "export { ver as GET, verId as GET } from '@/lib/demo/rutas'", modulos).length, 1)
    assert.equal(revisarRuta('f/route.ts', "export { ver as get } from '@/lib/demo/rutas'", modulos).length, 1)
})

test('I-ACC-03: cada app/api/**/route.ts reexporta de lib/*/rutas.ts handlers envueltos en conPermiso', () => {
    const rutas = rutasApi()
    assert.ok(rutas.length > 30, `solo se encontraron ${rutas.length} rutas`)
    const fallas: string[] = []
    for (const ruta of rutas) {
        if (ruta === MOTOR_SIFEN) continue
        fallas.push(...revisarRuta(`app/api/${ruta}`, readFileSync(join(APP_API, ruta), 'utf8'), handlersDelModulo))
    }
    for (const [modulo, h] of cacheHandlers) if (h) fallas.push(...h.problemas.map((p) => `${p} (módulo ${modulo})`))
    assert.deepEqual(fallas, [], fallas.join('\n'))
})

test('I-ACC-03: todo lib/*/rutas.ts exporta solo handlers con conPermiso', () => {
    const fallas: string[] = []
    for (const modulo of readdirSync(join(RAIZ, 'lib'))) {
        if (modulo === 'sifen') continue // el motor tiene su propio enrutador (lib/sifen/rutas/index.ts)
        const h = handlersDelModulo(modulo)
        if (h) fallas.push(...h.problemas)
    }
    assert.deepEqual(fallas, [], fallas.join('\n'))
})

test('I-ACC-03: /api/sifen/* pasa por el motor con la sesión del POS', () => {
    const codigo = sinComentarios(readFileSync(join(APP_API, MOTOR_SIFEN), 'utf8'))
    assert.match(codigo, /atenderPedidoSifen\(peticion, await sesionDe\(peticion\)\)/)
    assert.match(codigo, /leerSesion\(/)
    // Con varias sucursales, limitada a lo que alcanza quien pide, desde la que muestra su pantalla.
    assert.match(codigo, /conSucursalDelPedido\(/)
    assert.match(codigo, /alcance: alcanceSifen\(/)
    const exportaciones = [...codigo.matchAll(/^export\s+(.*)$/gm)].map((m) => m[1].trim())
    assert.ok(exportaciones.length > 0)
    for (const e of exportaciones) assert.match(e, /^const (GET|POST|PUT|PATCH|DELETE) = atender$/, `exportación inesperada: ${e}`)
})

test('I-ACC-03: cada ruta del motor SIFEN exige una capacidad, salvo GET /salud', () => {
    const carpeta = join(RAIZ, 'lib', 'sifen', 'rutas')
    const fallas: string[] = []
    let revisadas = 0
    for (const nombre of readdirSync(carpeta).filter((n) => n.endsWith('.ts') && !n.endsWith('.test.ts'))) {
        const codigo = sinComentarios(readFileSync(join(carpeta, nombre), 'utf8'))
        const guardas = new Set([...codigo.matchAll(/^const (\w+) = requerirCapacidad\(/gm)].map((m) => m[1]))
        const llamadas = [...codigo.matchAll(/\b\w+\.(get|post|put|delete|patch)\(/g)]
        const registros = [...codigo.matchAll(/\b\w+\.(get|post|put|delete|patch)\(\s*'([^']+)'\s*,\s*(\w+)(\()?/g)]
        if (llamadas.length !== registros.length) fallas.push(`lib/sifen/rutas/${nombre}: hay rutas que la prueba no sabe leer (${registros.length} de ${llamadas.length})`)
        for (const r of registros) {
            revisadas++
            const ruta = `${r[1].toUpperCase()} ${r[2]}`
            if (ruta === 'GET /salud') continue
            const protegida = r[4] === '(' ? r[3] === 'requerirCapacidad' : guardas.has(r[3])
            if (!protegida) fallas.push(`lib/sifen/rutas/${nombre}: ${ruta} no empieza con requerirCapacidad(…)`)
        }
    }
    assert.ok(revisadas > 50, `solo se revisaron ${revisadas} rutas del motor`)
    assert.deepEqual(fallas, [], fallas.join('\n'))
})

// I-VAL-01: un dato imposible (una fecha que no existe, un número que no entra, un carácter que la base no guarda) se
// rechaza con un 400 que dice qué está mal. Nunca con un error 500, que no le sirve a nadie en el mostrador.
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { crearArticulo } from '../../catalogo/articulos.ts'
import * as caja from '../../caja/rutas.ts'
import * as catalogo from '../../catalogo/rutas.ts'
import * as farmacia from '../../farmacia/rutas.ts'
import * as inventario from '../../inventario/rutas.ts'
import { leerSesion } from '../../auth/sesiones.ts'
import { atenderPedidoSifen } from '../../sifen/rutas/index.ts'
import * as ventas from '../../ventas/rutas.ts'
import { consultar } from '../db.ts'
import * as pos from '../rutas.ts'
import { articuloConLote, datosArticulo, usuarioConSesion } from './fixtures.ts'

type Manejador = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>
type Respuesta = { status: number; codigo: string | undefined; mensaje: string }

let token = ''
let controladoId = 0
let ingreso: (item: Record<string, unknown>, presentacion?: number) => Record<string, unknown>
let ajuste: Record<string, unknown>

before(async () => {
    const u = await usuarioConSesion('administrador')
    token = u.token
    const d = datosArticulo({ controlaLote: true })
    d.presentaciones.push({ nombre: 'Bulto x 5000', factor: 5000, precio: 4_000_000, codigoItem: `${d.sku}-BT` })
    const a = await crearArticulo(d, u.actor)
    ingreso = (item, presentacion = 0) => ({
        proveedor: 'Distribuidora de datos imposibles',
        items: [{ articuloId: a.id, presentacionId: a.presentaciones[presentacion].id, cantidad: 1, lote: 'IMP-1', vencimiento: '2099-12-31', ...item }],
    })
    const { articulo, loteId } = await articuloConLote({ usuarioId: u.id, extra: { condicionVenta: 'controlado_psicotropico' }, cantidad: 5 })
    controladoId = articulo.id
    ajuste = { loteId, tipo: 'ajuste_positivo', cantidad: 9_000_000_000, motivo: 'Recuento de prueba' }
})

async function pedir(atender: Manejador | 'sifen', ruta: string, cuerpo?: unknown): Promise<Respuesta> {
    const req = new Request(`http://localhost:3000${ruta}`, {
        method: cuerpo === undefined ? 'GET' : 'POST',
        headers: { host: 'localhost:3000', cookie: `farmacia_sesion=${token}`, ...(cuerpo === undefined ? {} : { 'content-type': 'application/json' }) },
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    })
    let r: Response
    if (atender === 'sifen') {
        const s = await leerSesion(token)
        r = await atenderPedidoSifen(req, { usuarioId: s.usuarioId, permisos: s.permisos, debeCambiarClave: false, alcance: null })
    } else {
        r = await atender(req, { params: Promise.resolve({ id: /\/(\d+)(?:\/|$)/.exec(ruta.split('?')[0])?.[1] ?? '0' }) })
    }
    const datos = (await r.json()) as { error?: { codigo: string; mensaje: string } }
    return { status: r.status, codigo: datos.error?.codigo, mensaje: datos.error?.mensaje ?? '' }
}

function esperar(r: Respuesta, dice: RegExp): void {
    assert.deepEqual([r.status, r.codigo], [400, 'VALIDACION'], r.mensaje)
    assert.match(r.mensaje, dice)
}

test('I-VAL-01: una fecha que no existe en un filtro', async () => {
    for (const fecha of ['2026-02-31', '2026-13-45', '31/12/2026', '2026-2-3', '12026-01-01']) {
        for (const nombre of ['desde', 'hasta']) {
            const q = `${nombre}=${encodeURIComponent(fecha)}`
            esperar(await pedir(ventas.listar, `/api/ventas?${q}`), new RegExp(`«${nombre}»`))
            esperar(await pedir(inventario.movimientos, `/api/inventario/movimientos?${q}`), new RegExp(`«${nombre}»`))
            esperar(await pedir(pos.bitacora, `/api/bitacora?${q}`), /fecha/i)
            esperar(await pedir(farmacia.libro, `/api/farmacia/libro?articuloId=${controladoId}&${q}`), /período/i)
        }
    }
    // Sin fecha, o vacía (así la manda la pantalla), no es un error.
    assert.equal((await pedir(ventas.listar, '/api/ventas?desde=&hasta=')).status, 200)
    assert.equal((await pedir(inventario.movimientos, '/api/inventario/movimientos?desde=&hasta=2026-02-28')).status, 200)
})

test('I-VAL-02: una compra con una fecha o una cantidad imposibles no entra, y dice por qué', async () => {
    esperar(await pedir(inventario.ingresar, '/api/lotes', ingreso({ vencimiento: '2099-02-31' })), /vencimiento/i)
    esperar(await pedir(inventario.ingresar, '/api/lotes', ingreso({ cantidad: 9_000_000_000 })), /cantidad/i)
    // La cantidad es posible, pero en unidades (5.000 por bulto) no entra en la base.
    esperar(await pedir(inventario.ingresar, '/api/lotes', ingreso({ cantidad: 1_000_000 }, 3)), /número/i)
    const [{ n }] = await consultar<{ n: number }>("SELECT count(*)::int AS n FROM pos.ingresos WHERE proveedor = 'Distribuidora de datos imposibles'")
    assert.equal(n, 0)
    esperar(await pedir(inventario.ajuste, '/api/inventario/ajustes', ajuste), /cantidad/i)
})

test('I-VAL-03: una receta con una fecha que no existe', async () => {
    const receta = { ref: 'r1', tipo: 'simple', numero: '1', fechaEmision: '2026-02-31', prescriptor: { nombre: 'Dra. Prueba' }, retenida: false }
    const pedido = { idempotencia: crypto.randomUUID(), items: [{ presentacionId: 1, cantidad: 1, loteId: 1, recetaRef: 'r1' }], recetas: [receta], pagos: [{ tipo: 'efectivo', monto: 1000 }] }
    esperar(await pedir(ventas.crear, '/api/ventas', pedido), /receta/i)
})

test('I-VAL-04: un identificador enorme o un texto con caracteres nulos', async () => {
    assert.ok([400, 404].includes((await pedir(ventas.obtener, '/api/ventas/99999999999')).status))
    assert.ok([400, 404].includes((await pedir(catalogo.obtener, '/api/articulos/99999999999')).status))
    for (const [atender, ruta] of [[catalogo.buscar, '/api/articulos/buscar'], [catalogo.listar, '/api/articulos'], [ventas.listar, '/api/ventas'], [inventario.movimientos, '/api/inventario/movimientos']] as const) {
        assert.notEqual((await pedir(atender, `${ruta}?q=para%00cetamol`)).status, 500, ruta)
    }
})

test('I-VAL-06: un filtro con un valor que no existe avisa; ignorarlo devolvería todo como si fuera lo que se pidió', async () => {
    const casos: [Manejador, string][] = [
        [ventas.listar, '/api/ventas?estado=xxx'], [ventas.listar, '/api/ventas?estado=Anulada'],
        [caja.arqueos, '/api/arqueos?cajaId=x'], [caja.arqueos, '/api/arqueos?diferencia=si'], [caja.arqueos, '/api/arqueos?desde=2026-02-31'], [caja.operaciones, '/api/arqueos/1/movimientos?tipo=xxx'],
        [ventas.listar, '/api/ventas?pagina=abc'], [ventas.listar, '/api/ventas?pagina=0'], [ventas.listar, '/api/ventas?pagina=1.5'],
        [pos.bitacora, '/api/bitacora?usuarioId=admin'], [pos.bitacora, '/api/bitacora?usuarioId=99999999999'],
        [pos.bitacora, '/api/bitacora?pagina=-1'], [pos.bitacora, '/api/bitacora?fallidas=si'],
        [catalogo.listar, '/api/articulos?pagina=dos'], [catalogo.listar, '/api/articulos?inactivos=true'],
        [inventario.movimientos, '/api/inventario/movimientos?sentido=ingreso'], [inventario.movimientos, '/api/inventario/movimientos?pagina=0'],
        [inventario.movimientos, '/api/inventario/movimientos?articuloId=abc'], [inventario.movimientos, '/api/inventario/movimientos?loteId=-3'],
        [inventario.lotesDeUnArticulo, '/api/lotes?articuloId='], [inventario.lotesDeUnArticulo, '/api/lotes?articuloId=1.5'],
    ]
    for (const [atender, ruta] of casos) esperar(await pedir(atender, ruta), new RegExp(`«${/\?(\w+)=/.exec(ruta)?.[1]}»`))
    // Dice qué se puede poner.
    esperar(await pedir(ventas.listar, '/api/ventas?estado=xxx'), /confirmada, anulacion_pendiente o anulada/)
    esperar(await pedir(inventario.movimientos, '/api/inventario/movimientos?sentido=ingreso'), /entrada o salida/)
    // Vacío es «sin filtro» (así lo manda la pantalla), y los valores buenos siguen andando.
    for (const [atender, ruta] of [
        [ventas.listar, '/api/ventas?estado=&pagina=&q='], [ventas.listar, '/api/ventas?estado=anulada&pagina=2'],
        [pos.bitacora, '/api/bitacora?usuarioId=&fallidas=&pagina='], [pos.bitacora, '/api/bitacora?usuarioId=1&fallidas=1&pagina=1'],
        [catalogo.listar, '/api/articulos?pagina=&inactivos='], [catalogo.listar, '/api/articulos?pagina=1&inactivos=1'],
        [inventario.movimientos, '/api/inventario/movimientos?sentido=&pagina=&articuloId=&loteId='], [inventario.movimientos, '/api/inventario/movimientos?sentido=salida&pagina=2'],
        [inventario.lotesDeUnArticulo, `/api/lotes?articuloId=${controladoId}`],
    ] as const) assert.equal((await pedir(atender, ruta)).status, 200, ruta)
})

test('I-VAL-05: el motor de facturación tampoco falla con una fecha imposible', async () => {
    for (const ruta of ['documentos', 'eventos', 'auditoria']) {
        for (const q of ['desde=2026-02-31', 'hasta=2026-13-45']) {
            const r = await pedir('sifen', `/api/sifen/${ruta}?${q}`)
            assert.ok(r.status >= 400 && r.status < 500, `${ruta}?${q}: ${r.status} ${r.codigo} ${r.mensaje}`)
        }
    }
})

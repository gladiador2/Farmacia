// NUEVO en farmacia: con varias sucursales, la API de facturación muestra y deja tocar solo lo del establecimiento de cada uno.
// Lo decide una sola puerta (seguridad/establecimientos.ts), que está antes que todas las rutas.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { consultar } from '../../pos/db.ts'
import { TODO_MENOS_SUCURSALES, crearUsuarioConRol, dosSucursales } from '../../pos/pruebas/fixtures.ts'
import type { SucursalDePrueba, UsuarioDePrueba } from '../../pos/pruebas/fixtures.ts'
import { alcanceSifen } from '../../sucursales/alcance.ts'
import { actorDeProceso } from '../../sucursales/sucursales.ts'
import { arrancarSifen } from '../arranque.ts'
import { ErrorApi } from '../domain/errores.ts'
import { ahoraParaguay } from '../domain/fechas.ts'
import { Router, despachar } from '../http/express.ts'
import type { SesionSifen } from '../http/express.ts'
import { detenerCola } from '../nucleo/cola.ts'
import { detenerRecuperacionEventos } from '../nucleo/eventos.ts'
import { detenerConsultaLotes } from '../nucleo/lotes.ts'
import { CLASE_DE_RUTA, limitarEstablecimientos } from '../seguridad/establecimientos.ts'
import { RUTAS_SIFEN, atenderPedidoSifen } from './index.ts'
import { manejarErrorV1 } from './respuesta.ts'

const INEXISTENTE = 987654
const DE_OTRA = { codigo: 'SIN_PERMISO', mensaje: 'Es de otra sucursal: cambiá a esa para seguir' }
const SOLO_MIRA = { codigo: 'SIN_PERMISO', mensaje: 'En esta sucursal solo podés ver los datos: está cerrada o no trabajás en ella' }
const DE_LA_EMPRESA = { codigo: 'SIN_PERMISO', mensaje: 'Es de toda la empresa: lo hace quien ve todas las sucursales' }
const NO_EXISTE = { codigo: 'NO_ENCONTRADO', mensaje: 'No existe el documento.' }

let centro: SucursalDePrueba
let norte: SucursalDePrueba
/** Puede hacer de todo, pero trabaja solo en Norte. */
let deNorte: SesionSifen
/** El mismo, que además ve todas. */
let veTodas: SesionSifen
let administradora: UsuarioDePrueba
let enCentro: Documento
let enNorte: Documento
let numeracionDeCentro: number
let numeracionDeNorte: number

interface Respuesta {
    estado: number
    texto: string
    data: unknown
    error?: { codigo: string; mensaje: string }
}

interface Documento {
    id: number
    numero: string
    referencia: string
    estado: string
}

async function sesionDe(u: UsuarioDePrueba, donde: SucursalDePrueba): Promise<SesionSifen> {
    const { usuarioId, permisos, alcance } = await actorDeProceso(u.id, donde.id)
    return { usuarioId, permisos, debeCambiarClave: false, alcance: alcanceSifen(alcance) }
}

async function pedir(quien: SesionSifen | null, pedido: string, cuerpo?: unknown): Promise<Respuesta> {
    const [metodo, ruta] = pedido.split(' ')
    const r = await atenderPedidoSifen(
        new Request(`http://localhost:3000/api/sifen${ruta}`, {
            method: metodo,
            headers: { host: 'localhost:3000', ...(cuerpo === undefined ? {} : { 'content-type': 'application/json' }) },
            body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
        }),
        quien
    )
    const texto = await r.text()
    const json = (r.headers.get('content-type') ?? '').includes('json') ? (JSON.parse(texto) as { data?: unknown; error?: { codigo: string; mensaje: string } }) : {}
    return { estado: r.status, texto, data: json.data, error: json.error && { codigo: json.error.codigo, mensaje: json.error.mensaje } }
}

async function bien(quien: SesionSifen, pedido: string, cuerpo?: unknown): Promise<Respuesta> {
    const r = await pedir(quien, pedido, cuerpo)
    assert.ok(r.estado < 300, `${pedido} → ${r.estado} ${r.texto.slice(0, 300)}`)
    return r
}

const documento = (establecimiento: string) => ({
    referencia: `PRUEBA-${randomBytes(6).toString('hex')}`,
    establecimiento,
    cliente: { documento: '3456789', documentoTipo: 1, nombre: 'Cliente de Prueba' },
    items: [{ codigo: 'P-1', descripcion: 'Producto de prueba', cantidad: 1, precioUnitario: 1100, iva: 10 }],
})

/** Una factura aprobada por el simulador, emitida a mano: eso lo hace quien ve todas. */
async function facturar(establecimiento: string): Promise<Documento> {
    const r = await bien(await sesionDe(administradora, centro), 'POST /documentos?esperarSegundos=30', documento(establecimiento))
    const d = (r.data as { documento: Documento }).documento
    assert.equal(d.estado, 'aprobado', r.texto.slice(0, 300))
    return d
}

const numeracionDeNotas = async (establecimiento: string): Promise<{ id: number; ultimo: number }> =>
    (await consultar<{ id: number; ultimo: number }>('SELECT id, ultimo_numero AS ultimo FROM sifen.numeraciones WHERE establecimiento = $1 AND tipo_documento = 5', [establecimiento]))[0]

/** Emite una nota de crédito y deja dos números sin usar después de ella: uno inutilizado y el otro salteado. */
async function dejarHueco(donde: SucursalDePrueba): Promise<number> {
    const quien = await sesionDe(administradora, donde)
    const factura = await facturar(donde.establecimiento)
    await bien(quien, `POST /documentos/${factura.id}/notas-credito?esperarSegundos=30`, { referencia: `NC-${factura.referencia}`, motivo: 2, items: [{ codigo: 'P-1', cantidad: 1 }] })
    const { id, ultimo } = await numeracionDeNotas(donde.establecimiento)
    await bien(quien, `PUT /configuracion/numeraciones/${id}`, { ultimoNumero: ultimo + 2 })
    await bien(quien, 'POST /inutilizaciones', { numeracionId: id, desde: ultimo + 1, hasta: ultimo + 1, motivo: 'Número salteado' })
    return id
}

async function cancelar(donde: SucursalDePrueba): Promise<void> {
    const { id } = await facturar(donde.establecimiento)
    await bien(await sesionDe(administradora, donde), `POST /documentos/${id}/cancelar`, { motivo: 'Cargada por error' })
}

before(async () => {
    administradora = await crearUsuarioConRol('administrador')
    ;({ centro, norte } = await dosSucursales(administradora.id))
    deNorte = await sesionDe(await crearUsuarioConRol('regente', TODO_MENOS_SUCURSALES, [norte.id]), norte)
    veTodas = await sesionDe(await crearUsuarioConRol('regente', [...TODO_MENOS_SUCURSALES, { permiso: 'sucursales.ver_todas', concedido: true }], [norte.id]), norte)
    assert.equal(await arrancarSifen(), true)
    enCentro = await facturar(centro.establecimiento)
    enNorte = await facturar(norte.establecimiento)
    for (const donde of [centro, norte]) await cancelar(donde)
    numeracionDeCentro = await dejarHueco(centro)
    numeracionDeNorte = await dejarHueco(norte)
})

after(async () => {
    detenerConsultaLotes()
    await detenerRecuperacionEventos()
    await detenerCola(5000)
})

const hoy = ahoraParaguay().slice(0, 10)
const LISTAS = ['/documentos', `/documentos/resumen?desde=${hoy}&hasta=${hoy}`, '/numeracion', '/numeracion/huecos', '/eventos', '/configuracion']
const con = (ruta: string, establecimiento: string) => `GET ${ruta}${ruta.includes('?') ? '&' : '?'}establecimiento=${establecimiento}`

/** Lo primero de Centro que aparece en una respuesta. */
const deCentro = (texto: string): string | null => /"001-\d{3}-\d{7}"|"establecimiento(PorDefecto)?":"001"|Casa central|Avda\. de Prueba/.exec(texto)?.[0] ?? null
const deNorteHay = (texto: string): boolean => /"002-\d{3}-\d{7}"|"establecimiento":"002"/.test(texto)

/** Cuántos comprobantes hay en un resumen. */
const cuantos = (r: Respuesta): number => (r.data as Array<{ cantidad: number }>).reduce((n, x) => n + x.cantidad, 0)

test('I-SUC-42: cada ruta del motor está en la tabla de la puerta, y no sobra ninguna', () => {
    assert.ok(RUTAS_SIFEN.length > 55, `solo se encontraron ${RUTAS_SIFEN.length} rutas`)
    assert.deepEqual(Object.keys(CLASE_DE_RUTA).sort(), [...RUTAS_SIFEN].sort())
})

test('I-SUC-43: lo de Centro no existe para quien trabaja en Norte, ni para mirarlo ni para tocarlo', async () => {
    const correccion = { tipo: 'minimo', documento: documento('002') }
    const pedidos: Array<[string, unknown?]> = [
        ['GET /documentos/ID'], ['GET /documentos/ID/kude'], ['GET /documentos/ID/xml'],
        ['POST /documentos/ID/consultar'], ['POST /documentos/ID/reenviar', {}], ['POST /documentos/ID/corregir', correccion], ['POST /documentos/ID/correo', {}],
        ['POST /documentos/ID/cancelar', { motivo: 'No debería poder' }], ['POST /documentos/ID/nominar', { cliente: documento('002').cliente, motivo: 'No debería poder' }],
        ['POST /documentos/ID/notas-credito', { referencia: 'NC-AJENA', motivo: 2, items: [{ codigo: 'P-1', cantidad: 1 }] }],
    ]
    // Escrito de otra forma, el número es el mismo.
    const disfrazado = String(enCentro.id).replace(/\d/g, (n) => `%3${n}`)
    for (const [pedido, cuerpo] of pedidos) {
        for (const id of [enCentro.id, disfrazado, INEXISTENTE]) {
            const r = await pedir(deNorte, pedido.replace('ID', String(id)), cuerpo)
            assert.deepEqual([r.estado, r.error], [404, NO_EXISTE], `${pedido} con ${id}`)
        }
    }
    assert.equal(((await bien(veTodas, `GET /documentos/${enCentro.id}`)).data as Documento).estado, 'aprobado')

    const [ajena, ninguna] = [await pedir(deNorte, `GET /documentos/por-referencia/${enCentro.referencia}`), await pedir(deNorte, 'GET /documentos/por-referencia/NO-HAY')]
    assert.deepEqual([ajena.estado, ajena.error], [404, ninguna.error])

    const inutilizar = (numeracionId: number) => pedir(deNorte, 'POST /inutilizaciones', { numeracionId, desde: 1, hasta: 1, motivo: 'No debería poder' })
    const [otra, noHay] = [await inutilizar(numeracionDeCentro), await inutilizar(INEXISTENTE)]
    assert.deepEqual([otra.estado, otra.error?.codigo], [404, 'NO_ENCONTRADO'])
    assert.equal(otra.error?.mensaje.replace(String(numeracionDeCentro), 'N'), noHay.error?.mensaje.replace(String(INEXISTENTE), 'N'))

    // Lo de Norte, sí.
    for (const ruta of [`/${enNorte.id}`, `/${enNorte.id}/kude`, `/${enNorte.id}/xml`, `/por-referencia/${enNorte.referencia}`]) await bien(deNorte, `GET /documentos${ruta}`)
})

test('I-SUC-43: las listas de quien trabaja en Norte no nombran a Centro, tampoco si pide todos', async () => {
    for (const ruta of LISTAS) {
        for (const pedido of [`GET ${ruta}`, con(ruta, 'todos'), con(ruta, '002')]) {
            const r = await bien(deNorte, pedido)
            assert.equal(deCentro(r.texto), null, pedido)
            if (!ruta.includes('resumen')) assert.ok(deNorteHay(r.texto), `${pedido}: no trae lo de Norte`)
        }
        const ajeno = await pedir(deNorte, con(ruta, '001'))
        assert.deepEqual([ajeno.estado, ajeno.error], [403, { codigo: 'SIN_PERMISO', mensaje: 'No podés ver ese establecimiento' }], ruta)
        for (const mal of ['1', 'norte', '002&establecimiento=001']) assert.deepEqual([(await pedir(deNorte, con(ruta, mal))).estado], [400], `${ruta} con ${mal}`)
        // La misma lista, con las dos: el control nombra a Centro.
        const dos = await bien(veTodas, con(ruta, 'todos'))
        if (!ruta.includes('resumen')) assert.ok(deCentro(dos.texto) !== null, `${ruta}: el control no encuentra a Centro`)
    }
    // El resumen no dice de cuál es cada importe: se controla por la cantidad.
    const [resumen] = LISTAS.filter((r) => r.includes('resumen'))
    const [soloNorte, soloCentro, los2] = [await bien(deNorte, `GET ${resumen}`), await bien(veTodas, con(resumen, '001')), await bien(veTodas, con(resumen, 'todos'))]
    assert.ok(cuantos(soloNorte) > 0 && cuantos(soloCentro) > 0)
    assert.ok(cuantos(los2) >= cuantos(soloNorte) + cuantos(soloCentro))
    // Los totales de una lista por páginas son los de lo que se ve.
    const lista = (await bien(deNorte, 'GET /documentos')).data as { items: Documento[]; total: number }
    assert.equal(lista.total, lista.items.length)
})

test('I-SUC-43: lo que es de toda la empresa no lo hace quien trabaja en una', async () => {
    const emision = { tipo: 'minimo', documento: documento('002') }
    const pedidos: Array<[string, unknown?]> = [
        ['POST /documentos', documento('002')], ['POST /documentos/completo', { data: { tipoDocumento: 1 } }], ['POST /documentos/vista-previa', emision],
        ['PUT /configuracion/lotes', { intervaloSegundos: 60 }], ['POST /configuracion/establecimientos', {}], ['DELETE /configuracion/establecimientos/001'], ['PUT /configuracion/kude/logo', {}],
        ['POST /plantillas', {}], ['DELETE /plantillas/1'], ['GET /sistema/logs'], ['GET /sistema/llamadas-sifen'], ['POST /sifen/consulta-lote', { numeroLote: '1' }],
        ['GET /no-existe'],
    ]
    for (const [pedido, cuerpo] of pedidos) {
        const r = await pedir(deNorte, pedido, cuerpo)
        assert.deepEqual([r.estado, r.error], [403, DE_LA_EMPRESA], pedido)
    }
    for (const libre of ['GET /salud', 'GET /catalogos/departamentos', 'GET /plantillas', 'GET /sistema/salud']) await bien(deNorte, libre)
    await bien(deNorte, 'POST /sifen/consulta-ruc', { ruc: '80069563-1' })
    // Quien ve todas, sí.
    await bien(veTodas, 'GET /sistema/llamadas-sifen')
    await bien(veTodas, 'POST /documentos/vista-previa', emision)
})

test('I-SUC-44: quien ve todas mira lo de Centro, pero lo toca solo desde Centro', async () => {
    // Sin pedir nada, las listas son de donde está parado.
    for (const ruta of LISTAS) assert.equal(deCentro((await bien(veTodas, `GET ${ruta}`)).texto), null, ruta)
    for (const ruta of ['/documentos', '/eventos', '/numeracion']) {
        const todos = (await bien(veTodas, con(ruta, 'todos'))).texto
        assert.ok(deCentro(todos) !== null && deNorteHay(todos), ruta)
        const centroSolo = (await bien(veTodas, con(ruta, '001'))).texto
        assert.ok(deCentro(centroSolo) !== null && !deNorteHay(centroSolo), ruta)
    }
    for (const parte of ['', '/kude', '/xml']) await bien(veTodas, `GET /documentos/${enCentro.id}${parte}`)
    await bien(veTodas, `GET /documentos/por-referencia/${enCentro.referencia}`)

    const cancelarla = await pedir(veTodas, `POST /documentos/${enCentro.id}/cancelar`, { motivo: 'No debería poder' })
    assert.deepEqual([cancelarla.estado, cancelarla.error], [403, DE_OTRA])
    const inutilizarla = await pedir(veTodas, 'POST /inutilizaciones', { numeracionId: numeracionDeCentro, desde: 1, hasta: 1, motivo: 'No debería poder' })
    assert.deepEqual([inutilizarla.estado, inutilizarla.error], [403, DE_OTRA])
    assert.equal(((await bien(veTodas, `GET /documentos/${enCentro.id}`)).data as Documento).estado, 'aprobado')

    // Parado en ella tampoco, y no le dice que cambie a la que ya está: no trabaja ahí o está cerrada.
    const enCentroSinTrabajar = { ...veTodas, alcance: veTodas.alcance && { ...veTodas.alcance, actual: '001', opera: null } }
    assert.deepEqual((await pedir(enCentroSinTrabajar, `POST /documentos/${enCentro.id}/cancelar`, { motivo: 'No debería poder' })).error, SOLO_MIRA)
    assert.deepEqual((await pedir(enCentroSinTrabajar, `POST /documentos/${enNorte.id}/cancelar`, { motivo: 'No debería poder' })).error, DE_OTRA)

    // En la suya, sí; y la administradora, en cualquiera donde esté parada.
    const deNorteAhora = await facturar('002')
    await bien(veTodas, `POST /documentos/${deNorteAhora.id}/cancelar`, { motivo: 'Cargada por error' })
    const { ultimo } = await numeracionDeNotas('002')
    await bien(veTodas, 'POST /inutilizaciones', { numeracionId: numeracionDeNorte, desde: ultimo, hasta: ultimo, motivo: 'Número salteado' })
    const [enSuLugar, enOtro] = [await sesionDe(administradora, centro), await sesionDe(administradora, norte)]
    const otraDeCentro = await facturar('001')
    assert.deepEqual((await pedir(enOtro, `POST /documentos/${otraDeCentro.id}/cancelar`, { motivo: 'Cargada por error' })).error, DE_OTRA)
    await bien(enSuLugar, `POST /documentos/${otraDeCentro.id}/cancelar`, { motivo: 'Cargada por error' })
})

test('I-SUC-58: la salud del sistema cuenta solo los documentos que ve quien la pide', async () => {
    const contar = async (quien: SesionSifen) => {
        const { cola, lotesEnProceso, advertencias } = (await bien(quien, 'GET /sistema/salud')).data as { cola: Record<string, number>; lotesEnProceso: number; advertencias: string[] }
        assert.equal(advertencias.some((a) => a.includes('en error')), cola.enError > 0)
        return [cola.pendientes, cola.enError, cola.trabados, lotesEnProceso]
    }
    const cuentas = async () => [...(await contar(deNorte)), ...(await contar(veTodas))]
    const antes = await cuentas()
    const cambio = async () => (await cuentas()).map((n, i) => n - antes[i])
    const [lote] = await consultar<{ id: number }>("INSERT INTO sifen.lotes (ambiente, numero_lote) VALUES ('test', '58') RETURNING id")
    const poner = (d: Documento, estado: string, loteId: number | null = null) =>
        consultar('UPDATE sifen.documentos SET estado = $2, lote_id = $3 WHERE id = $1', [d.id, estado, loteId])
    try {
        await poner(enCentro, 'error')
        assert.deepEqual(await cambio(), [0, 0, 0, 0, 0, 1, 0, 1])
        await poner(enCentro, 'en_lote', lote.id)
        assert.deepEqual(await cambio(), [0, 0, 0, 0, 0, 0, 0, 1])
        await poner(enNorte, 'en_lote', lote.id)
        assert.deepEqual(await cambio(), [0, 0, 0, 1, 0, 0, 0, 1])
        await poner(enNorte, 'error')
        assert.deepEqual(await cambio(), [0, 1, 0, 0, 0, 1, 0, 1])
    } finally {
        for (const d of [enCentro, enNorte]) await poner(d, 'aprobado')
        await consultar('DELETE FROM sifen.lotes WHERE id = $1', [lote.id])
    }
})

test('I-SUC-44: un establecimiento que no es de ninguna sucursal lo ve solo quien ve todas', async () => {
    const enCasa = await sesionDe(administradora, centro)
    const { agregarEstablecimientoPrueba } = await import('../pruebas/configurar.ts')
    await agregarEstablecimientoPrueba(administradora.id, { codigo: '009', denominacion: 'Local viejo', direccion: 'Calle Vieja' })
    const suelto = await facturar('009')
    for (const ruta of ['/documentos', '/numeracion', '/configuracion']) {
        assert.ok((await bien(veTodas, con(ruta, 'todos'))).texto.includes('009'), ruta)
        for (const texto of [(await bien(deNorte, con(ruta, 'todos'))).texto, (await bien(enCasa, `GET ${ruta}`)).texto]) assert.ok(!/"009|Local viejo/.test(texto), ruta)
    }
    assert.equal((await pedir(deNorte, `GET /documentos/${suelto.id}`)).estado, 404)
    await bien(veTodas, `GET /documentos/${suelto.id}`)
})

test('I-SUC-44: sin sucursal elegida se ve lo de todas las que uno ve, y no se toca nada', async () => {
    const sinElegir = { ...deNorte, alcance: deNorte.alcance && { ...deNorte.alcance, actual: null, opera: null } }
    assert.equal(deCentro((await bien(sinElegir, 'GET /documentos')).texto), null)
    assert.deepEqual((await pedir(sinElegir, `POST /documentos/${enNorte.id}/cancelar`, { motivo: 'No debería poder' })).error, DE_OTRA)
    const todas = { ...veTodas, alcance: veTodas.alcance && { ...veTodas.alcance, actual: null, opera: null } }
    assert.ok(deCentro((await bien(todas, 'GET /documentos')).texto) !== null)
})

test('I-SUC-45: una ruta que nadie clasificó se le niega a quien no ve todas', async () => {
    const router = Router()
    router.use(limitarEstablecimientos)
    router.get('/inventada', (_req, res) => res.json({ ok: true, data: 'dato' }))
    const inventada = async (sesion: SesionSifen | null) => {
        const r = await despachar(new Request('http://localhost:3000/api/sifen/inventada'), {
            router, prefijo: '/api/sifen', sesion, verificar: () => null, manejarError: manejarErrorV1, noEncontrado: () => new ErrorApi('NO_ENCONTRADO', 'Ruta inexistente'),
        })
        return [r.status, ((await r.json()) as { error?: { mensaje: string } }).error?.mensaje]
    }
    assert.deepEqual(await inventada(deNorte), [403, DE_LA_EMPRESA.mensaje])
    assert.deepEqual(await inventada(veTodas), [200, undefined])
    // Con una sola sucursal no hay límite.
    assert.deepEqual(await inventada({ ...deNorte, alcance: null }), [200, undefined])
})

test('I-SUC-45: sin sesión, o con una que solo puede cambiar la clave, contesta lo de siempre', async () => {
    for (const pedido of [`GET /documentos/${enCentro.id}`, 'GET /documentos', 'GET /sistema/logs']) {
        assert.equal((await pedir(null, pedido)).error?.codigo, 'NO_AUTENTICADO', pedido)
        assert.equal((await pedir({ ...deNorte, debeCambiarClave: true }, pedido)).error?.codigo, 'CAMBIO_CLAVE_REQUERIDO', pedido)
    }
    await bien(deNorte, 'GET /salud')
    assert.equal((await pedir(null, 'GET /salud')).estado, 200)
})
